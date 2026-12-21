package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
	"seavxrouter/internal/compress"
	"seavxrouter/internal/httpapi"
	"seavxrouter/internal/multi"
	"seavxrouter/internal/providers/antigravity"
	"seavxrouter/internal/providers/claude"
	"seavxrouter/internal/providers/codebuddy"
	"seavxrouter/internal/providers/codex"
	"seavxrouter/internal/providers/kiro"
	"seavxrouter/internal/providers/opencode"
	"seavxrouter/internal/providers/qoder"
	"seavxrouter/internal/providers/upstream"
	"seavxrouter/internal/providers/verboo"
	"seavxrouter/internal/providers/workbuddy"
	"seavxrouter/internal/version"
)

func compressionEnabled(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "off", "none", "false", "0", "no":
		return false
	}
	return true
}

// storeDisabled reports the sentinels that turn a SQLite-backed subsystem off:
// an empty value, "off" or "none", case-insensitively and ignoring space.
func storeDisabled(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "", "off", "none":
		return true
	}
	return false
}

// resolveAPIKey returns the master key from the flag or from a private file.
// The file path keeps the secret out of unit files, argv and process lists:
// a service manager only ever sees -api-key-file, never the key itself.
func resolveAPIKey(flagValue, file string) (string, error) {
	if flagValue != "" && file != "" {
		return "", errors.New("-api-key and -api-key-file are mutually exclusive")
	}
	if file == "" {
		return flagValue, nil
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		return "", fmt.Errorf("reading -api-key-file: %w", err)
	}
	key := strings.TrimSpace(string(raw))
	if key == "" {
		return "", errors.New("-api-key-file is empty")
	}
	return key, nil
}

func main() {
	fs := flag.NewFlagSet("seavxrouter", flag.ExitOnError)
	showVersion := fs.Bool("version", false, "print version and exit")
	listen := fs.String("listen", "127.0.0.1:20128", "listen address")
	authFile := fs.String("auth-file", auth.DefaultPath(), "credentials file")
	combosFile := fs.String("combos", "", "JSONC file with model combos, imported into seavx.db once in unified mode (empty = combos.jsonc next to the credentials file; legacy -db off keeps it file-backed)")
	apiBase := fs.String("api-base", antigravity.DefaultAPIBase, "Antigravity API base URL")
	apiKey := fs.String("api-key", "", "require this bearer token on /v1/* (empty = no auth)")
	apiKeyFile := fs.String("api-key-file", "", "file containing the master bearer key (alternative to -api-key; keeps the secret out of argv)")
	defaultModel := fs.String("default-model", "", "model used when the request omits one")
	dbFlag := fs.String("db", httpapi.DefaultDBPath(), `SQLite state file (empty or "off" = legacy usage.db/keys.db)`)
	usageDB := fs.String("usage-db", httpapi.DefaultUsageDBPath(), `SQLite file for token usage tracking (empty or "off" disables)`)
	keysDB := fs.String("keys-db", httpapi.DefaultKeysDBPath(), `SQLite file for tenant API keys (empty or "off" disables)`)
	webuiDir := fs.String("webui-dir", "", "admin panel static dir overriding the embedded panel (empty = embedded)")
	compressFlag := fs.String("compress", "on", "compress large tool-result output: on|off")
	compressMinBytes := fs.Int("compress-min-bytes", 2000, "minimum tool-result bytes to compress")
	pricingFile := fs.String("pricing", "", "JSON file with model price overrides in USD per 1M tokens, imported into seavx.db once in unified mode (empty = models.dev catalog; legacy -db off keeps it file-backed)")
	fs.Parse(os.Args[1:])
	if fs.NArg() > 0 {
		fmt.Fprintf(os.Stderr, "unknown argument %q: seavxrouter only runs the router; configure it with flags (see -h)\n", fs.Arg(0))
		os.Exit(2)
	}
	if resolved, err := resolveAPIKey(*apiKey, *apiKeyFile); err != nil {
		slog.Error("cannot load master API key", "err", err)
		os.Exit(1)
	} else {
		*apiKey = resolved
	}
	if *showVersion {
		fmt.Println("seavxrouter " + version.String())
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var provider backend.BackendAPI
	unified := !storeDisabled(*dbFlag)
	// In unified mode provider accounts live in seavx.db (providers.accounts):
	// the database is opened and auth.jsonc imported *before* the engines are
	// built. Legacy mode (-db off) keeps auth.jsonc as the store.
	var seavxDB *httpapi.DB
	var providerStore *httpapi.ProviderStore
	var stateStore *httpapi.StateStore
	store := auth.AuthStore{Path: *authFile}
	var auths []*auth.Auth
	var err error
	if unified {
		seavxDB, err = httpapi.OpenSeavxDB(*dbFlag)
		if err != nil {
			slog.Error("cannot open seavx db", "err", err)
			os.Exit(1)
		}
		defer seavxDB.Close()
		providerStore = httpapi.NewProviderStore(seavxDB)
		if err := providerStore.ImportAuthFile(*authFile); err != nil {
			slog.Error("cannot import auth.jsonc into seavx db", "err", err)
			os.Exit(1)
		}
		// Operator state (combos, hidden/custom models, pricing
		// overrides) lives in seavx.db; the legacy side files import
		// once here and are left in place as stale backups.
		stateStore = httpapi.NewStateStore(seavxDB)
		combosImportPath := *combosFile
		if combosImportPath == "" {
			combosImportPath = defaultCombosPath(*authFile)
		}
		// The legacy blocklist lived next to the credentials file, but
		// the server default was ~/.seavx/hidden-models.txt; import
		// whichever exists, credentials directory first.
		hiddenImportPath := filepath.Join(filepath.Dir(*authFile), "hidden-models.txt")
		if _, err := os.Stat(hiddenImportPath); err != nil {
			if home, herr := os.UserHomeDir(); herr == nil {
				hiddenImportPath = filepath.Join(home, ".seavx", "hidden-models.txt")
			}
		}
		stateStore.ImportStateFiles(httpapi.StateImportSources{
			CombosPath:     combosImportPath,
			CombosExplicit: *combosFile != "",
			HiddenPath:     hiddenImportPath,
			CustomPath:     filepath.Join(filepath.Dir(*authFile), "custom-models.txt"),
			PricingPath:    *pricingFile,
		})
		auths, err = providerStore.Accounts()
	} else {
		auths, err = store.Load()
	}
	// A fresh install has no provider accounts yet: the router still boots
	// so the operator can open the panel, set the admin password, and add
	// the first provider from there.
	if errors.Is(err, auth.ErrNoAccounts) || errors.Is(err, os.ErrNotExist) {
		slog.Info("no provider accounts yet; open the admin panel to add the first provider")
		auths, err = nil, nil
	}
	if err != nil {
		slog.Error("cannot load credentials", "err", err)
		os.Exit(1)
	}
	// Provider engines read accounts through this value; unified mode reads
	// the database on each account refresh, legacy mode the JSONC file. Path
	// stays set in unified mode: engines use it for the account cache's
	// stat-based change detection.
	accountStore := store
	if unified {
		accountStore = auth.AuthStore{Path: *dbFlag, DB: seavxDB.Write(), ReadDB: seavxDB.Read()}
	}
	accounts := groupAuths(auths)
	combosPath := *combosFile
	if combosPath == "" {
		combosPath = defaultCombosPath(*authFile)
	}
	router := &multi.MultiBackend{}
	if unified {
		// Unified mode reads and writes seavx.db only: combos, custom
		// models, the provider toggle and the stored-accounts guard all
		// live there, and panel edits apply without a restart. No side
		// file is opened to build these stores.
		router.Combos = stateStore
		router.CustomModels = stateStore.CustomModels()
		router.Disabled = providerStore
		// Deleting a provider drops its accounts; the guard reads that set
		// per request so the provider leaves routing immediately.
		router.StoredAccounts = providerStore
	} else {
		// Legacy mode (-db off) keeps the side files.
		router.Combos = multi.NewCombos(combosPath)
		router.CustomModels = multi.NewCustomModels(filepath.Join(filepath.Dir(*authFile), "custom-models.txt"))
		router.Disabled = multi.NewFileDisabledProviders(filepath.Join(filepath.Dir(*authFile), "disabled-providers.txt"))
	}
	multi := router
	var warmup []func()
	if len(accounts.antigravity) > 0 {
		engine, err := antigravity.NewEngine(accountStore, *apiBase, accounts.antigravity)
		if err != nil {
			slog.Error("cannot start antigravity", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = *defaultModel
		warmup = append(warmup, warmModels("antigravity", engine, ctx))
		multi.SetAntigravity(engine)
	}
	if len(accounts.codex) > 0 {
		engine, err := codex.NewCodexEngine(accountStore, accounts.codex)
		if err != nil {
			slog.Error("cannot start codex", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = *defaultModel
		warmup = append(warmup, warmModels("codex", engine, ctx))
		multi.Codex = engine
	}
	if len(accounts.claude) > 0 {
		engine, err := claude.NewEngine(accountStore, accounts.claude)
		if err != nil {
			slog.Error("cannot start claude", "err", err)
			os.Exit(1)
		}
		warmup = append(warmup, warmModels("claude", engine, ctx))
		multi.SetClaude(engine)
	}
	if len(accounts.codebuddy) > 0 {
		engine, err := codebuddy.NewCodeBuddyEngine(accountStore, accounts.codebuddy)
		if err != nil {
			slog.Error("cannot start codebuddy", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = *defaultModel
		if engine.DefaultModel == "" {
			engine.DefaultModel = engine.Default()
		}
		multi.CodeBuddy = engine
	}
	if len(accounts.workbuddy) > 0 {
		engine, err := workbuddy.NewWorkBuddyEngine(accountStore, accounts.workbuddy)
		if err != nil {
			slog.Error("cannot start workbuddy", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = *defaultModel
		if engine.DefaultModel == "" {
			engine.DefaultModel = engine.Default()
		}
		multi.SetWorkBuddy(engine)
	}
	if len(accounts.qoder) > 0 {
		engine, err := qoder.NewQoderEngine(accountStore, accounts.qoder)
		if err != nil {
			slog.Error("cannot start qoder", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = *defaultModel
		if engine.DefaultModel == "" {
			engine.DefaultModel = engine.Default()
		}
		multi.Qoder = engine
	}
	if len(accounts.kiro) > 0 {
		engine, err := kiro.NewKiroEngine(accountStore, accounts.kiro)
		if err != nil {
			slog.Error("cannot start kiro", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = *defaultModel
		if engine.DefaultModel == "" {
			engine.DefaultModel = engine.Default()
		}
		multi.Kiro = engine
	}
	if len(accounts.verboo) > 0 {
		engine, err := verboo.NewEngine(accountStore, accounts.verboo)
		if err != nil {
			slog.Error("cannot start verboo", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = *defaultModel
		warmup = append(warmup, warmModels("verboo", engine, ctx))
		multi.Verboo = engine
	}
	if len(accounts.nvidia) > 0 {
		engine, err := upstream.NewEngine("nvidia", upstream.Providers["nvidia"].ResolveBaseURL(), accountStore, accounts.nvidia)
		if err != nil {
			slog.Error("cannot start nvidia", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = pickDefault(*defaultModel, upstream.Providers["nvidia"].DefaultModel)
		multi.NVIDIA = engine
	}
	if len(accounts.groq) > 0 {
		engine, err := upstream.NewEngine("groq", upstream.Providers["groq"].ResolveBaseURL(), accountStore, accounts.groq)
		if err != nil {
			slog.Error("cannot start groq", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = pickDefault(*defaultModel, upstream.Providers["groq"].DefaultModel)
		multi.Groq = engine
	}
	if len(accounts.cloudflare) > 0 {
		engine, err := upstream.NewEngine("cloudflare", upstream.Providers["cloudflare"].ResolveBaseURL(), accountStore, accounts.cloudflare)
		if err != nil {
			slog.Error("cannot start cloudflare", "err", err)
			os.Exit(1)
		}
		engine.ModelsPath = "accounts/%s/ai/models/search"
		engine.ChatPath = "accounts/%s/ai/v1/chat/completions"
		engine.DefaultModel = pickDefault(*defaultModel, upstream.Providers["cloudflare"].DefaultModel)
		multi.Cloudflare = engine
	}
	if len(accounts.ccode) > 0 {
		engine, err := upstream.NewProviderEngine(upstream.Providers["ccode"], accountStore, accounts.ccode)
		if err != nil {
			slog.Error("cannot start ccode", "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = pickDefault(*defaultModel, upstream.Providers["ccode"].DefaultModel)
		multi.CCode = engine
	}
	multi.Custom = map[string]backend.BackendAPI{}
	bootCustomBases := map[string]string{}
	for _, name := range accounts.customNames() {
		customAuths := accounts.custom[name]
		base, err := customBaseURL(name, customAuths)
		if err != nil {
			slog.Error("invalid custom provider", "provider", name, "err", err)
			os.Exit(1)
		}
		engine, err := upstream.NewEngine(name, base, accountStore, customAuths)
		if err != nil {
			slog.Error("cannot start "+name, "err", err)
			os.Exit(1)
		}
		engine.DefaultModel = *defaultModel
		warmup = append(warmup, warmModels(name, engine, ctx))
		multi.Custom[name] = engine
		bootCustomBases[name] = base
	}
	// Custom providers added later from the panel are reconciled against the
	// account store on the routing path, so they do not need a restart. The
	// boot engines are remembered to avoid rebuilding them on the first sync.
	providerSync := httpapi.NewProviderSync(accountStore, multi, *defaultModel)
	for name, base := range bootCustomBases {
		providerSync.Remember(name, base)
	}
	multi.CustomSync = providerSync
	if len(accounts.opencode) > 0 {
		engine, err := opencode.NewEngine(opencode.ConfigFromEnv())
		if err != nil {
			slog.Error("cannot start opencode", "err", err)
			os.Exit(1)
		}
		defer engine.Close()
		multi.OpenCode = engine
	}
	slog.Info("providers ready", "antigravity", len(accounts.antigravity), "codex", len(accounts.codex), "codebuddy", len(accounts.codebuddy), "workbuddy", len(accounts.workbuddy), "claude", len(accounts.claude), "qoder", len(accounts.qoder), "kiro", len(accounts.kiro), "verboo", len(accounts.verboo), "nvidia", len(accounts.nvidia), "groq", len(accounts.groq), "cloudflare", len(accounts.cloudflare), "ccode", len(accounts.ccode), "opencode", len(accounts.opencode), "custom", len(accounts.custom))
	if names := multi.Combos.Names(); len(names) > 0 {
		source := combosPath
		if unified {
			source = *dbFlag
		}
		slog.Info("model combos loaded", "source", source, "combos", len(names))
	}
	provider = multi

	var usageStore *httpapi.UsageStore
	var keyStore *httpapi.KeyStore
	if unified {
		// In unified mode the legacy flags are read-only import sources and
		// every new write goes to seavx.db.
		slog.Info("unified database enabled", "db", *dbFlag)
		if !storeDisabled(*usageDB) && *usageDB != httpapi.DefaultUsageDBPath() {
			slog.Warn("legacy -usage-db path is import-only; new data goes to -db", "usage_db", *usageDB, "db", *dbFlag)
		}
		if !storeDisabled(*keysDB) && *keysDB != httpapi.DefaultKeysDBPath() {
			slog.Warn("legacy -keys-db path is import-only; new data goes to -db", "keys_db", *keysDB, "db", *dbFlag)
		}
		if err := httpapi.ImportLegacy(seavxDB, *usageDB, *keysDB); err != nil {
			slog.Error("cannot import legacy data", "err", err)
			os.Exit(1)
		}
		if !storeDisabled(*usageDB) {
			usageStore = httpapi.OpenUnifiedUsageStore(seavxDB)
			defer usageStore.Close()
			slog.Info("usage tracking enabled", "db", *dbFlag)
		} else {
			slog.Info("usage tracking disabled")
		}
		if !storeDisabled(*keysDB) {
			keyStore = httpapi.NewKeyStore(seavxDB.Write(), seavxDB.Read())
			slog.Info("api key store enabled", "db", *dbFlag)
		} else {
			slog.Info("api key store disabled")
		}
	} else {
		// Legacy mode: -db off keeps today's split usage.db/keys.db exactly.
		switch *usageDB {
		case "", "off", "none":
			slog.Info("usage tracking disabled")
		default:
			store, err := httpapi.OpenUsageStore(*usageDB)
			if err != nil {
				slog.Error("cannot open usage db", "err", err)
				os.Exit(1)
			}
			defer store.Close()
			usageStore = store
			slog.Info("usage tracking enabled", "db", *usageDB)
		}

		switch *keysDB {
		case "", "off", "none":
			slog.Info("api key store disabled")
		default:
			ks, err := httpapi.OpenKeyStore(*keysDB)
			if err != nil {
				slog.Error("cannot open api key db", "err", err)
				os.Exit(1)
			}
			defer ks.Close()
			keyStore = ks
			slog.Info("api key store enabled", "db", *keysDB)
		}
	}
	if keyStore != nil {
		keys, err := keyStore.List()
		if err != nil {
			slog.Warn("cannot list api keys", "err", err)
		} else {
			active, budgeted := 0, 0
			for _, k := range keys {
				if k.RevokedAt == nil {
					active++
				}
				if k.BudgetUSD > 0 {
					budgeted++
				}
			}
			if active > 0 && *apiKey == "" {
				slog.Warn("tenant API keys exist but -api-key is not set; multi-tenant auth is disabled")
			}
			if budgeted > 0 && usageStore == nil {
				slog.Warn("per-key budgets are not enforced because usage tracking is disabled")
			}
		}
	}

	compressor := compress.New(compress.Options{Enabled: compressionEnabled(*compressFlag), MinBytes: *compressMinBytes})
	slog.Info("compression", "enabled", compressor.Enabled(), "min_bytes", *compressMinBytes)
	serverOpts := []httpapi.ServerOption{
		httpapi.WithCompression(compressor),
		httpapi.WithListenAddr(*listen),
		httpapi.WithAuthStore(accountStore),
		httpapi.WithDefaultModel(*defaultModel),
		httpapi.WithAuthFile(*authFile),
		httpapi.WithPricingFile(*pricingFile),
		httpapi.WithProviderSync(providerSync),
		// Panel OAuth sign-in: providers wired into the generic login
		// framework. OnComplete reconciles the serving engine live, so
		// the first sign-in works without a restart; if activation
		// fails the framework reports restart_required honestly.
		httpapi.WithLoginProviders(map[string]httpapi.LoginRegistration{
			// Antigravity signs in through a loopback redirect: the browser
			// must run on the machine hosting the router.
			"antigravity": {
				Provider: antigravity.NewSignInEngine(accountStore),
				OnComplete: func(_ context.Context, _ string, _ *auth.Auth) error {
					return activateAntigravity(multi, accountStore, *apiBase, *defaultModel)
				},
			},
			"workbuddy": {
				Provider: workbuddy.NewSignInEngine(accountStore),
				OnComplete: func(_ context.Context, _ string, _ *auth.Auth) error {
					return activateWorkBuddy(multi, accountStore, *defaultModel)
				},
			},
			// Claude signs in by pasting code#state from the browser page
			// (see httpapi LoginCodeSubmitter). OnComplete registers the
			// serving engine live, like WorkBuddy.
			"claude": {
				Provider: claude.NewSignInEngine(accountStore),
				OnComplete: func(_ context.Context, _ string, _ *auth.Auth) error {
					return activateClaude(multi, accountStore)
				},
			},
		}),
	}
	if unified {
		// The admin panel logs in with a password whose argon2id hash lives in
		// seavx.db. First run (no hash yet) mints one on the loopback listener
		// on the loopback listener.
		// Forgot-password recovery: an operator with filesystem access drops
		// a reset-admin-password file next to seavx.db and restarts; the
		// stored hash is cleared and the panel returns to first-run setup.
		resetFile := filepath.Join(filepath.Dir(*dbFlag), "reset-admin-password")
		if _, err := os.Stat(resetFile); err == nil {
			if err := seavxDB.DeleteSetting(httpapi.SettingAdminPasswordHash); err != nil {
				slog.Error("cannot reset admin password", "err", err)
				os.Exit(1)
			}
			_ = os.Remove(resetFile)
			slog.Warn("admin password reset via reset-admin-password file; set a new one in the panel")
		}
		adminAuth, err := httpapi.NewAdminAuth(seavxDB)
		if err != nil {
			slog.Error("cannot load admin password", "err", err)
			os.Exit(1)
		}
		if !adminAuth.HasPassword() {
			slog.Warn("no admin password set yet; the panel will ask for one on first visit (loopback only)")
		}
		serverOpts = append(serverOpts, httpapi.WithSeavxDB(*dbFlag), httpapi.WithProviderStore(providerStore), httpapi.WithSettingsStore(seavxDB), httpapi.WithAdminAuth(adminAuth), httpapi.WithStateStore(stateStore))
	} else {
		serverOpts = append(serverOpts, httpapi.WithCombos(multi.Combos))
		if usageStore != nil {
			serverOpts = append(serverOpts, httpapi.WithUsageDBPath(*usageDB))
		}
		if keyStore != nil {
			serverOpts = append(serverOpts, httpapi.WithKeysDBPath(*keysDB))
		}
	}
	if keyStore != nil {
		// require_keys lives in seavx.db so a local deployment can manage
		// tenant keys without -api-key. The value is read once at startup;
		// the guardrail (loopback-only) is enforced here and again inside the
		// request gate, so a stale setting can never open the management
		// plane on a network-exposed listener.
		requireKeys := true
		if unified {
			stored, err := seavxDB.RequireKeys()
			if err != nil {
				slog.Error("cannot read require_keys setting", "err", err)
				os.Exit(1)
			}
			requireKeys = stored
		}
		if *apiKey != "" {
			// A master key configured by flag wins: the deployment already
			// has an operator credential, and require_keys=false would only
			// weaken it.
			requireKeys = true
		}
		if !requireKeys {
			if !httpapi.IsLoopbackAddr(*listen) {
				slog.Error("require_keys=false ignored: -listen is not loopback-only; key management stays behind -api-key",
					"listen", *listen)
				requireKeys = true
			} else {
				slog.Warn("require_keys=false: tenant key management is open on the loopback listener without -api-key",
					"listen", *listen)
			}
		}
		serverOpts = append(serverOpts, httpapi.WithKeys(keyStore), httpapi.WithRequireKeys(requireKeys))
	}
	if *webuiDir != "" {
		serverOpts = append(serverOpts, httpapi.WithWebUI(*webuiDir))
	}
	srv := httpapi.NewServer(provider, *apiKey, usageStore, serverOpts...)

	httpSrv := &http.Server{
		Addr:              *listen,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		// ReadTimeout bounds how long one request body may take to arrive, so a
		// client that trickles bytes cannot hold the connection open forever.
		// No WriteTimeout: streaming completions and the SSE log tail are
		// long-lived responses that a fixed deadline would cut off.
		ReadTimeout: 2 * time.Minute,
		IdleTimeout: 2 * time.Minute,
		BaseContext: func(net.Listener) context.Context { return ctx },
	}

	ln, err := net.Listen("tcp", *listen)
	if err != nil {
		slog.Error("cannot listen", "addr", *listen, "err", err)
		os.Exit(1)
	}

	go func() {
		slog.Info("seavxrouter listening", "addr", *listen, "auth", *apiKey != "", "version", version.String())
		if err := httpSrv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server failed", "err", err)
			stop()
		}
	}()

	for _, warm := range warmup {
		go warm()
	}

	// Pricing is advisory for cost reporting, so the catalog fetch runs after
	// the listener is up: requests use the built-in table until it lands.
	go func() {
		pricing := httpapi.DefaultPricing()
		if p, err := httpapi.ModelsDevPricing(""); err != nil {
			slog.Warn("models.dev pricing unavailable, using built-in defaults", "err", err)
		} else {
			pricing = p
			slog.Info("pricing loaded from models.dev", "cache", httpapi.DefaultPricingCachePath())
		}
		if unified {
			// Panel overrides persist in seavx.db (the -pricing file was
			// imported into it at boot); they win over the catalog.
			pricing = stateStore.ApplyPricingOverrides(pricing)
			if n := len(stateStore.PricingOverrides()); n > 0 {
				slog.Info("pricing overrides loaded", "db", *dbFlag, "overrides", n)
			}
		} else if *pricingFile != "" {
			p, err := pricing.MergeFile(*pricingFile)
			if err != nil {
				slog.Warn("cannot load pricing file, keeping current prices", "err", err)
			} else {
				pricing = p
				slog.Info("pricing overrides loaded", "file", *pricingFile)
			}
		}
		srv.SetPricing(pricing)
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	httpSrv.Shutdown(shutdownCtx)
	slog.Info("stopped")
}

// activateWorkBuddy builds the serving WorkBuddy engine from the
// accounts currently in the store and registers it live. It is the
// login framework's OnComplete hook: returning an error makes the
// panel report restart_required instead of implying live activation.
// The engine hot-reloads accounts from the store, so an account stored
// by a concurrent sign-in is picked up even if this snapshot predates it.
func activateWorkBuddy(m *multi.MultiBackend, store auth.AuthStore, defaultModel string) error {
	auths, err := store.Load()
	if err != nil {
		return err
	}
	var accounts []*auth.Auth
	for _, a := range auths {
		if a.Provider == "workbuddy" {
			accounts = append(accounts, a)
		}
	}
	engine, err := workbuddy.NewWorkBuddyEngine(store, accounts)
	if err != nil {
		return err
	}
	engine.DefaultModel = defaultModel
	if engine.DefaultModel == "" {
		engine.DefaultModel = engine.Default()
	}
	m.SetWorkBuddy(engine)
	slog.Info("workbuddy engine activated", "accounts", len(accounts))
	return nil
}

// activateAntigravity builds the serving Antigravity engine from the accounts
// currently in the store and registers it live. It is the Antigravity login
// OnComplete hook; returning an error makes the panel report restart_required
// instead.
func activateAntigravity(m *multi.MultiBackend, store auth.AuthStore, apiBase, defaultModel string) error {
	auths, err := store.Load()
	if err != nil {
		return err
	}
	var accounts []*auth.Auth
	for _, a := range auths {
		if a.Provider == "antigravity" {
			accounts = append(accounts, a)
		}
	}
	engine, err := antigravity.NewEngine(store, apiBase, accounts)
	if err != nil {
		return err
	}
	engine.DefaultModel = defaultModel
	m.SetAntigravity(engine)
	slog.Info("antigravity engine activated", "accounts", len(accounts))
	return nil
}

// activateClaude builds the serving Claude engine from the accounts currently
// in the store and registers it live. It is the Claude login OnComplete hook;
// returning an error makes the panel report restart_required instead.
func activateClaude(m *multi.MultiBackend, store auth.AuthStore) error {
	auths, err := store.Load()
	if err != nil {
		return err
	}
	var accounts []*auth.Auth
	for _, a := range auths {
		if a.Provider == "claude" {
			accounts = append(accounts, a)
		}
	}
	engine, err := claude.NewEngine(store, accounts)
	if err != nil {
		return err
	}
	m.SetClaude(engine)
	slog.Info("claude engine activated", "accounts", len(accounts))
	return nil
}

func warmModels(name string, engine backend.BackendAPI, parent context.Context) func() {
	return func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), backend.DefaultFetchTimeout)
		defer cancel()
		if _, err := engine.Models(ctx); err != nil {
			slog.Warn("could not warm model catalog", "provider", name, "err", err)
		}
	}
}

// pickDefault returns the configured override when set, otherwise the
// provider's built-in default model.
func pickDefault(override, fallback string) string {
	if override != "" {
		return override
	}
	return fallback
}

type providerAccounts struct {
	antigravity []*auth.Auth
	codex       []*auth.Auth
	codebuddy   []*auth.Auth
	workbuddy   []*auth.Auth
	claude      []*auth.Auth
	qoder       []*auth.Auth
	kiro        []*auth.Auth
	verboo      []*auth.Auth
	nvidia      []*auth.Auth
	groq        []*auth.Auth
	cloudflare  []*auth.Auth
	ccode       []*auth.Auth
	opencode    []*auth.Auth
	// custom collects user-defined providers (auth entries carrying a
	// base_url), grouped by their model prefix.
	custom map[string][]*auth.Auth
}

func groupAuths(auths []*auth.Auth) providerAccounts {
	var accounts providerAccounts
	for _, a := range auths {
		switch a.Provider {
		case "antigravity":
			accounts.antigravity = append(accounts.antigravity, a)
		case "codex":
			accounts.codex = append(accounts.codex, a)
		case "codebuddy":
			accounts.codebuddy = append(accounts.codebuddy, a)
		case "workbuddy":
			accounts.workbuddy = append(accounts.workbuddy, a)
		case "claude":
			accounts.claude = append(accounts.claude, a)
		case "qoder":
			accounts.qoder = append(accounts.qoder, a)
		case "kiro":
			accounts.kiro = append(accounts.kiro, a)
		case "verboo":
			accounts.verboo = append(accounts.verboo, a)
		case "nvidia":
			accounts.nvidia = append(accounts.nvidia, a)
		case "groq":
			accounts.groq = append(accounts.groq, a)
		case "cloudflare":
			accounts.cloudflare = append(accounts.cloudflare, a)
		case "ccode":
			accounts.ccode = append(accounts.ccode, a)
		case "opencode":
			accounts.opencode = append(accounts.opencode, a)
		default:
			if a.BaseURL != "" {
				if accounts.custom == nil {
					accounts.custom = map[string][]*auth.Auth{}
				}
				accounts.custom[a.Provider] = append(accounts.custom[a.Provider], a)
				continue
			}
			slog.Warn("ignoring unsupported provider credential", "provider", a.Provider)
		}
	}
	return accounts
}

func (p providerAccounts) customNames() []string {
	names := make([]string, 0, len(p.custom))
	for name := range p.custom {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

func normalizeCustomBaseURL(raw string) (string, error) {
	base := strings.TrimRight(strings.TrimSpace(raw), "/")
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "", fmt.Errorf("invalid base URL %q: want http(s)://host[/path]", raw)
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return "", fmt.Errorf("invalid base URL %q: remove the query string and fragment", raw)
	}
	return base, nil
}

// customBaseURL validates the endpoint shared by a custom provider's accounts.
func customBaseURL(name string, auths []*auth.Auth) (string, error) {
	if len(auths) == 0 {
		return "", fmt.Errorf("no %s accounts", name)
	}
	base, err := normalizeCustomBaseURL(auths[0].BaseURL)
	if err != nil {
		return "", err
	}
	for _, a := range auths[1:] {
		if a.BaseURL != auths[0].BaseURL {
			return "", fmt.Errorf("accounts use different base URLs (%s and %s); remove the provider and add it again", auths[0].BaseURL, a.BaseURL)
		}
	}
	return base, nil
}

// defaultCombosPath keeps combos.jsonc next to the credentials file, like the
// hidden-models blocklist.
func defaultCombosPath(authPath string) string {
	return filepath.Join(filepath.Dir(authPath), "combos.jsonc")
}
