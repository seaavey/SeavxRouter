package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
	"seavxrouter/internal/completions"
	"seavxrouter/internal/multi"
	"seavxrouter/internal/providers/upstream"
	"seavxrouter/internal/version"
)

// Version is the server version reported by GET /v1/admin/status. It defaults
// to the build's version package (VERSION file, or -ldflags in release CI), and
// can still be overridden directly with
// -ldflags "-X seavxrouter/internal/httpapi.Version=vX.Y.Z".
var Version = version.Version

// Commit is the build's git commit, empty when not provided by -ldflags.
var Commit = version.Commit

// comboNameRE mirrors the combo-name rule in main.go (normalizeComboName):
// lowercase, starts with a letter, a-z 0-9 _ - only, max 32 chars.
var comboNameRE = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,31}$`)

// comboStore is the combo table the admin handlers read and write: the
// legacy combos.jsonc file, or seavx.db in unified mode (StateStore).
type comboStore interface {
	Names() []string
	Get(name string) ([]string, bool)
	Path() string
	Entries() (map[string][]string, error)
	Save(entries map[string][]string) error
}

// fileComboStore adapts the legacy combos.jsonc table to comboStore.
type fileComboStore struct{ combos *multi.Combos }

func (f fileComboStore) Names() []string                  { return f.combos.Names() }
func (f fileComboStore) Get(name string) ([]string, bool) { return f.combos.Get(name) }
func (f fileComboStore) Path() string                     { return f.combos.Path() }
func (f fileComboStore) Entries() (map[string][]string, error) {
	return multi.LoadCombosFile(f.combos.Path())
}
func (f fileComboStore) Save(entries map[string][]string) error {
	if err := multi.SaveCombosFile(f.combos.Path(), entries); err != nil {
		return err
	}
	// The mtime check alone can miss a save in the same mtime tick.
	f.combos.Reload()
	return nil
}

// providerLister exposes the configured provider backends
// (multi.MultiBackend.Providers).
type providerLister interface {
	Providers() []multi.ProviderEntry
}

// comboStatsReporter exposes per-member combo outcome counters.
type comboStatsReporter interface {
	ComboStats() []multi.ComboMemberStats
}

// customModelAdder is the subset of multi.MultiBackend the admin model
// handler needs to register and unregister operator-defined custom models.
type customModelAdder interface {
	AddCustomModel(id string) (bool, error)
	RemoveCustomModel(id string) (bool, error)
	CustomModelIDs() []string
}

// providerDisabler is the subset of multi.MultiBackend the provider
// toggle handler needs to disable/enable configured providers.
type providerDisabler interface {
	SetProviderDisabled(name, providerType string, disabled bool) error
	IsProviderDisabled(name string) bool
	ForgetDisabledProvider(name string) error
}

// WithListenAddr records the listen address reported by GET /v1/admin/status.
func WithListenAddr(addr string) ServerOption {
	return func(s *Server) { s.listenAddr = addr }
}

// WithCombos installs the legacy file combo table backing the
// /v1/admin/combos endpoints. Unified mode uses WithStateStore instead.
// Without either those endpoints answer 503.
func WithCombos(c multi.ComboStore) ServerOption {
	return func(s *Server) {
		if file, ok := c.(*multi.Combos); ok {
			s.combos = fileComboStore{file}
		} else if store, ok := c.(comboStore); ok {
			s.combos = store
		}
	}
}

func (s *Server) handleAdminStatus(w http.ResponseWriter, r *http.Request) {
	quota := []auth.ProviderQuota{}
	if qr, ok := s.backend.(quotaReporter); ok {
		quota = qr.Quota()
	}
	providers := len(quota)
	if pl, ok := s.backend.(providerLister); ok {
		providers = len(pl.Providers())
	}
	accounts := 0
	for _, q := range quota {
		accounts += len(q.Accounts)
	}
	models, modelsErr := s.adminModelCount(r.Context())
	combos := 0
	if s.combos != nil {
		combos = len(s.combos.Names())
	}
	// Unified mode keeps provider credentials in seavx.db, so the reported
	// credential location is the database, not auth.jsonc.
	authFile := s.authFile
	if s.unifiedDB {
		authFile = ""
	} else if authFile == "" && s.authStore != nil {
		authFile = s.authStore.Path
	}
	combosPath := ""
	if s.combos != nil {
		combosPath = s.combos.Path()
	}
	hiddenPath := ""
	if s.hidden != nil {
		hiddenPath = s.hidden.Path()
	}
	pricingSource := ""
	if p := s.pricing.Load(); p != nil {
		pricingSource = p.Source()
	}
	// Unified mode reports the single seavx.db; legacy mode keeps the
	// usage/keys split and the request-log body retention.
	storage := map[string]any{
		"usage_db_path":  s.usageDBPath,
		"usage_db_bytes": fileSizeOrZero(s.usageDBPath),
		"keys_db_path":   s.keysDBPath,
		"keys_db_bytes":  fileSizeOrZero(s.keysDBPath),
		"log_retention":  logRetention,
	}
	if s.unifiedDB {
		storage = map[string]any{
			"seavx_db_path":  s.dbPath,
			"seavx_db_bytes": DBSize(s.dbPath),
			// Request IP and user agent are redacted after this window
			// (see UsageStore.redactOldRequests); rows are kept forever.
			"metadata_retention_days": 30,
		}
	}
	resp := map[string]any{
		"object":         "admin_status",
		"version":        Version,
		"commit":         Commit,
		"uptime_seconds": int64(time.Since(s.startedAt).Seconds()),
		"listen_addr":    s.listenAddr,
		"usage_db":       s.usage != nil,
		"keys_db":        s.keys != nil,
		"auth_enabled":   s.apiKey != "",
		// Whether the panel logs in with a password (argon2id hash in
		// seavx.db) instead of the master API key.
		"admin_password_set": s.adminLoginRequired(),
		// Whether /v1/keys still demands a master key. When false the keys
		// page can manage tenant keys without one (loopback listeners only).
		"require_keys": s.requireKeysEnabled(),
		// Whether /v1/keys is usable right now: a password session counts as
		// an admin credential, exactly like the master key.
		"key_management_open": s.keysManagementOpen() || adminSessionFromContext(r.Context()),
		"providers":           providers,
		"accounts":            accounts,
		"models":              models,
		"combos":              combos,
		"config": map[string]any{
			"listen_addr":       s.listenAddr,
			"default_model":     s.defaultModel,
			"auth_file":         authFile,
			"credentials_in_db": s.unifiedDB,
			// Combos, hidden/custom models and pricing overrides live
			// in seavx.db too; the *_file fields then report only the
			// legacy import sources (empty once migrated).
			"state_in_db":        s.stateStore != nil,
			"combos_file":        combosPath,
			"hidden_models_file": hiddenPath,
			"pricing_file":       s.pricingFile,
			"pricing_source":     pricingSource,
		},
		"storage": storage,
	}
	if modelsErr != "" {
		resp["models_error"] = modelsErr
	}
	writeJSON(w, resp)
}

// adminModelCount returns the visible model count (hidden models excluded by
// the backend wrapper). A catalog failure reports 0 with the error.
func (s *Server) adminModelCount(ctx context.Context) (int, string) {
	models, err := s.backend.Models(ctx)
	if err != nil {
		return 0, err.Error()
	}
	return len(models), ""
}

// builtinProviders lists every provider the backend ships with and how it
// signs in. They are always listed in the admin panel, even on a fresh
// router with no accounts yet, so the operator can see what can be
// connected. Custom providers only appear once the operator adds one.
var builtinProviders = []struct {
	name     string
	authType string
}{
	{"antigravity", "oauth"},
	{"codex", "oauth"},
	{"codebuddy", "oauth"},
	{"workbuddy", "oauth"},
	{"claude", "oauth"},
	{"qoder", "oauth"},
	{"kiro", "oauth"},
	{"verboo", "oauth"},
	{"nvidia", "api_key"},
	{"ccode", "api_key"},
	{"groq", "api_key"},
	{"cloudflare", "api_key"},
	{"opencode", "api_key"},
}

type adminProvider struct {
	Name         string              `json:"name"`
	Type         string              `json:"type"`
	AuthType     string              `json:"auth_type,omitempty"`
	Accounts     []auth.AccountQuota `json:"accounts"`
	DefaultModel string              `json:"default_model,omitempty"`
	Models       int                 `json:"models"`
	ModelsError  string              `json:"models_error,omitempty"`
	BaseURL      string              `json:"base_url,omitempty"`
	// Disabled is always present: a disabled entry reports models 0 and
	// no models_error (its catalog is not fetched) while accounts and
	// default_model keep reporting its health.
	Disabled bool `json:"disabled"`
	// LoginSupported tells the panel this provider is wired into the
	// panel OAuth login framework, so it may offer "Sign in" — also at
	// zero accounts. Providers without it refuse login starts.
	LoginSupported bool `json:"login_supported"`
	// AddAccountSupported tells the panel the provider accepts a new
	// account from here: OAuth sign-in when LoginSupported, or an API-key
	// form for built-in upstream vendors and custom providers.
	AddAccountSupported bool `json:"add_account_supported"`
}

func (s *Server) handleAdminProviders(w http.ResponseWriter, r *http.Request) {
	quota := []auth.ProviderQuota{}
	if qr, ok := s.backend.(quotaReporter); ok {
		quota = qr.Quota()
	}
	byQuota := make(map[string]auth.ProviderQuota, len(quota))
	for _, q := range quota {
		byQuota[q.Provider] = q
	}

	entries := []multi.ProviderEntry{}
	if pl, ok := s.backend.(providerLister); ok {
		entries = pl.Providers()
	} else {
		// Backends without provider enumeration still report what Quota()
		// knows; model counts are unavailable for them.
		for _, q := range quota {
			entries = append(entries, multi.ProviderEntry{Name: q.Provider})
		}
	}

	// Fetch each provider catalog in parallel, like MultiBackend does: one
	// slow upstream must not serialize the whole response.
	ctx, cancel := context.WithTimeout(r.Context(), backend.DefaultFetchTimeout)
	defer cancel()
	out := make([]adminProvider, len(entries))
	var wg sync.WaitGroup
	for i, e := range entries {
		wg.Add(1)
		go func(i int, e multi.ProviderEntry) {
			defer wg.Done()
			p := adminProvider{Name: e.Name, Accounts: []auth.AccountQuota{}, Disabled: e.Disabled}
			if e.Custom {
				p.Type = "custom"
			} else {
				p.Type = "builtin"
			}
			if q, ok := byQuota[e.Name]; ok {
				p.Accounts = q.Accounts
				p.DefaultModel = q.DefaultModel
			}
			if e.Backend != nil {
				if p.DefaultModel == "" {
					p.DefaultModel = e.Backend.Default()
				}
				if eng, ok := e.Backend.(*upstream.Engine); ok {
					p.BaseURL = eng.BaseURL
				}
				// A disabled or account-less provider's catalog is not
				// fetched: it reports models 0 with no error.
				if !e.Disabled && !e.Unconfigured {
					models, err := e.Backend.Models(ctx)
					if err != nil {
						p.ModelsError = err.Error()
					} else {
						for _, m := range models {
							if s.hidden == nil || !s.hidden.Hidden(m.ID) {
								p.Models++
							}
						}
					}
				}
			}
			out[i] = p
		}(i, e)
	}
	wg.Wait()

	// A fresh router has no engines yet (main only builds one per provider
	// with accounts), so without this the panel would show nothing at all.
	// List every OAuth built-in that is not configured yet as an empty
	// entry waiting for its first login.
	seen := make(map[string]bool, len(out))
	for i := range out {
		seen[out[i].Name] = true
		out[i].LoginSupported = s.login.supported(out[i].Name)
		out[i].AddAccountSupported = s.addAccountSupported(out[i].Name, out[i].Type)
		for _, b := range builtinProviders {
			if out[i].Name == b.name {
				out[i].AuthType = b.authType
			}
		}
	}
	for _, b := range builtinProviders {
		if !seen[b.name] {
			seen[b.name] = true
			out = append(out, adminProvider{
				Name:                b.name,
				Type:                "builtin",
				AuthType:            b.authType,
				Accounts:            []auth.AccountQuota{},
				LoginSupported:      s.login.supported(b.name),
				AddAccountSupported: s.addAccountSupported(b.name, "builtin"),
			})
		}
	}
	// A login-registered provider with no engine and no builtin entry
	// yet still belongs in the listing: sign-in is how its first
	// account arrives, so the panel needs the card to offer it.
	for _, name := range s.login.registeredNames() {
		if !seen[name] {
			out = append(out, adminProvider{
				Name:                name,
				Type:                "builtin",
				AuthType:            "oauth",
				Accounts:            []auth.AccountQuota{},
				LoginSupported:      true,
				AddAccountSupported: true,
			})
		}
	}

	writeJSON(w, map[string]any{
		"object": "admin_providers",
		"data":   out,
	})
}

// addAccountSupported reports whether the panel can add an account for name:
// OAuth sign-in when the login framework has it, or an API-key form for the
// built-in upstream vendors and custom providers.
func (s *Server) addAccountSupported(name, providerType string) bool {
	name = multi.CanonicalProviderName(name)
	if s.login.supported(name) {
		return true
	}
	if _, ok := upstream.Providers[name]; ok {
		return true
	}
	return providerType == "custom"
}

type adminCombo struct {
	Name   string                   `json:"name"`
	ID     string                   `json:"id"`
	Models []string                 `json:"models"`
	Stats  []multi.ComboMemberStats `json:"stats,omitempty"`
}

func comboID(name string) string { return multi.ComboPrefix + name }

func (s *Server) handleAdminCombos(w http.ResponseWriter, r *http.Request) {
	entries, status, errMsg := s.loadCombos()
	if status != 0 {
		writeError(w, &apiError{status, errMsg, "server_error", "combos_unavailable"})
		return
	}
	statsByCombo := map[string][]multi.ComboMemberStats{}
	if reporter, ok := s.backend.(comboStatsReporter); ok {
		for _, st := range reporter.ComboStats() {
			statsByCombo[st.Combo] = append(statsByCombo[st.Combo], st)
		}
	}
	data := make([]adminCombo, 0, len(entries))
	for _, name := range s.combos.Names() {
		data = append(data, adminCombo{Name: name, ID: comboID(name), Models: entries[name], Stats: statsByCombo[name]})
	}
	writeJSON(w, map[string]any{
		"object": "admin_combos",
		"data":   data,
	})
}

// saveCombos persists the combo table (file in legacy mode, seavx.db in
// unified mode) and makes it visible to routing immediately. Callers hold
// adminMu.
func (s *Server) saveCombos(entries map[string][]string) *apiError {
	if err := s.combos.Save(entries); err != nil {
		return &apiError{http.StatusInternalServerError, fmt.Sprintf("cannot save combos: %v", err), "server_error", "combos_save_failed"}
	}
	return nil
}

// loadCombos reads the combo table. It returns a non-zero status when
// combos are not configured or the store cannot be read.
func (s *Server) loadCombos() (map[string][]string, int, string) {
	if s.combos == nil {
		return nil, http.StatusServiceUnavailable, "combos are not configured on this server"
	}
	entries, err := s.combos.Entries()
	if err != nil {
		return nil, http.StatusInternalServerError, fmt.Sprintf("cannot read combos: %v", err)
	}
	return entries, 0, ""
}

func (s *Server) handleAdminCreateCombo(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name   string   `json:"name"`
		Models []string `json:"models"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	// Validation mirrors the `combo add` CLI (main.go runComboCmd).
	name, apiErr := normalizeComboName(req.Name)
	if apiErr != nil {
		writeError(w, apiErr)
		return
	}
	members, apiErr := comboMembers(req.Models)
	if apiErr != nil {
		writeError(w, apiErr)
		return
	}
	// Serialize the whole load-modify-save-reload cycle: two concurrent
	// creates would otherwise both read the same file content and the
	// second save would silently drop the first combo.
	s.adminMu.Lock()
	defer s.adminMu.Unlock()
	entries, status, errMsg := s.loadCombos()
	if status != 0 {
		writeError(w, &apiError{status, errMsg, "server_error", "combos_unavailable"})
		return
	}
	_, existed := entries[name]
	entries[name] = members
	if apiErr := s.saveCombos(entries); apiErr != nil {
		writeError(w, apiErr)
		return
	}
	s.audit("combo.create", name, strings.Join(members, ","))
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if existed {
		w.WriteHeader(http.StatusOK)
	} else {
		w.WriteHeader(http.StatusCreated)
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"object": "admin_combo",
		"name":   name,
		"id":     comboID(name),
		"models": members,
	})
}

// normalizeComboName lowercases and validates a combo name. The rule mirrors
// main.go (normalizeComboName) and comboNameRE.
func normalizeComboName(raw string) (string, *apiError) {
	name := strings.ToLower(strings.TrimSpace(raw))
	if !comboNameRE.MatchString(name) {
		return "", &apiError{http.StatusBadRequest, "combo name must start with a letter and use only a-z, 0-9, _ or - (max 32 chars)", "invalid_request_error", "invalid_combo_name"}
	}
	return name, nil
}

// comboMembers trims and validates a combo member list (shared by create and
// update).
func comboMembers(models []string) ([]string, *apiError) {
	members := make([]string, 0, len(models))
	for _, m := range models {
		if m = strings.TrimSpace(m); m != "" {
			members = append(members, m)
		}
	}
	if len(members) == 0 {
		return nil, &apiError{http.StatusBadRequest, "at least one model is required", "invalid_request_error", "invalid_combo_models"}
	}
	for _, m := range members {
		if strings.HasPrefix(m, multi.ComboPrefix) {
			return nil, &apiError{http.StatusBadRequest, fmt.Sprintf("combo members must name real models, not other combos: %s", m), "invalid_request_error", "invalid_combo_models"}
		}
	}
	return members, nil
}

// handleAdminUpdateCombo renames and/or replaces the member list of an existing
// combo. It backs PATCH /v1/admin/combos/{name}; omitted fields are kept as-is.
func (s *Server) handleAdminUpdateCombo(w http.ResponseWriter, r *http.Request) {
	oldName, apiErr := normalizeComboName(r.PathValue("name"))
	if apiErr != nil {
		writeError(w, apiErr)
		return
	}
	var req struct {
		Name   *string   `json:"name"`
		Models *[]string `json:"models"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	if req.Name == nil && req.Models == nil {
		writeError(w, &apiError{http.StatusBadRequest, "nothing to update: provide name or models", "invalid_request_error", "invalid_request"})
		return
	}
	name := oldName
	if req.Name != nil {
		if name, apiErr = normalizeComboName(*req.Name); apiErr != nil {
			writeError(w, apiErr)
			return
		}
	}
	var members []string
	if req.Models != nil {
		if members, apiErr = comboMembers(*req.Models); apiErr != nil {
			writeError(w, apiErr)
			return
		}
	}
	// See handleAdminCreateCombo: the load-modify-save-reload cycle must
	// be serialized, or two concurrent updates can both read the same file
	// content and the second save silently drops the first.
	s.adminMu.Lock()
	defer s.adminMu.Unlock()
	entries, status, errMsg := s.loadCombos()
	if status != 0 {
		writeError(w, &apiError{status, errMsg, "server_error", "combos_unavailable"})
		return
	}
	current, ok := entries[oldName]
	if !ok {
		writeError(w, &apiError{http.StatusNotFound, fmt.Sprintf("no combo %q", oldName), "invalid_request_error", "combo_not_found"})
		return
	}
	if name != oldName {
		if _, exists := entries[name]; exists {
			writeError(w, &apiError{http.StatusConflict, fmt.Sprintf("combo %q already exists", name), "invalid_request_error", "combo_exists"})
			return
		}
	}
	if members == nil {
		members = current
	}
	delete(entries, oldName)
	entries[name] = members
	if apiErr := s.saveCombos(entries); apiErr != nil {
		writeError(w, apiErr)
		return
	}
	s.audit("combo.update", name, strings.Join(members, ","))
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"object": "admin_combo",
		"name":   name,
		"id":     comboID(name),
		"models": members,
	})
}

func (s *Server) handleAdminDeleteCombo(w http.ResponseWriter, r *http.Request) {
	name := strings.ToLower(strings.TrimSpace(r.PathValue("name")))
	if !comboNameRE.MatchString(name) {
		writeError(w, &apiError{http.StatusBadRequest, "combo name must start with a letter and use only a-z, 0-9, _ or - (max 32 chars)", "invalid_request_error", "invalid_combo_name"})
		return
	}
	// See handleAdminCreateCombo: the load-modify-save-reload cycle must
	// be serialized, or a delete racing a create can lose the create.
	s.adminMu.Lock()
	defer s.adminMu.Unlock()
	entries, status, errMsg := s.loadCombos()
	if status != 0 {
		writeError(w, &apiError{status, errMsg, "server_error", "combos_unavailable"})
		return
	}
	if _, ok := entries[name]; !ok {
		writeError(w, &apiError{http.StatusNotFound, fmt.Sprintf("no combo %q", name), "invalid_request_error", "combo_not_found"})
		return
	}
	delete(entries, name)
	if apiErr := s.saveCombos(entries); apiErr != nil {
		writeError(w, apiErr)
		return
	}
	s.audit("combo.delete", name, "")
	w.WriteHeader(http.StatusNoContent)
}

// adminModel is one catalog entry with its hidden status.
type adminModel struct {
	ID     string `json:"id"`
	Name   string `json:"name,omitempty"`
	Hidden bool   `json:"hidden"`
	// Custom marks IDs from the custom-model registry rather than upstream
	// discovery.
	Custom bool `json:"custom,omitempty"`
	// OwnedBy attributes the model to its provider. It is the only signal
	// for bare IDs (antigravity/codex serve unprefixed models), so hidden
	// entries that exist only in the blocklist need it to stay attributable
	// to their provider in the admin UI.
	OwnedBy string `json:"owned_by,omitempty"`
}

// adminOwnedBy reports which provider serves a model ID for the admin
// catalog: the backend's own attribution first, then the ID prefix, then
// the antigravity fallback for bare IDs no backend claims.
func (s *Server) adminOwnedBy(ctx context.Context, id string) string {
	if pn, ok := s.backend.(completions.ProviderNamer); ok {
		if name := pn.Provider(ctx, id); name != "" {
			return name
		}
	}
	if name, _, ok := strings.Cut(id, "/"); ok && name != "" {
		return name
	}
	return "antigravity"
}

// handleAdminModels lists the model catalog with hidden status, plus the raw
// blocklist entries (which may include "prefix/" wildcards that are not
// models themselves).
func (s *Server) handleAdminModels(w http.ResponseWriter, r *http.Request) {
	if s.hidden == nil {
		writeError(w, &apiError{http.StatusServiceUnavailable, "hidden models are not configured on this server", "server_error", "hidden_models_unavailable"})
		return
	}
	data, hidden, modelsErr := s.adminModelList(r.Context())
	resp := map[string]any{
		"object": "admin_models",
		"data":   data,
		"hidden": hidden,
	}
	if modelsErr != "" {
		resp["models_error"] = modelsErr
	}
	writeJSON(w, resp)
}

// adminModelList returns the visible catalog (each entry flagged hidden,
// which is always false there because the backend wrapper filters hidden
// models) plus blocklist entries that are absent from the catalog, so a
// hidden model stays visible to the operator with hidden=true. Prefix
// entries ("nvidia/") are not models and appear only in the raw list.
func (s *Server) adminModelList(ctx context.Context) ([]adminModel, []string, string) {
	ids := s.hidden.IDs()
	if ids == nil {
		ids = []string{}
	}
	sort.Strings(ids)
	customSet := map[string]bool{}
	if adder, ok := s.backend.(customModelAdder); ok {
		for _, id := range adder.CustomModelIDs() {
			customSet[id] = true
		}
	}
	data := []adminModel{}
	seen := make(map[string]bool, len(ids))
	models, err := s.backend.Models(ctx)
	modelsErr := ""
	if err != nil {
		modelsErr = err.Error()
	} else {
		for _, m := range models {
			seen[m.ID] = true
			data = append(data, adminModel{ID: m.ID, Name: m.Name, Hidden: s.hidden.Hidden(m.ID), Custom: customSet[m.ID], OwnedBy: s.adminOwnedBy(ctx, m.ID)})
		}
	}
	// Models belonging to a disabled provider stay out of the operator
	// catalog too; they reappear when the provider is re-enabled. Bare
	// IDs without a provider segment cannot be attributed, so they are
	// left alone here.
	disabledModel := func(id string) bool {
		segment, _, ok := strings.Cut(id, "/")
		if !ok {
			return false
		}
		d, ok := s.backend.(providerDisabler)
		return ok && d.IsProviderDisabled(segment)
	}
	blocklisted := make(map[string]bool, len(ids))
	for _, id := range ids {
		blocklisted[id] = true
		if strings.HasSuffix(id, "/") || seen[id] || disabledModel(id) {
			continue
		}
		data = append(data, adminModel{ID: id, Hidden: true, Custom: customSet[id], OwnedBy: s.adminOwnedBy(ctx, id)})
	}
	// Registered custom models whose provider failed to load (or that are
	// otherwise absent above) still belong in the operator list.
	for id := range customSet {
		if !seen[id] && !blocklisted[id] && !disabledModel(id) {
			data = append(data, adminModel{ID: id, Custom: true, OwnedBy: s.adminOwnedBy(ctx, id)})
		}
	}
	sort.Slice(data, func(i, j int) bool { return data[i].ID < data[j].ID })
	return data, ids, modelsErr
}

// handleAdminModelAction applies one model action: hide, unhide,
// hide_except, add, remove or list. The action envelope leaves room for
// future actions without new routes.
func (s *Server) handleAdminModelAction(w http.ResponseWriter, r *http.Request) {
	if s.hidden == nil || !s.hidden.Configured() {
		writeError(w, &apiError{http.StatusServiceUnavailable, "hidden models are not configured on this server", "server_error", "hidden_models_unavailable"})
		return
	}
	var req struct {
		Action string `json:"action"`
		ID     string `json:"id"`
		// IDs is the hide_except keep-list. A pointer distinguishes a
		// missing field (rejected) from an explicit empty list (hide
		// every known model).
		IDs *[]string `json:"ids"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	switch action := strings.ToLower(strings.TrimSpace(req.Action)); action {
	case "list":
		data, hidden, modelsErr := s.adminModelList(r.Context())
		resp := map[string]any{
			"object": "admin_models",
			"data":   data,
			"hidden": hidden,
		}
		if modelsErr != "" {
			resp["models_error"] = modelsErr
		}
		writeJSON(w, resp)
	case "hide", "unhide":
		// Serialize the read-modify-write of the blocklist file, as with
		// combos above: concurrent hide/unhide calls could otherwise
		// overwrite each other's entries.
		s.adminMu.Lock()
		defer s.adminMu.Unlock()
		id := strings.TrimSpace(req.ID)
		if id == "" {
			writeError(w, &apiError{http.StatusBadRequest, "model id is required", "invalid_request_error", "invalid_model_id"})
			return
		}
		// Combo IDs are managed on the Combo page and must never be hidden:
		// hiding one would remove it from the public catalog while its
		// members keep working, which reads as a broken combo. Refuse on
		// both hide and unhide so the state can never be written.
		if strings.HasPrefix(id, multi.ComboPrefix) {
			writeError(w, &apiError{http.StatusBadRequest, fmt.Sprintf("model %q is a combo and cannot be hidden or unhidden", id), "invalid_request_error", "combo_not_hideable"})
			return
		}
		ids := s.hidden.IDs()
		if ids == nil {
			ids = []string{}
		}
		present := false
		for _, entry := range ids {
			if entry == id {
				present = true
				break
			}
		}
		switch action {
		case "hide":
			if s.hidden.Hidden(id) {
				// Already hidden, directly or via a "prefix/" entry:
				// idempotent, no file write.
				s.writeAdminModel(w, id)
				return
			}
			ids = append(ids, id)
		case "unhide":
			if !present && !s.hidden.Hidden(id) {
				writeError(w, &apiError{http.StatusNotFound, fmt.Sprintf("model %q is not hidden", id), "invalid_request_error", "hidden_model_not_found"})
				return
			}
			kept := ids[:0]
			for _, entry := range ids {
				if entry != id {
					kept = append(kept, entry)
				}
			}
			ids = kept
		}
		if err := s.saveHiddenModels(ids); err != nil {
			writeError(w, &apiError{http.StatusInternalServerError, fmt.Sprintf("cannot save hidden models: %v", err), "server_error", "hidden_models_save_failed"})
			return
		}
		s.audit("model."+action, id, "")
		s.writeAdminModel(w, id)
	case "hide_except":
		s.handleAdminHideExceptModels(w, r, req.IDs)
	case "add":
		s.handleAdminAddCustomModel(w, r, req.ID)
	case "remove":
		s.handleAdminRemoveCustomModel(w, r, req.ID)
	default:
		writeError(w, &apiError{http.StatusBadRequest, "unknown action (want hide, unhide, hide_except, add, remove or list)", "invalid_request_error", "invalid_action"})
		return
	}
}

// handleAdminHideExceptModels implements the hide_except action: the
// blocklist is replaced by a snapshot of every model in the current admin
// catalog except the keep-list. A keeper is either a full model ID or a
// provider prefix ("respan/") matching the model's attributed owner, so
// bare antigravity/codex IDs can be kept by provider too. The snapshot is
// deliberately not a stored dynamic rule: the resulting blocklist
// shows exactly what is hidden, per-model unhide keeps working, and models
// a provider adds later simply appear until hide_except runs again.
// Disabled providers are absent from the catalog, so their models are not
// in the snapshot and reappear when the provider is re-enabled.
func (s *Server) handleAdminHideExceptModels(w http.ResponseWriter, r *http.Request, rawIDs *[]string) {
	if rawIDs == nil {
		writeError(w, &apiError{http.StatusBadRequest, `"ids" is required for hide_except: provide the keep-list (an empty list hides every known model)`, "invalid_request_error", "invalid_request"})
		return
	}
	// Serialize the catalog snapshot and the blocklist replacement with
	// the other admin model writes.
	s.adminMu.Lock()
	defer s.adminMu.Unlock()
	data, _, modelsErr := s.adminModelList(r.Context())
	if modelsErr != "" {
		// A snapshot taken from a failed catalog fetch would silently
		// unhide everything the fetch missed; refuse instead and write
		// nothing.
		writeError(w, &apiError{http.StatusInternalServerError, fmt.Sprintf("cannot load the model catalog: %s", modelsErr), "server_error", "model_catalog_unavailable"})
		return
	}
	kept, snapshot, unknown, ok := hideExceptPlan(data, *rawIDs)
	if !ok {
		writeError(w, &apiError{http.StatusBadRequest, fmt.Sprintf("unknown model or provider prefix %q", unknown), "invalid_request_error", "invalid_model_id"})
		return
	}
	if err := s.saveHiddenModels(snapshot); err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, fmt.Sprintf("cannot save hidden models: %v", err), "server_error", "hidden_models_save_failed"})
		return
	}
	detail := "(none)"
	if len(kept) > 0 {
		detail = strings.Join(kept, ",")
	}
	s.audit("model.hide_except", "", detail)
	writeJSON(w, map[string]any{
		"object":       "admin_model",
		"action":       "hide_except",
		"hidden_count": len(snapshot),
		"kept":         kept,
	})
}

// hideExceptPlan canonicalizes the hide_except keep-list against the admin
// catalog and computes the replacement blocklist: every catalog ID except
// the kept models. Keepers are trimmed and deduplicated; model IDs keep
// their case, while provider prefixes are lowercased with "cf/" folding to
// "cloudflare/". ok is false (with the offending canonical keeper in
// unknown) when a keeper is blank, an unknown model ID, or a provider
// prefix no catalog model is attributed to.
func hideExceptPlan(catalog []adminModel, rawIDs []string) (kept []string, snapshot []string, unknown string, ok bool) {
	byID := make(map[string]bool, len(catalog))
	owned := make(map[string]bool, len(catalog))
	for _, m := range catalog {
		byID[m.ID] = true
		owned[m.OwnedBy] = true
	}
	keptModels := map[string]bool{}
	seenKeeper := map[string]bool{}
	kept = []string{}
	for _, raw := range rawIDs {
		keeper := strings.TrimSpace(raw)
		if keeper == "" {
			return nil, nil, keeper, false
		}
		if strings.HasSuffix(keeper, "/") {
			name := multi.CanonicalProviderName(strings.TrimSuffix(keeper, "/"))
			canonical := name + "/"
			if seenKeeper[canonical] {
				continue
			}
			if !owned[name] {
				return nil, nil, canonical, false
			}
			seenKeeper[canonical] = true
			kept = append(kept, canonical)
			for _, m := range catalog {
				if m.OwnedBy == name {
					keptModels[m.ID] = true
				}
			}
			continue
		}
		if seenKeeper[keeper] {
			continue
		}
		if !byID[keeper] {
			return nil, nil, keeper, false
		}
		seenKeeper[keeper] = true
		kept = append(kept, keeper)
		keptModels[keeper] = true
	}
	snapshot = []string{}
	for _, m := range catalog {
		// Combos are never hideable, so hide_except must not sneak them into
		// the snapshot either.
		if !keptModels[m.ID] && !strings.HasPrefix(m.ID, multi.ComboPrefix) {
			snapshot = append(snapshot, m.ID)
		}
	}
	return kept, snapshot, "", true
}

// handleAdminAddCustomModel registers one operator-defined model ID that the
// serving provider's upstream catalog does not list. The ID must be a full
// "provider/model" ID for a configured provider; it is persisted in the
// custom-models registry and routed by the multi backend from then on.
func (s *Server) handleAdminAddCustomModel(w http.ResponseWriter, r *http.Request, rawID string) {
	id, err := multi.ValidateCustomModelID(rawID)
	if err != nil {
		writeError(w, &apiError{http.StatusBadRequest, err.Error(), "invalid_request_error", "invalid_model_id"})
		return
	}
	adder, ok := s.backend.(customModelAdder)
	if !ok {
		writeError(w, &apiError{http.StatusServiceUnavailable, "custom models are not configured on this server", "server_error", "custom_models_unavailable"})
		return
	}
	providerName, _, _ := strings.Cut(id, "/")
	if lister, ok := s.backend.(providerLister); ok {
		configured := false
		for _, entry := range lister.Providers() {
			if entry.Name == providerName || (providerName == "cf" && entry.Name == "cloudflare") {
				configured = true
				break
			}
		}
		if !configured {
			writeError(w, &apiError{http.StatusBadRequest, fmt.Sprintf("provider %q is not configured on this server", providerName), "invalid_request_error", "unknown_provider"})
			return
		}
	}
	registered := false
	for _, existing := range adder.CustomModelIDs() {
		if existing == id {
			registered = true
			break
		}
	}
	if !registered {
		// A model discovery already lists needs no registration; refusing
		// here keeps the registry free of duplicates that would silently
		// shadow the discovered entry.
		if data, _, _ := s.adminModelList(r.Context()); data != nil {
			for _, m := range data {
				if m.ID == id {
					writeError(w, &apiError{http.StatusConflict, fmt.Sprintf("model %q already exists in the catalog", id), "invalid_request_error", "model_already_exists"})
					return
				}
			}
		}
		if _, err := adder.AddCustomModel(id); err != nil {
			writeError(w, &apiError{http.StatusInternalServerError, fmt.Sprintf("cannot save custom models: %v", err), "server_error", "custom_models_save_failed"})
			return
		}
	}
	if !registered {
		s.audit("model.add_custom", id, "")
	}
	writeJSON(w, map[string]any{
		"object": "admin_model",
		"id":     id,
		"hidden": s.hidden.Hidden(id),
		"custom": true,
	})
}

// handleAdminRemoveCustomModel unregisters one operator-defined model ID
// from the custom-models registry. Removing a model that was never
// registered is a 404, so a double delete is visible instead of silently
// succeeding. The hidden-models entry (if any) is left alone: the model
// comes back hidden if it is re-added later.
func (s *Server) handleAdminRemoveCustomModel(w http.ResponseWriter, r *http.Request, rawID string) {
	id, err := multi.ValidateCustomModelID(rawID)
	if err != nil {
		writeError(w, &apiError{http.StatusBadRequest, err.Error(), "invalid_request_error", "invalid_model_id"})
		return
	}
	adder, ok := s.backend.(customModelAdder)
	if !ok {
		writeError(w, &apiError{http.StatusServiceUnavailable, "custom models are not configured on this server", "server_error", "custom_models_unavailable"})
		return
	}
	removed, err := adder.RemoveCustomModel(id)
	if err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, fmt.Sprintf("cannot save custom models: %v", err), "server_error", "custom_models_save_failed"})
		return
	}
	if !removed {
		writeError(w, &apiError{http.StatusNotFound, fmt.Sprintf("custom model %q is not registered", id), "invalid_request_error", "custom_model_not_found"})
		return
	}
	s.audit("model.remove_custom", id, "")
	writeJSON(w, map[string]any{
		"object":  "admin_model",
		"id":      id,
		"removed": true,
	})
}

// writeAdminModel reports one model's hidden status after a hide/unhide.
func (s *Server) writeAdminModel(w http.ResponseWriter, id string) {
	writeJSON(w, map[string]any{
		"object": "admin_model",
		"id":     id,
		"hidden": s.hidden.Hidden(id),
	})
}

// saveHiddenModels replaces the blocklist (file in legacy mode, seavx.db
// in unified mode) and makes it apply immediately.
func (s *Server) saveHiddenModels(ids []string) error {
	return s.hidden.SaveHidden(ids)
}

// fileSizeOrZero reports a file's size, or 0 when it cannot be stat'ed.
func fileSizeOrZero(path string) int64 {
	if path == "" {
		return 0
	}
	info, err := os.Stat(path)
	if err != nil {
		return 0
	}
	return info.Size()
}

func (s *Server) handleAdminPricing(w http.ResponseWriter, r *http.Request) {
	p := s.pricing.Load()
	writeJSON(w, map[string]any{
		"object":       "admin_pricing",
		"source":       p.Source(),
		"pricing_file": s.pricingFile,
		"data":         p.Entries(),
	})
}

// handleAdminSetPricing installs one live price override and persists it:
// to seavx.db in unified mode, else to the -pricing file when one is
// configured. With neither it applies only until restart and the response
// says so via "persisted":false.
func (s *Server) handleAdminSetPricing(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Key    string  `json:"key"`
		Input  float64 `json:"input"`
		Output float64 `json:"output"`
		Cached float64 `json:"cached"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	key := normalizePriceKey(req.Key)
	if key == "" {
		writeError(w, &apiError{http.StatusBadRequest, "pricing key is required", "invalid_request_error", "invalid_pricing_key"})
		return
	}
	price := Price{Input: req.Input, Output: req.Output, Cached: req.Cached}
	if price.Input < 0 || price.Output < 0 || price.Cached < 0 {
		writeError(w, &apiError{http.StatusBadRequest, "prices must be non-negative", "invalid_request_error", "invalid_price"})
		return
	}
	persisted := false
	if s.stateStore != nil {
		if err := s.stateStore.SetPricingOverride(key, price); err != nil {
			writeError(w, &apiError{http.StatusInternalServerError, "cannot save pricing override: " + err.Error(), "server_error", "pricing_save_failed"})
			return
		}
		persisted = true
	} else if s.pricingFile != "" {
		if err := persistPricingOverride(s.pricingFile, key, price); err != nil {
			writeError(w, &apiError{http.StatusInternalServerError, "cannot save pricing file: " + err.Error(), "server_error", "pricing_save_failed"})
			return
		}
		persisted = true
	}
	s.pricing.Load().Set(key, price)
	s.audit("pricing.set", key, "")
	writeJSON(w, map[string]any{
		"object":    "admin_price",
		"key":       key,
		"input":     price.Input,
		"output":    price.Output,
		"cached":    price.Cached,
		"persisted": persisted,
	})
}

// persistPricingOverride merges one entry into the pricing JSON file,
// creating it when missing. Only overrides live in the file; catalog and
// default prices stay in memory.
func persistPricingOverride(path, key string, price Price) error {
	entries := map[string]Price{}
	if data, err := os.ReadFile(path); err == nil && len(data) > 0 {
		if err := json.Unmarshal(data, &entries); err != nil {
			return err
		}
	} else if err != nil && !os.IsNotExist(err) {
		return err
	}
	entries[key] = price
	data, err := json.MarshalIndent(entries, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(path, append(data, '\n'), 0o600)
}

// writeFileAtomic replaces path with data via a temp file in the same
// directory, so a concurrent reader never sees a half-written file.
func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".hidden-models-*.txt")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(perm); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}
