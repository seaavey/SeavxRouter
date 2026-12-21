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
	"claude": true, "qoder": true,
	"kiro": true, "verboo": true, "nvidia": true, "groq": true,
	"cloudflare": true, "ccode": true, "opencode": true,
}

// normalizeCustomProviderName validates a custom provider name, matching the
// CLI (main.go normalizeCustomProviderName).
func normalizeCustomProviderName(raw string) (string, error) {
	name := strings.ToLower(strings.TrimSpace(raw))
	if !customProviderNameRE.MatchString(name) {
		return "", errors.New("provider name must start with a letter and use only a-z, 0-9, _ or - (max 32 characters)")
	}
	if builtinProviderNames[name] {
		return "", errors.New("this provider name is built in; use that provider's sign-in instead")
	}
	if reservedCustomNames[name] {
		return "", errors.New("this provider name is reserved")
	}
	return name, nil
}

// normalizeCustomBaseURL trims the trailing slash and requires http(s) with a
// host and no query/fragment (mirrors main.go normalizeCustomBaseURL).
func normalizeCustomBaseURL(raw string) (string, error) {
	base := strings.TrimRight(strings.TrimSpace(raw), "/")
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "", errors.New("invalid base URL: use http(s)://host[/path]")
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("base URL must not contain a query string or fragment")
	}
	return base, nil
}

// providerAccountsStore is the credential half the provider endpoints need:
// either the seavx.db providers table (unified mode) or auth.jsonc (legacy).
type providerAccountsStore interface {
	Load() ([]*auth.Auth, error)
	Save(auths []*auth.Auth) error
	DeleteAccount(provider string, sel auth.AccountSelector) (int, error)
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
		writeError(w, &apiError{http.StatusServiceUnavailable, "adding providers is not enabled on this server", "server_error", "providers_unavailable"})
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
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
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
		writeError(w, &apiError{http.StatusBadRequest, "API key is required", "invalid_request_error", "missing_api_key"})
		return
	}
	switch req.Type {
	case "", "openai", "anthropic":
	default:
		writeError(w, &apiError{http.StatusBadRequest, "API type must be openai or anthropic", "invalid_request_error", "invalid_type"})
		return
	}

	// Refuse to silently repoint an existing provider at a different endpoint.
	existing, err := accounts.Load()
	if err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, auth.ErrNoAccounts) {
		writeError(w, &apiError{http.StatusInternalServerError, "could not read credentials: " + err.Error(), "server_error", "auth_load_failed"})
		return
	}
	for _, a := range existing {
		if a.Provider != name {
			continue
		}
		if a.BaseURL != "" && a.BaseURL != base {
			writeError(w, &apiError{http.StatusConflict, "provider " + name + " already points to " + a.BaseURL + "; delete it before adding it again", "invalid_request_error", "provider_conflict"})
			return
		}
	}

	// Validation is mandatory: the key must authenticate, the endpoint must
	// return a non-empty model catalog, and one tiny chat completion must pass.
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	models, note, probeErr := upstream.ProbeKey(ctx, name, base, key, strings.TrimSpace(req.ProbeMod))
	cancel()
	if probeErr != nil {
		writeError(w, &apiError{http.StatusUnprocessableEntity, "API key verification failed: " + probeErr.Error(), "invalid_request_error", "probe_failed"})
		return
	}

	acct := &auth.Auth{Provider: name, AccessToken: key, BaseURL: base}
	if err := accounts.Save([]*auth.Auth{acct}); err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, "could not save credentials: " + err.Error(), "server_error", "auth_save_failed"})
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

// handleAdminAddProviderAccount stores one API-key account for an existing
// provider: a built-in upstream vendor (nvidia, groq, cloudflare, ccode) or a
// custom OpenAI-compatible provider. The key is verified against the endpoint
// before anything is written.
//
// Adding to a provider whose engine already runs needs no restart: engines
// hot-reload their accounts through auth.AccountCache. A provider with no
// engine yet is stored but only active after a restart, which the response
// reports honestly. OAuth providers are not accepted here; they sign in
// through the login framework instead.
func (s *Server) handleAdminAddProviderAccount(w http.ResponseWriter, r *http.Request) {
	accounts := s.providerAccounts()
	if accounts == nil {
		writeError(w, &apiError{http.StatusServiceUnavailable, "adding accounts is not enabled on this server", "server_error", "providers_unavailable"})
		return
	}
	name := multi.CanonicalProviderName(r.PathValue("name"))
	if name == "" || reservedCustomNames[name] {
		writeError(w, &apiError{http.StatusBadRequest, "invalid provider name", "invalid_request_error", "invalid_provider_name"})
		return
	}
	var req struct {
		APIKey     string `json:"api_key"`
		BaseURL    string `json:"base_url"`
		AccountID  string `json:"account_id"`
		ProbeModel string `json:"probe_model"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	key := strings.TrimSpace(req.APIKey)
	if key == "" {
		writeError(w, &apiError{http.StatusBadRequest, "API key is required", "invalid_request_error", "missing_api_key"})
		return
	}

	s.adminMu.Lock()
	defer s.adminMu.Unlock()

	existing, err := accounts.Load()
	if err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, auth.ErrNoAccounts) {
		writeError(w, &apiError{http.StatusInternalServerError, "could not read credentials: " + err.Error(), "server_error", "auth_load_failed"})
		return
	}
	storedBase := ""
	for _, a := range existing {
		if a != nil && multi.CanonicalProviderName(a.Provider) == name && a.BaseURL != "" {
			storedBase = strings.TrimRight(strings.TrimSpace(a.BaseURL), "/")
			break
		}
	}
	requestBase := strings.TrimRight(strings.TrimSpace(req.BaseURL), "/")
	if requestBase != "" {
		requestBase, err = normalizeCustomBaseURL(requestBase)
		if err != nil {
			writeError(w, &apiError{http.StatusBadRequest, err.Error(), "invalid_request_error", "invalid_base_url"})
			return
		}
	}
	if storedBase != "" && requestBase != "" && requestBase != storedBase {
		writeError(w, &apiError{http.StatusConflict, "provider " + name + " already points to " + storedBase + "; delete it before adding it again", "invalid_request_error", "provider_conflict"})
		return
	}

	acct := &auth.Auth{Provider: name, AccessToken: key}
	note := ""
	custom := false
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	if p, builtin := upstream.Providers[name]; builtin {
		if requestBase != "" {
			writeError(w, &apiError{http.StatusBadRequest, "the base URL of built-in provider " + name + " is fixed", "invalid_request_error", "invalid_base_url"})
			return
		}
		acct.AccountID = strings.TrimSpace(req.AccountID)
		if p.AccountIDEnv != "" && acct.AccountID == "" {
			writeError(w, &apiError{http.StatusBadRequest, "account ID is required for " + name, "invalid_request_error", "missing_account_id"})
			return
		}
		if _, err := p.Probe(ctx, acct); err != nil {
			writeError(w, &apiError{http.StatusUnprocessableEntity, "API key verification failed: " + err.Error(), "invalid_request_error", "probe_failed"})
			return
		}
	} else {
		base := storedBase
		if base == "" {
			base = requestBase
		}
		if base == "" {
			writeError(w, &apiError{http.StatusBadRequest, "provider " + name + " does not accept an API key here; use its sign-in instead", "invalid_request_error", "provider_requires_login"})
			return
		}
		custom = true
		acct.BaseURL = base
		_, note, err = upstream.ProbeKey(ctx, name, base, key, strings.TrimSpace(req.ProbeModel))
		if err != nil {
			writeError(w, &apiError{http.StatusUnprocessableEntity, "API key verification failed: " + err.Error(), "invalid_request_error", "probe_failed"})
			return
		}
	}

	if err := accounts.Save([]*auth.Auth{acct}); err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, "could not save credentials: " + err.Error(), "server_error", "auth_save_failed"})
		return
	}
	s.audit("provider.account.add", name, acct.Label())
	if s.providerStore != nil {
		s.providerStore.InvalidateAccounts()
	}
	restartRequired := false
	if custom {
		if s.providerSync != nil {
			s.providerSync.Invalidate()
			if err := s.providerSync.Sync(); err != nil {
				slog.Warn("account stored but provider not active yet", "provider", name, "err", err)
				restartRequired = true
			}
		} else {
			restartRequired = true
		}
	} else if !s.providerEngineRegistered(name) {
		restartRequired = true
	}
	writeJSON(w, map[string]any{
		"object":           "admin_provider_account",
		"provider":         name,
		"id":               acct.Identity(),
		"label":            acct.Label(),
		"note":             note,
		"restart_required": restartRequired,
	})
}

// providerEngineRegistered reports whether the running router already has an
// engine for name. Such an engine hot-reloads its accounts, so a new key
// applies at once; a provider with no engine yet needs a restart.
func (s *Server) providerEngineRegistered(name string) bool {
	lister, ok := s.backend.(providerLister)
	if !ok {
		return false
	}
	name = multi.CanonicalProviderName(name)
	for _, e := range lister.Providers() {
		if multi.CanonicalProviderName(e.Name) == name && e.Backend != nil {
			return true
		}
	}
	return false
}

// handleAdminDeleteProviderAccount soft-deletes one account of a provider:
// the account leaves routing and the panel immediately, while its stored
// entry keeps deleted_at as a restorable backup. It is the per-row delete,
// not the whole-provider DELETE /v1/admin/providers/{name}.
func (s *Server) handleAdminDeleteProviderAccount(w http.ResponseWriter, r *http.Request) {
	accounts := s.providerAccounts()
	if accounts == nil {
		writeError(w, &apiError{http.StatusServiceUnavailable, "account management is not enabled on this server", "server_error", "providers_unavailable"})
		return
	}
	name := multi.CanonicalProviderName(r.PathValue("name"))
	if name == "" || reservedCustomNames[name] {
		writeError(w, &apiError{http.StatusBadRequest, "invalid provider name", "invalid_request_error", "invalid_provider_name"})
		return
	}
	var sel auth.AccountSelector
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&sel); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	sel.ID = strings.TrimSpace(sel.ID)
	sel.Email = strings.TrimSpace(sel.Email)
	sel.AccountID = strings.TrimSpace(sel.AccountID)
	if sel.Empty() {
		writeError(w, &apiError{http.StatusBadRequest, "id, email or account_id is required", "invalid_request_error", "missing_account_identity"})
		return
	}

	s.adminMu.Lock()
	defer s.adminMu.Unlock()

	removed, err := accounts.DeleteAccount(name, sel)
	if err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, "cannot delete account: " + err.Error(), "server_error", "auth_save_failed"})
		return
	}
	if removed == 0 {
		writeError(w, &apiError{http.StatusNotFound, "no matching stored account for provider " + name, "invalid_request_error", "account_not_found"})
		return
	}
	detail := sel.ID
	if detail == "" {
		detail = sel.Email
	}
	if detail == "" {
		detail = sel.AccountID
	}
	s.audit("provider.account.delete", name, detail)
	// The write may not move the storage stat stamp, so both hot-reload
	// layers are invalidated explicitly.
	if s.providerStore != nil {
		s.providerStore.InvalidateAccounts()
	}
	if s.providerSync != nil {
		s.providerSync.Invalidate()
		if err := s.providerSync.Sync(); err != nil {
			slog.Warn("account deleted but provider not reconciled yet", "provider", name, "err", err)
		}
	}
	writeJSON(w, map[string]any{
		"object":           "admin_provider_account",
		"provider":         name,
		"removed":          removed,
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
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body or the disabled field is not a boolean", "invalid_request_error", "invalid_request"})
		return
	}
	if req.Disabled == nil {
		writeError(w, &apiError{http.StatusBadRequest, "the disabled field is required (true or false)", "invalid_request_error", "invalid_request"})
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
