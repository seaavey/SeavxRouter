package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/multi"
)

// Panel OAuth login framework.
//
// A built-in OAuth provider joins the framework by registering a
// LoginProvider (see WithLoginProviders); the admin panel then offers
// "Sign in" on its card, including at zero accounts. Providers that are
// not registered refuse login starts with a clear "not supported yet".
// WorkBuddy is the first and, in v1, only registered provider; the
// other OAuth built-ins adopt the framework one at a time, each behind
// its own verified sign-in shape.
//
// Flow: POST /v1/admin/providers/{name}/login starts an attempt and
// returns {attempt_id, auth_url, expires_at} exactly once. A
// server-side poller then talks to upstream (every 5 seconds, at most
// 5 minutes), so closing the panel tab does not strand the login: the
// attempt completes and stores the account, or expires. The panel
// polls GET .../login/{attempt_id} for pending / complete / expired /
// failed and can DELETE the attempt to cancel it.
//
// State security: the upstream state and the router attempt_id are
// single-use and short-lived, an attempt is bound to the provider it
// was started for (its completion can only ever store an account of
// that provider), auth URLs and states are never logged and never
// returned after the start response, and a completed or expired
// attempt cannot be replayed. All three endpoints sit behind the same
// master-key / admin-session auth as every admin route; tenant keys
// are refused. Starting a login is an audited admin action.

// LoginProvider is the sign-in surface one built-in OAuth provider
// exposes to the framework. The buddy engine implements it directly;
// other providers adapt their own device flow to the same shape.
//
// StartSignIn returns the upstream single-use state and the auth URL
// the operator opens. PollSignIn checks once whether the sign-in
// finished: done with the minted account, not done (still pending),
// or an error. StoreSignInAccount persists the account under the
// provider's own name and returns its label. Implementations must
// never put the state, the auth URL, or a credential into an error
// message: the framework logs and reports only sanitized reasons.
type LoginProvider interface {
	StartSignIn(ctx context.Context) (state, authURL string, err error)
	PollSignIn(ctx context.Context, state string) (account *auth.Auth, done bool, err error)
	StoreSignInAccount(account *auth.Auth) (label string, err error)
}

// LoginCodeSubmitter is implemented by a LoginProvider whose sign-in ends
// with a value the operator pastes back from the provider's page (Claude's
// code#state). The framework hands the attempt's upstream state together
// with the pasted text. The provider validates the pair and records the
// code for the attempt's poller, which then completes the sign-in as usual.
// Errors must not echo the pasted value or the state.
type LoginCodeSubmitter interface {
	SubmitSignInCode(state, pasted string) error
}

// LoginRegistration wires one provider into the login framework.
//
// OnComplete is the activation hook: it runs after the account is
// stored and is where the provider reconciles/registers its engine
// live (the way ProviderSync does for custom providers) so the first
// sign-in serves requests without a restart. A nil hook — or a hook
// that returns an error — means the account is stored but only active
// after a restart, and the attempt reports restart_required so the
// panel states that honestly instead of implying live activation.
type LoginRegistration struct {
	Provider   LoginProvider
	OnComplete func(ctx context.Context, provider string, account *auth.Auth) error
}

// WithLoginProviders registers built-in OAuth providers for panel
// sign-in, keyed by provider name. Names are canonicalized, so the
// registration key, the route name, and the stored account's provider
// must agree after canonicalization.
func WithLoginProviders(providers map[string]LoginRegistration) ServerOption {
	return func(s *Server) {
		for name, reg := range providers {
			if reg.Provider == nil {
				continue
			}
			s.login.register(name, reg)
		}
	}
}

const (
	// loginAttemptMaxTTL caps an attempt at the upstream poll window.
	loginAttemptMaxTTL = 5 * time.Minute
	loginPollInterval  = 5 * time.Second
	// loginStartTimeout bounds the upstream state request; the poller
	// itself is bounded by the attempt TTL.
	loginStartTimeout = 30 * time.Second
	// loginActivateTimeout bounds the OnComplete hook.
	loginActivateTimeout = 30 * time.Second
)

type providerLoginAttempt struct {
	id        string
	provider  string
	state     string // upstream secret; wiped on any terminal transition
	expiresAt time.Time
	// status is pending, complete, expired, or failed. finishing marks
	// the brief window where the account is being stored/activated;
	// the attempt already counts as single-use spent then.
	status          string
	finishing       bool
	account         string // stored account label, complete only
	reason          string // sanitized failure reason, failed only
	restartRequired bool
	cancel          context.CancelFunc
}

type providerLoginManager struct {
	mu           sync.Mutex
	providers    map[string]LoginRegistration
	attempts     map[string]*providerLoginAttempt
	pollInterval time.Duration
	ttl          time.Duration
	now          func() time.Time
}

func newProviderLoginManager() *providerLoginManager {
	return &providerLoginManager{
		providers:    map[string]LoginRegistration{},
		attempts:     map[string]*providerLoginAttempt{},
		pollInterval: loginPollInterval,
		ttl:          loginAttemptMaxTTL,
		now:          time.Now,
	}
}

func (m *providerLoginManager) register(name string, reg LoginRegistration) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.providers[multi.CanonicalProviderName(name)] = reg
}

// supported reports whether the panel may offer sign-in for name.
func (m *providerLoginManager) supported(name string) bool {
	if m == nil {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	_, ok := m.providers[multi.CanonicalProviderName(name)]
	return ok
}

// registeredNames lists the login-capable providers, sorted, so the
// admin listing can show one even before its first account exists.
func (m *providerLoginManager) registeredNames() []string {
	if m == nil {
		return nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	names := make([]string, 0, len(m.providers))
	for name := range m.providers {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

func (m *providerLoginManager) registration(name string) (LoginRegistration, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	reg, ok := m.providers[name]
	return reg, ok
}

// purgeLocked drops terminal attempts one TTL past expiry, so a status
// read shortly after completion still answers instead of 404ing, but
// records do not accumulate forever. Caller holds m.mu.
func (m *providerLoginManager) purgeLocked() {
	cutoff := m.now().Add(-m.ttl)
	for id, att := range m.attempts {
		if att.status != "pending" && att.expiresAt.Before(cutoff) {
			delete(m.attempts, id)
		}
	}
}

// lookupLocked returns the attempt only when it belongs to provider: an
// attempt_id presented under another provider's name is simply not
// found, so attempts cannot be probed or completed cross-provider.
// Caller holds m.mu.
func (m *providerLoginManager) lookupLocked(provider, id string) *providerLoginAttempt {
	att := m.attempts[id]
	if att == nil || att.provider != provider {
		return nil
	}
	return att
}

func newProviderLoginAttemptID() (string, error) {
	var buf [32]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf[:]), nil
}

// handleAdminProviderLoginStart starts a sign-in attempt. The auth URL
// is returned here and nowhere else; it is not retained server-side.
func (s *Server) handleAdminProviderLoginStart(w http.ResponseWriter, r *http.Request) {
	name := multi.CanonicalProviderName(r.PathValue("name"))
	reg, ok := s.login.registration(name)
	if !ok {
		writeError(w, &apiError{http.StatusNotImplemented,
			fmt.Sprintf("login for provider %q is not supported yet", name),
			"invalid_request_error", "login_not_supported"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), loginStartTimeout)
	state, authURL, err := reg.Provider.StartSignIn(ctx)
	cancel()
	// The panel opens this URL in a browser tab; only ever hand it an
	// absolute http(s) URL, whatever upstream returned.
	if parsed, perr := url.Parse(authURL); perr != nil || parsed.Host == "" ||
		(parsed.Scheme != "http" && parsed.Scheme != "https") {
		err = fmt.Errorf("provider returned an unusable auth URL")
	}
	if err != nil || state == "" || authURL == "" {
		// Never log or echo the provider error: it may embed the
		// upstream request URL. The provider name is enough to debug.
		slog.Warn("provider login start failed", "provider", name)
		writeError(w, &apiError{http.StatusBadGateway,
			"could not start sign-in with the provider; try again",
			"server_error", "login_start_failed"})
		return
	}
	id, err := newProviderLoginAttemptID()
	if err != nil {
		writeError(w, &apiError{http.StatusInternalServerError,
			"could not start sign-in; try again", "server_error", "login_start_failed"})
		return
	}
	ttl := s.login.ttl
	if ttl <= 0 || ttl > loginAttemptMaxTTL {
		ttl = loginAttemptMaxTTL
	}
	// Snapshot the start-response fields before the attempt is
	// published and the poller starts: restartRequired is mutable
	// (completion rewrites it under the lock), so reading it off att
	// after the goroutine spawn would race that write.
	expiresAt := s.login.now().Add(ttl)
	restartRequired := reg.OnComplete == nil
	att := &providerLoginAttempt{
		id:              id,
		provider:        name,
		state:           state,
		expiresAt:       expiresAt,
		status:          "pending",
		restartRequired: restartRequired,
	}
	pollCtx, pollCancel := context.WithTimeout(context.Background(), ttl)
	att.cancel = pollCancel
	s.login.mu.Lock()
	s.login.purgeLocked()
	s.login.attempts[id] = att
	s.login.mu.Unlock()

	s.audit("provider.login.start", name, "")
	go s.runLoginAttempt(pollCtx, att, reg)

	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusCreated)
	_, manualCode := reg.Provider.(LoginCodeSubmitter)
	writeJSON(w, map[string]any{
		"object":           "admin_provider_login",
		"provider":         name,
		"attempt_id":       id,
		"auth_url":         authURL,
		"expires_at":       expiresAt.UTC().Format(time.RFC3339),
		"status":           "pending",
		"restart_required": restartRequired,
		"code_submit":      manualCode,
	})
}

// handleAdminProviderLoginCode accepts the pasted code of a manual-paste
// sign-in. The code goes straight to the provider and is never stored on
// the router or logged; the attempt's poller performs the exchange and
// completes or fails the attempt. Only a pending, unexpired attempt takes
// a code, and the provider accepts one code per attempt.
func (s *Server) handleAdminProviderLoginCode(w http.ResponseWriter, r *http.Request) {
	name := multi.CanonicalProviderName(r.PathValue("name"))
	id := r.PathValue("attempt_id")
	reg, ok := s.login.registration(name)
	if !ok {
		writeError(w, &apiError{http.StatusNotImplemented,
			fmt.Sprintf("login for provider %q is not supported yet", name),
			"invalid_request_error", "login_not_supported"})
		return
	}
	submitter, ok := reg.Provider.(LoginCodeSubmitter)
	if !ok {
		writeError(w, &apiError{http.StatusNotImplemented,
			fmt.Sprintf("login for provider %q does not take a pasted code", name),
			"invalid_request_error", "login_code_not_supported"})
		return
	}
	var req struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	pasted := strings.TrimSpace(req.Code)
	if pasted == "" {
		writeError(w, &apiError{http.StatusBadRequest,
			"paste the code from the sign-in page", "invalid_request_error", "missing_login_code"})
		return
	}

	s.login.mu.Lock()
	s.login.purgeLocked()
	att := s.login.lookupLocked(name, id)
	var state string
	pending := att != nil && att.status == "pending" && !att.finishing && !s.login.now().After(att.expiresAt)
	if pending {
		state = att.state
	}
	s.login.mu.Unlock()
	if att == nil {
		writeError(w, &apiError{http.StatusNotFound,
			"login attempt not found", "invalid_request_error", "login_attempt_not_found"})
		return
	}
	if !pending {
		writeError(w, &apiError{http.StatusConflict,
			"this sign-in attempt is no longer pending; start a new one",
			"invalid_request_error", "login_attempt_closed"})
		return
	}
	if err := submitter.SubmitSignInCode(state, pasted); err != nil {
		// The provider's reason can describe the mismatch, but never the
		// pasted value or the state, so the message stays generic.
		writeError(w, &apiError{http.StatusBadRequest,
			"the code was not accepted; paste the full code#state from the sign-in page",
			"invalid_request_error", "login_code_rejected"})
		return
	}
	s.audit("provider.login.code", name, "")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusAccepted)
	writeJSON(w, map[string]any{
		"object":     "admin_provider_login",
		"provider":   name,
		"attempt_id": id,
		"status":     "pending",
	})
}

// handleAdminProviderLoginStatus reports one attempt. It never returns
// the auth URL or the upstream state.
func (s *Server) handleAdminProviderLoginStatus(w http.ResponseWriter, r *http.Request) {
	name := multi.CanonicalProviderName(r.PathValue("name"))
	id := r.PathValue("attempt_id")
	s.login.mu.Lock()
	s.login.purgeLocked()
	att := s.login.lookupLocked(name, id)
	if att != nil && att.status == "pending" && !att.finishing && s.login.now().After(att.expiresAt) {
		att.status = "expired"
		att.state = ""
	}
	var resp map[string]any
	if att != nil {
		resp = map[string]any{
			"object":           "admin_provider_login",
			"provider":         att.provider,
			"attempt_id":       att.id,
			"status":           att.status,
			"expires_at":       att.expiresAt.UTC().Format(time.RFC3339),
			"restart_required": att.restartRequired,
		}
		if att.status == "complete" {
			resp["account"] = att.account
		}
		if att.status == "failed" {
			resp["reason"] = att.reason
		}
	}
	s.login.mu.Unlock()
	if resp == nil {
		writeError(w, &apiError{http.StatusNotFound,
			"login attempt not found", "invalid_request_error", "login_attempt_not_found"})
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, resp)
}

// handleAdminProviderLoginCancel cancels a pending attempt: the poller
// stops, the state is discarded, and the record is removed. Cancelling
// a terminal attempt just removes its record and reports its status.
func (s *Server) handleAdminProviderLoginCancel(w http.ResponseWriter, r *http.Request) {
	name := multi.CanonicalProviderName(r.PathValue("name"))
	id := r.PathValue("attempt_id")
	s.login.mu.Lock()
	att := s.login.lookupLocked(name, id)
	if att == nil {
		s.login.mu.Unlock()
		writeError(w, &apiError{http.StatusNotFound,
			"login attempt not found", "invalid_request_error", "login_attempt_not_found"})
		return
	}
	if att.finishing {
		s.login.mu.Unlock()
		writeError(w, &apiError{http.StatusConflict,
			"login is already completing and cannot be cancelled",
			"invalid_request_error", "login_attempt_finishing"})
		return
	}
	status := att.status
	att.state = ""
	delete(s.login.attempts, id)
	cancel := att.cancel
	s.login.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if status == "pending" {
		status = "cancelled"
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, map[string]any{
		"object":     "admin_provider_login",
		"provider":   name,
		"attempt_id": id,
		"status":     status,
	})
}

// runLoginAttempt is the server-side poller. It polls upstream until
// the sign-in completes, fails, expires, or is cancelled, independent
// of whether the panel tab stays open.
func (s *Server) runLoginAttempt(ctx context.Context, att *providerLoginAttempt, reg LoginRegistration) {
	interval := s.login.pollInterval
	if interval <= 0 {
		interval = loginPollInterval
	}
	for {
		// Snapshot the state under the lock; a cancel or expiry wipes
		// it, which is also the signal to stop polling.
		s.login.mu.Lock()
		still := s.login.attempts[att.id] == att && att.status == "pending" && !att.finishing
		state := att.state
		s.login.mu.Unlock()
		if !still || state == "" {
			return
		}
		if s.login.now().After(att.expiresAt) {
			s.finishLoginAttempt(att, "expired", "", "")
			return
		}

		account, done, err := reg.Provider.PollSignIn(ctx, state)
		switch {
		case err != nil:
			if ctx.Err() != nil {
				// Cancel removes the record first, so a surviving
				// record here means the TTL ran out.
				s.finishLoginAttempt(att, "expired", "", "")
				return
			}
			slog.Warn("provider login poll failed", "provider", att.provider)
			s.finishLoginAttempt(att, "failed", "", "the provider sign-in could not be completed")
			return
		case done:
			s.completeLoginAttempt(att, reg, account)
			return
		}

		select {
		case <-ctx.Done():
			s.finishLoginAttempt(att, "expired", "", "")
			return
		case <-time.After(interval):
		}
	}
}

// finishLoginAttempt moves a pending attempt to a terminal status and
// wipes its state. It is a no-op when the attempt was cancelled or
// already finished, which is what makes completion single-use.
func (s *Server) finishLoginAttempt(att *providerLoginAttempt, status, account, reason string) {
	s.login.mu.Lock()
	defer s.login.mu.Unlock()
	if s.login.attempts[att.id] != att || att.status != "pending" || att.finishing {
		return
	}
	att.status = status
	att.account = account
	att.reason = reason
	att.state = ""
}

// completeLoginAttempt stores the minted account and runs the
// activation hook. The attempt is claimed (finishing, state wiped)
// before any store write, so a concurrent cancel or second completion
// cannot replay it.
func (s *Server) completeLoginAttempt(att *providerLoginAttempt, reg LoginRegistration, account *auth.Auth) {
	// Provider binding: an attempt started for one provider can only
	// ever store that provider's account (wrong-host guard).
	if account == nil || multi.CanonicalProviderName(account.Provider) != att.provider {
		slog.Warn("provider login returned an account for another provider", "provider", att.provider)
		s.finishLoginAttempt(att, "failed", "", "the provider returned an account for a different provider")
		return
	}
	s.login.mu.Lock()
	if s.login.attempts[att.id] != att || att.status != "pending" || att.finishing {
		s.login.mu.Unlock()
		return
	}
	att.finishing = true
	att.state = ""
	s.login.mu.Unlock()

	label, err := reg.Provider.StoreSignInAccount(account)
	if err != nil {
		slog.Warn("provider login account store failed", "provider", att.provider, "err", err)
		s.login.mu.Lock()
		att.finishing = false
		s.login.mu.Unlock()
		s.finishLoginAttempt(att, "failed", "", "the account could not be stored")
		return
	}
	if s.providerStore != nil {
		s.providerStore.InvalidateAccounts()
	}

	restartRequired := true
	if reg.OnComplete != nil {
		ctx, cancel := context.WithTimeout(context.Background(), loginActivateTimeout)
		err := reg.OnComplete(ctx, att.provider, account)
		cancel()
		if err != nil {
			slog.Warn("provider login activation failed; restart required", "provider", att.provider, "err", err)
		} else {
			restartRequired = false
		}
	}

	s.login.mu.Lock()
	att.finishing = false
	att.status = "complete"
	att.account = label
	att.restartRequired = restartRequired
	s.login.mu.Unlock()
	slog.Info("provider login complete", "provider", att.provider, "restart_required", restartRequired)
}
