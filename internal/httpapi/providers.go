package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/multi"
	"seavxrouter/internal/providers/upstream"
)

// customProviderNameRE mirrors main.go: lowercase, starts with a letter,
// a-z 0-9 _ - only, max 32 chars.
var customProviderNameRE = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,31}$`)

// reservedCustomNames matches the names the CLI refuses to let a custom
// provider take.
var reservedCustomNames = map[string]bool{
	"cf": true, "auto": true, "default": true, "combo": true,
}

// builtinProviderNames lists the providers that already exist as built-ins, so
// a custom provider cannot shadow them. Mirrors main.go isBuiltinProvider.
var builtinProviderNames = map[string]bool{
	"antigravity": true, "codex": true, "codebuddy": true, "workbuddy": true,
	"qoder": true,
	"kiro":  true, "verboo": true, "nvidia": true, "groq": true,
	"cloudflare": true, "ccode": true, "opencode": true,
}

// normalizeCustomProviderName validates a custom provider name, matching the
// CLI (main.go normalizeCustomProviderName).
func normalizeCustomProviderName(raw string) (string, error) {
	name := strings.ToLower(strings.TrimSpace(raw))
	if !customProviderNameRE.MatchString(name) {
		return "", errors.New("nama provider harus diawali huruf dan hanya memakai a-z, 0-9, _ atau - (maks 32 karakter)")
	}
	if builtinProviderNames[name] {
		return "", errors.New("nama provider ini sudah bawaan; gunakan login provider tersebut")
	}
	if reservedCustomNames[name] {
		return "", errors.New("nama provider ini dicadangkan")
	}
	return name, nil
}

// normalizeCustomBaseURL trims the trailing slash and requires http(s) with a
// host and no query/fragment (mirrors main.go normalizeCustomBaseURL).
func normalizeCustomBaseURL(raw string) (string, error) {
	base := strings.TrimRight(strings.TrimSpace(raw), "/")
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "", errors.New("base URL tidak valid: gunakan http(s)://host[/path]")
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("base URL tidak boleh memuat query string atau fragment")
	}
	return base, nil
}

// providerAccountsStore is the credential half the provider endpoints need:
// either the seavx.db providers table (unified mode) or auth.jsonc (legacy).
type providerAccountsStore interface {
	Load() ([]*auth.Auth, error)
	Save(auths []*auth.Auth) error
	RemoveProvider(provider string) (int, error)
}

// providerAccounts returns the credential store the provider endpoints write
// to. Unified mode prefers the database; legacy mode falls back to auth.jsonc.
func (s *Server) providerAccounts() providerAccountsStore {
	if s.providerStore != nil {
		return s.providerStore.authStore
	}
	if s.authStore != nil {
		return *s.authStore
	}
	return nil
}

// handleAdminCreateProvider validates an API key against a custom
// OpenAI-compatible endpoint (listing models and running one tiny chat), then
// stores the account in seavx.db (unified) or auth.jsonc (legacy). Nothing is
// written unless the probe passes.
//
// When the server carries a ProviderSync the new engine is registered before
// the response, so the provider serves requests without a restart and
// "restart_required" is false. Without one (embedded/test wiring) the provider
// only becomes active after the server is restarted, exactly like the old
// `seavxrouter provider add` behavior.
func (s *Server) handleAdminCreateProvider(w http.ResponseWriter, r *http.Request) {
	accounts := s.providerAccounts()
	if accounts == nil {
		writeError(w, &apiError{http.StatusServiceUnavailable, "menambah provider belum diaktifkan di server ini", "server_error", "providers_unavailable"})
		return
	}
	var req struct {
		Name     string `json:"name"`
		BaseURL  string `json:"base_url"`
		APIKey   string `json:"api_key"`
		Type     string `json:"type"`
		ProbeMod string `json:"probe_model"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "body JSON tidak valid", "invalid_request_error", "invalid_json"})
		return
	}

	name, err := normalizeCustomProviderName(req.Name)
	if err != nil {
		writeError(w, &apiError{http.StatusBadRequest, err.Error(), "invalid_request_error", "invalid_provider_name"})
		return
	}
	base, err := normalizeCustomBaseURL(req.BaseURL)
	if err != nil {
		writeError(w, &apiError{http.StatusBadRequest, err.Error(), "invalid_request_error", "invalid_base_url"})
		return
	}
	key := strings.TrimSpace(req.APIKey)
	if key == "" {
		writeError(w, &apiError{http.StatusBadRequest, "API key wajib diisi", "invalid_request_error", "missing_api_key"})
		return
	}
	switch req.Type {
	case "", "openai", "anthropic":
	default:
		writeError(w, &apiError{http.StatusBadRequest, "tipe API harus openai atau anthropic", "invalid_request_error", "invalid_type"})
		return
	}

	// Refuse to silently repoint an existing provider at a different endpoint.
	existing, err := accounts.Load()
	if err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, auth.ErrNoAccounts) {
		writeError(w, &apiError{http.StatusInternalServerError, "tidak dapat membaca kredensial: " + err.Error(), "server_error", "auth_load_failed"})
		return
	}
	for _, a := range existing {
		if a.Provider != name {
			continue
		}
		if a.BaseURL != "" && a.BaseURL != base {
			writeError(w, &apiError{http.StatusConflict, "provider " + name + " sudah menunjuk ke " + a.BaseURL + "; hapus dulu sebelum menambah ulang", "invalid_request_error", "provider_conflict"})
			return
		}
	}

	// Validation is mandatory: the key must authenticate, the endpoint must
	// return a non-empty model catalog, and one tiny chat completion must pass.
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	models, note, probeErr := upstream.ProbeKey(ctx, name, base, key, strings.TrimSpace(req.ProbeMod))
	cancel()
	if probeErr != nil {
		writeError(w, &apiError{http.StatusUnprocessableEntity, "API key gagal diverifikasi: " + probeErr.Error(), "invalid_request_error", "probe_failed"})
		return
	}

	acct := &auth.Auth{Provider: name, AccessToken: key, BaseURL: base}
	if err := accounts.Save([]*auth.Auth{acct}); err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, "tidak dapat menyimpan kredensial: " + err.Error(), "server_error", "auth_save_failed"})
		return
	}

	s.audit("provider.create", name, base)

	// Activate the provider now instead of asking for a restart. The store
	// write may not move the stat stamp, so both caches are invalidated
	// explicitly before the reconcile.
	restartRequired := true
	if s.providerSync != nil {
		if s.providerStore != nil {
			s.providerStore.InvalidateAccounts()
		}
		s.providerSync.Invalidate()
		if err := s.providerSync.Sync(); err != nil {
			slog.Warn("provider stored but not active yet", "provider", name, "err", err)
		} else {
			restartRequired = false
		}
	}

	writeJSON(w, map[string]any{
		"name":             name,
		"base_url":         base,
		"models":           models,
		"model_count":      len(models),
		"note":             note,
		"restart_required": restartRequired,
	})
}

// handleAdminDeleteProvider removes every stored account for a provider,
// built-in or custom alike: the operator asked for one delete control in the
// panel. Deleting is not permanent damage to configuration — the provider can
// be added back (custom) or logged in again (built-in) — but it does drop the
// stored credentials.
//
// The removal applies immediately: MultiBackend's StoredAccounts guard reads
// the stored accounts per request, so a provider with none leaves routing and
// the model catalog on the very next request, without a restart. A login
// revives it the same way.
func (s *Server) handleAdminDeleteProvider(w http.ResponseWriter, r *http.Request) {
	accounts := s.providerAccounts()
	if accounts == nil {
		writeError(w, &apiError{http.StatusServiceUnavailable, "provider management is not enabled on this server", "server_error", "providers_unavailable"})
		return
	}
	raw := strings.ToLower(strings.TrimSpace(r.PathValue("name")))
	name := multi.CanonicalProviderName(raw)
	if name == "" || reservedCustomNames[name] {
		writeError(w, &apiError{http.StatusBadRequest, "invalid provider name", "invalid_request_error", "invalid_provider_name"})
		return
	}
	removed, err := accounts.RemoveProvider(name)
	if err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, "cannot remove provider credentials: " + err.Error(), "server_error", "auth_save_failed"})
		return
	}
	if removed == 0 {
		writeError(w, &apiError{http.StatusNotFound, "no stored account for provider " + name, "invalid_request_error", "provider_not_found"})
		return
	}
	s.audit("provider.delete", name, "")
	// Drop any recorded disabled state so a later re-add starts enabled.
	// The deletion already succeeded, so a forget failure is only logged.
	if d, ok := s.backend.(providerDisabler); ok {
		if err := d.ForgetDisabledProvider(name); err != nil {
			slog.Warn("cannot forget disabled state for deleted provider", "provider", name, "err", err)
		}
	}
	writeJSON(w, map[string]any{
		"object":           "admin_provider",
		"name":             name,
		"removed_accounts": removed,
		"restart_required": false,
	})
}

// handleAdminSetProviderDisabled toggles a configured provider out of (or
// back into) rotation. The change applies from the next routed request —
// no restart — and is persisted by the backend's DisabledProviderStore
// (seavx.db providers table in unified mode, disabled-providers.txt in
// legacy mode). Credentials and accounts are untouched either way.
//
//	PATCH /v1/admin/providers/{name}  {"disabled": true|false}
func (s *Server) handleAdminSetProviderDisabled(w http.ResponseWriter, r *http.Request) {
	name := multi.CanonicalProviderName(r.PathValue("name"))
	var req struct {
		Disabled *bool `json:"disabled"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "body JSON tidak valid atau field disabled bukan boolean", "invalid_request_error", "invalid_request"})
		return
	}
	if req.Disabled == nil {
		writeError(w, &apiError{http.StatusBadRequest, "field disabled wajib diisi (true atau false)", "invalid_request_error", "invalid_request"})
		return
	}

	// Serialize with the other admin write paths sharing the store.
	s.adminMu.Lock()
	defer s.adminMu.Unlock()

	lister, hasLister := s.backend.(providerLister)
	disabler, hasDisabler := s.backend.(providerDisabler)
	if !hasLister || !hasDisabler {
		writeError(w, &apiError{http.StatusServiceUnavailable, "provider toggles are not configured on this server", "server_error", "provider_toggle_unavailable"})
		return
	}
	providerType := ""
	found := false
	for _, e := range lister.Providers() {
		if multi.CanonicalProviderName(e.Name) == name {
			found = true
			if e.Custom {
				providerType = "custom"
			} else {
				providerType = "builtin"
			}
			break
		}
	}
	if !found {
		writeError(w, &apiError{http.StatusNotFound, "provider " + name + " is not configured on this server", "invalid_request_error", "provider_not_found"})
		return
	}
	if err := disabler.SetProviderDisabled(name, providerType, *req.Disabled); err != nil {
		slog.Error("cannot set provider disabled state", "provider", name, "disabled", *req.Disabled, "err", err)
		writeError(w, &apiError{http.StatusInternalServerError, "cannot persist provider state: " + err.Error(), "server_error", "internal_error"})
		return
	}
	action := "provider.enable"
	if *req.Disabled {
		action = "provider.disable"
	}
	s.audit(action, name, name)
	writeJSON(w, map[string]any{
		"object":   "admin_provider",
		"name":     name,
		"disabled": *req.Disabled,
	})
}
