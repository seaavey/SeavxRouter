package httpapi

import (
	"context"
	"crypto/subtle"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
	"seavxrouter/internal/completions"
	"seavxrouter/internal/compress"
	"seavxrouter/internal/webui"
)

// Server exposes OpenAI-, Anthropic- and Responses-compatible HTTP endpoints
// backed by a single backend. Wire-format translation lives in the completions
// package; this type owns routing, auth, usage storage and request logging.
type Server struct {
	backend backend.BackendAPI
	apiKey  string
	keys    *KeyStore
	// requireKeys keeps /v1/keys behind the master key. Default true; the
	// opt-out lives in seavx.db (app_secrets.require_keys) and only applies
	// to a loopback listener. requireKeysMu guards it because the admin
	// settings endpoint can change it while requests are served.
	requireKeys   bool
	requireKeysMu sync.RWMutex
	// adminAuth holds the argon2id hash of the admin panel password and the
	// live login sessions. Nil means the panel keeps the old master-key
	// behavior (legacy -db off layout, where there is no place to store it).
	adminAuth    *AdminAuth
	sessions     *sessionStore
	loginLimiter *loginLimiter
	// settings persists admin-panel setting changes (seavx.db). Nil means
	// POST /v1/admin/settings answers 503 (legacy -db off layout).
	settings   settingsStore
	usage      *UsageStore
	logs       *logBroker
	compressor *compress.Engine
	pricing    atomic.Pointer[Pricing]
	wire       *completions.Server
	hidden     hiddenStore
	// startedAt is when the server was built, for uptime in /v1/admin/status.
	startedAt time.Time
	// listenAddr is the -listen value, reported by /v1/admin/status.
	listenAddr string
	// webuiDir is the on-disk directory holding the built admin SPA. Empty
	// means the /admin/ routes are not mounted (frontend served elsewhere).
	webuiDir string
	// combos backs the /v1/admin/combos endpoints; nil means unconfigured.
	combos comboStore
	// favicons resolves provider icons for the admin panel, cached per domain.
	favicons *faviconProxy
	// authStore backs POST /v1/admin/providers (add custom provider); nil
	// means the endpoint answers 503. Unified mode also installs
	// providerStore, whose credentials endpoints supersede this file store.
	authStore *auth.AuthStore
	// providerStore is the unified-mode providers table (accounts + toggle).
	// Nil in legacy mode, where authStore and the file toggle store are used.
	providerStore *ProviderStore
	// providerSync activates providers added while the server runs; nil keeps
	// the old restart-required behavior for POST /v1/admin/providers.
	providerSync *ProviderSync
	// login is the panel OAuth login framework: registered built-in
	// providers, live sign-in attempts, and their server-side pollers.
	login *providerLoginManager
	// Runtime paths/values reported by GET /v1/admin/status. Empty means
	// unknown (tests and older wiring); the panel renders "—".
	defaultModel string
	authFile     string
	usageDBPath  string
	keysDBPath   string
	// dbPath/unifiedDB describe the single seavx.db selected by -db; they
	// replace the legacy paths in admin status when unifiedDB is true.
	dbPath      string
	unifiedDB   bool
	pricingFile string
	// stateStore is the unified-mode operator state (combos, hidden and
	// custom models, pricing overrides in seavx.db). Nil in legacy mode,
	// where the side files stay the store.
	stateStore *StateStore
	// adminMu serializes the admin write paths (combo create/delete and
	// model hide/unhide), which each do a file read-modify-write. Without
	// it, concurrent writes can silently lose each other's update.
	adminMu sync.Mutex
}

// ServerOption customizes a Server built by NewServer.
type ServerOption func(*Server)

// WithCompression installs the tool-output compression engine.
func WithCompression(e *compress.Engine) ServerOption {
	return func(s *Server) { s.compressor = e }
}

// WithoutCompression disables compression entirely.
func WithoutCompression() ServerOption {
	return func(s *Server) { s.compressor = nil }
}

// WithPricing overrides the model price table used for cost tracking.
func WithPricing(p *Pricing) ServerOption {
	return func(s *Server) { s.pricing.Store(p) }
}

// WithHiddenModelsFile replaces the blocklist file that is otherwise loaded
// from the credentials directory.
func WithHiddenModelsFile(path string) ServerOption {
	return func(s *Server) { s.hidden = NewHiddenModels(path) }
}

// WithKeys enables tenant API keys and the /v1/keys management endpoints.
func WithKeys(ks *KeyStore) ServerOption {
	return func(s *Server) { s.keys = ks }
}

// WithRequireKeys sets whether key management still needs a master key. The
// default is true; false is the explicit opt-in stored in seavx.db and is only
// honored for a loopback listener (see keysManagementOpen).
func WithRequireKeys(required bool) ServerOption {
	return func(s *Server) { s.requireKeys = required }
}

// WithSettingsStore enables changing settings from the admin panel
// (POST /v1/admin/settings). Without it that endpoint answers 503.
func WithSettingsStore(store settingsStore) ServerOption {
	return func(s *Server) { s.settings = store }
}

// WithAdminAuth enables password login for the admin panel. Without it the
// panel keeps the master-key behavior (legacy -db off layout has nowhere to
// store the argon2id hash).
func WithAdminAuth(auth *AdminAuth) ServerOption {
	return func(s *Server) { s.adminAuth = auth }
}

// WithAuthStore enables adding custom providers via POST /v1/admin/providers.
// Without it that endpoint answers 503.
func WithAuthStore(store auth.AuthStore) ServerOption {
	return func(s *Server) { s.authStore = &store }
}

// WithProviderStore installs the unified provider store (toggle state plus
// accounts in seavx.db). It replaces the file-backed auth store for provider
// management endpoints, so adding/removing a provider writes seavx.db rather
// than auth.jsonc.
func WithProviderStore(store *ProviderStore) ServerOption {
	return func(s *Server) { s.providerStore = store }
}

// WithProviderSync enables hot-add: POST /v1/admin/providers registers the new
// engine immediately instead of reporting that a restart is required.
func WithProviderSync(sync *ProviderSync) ServerOption {
	return func(s *Server) { s.providerSync = sync }
}

// WithDefaultModel records the -default-model flag for admin status.
func WithDefaultModel(model string) ServerOption {
	return func(s *Server) { s.defaultModel = model }
}

// WithAuthFile records the credentials file path for admin status.
func WithAuthFile(path string) ServerOption {
	return func(s *Server) { s.authFile = path }
}

// WithUsageDBPath records the usage SQLite path for admin status/storage.
func WithUsageDBPath(path string) ServerOption {
	return func(s *Server) { s.usageDBPath = path }
}

// WithKeysDBPath records the keys SQLite path for admin status/storage.
func WithKeysDBPath(path string) ServerOption {
	return func(s *Server) { s.keysDBPath = path }
}

// WithSeavxDB records the unified database path and selects unified storage
// reporting in admin status instead of the legacy usage/keys files.
func WithSeavxDB(path string) ServerOption {
	return func(s *Server) {
		s.dbPath = path
		s.unifiedDB = true
	}
}

// WithStateStore installs the unified-mode operator state store: combos,
// hidden models and pricing overrides read/write seavx.db, and panel
// writes apply to the running server immediately. It also selects the
// hidden-model blocklist, replacing the legacy file.
func WithStateStore(store *StateStore) ServerOption {
	return func(s *Server) {
		s.stateStore = store
		s.hidden = store
		s.combos = store
	}
}

// WithPricingFile records the -pricing file. In legacy mode overrides set
// from the panel persist there; in unified mode the file is a one-time
// import source and overrides persist in seavx.db. Empty means no file.
func WithPricingFile(path string) ServerOption {
	return func(s *Server) { s.pricingFile = path }
}

// WithWebUI overrides the embedded admin SPA with an on-disk build from
// the given directory. Empty serves the panel embedded in the binary.
func WithWebUI(dir string) ServerOption {
	return func(s *Server) { s.webuiDir = dir }
}

func NewServer(b backend.BackendAPI, apiKey string, usage *UsageStore, opts ...ServerOption) *Server {
	s := &Server{backend: b, apiKey: apiKey, usage: usage, login: newProviderLoginManager(), logs: newLogBroker(), compressor: compress.NewDefault(), startedAt: time.Now(), favicons: newFaviconProxy(), requireKeys: true, sessions: newSessionStore(adminSessionTTL), loginLimiter: newLoginLimiter()}
	s.pricing.Store(DefaultPricing())
	for _, opt := range opts {
		opt(s)
	}
	if s.hidden == nil {
		s.hidden = NewHiddenModels(hiddenModelsFile(""))
	}
	s.backend = WithHiddenModels(b, s.hidden)
	s.wire = completions.New(s.backend,
		completions.WithCompression(func(r *http.Request, cr *backend.ChatRequest, endpoint string) {
			s.applyCompression(cr, endpoint)
		}),
		completions.WithUsage(s),
		completions.WithUserResolver(func(ctx context.Context) string {
			if r, _ := ctx.Value(userKey{}).(*http.Request); r != nil {
				return usageUser(r)
			}
			return "unknown"
		}),
		completions.WithLogAccessor(func(ctx context.Context) completions.LogEntry {
			entry := logFromContext(ctx)
			if entry == nil {
				return nil
			}
			return entry
		}),
	)
	return s
}

// ownerOf reports which provider serves a model ID, including provider-prefixed
// IDs; bare IDs fall back to antigravity for backends that cannot name one.
func (s *Server) ownerOf(ctx context.Context, id string) string {
	if pn, ok := s.backend.(completions.ProviderNamer); ok {
		if name := pn.Provider(ctx, id); name != "" {
			return name
		}
	}
	return "antigravity"
}

// SetPricing swaps the price table used for usage recorded from now on. It is
// safe to call while the server is serving requests.
func (s *Server) SetPricing(p *Pricing) {
	s.pricing.Store(p)
}

// RecordUsage persists one completed request's token usage. It satisfies
// completions.UsageRecorder, which reports already-translated fields rather than
// a *backend.ChatResult. The request context links the row to the in-flight log
// entry and, for tenant keys, the API key that paid for it.
func (s *Server) RecordUsage(ctx context.Context, endpoint, model, provider, user string, u backend.Usage, status int) {
	if s.usage == nil {
		return
	}
	total := u.TotalTokens
	if total == 0 {
		total = u.InputTokens + u.OutputTokens
	}
	e := UsageEntry{
		Provider:         provider,
		Model:            model,
		Endpoint:         endpoint,
		User:             user,
		PromptTokens:     u.InputTokens,
		CompletionTokens: u.OutputTokens,
		ThinkingTokens:   u.ThinkingTokens,
		CachedTokens:     u.CacheReadTokens,
		TotalTokens:      total,
		CostUSD:          s.pricing.Load().Cost(model, u),
	}
	if entry := logFromContext(ctx); entry != nil {
		e.RequestID = entry.ID
	}
	if key := tenantKeyFromContext(ctx); key != nil {
		e.APIKeyID = key.ID
	}
	if err := s.usage.Record(e); err != nil {
		slog.Warn("usage record failed", "endpoint", endpoint, "model", model, "err", err)
	}
}

// Handler returns the HTTP router with all /v1 routes and API-key auth.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /v1/models", s.auth(s.wire.HandleModels))
	mux.HandleFunc("GET /v1/models/{id...}", s.auth(s.wire.HandleModel))
	mux.HandleFunc("GET /v1/quota", s.auth(s.requireMaster(s.handleQuota)))
	mux.HandleFunc("GET /v1/usage", s.auth(s.requireMaster(s.handleUsage)))
	mux.HandleFunc("GET /v1/compression", s.auth(s.requireMaster(s.handleCompression)))
	mux.HandleFunc("POST /v1/admin/compression", s.auth(s.requireMaster(s.handleAdminCompression)))
	mux.HandleFunc("GET /v1/admin/pricing", s.auth(s.requireMaster(s.handleAdminPricing)))
	mux.HandleFunc("POST /v1/admin/pricing", s.auth(s.requireMaster(s.handleAdminSetPricing)))
	mux.HandleFunc("GET /v1/logging", s.auth(s.requireMaster(s.handleLogging)))
	mux.HandleFunc("GET /v1/logging/stats", s.auth(s.requireMaster(s.handleLogStats)))
	mux.HandleFunc("GET /v1/logging/history", s.auth(s.requireMaster(s.handleLogHistory)))
	mux.HandleFunc("GET /v1/logging/buckets", s.auth(s.requireMaster(s.handleLogBuckets)))
	mux.HandleFunc("GET /v1/logging/stream", s.auth(s.requireMaster(s.handleLogStream)))
	mux.HandleFunc("GET /v1/logging/{id}", s.auth(s.requireMaster(s.handleLog)))
	mux.HandleFunc("GET /v1/admin/auth", s.handleAdminAuthInfo)
	mux.HandleFunc("POST /v1/admin/setup", s.handleAdminSetup)
	mux.HandleFunc("POST /v1/admin/login", s.handleAdminLogin)
	mux.HandleFunc("POST /v1/admin/logout", s.auth(s.handleAdminLogout))
	mux.HandleFunc("GET /v1/admin/status", s.auth(s.requireMaster(s.handleAdminStatus)))
	mux.HandleFunc("POST /v1/admin/settings", s.auth(s.requireMaster(s.handleAdminSetSettings)))
	mux.HandleFunc("GET /v1/admin/providers", s.auth(s.requireMaster(s.handleAdminProviders)))
	mux.HandleFunc("POST /v1/admin/providers", s.auth(s.requireMaster(s.handleAdminCreateProvider)))
	mux.HandleFunc("GET /v1/admin/favicon", s.auth(s.requireMaster(s.handleAdminFavicon)))
	mux.HandleFunc("GET /v1/admin/combos", s.auth(s.requireMaster(s.handleAdminCombos)))
	mux.HandleFunc("POST /v1/admin/combos", s.auth(s.requireMaster(s.handleAdminCreateCombo)))
	mux.HandleFunc("PATCH /v1/admin/combos/{name}", s.auth(s.requireMaster(s.handleAdminUpdateCombo)))
	mux.HandleFunc("DELETE /v1/admin/combos/{name}", s.auth(s.requireMaster(s.handleAdminDeleteCombo)))
	mux.HandleFunc("GET /v1/admin/audit", s.auth(s.requireMaster(s.handleAdminAudit)))
	mux.HandleFunc("DELETE /v1/admin/providers/{name}", s.auth(s.requireMaster(s.handleAdminDeleteProvider)))
	mux.HandleFunc("POST /v1/admin/providers/{name}/accounts", s.auth(s.requireMaster(s.handleAdminAddProviderAccount)))
	mux.HandleFunc("DELETE /v1/admin/providers/{name}/accounts", s.auth(s.requireMaster(s.handleAdminDeleteProviderAccount)))
	mux.HandleFunc("POST /v1/admin/providers/{name}/login", s.auth(s.requireMaster(s.handleAdminProviderLoginStart)))
	mux.HandleFunc("GET /v1/admin/providers/{name}/login/{attempt_id}", s.auth(s.requireMaster(s.handleAdminProviderLoginStatus)))
	mux.HandleFunc("DELETE /v1/admin/providers/{name}/login/{attempt_id}", s.auth(s.requireMaster(s.handleAdminProviderLoginCancel)))
	mux.HandleFunc("POST /v1/admin/providers/{name}/login/{attempt_id}/code", s.auth(s.requireMaster(s.handleAdminProviderLoginCode)))
	mux.HandleFunc("PATCH /v1/admin/providers/{name}", s.auth(s.requireMaster(s.handleAdminSetProviderDisabled)))
	mux.HandleFunc("GET /v1/admin/models", s.auth(s.requireMaster(s.handleAdminModels)))
	mux.HandleFunc("POST /v1/admin/models", s.auth(s.requireMaster(s.handleAdminModelAction)))
	// The admin SPA lives only under /admin/ (its router uses basepath
	// /admin). The bare root redirects there so the panel has one
	// canonical URL; the API calls the panel makes still require the
	// master key. The SPA itself is served without auth, like /healthz.
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/admin/", http.StatusFound)
	})
	mux.HandleFunc("GET /admin", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/admin/", http.StatusFound)
	})
	// The admin SPA lives only under /admin/ (its router uses basepath
	// /admin). It is embedded in the binary; -webui-dir overrides it.
	mux.Handle("GET /admin/", webui.Handler(s.webuiDir))
	// Browsers request /favicon.ico at the origin root implicitly, and
	// the root manifest resolves its icon srcs against the root, so the
	// SPA's icons are also served there (and only those).
	mux.Handle("GET /{icon}", webui.IconHandler(s.webuiDir))
	mux.HandleFunc("POST /v1/chat/completions", s.auth(s.limits(s.logged("chat", s.wire.HandleChat))))
	mux.HandleFunc("POST /v1/messages", s.auth(s.limits(s.logged("messages", s.wire.HandleAnthropicMessages))))
	mux.HandleFunc("POST /v1/responses", s.auth(s.limits(s.logged("responses", s.wire.HandleResponses))))
	if s.keys != nil {
		mux.HandleFunc("GET /v1/keys", s.auth(s.requireKeysAdmin(s.handleListKeys)))
		mux.HandleFunc("POST /v1/keys", s.auth(s.requireKeysAdmin(s.handleCreateKey)))
		mux.HandleFunc("GET /v1/keys/{id}", s.auth(s.requireKeysAdmin(s.handleGetKey)))
		mux.HandleFunc("PATCH /v1/keys/{id}", s.auth(s.requireKeysAdmin(s.handlePatchKey)))
		mux.HandleFunc("DELETE /v1/keys/{id}", s.auth(s.requireKeysAdmin(s.handleDeleteKey)))
	}
	return mux
}

// auth validates the bearer token. The master key stays valid on every route;
// an admin session token (minted by password login) is accepted when an admin
// password is set, and a tenant key is attached to the request context so
// operator routes can reject it and usage attribution can name the customer.
func (s *Server) auth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.apiKey != "" || s.adminLoginRequired() {
			token, ok := bearerToken(r)
			if !ok {
				writeError(w, &apiError{http.StatusUnauthorized, "invalid or missing API key", "invalid_request_error", "invalid_api_key"})
				return
			}
			adminSession := s.sessions.valid(token)
			if s.apiKey != "" && subtle.ConstantTimeCompare([]byte(token), []byte(s.apiKey)) == 1 {
				adminSession = false // the master key is not a password session
			} else if !adminSession && s.apiKey == "" {
				// No master key: only a password session can authorize.
				writeError(w, &apiError{http.StatusUnauthorized, "invalid or missing API key", "invalid_request_error", "invalid_api_key"})
				return
			} else if !adminSession {
				if s.keys == nil {
					writeError(w, &apiError{http.StatusUnauthorized, "invalid or missing API key", "invalid_request_error", "invalid_api_key"})
					return
				}
				key, err := s.keys.Lookup(token)
				if err != nil {
					slog.Error("api key lookup failed", "err", err)
					writeError(w, &apiError{http.StatusInternalServerError, "api key lookup failed", "server_error", "key_store_error"})
					return
				}
				if key == nil {
					writeError(w, &apiError{http.StatusUnauthorized, "invalid or missing API key", "invalid_request_error", "invalid_api_key"})
					return
				}
				r = r.WithContext(withTenantKey(r.Context(), key))
			}
			if adminSession {
				r = r.WithContext(withAdminSession(r.Context()))
			}
		}
		start := time.Now()
		next(w, r)
		slog.Info("request", "method", r.Method, "path", redactedLogPath(r.URL.Path), "dur", time.Since(start).Round(time.Millisecond))
	}
}

func bearerToken(r *http.Request) (string, bool) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || token == "" {
		return "", false
	}
	return token, true
}

// requireMaster keeps operator routes (usage, logs, quotas) on the master key
// or a password-minted admin session. With no master key configured and no
// admin password set the server stays open, as before.
func (s *Server) requireMaster(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if tenantKeyFromContext(r.Context()) != nil {
			writeError(w, &apiError{http.StatusForbidden, "admin API key required", "invalid_request_error", "admin_key_required"})
			return
		}
		next(w, r)
	}
}

// requireKeysAdmin gates key management: it needs an admin credential (the
// master key or a password-minted admin session) so an open server can never
// mint keys that would activate later.
func (s *Server) requireKeysAdmin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !adminSessionFromContext(r.Context()) && !s.keysManagementOpen() {
			writeError(w, &apiError{http.StatusForbidden, "API key management requires -api-key", "invalid_request_error", "key_management_disabled"})
			return
		}
		if tenantKeyFromContext(r.Context()) != nil {
			writeError(w, &apiError{http.StatusForbidden, "admin API key required", "invalid_request_error", "admin_key_required"})
			return
		}
		next(w, r)
	}
}

// keysManagementOpen reports whether /v1/keys may run. A master key always
// qualifies. Without one it needs the explicit require_keys=false setting, and
// even then only on a loopback listener: an open server reachable from the
// network must never mint tenant keys.
func (s *Server) keysManagementOpen() bool {
	if s.apiKey != "" {
		return true
	}
	return !s.requireKeysEnabled() && IsLoopbackAddr(s.listenAddr)
}

// requireKeysEnabled reads the require_keys flag under its lock.
func (s *Server) requireKeysEnabled() bool {
	s.requireKeysMu.RLock()
	defer s.requireKeysMu.RUnlock()
	return s.requireKeys
}

// setRequireKeys swaps the flag at runtime (admin settings endpoint).
func (s *Server) setRequireKeys(required bool) {
	s.requireKeysMu.Lock()
	defer s.requireKeysMu.Unlock()
	s.requireKeys = required
}

// IsLoopbackAddr reports whether a listen address binds only to the local
// machine. An empty address is treated as loopback because that is the default
// the flag documents. A missing host (":20128") is NOT loopback: net.Listen
// binds every interface for it, so only an explicit loopback host qualifies.
func IsLoopbackAddr(addr string) bool {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return true
	}
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		// Bare host (no port): use it as-is.
		host = addr
	}
	if host == "" {
		return false
	}
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// limits rejects inference requests from tenant keys that exhausted their
// monthly USD budget or token cap. Master keys and unlimited keys pass.
//
// The spend lookup is deliberately detached from the request context: a client
// that disconnects mid-check must not turn a cancelled query into a free pass.
// If the lookup still fails, limited tenants get 503 rather than a silent
// fail-open, because these caps are a billing control.
func (s *Server) limits(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		key := tenantKeyFromContext(r.Context())
		if key == nil || s.usage == nil || (key.BudgetUSD <= 0 && key.LimitToken <= 0) {
			next(w, r)
			return
		}
		spent, tokens, err := s.usage.SpendSince(context.WithoutCancel(r.Context()), tenantUser(key.Name), monthStart(time.Now()))
		if err != nil {
			slog.Error("limit check failed, rejecting request", "key", key.Name, "err", err)
			writeError(w, &apiError{
				http.StatusServiceUnavailable,
				"cannot verify usage for this API key right now, retry shortly",
				"server_error",
				"limit_check_failed",
			})
			return
		}
		switch {
		case key.BudgetUSD > 0 && spent >= key.BudgetUSD:
			writeError(w, &apiError{
				http.StatusTooManyRequests,
				fmt.Sprintf("monthly budget of $%.2f exhausted for this API key", key.BudgetUSD),
				"insufficient_quota",
				"insufficient_quota",
			})
			return
		case key.LimitToken > 0 && tokens >= key.LimitToken:
			writeError(w, &apiError{
				http.StatusTooManyRequests,
				fmt.Sprintf("monthly token limit of %d exhausted for this API key", key.LimitToken),
				"insufficient_quota",
				"insufficient_quota",
			})
			return
		}
		next(w, r)
	}
}

// redactedLogPath keeps single-use login attempt IDs out of the request
// log: the ID is a bearer-like handle for a pending sign-in, so the log
// records the route shape, never the value.
func redactedLogPath(path string) string {
	parts := strings.Split(path, "/")
	// /v1/admin/providers/{name}/login/{attempt_id}[/code]
	if (len(parts) == 7 || (len(parts) == 8 && parts[7] == "code")) &&
		parts[1] == "v1" && parts[2] == "admin" &&
		parts[3] == "providers" && parts[5] == "login" && parts[6] != "" {
		parts[6] = "{attempt_id}"
		return strings.Join(parts, "/")
	}
	return path
}
