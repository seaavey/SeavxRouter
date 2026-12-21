// Package claude is the Claude provider. It signs in with the OAuth client
// the Claude Code CLI uses (manual paste of code#state), refreshes its
// access token, and serves the Anthropic Messages API with that
// subscription token.
//
// Protocol values come from the Claude Code 2.1.353 binary and were checked
// against the live endpoints: the authorize/token/profile/usage URLs, the
// refresh and code-exchange bodies, the beta and client headers, and the
// Messages request shape. Anything not listed here is deliberately absent.
package claude

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
)

const (
	claudeClientID     = "9d1c250a-e61b-44d9-88ed-5944d1962f5e"
	claudeAuthorizeURL = "https://claude.com/cai/oauth/authorize"
	claudeRedirectURI  = "https://platform.claude.com/oauth/code/callback"
	// claudeScopes is requested at sign-in; refreshScopes at refresh time,
	// matching what the CLI sends for each grant.
	claudeScopes  = "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload user:plugins user:privacy_consents:write org:desktop_config"
	refreshScopes = "user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload user:plugins"

	defaultAPIBase   = "https://api.anthropic.com"
	defaultOAuthBase = "https://platform.claude.com"

	claudeVersion    = "2.1.353"
	claudeUserAgent  = "claude-cli/" + claudeVersion + " (external, cli)"
	anthropicVersion = "2023-06-01"
	// claudeBeta is the beta set that the OAuth subscription token needs
	// for the Messages, models and usage endpoints.
	claudeBeta = "claude-code-20250219,oauth-2025-04-20"

	// fallbackModel is the default when the account's catalog cannot say.
	fallbackModel = "claude-sonnet-5-5"
	// defaultMaxTokens fills max_tokens, which the Messages API requires.
	defaultMaxTokens = 8192

	modelsTTL   = 5 * time.Minute
	quotaTTL    = time.Minute
	signInTTL   = 15 * time.Minute
	refreshLead = 3 * time.Minute
)

var (
	errNoAccounts           = errors.New("no claude accounts")
	errSignInUnknown        = errors.New("sign-in attempt is unknown or expired")
	errCodeAlreadySubmitted = errors.New("a code was already submitted for this sign-in")
)

// Engine serves the Claude provider: a pool of OAuth accounts, the model
// catalog, streamed chat, and per-account usage. The sign-in engine is the
// same type with an empty pool; it only runs the login exchange.
type Engine struct {
	Store        auth.AuthStore
	HTTP         *http.Client
	APIBase      string
	OAuthBase    string
	DefaultModel string

	auth.AccountRotation

	catalog *backend.Catalog[[]backend.Model]

	quotaMu sync.Mutex
	quotas  map[*auth.Auth]quotaEntry

	signMu  sync.Mutex
	signIns map[string]*signIn

	backend.QuotaTracker
}

type quotaEntry struct {
	windows []auth.QuotaWindow
	at      time.Time
}

// signIn is one pending manual-paste sign-in, keyed by its upstream state.
// The verifier never leaves the engine; code is set once by SubmitSignInCode
// and consumed by the attempt's poller.
type signIn struct {
	verifier  string
	code      string
	createdAt time.Time
}

func newEngine(store auth.AuthStore) *Engine {
	return &Engine{
		Store:     store,
		HTTP:      backend.NewHTTPClient(),
		APIBase:   defaultAPIBase,
		OAuthBase: defaultOAuthBase,
		quotas:    map[*auth.Auth]quotaEntry{},
		signIns:   map[string]*signIn{},
	}
}

// NewEngine builds the serving engine over the stored Claude accounts.
func NewEngine(store auth.AuthStore, auths []*auth.Auth) (*Engine, error) {
	if len(auths) == 0 {
		return nil, errNoAccounts
	}
	e := newEngine(store)
	e.Init(store, "claude", auths)
	e.catalog = backend.NewCatalog("claude", modelsTTL, e.fetchModels)
	return e, nil
}

// NewSignInEngine builds the account-less engine the panel login framework
// drives. It must not be registered as a serving backend.
func NewSignInEngine(store auth.AuthStore) *Engine {
	e := newEngine(store)
	e.Init(store, "claude", nil)
	return e
}

func (e *Engine) apiBase() string {
	if e.APIBase != "" {
		return e.APIBase
	}
	return defaultAPIBase
}

func (e *Engine) oauthBase() string {
	if e.OAuthBase != "" {
		return e.OAuthBase
	}
	return defaultOAuthBase
}

// Default returns the configured model, else the catalog's preferred model.
func (e *Engine) Default() string {
	if e.DefaultModel != "" {
		return e.DefaultModel
	}
	if e.catalog == nil {
		return fallbackModel
	}
	models, ok := e.catalog.Last()
	if !ok {
		ctx, cancel := context.WithTimeout(context.Background(), backend.DefaultFetchTimeout)
		defer cancel()
		models, _ = e.catalog.Get(ctx)
	}
	return preferredDefault(models)
}

func preferredDefault(models []backend.Model) string {
	for _, m := range models {
		if m.ID == fallbackModel {
			return m.ID
		}
	}
	if len(models) > 0 {
		return models[0].ID
	}
	return fallbackModel
}

// Models returns the cached catalog, refreshing it from upstream as needed.
func (e *Engine) Models(ctx context.Context) ([]backend.Model, error) {
	return e.catalog.Get(ctx)
}

// HasModel reports whether the catalog lists id.
func (e *Engine) HasModel(ctx context.Context, id string) bool {
	models, err := e.Models(ctx)
	if err != nil {
		return false
	}
	for _, m := range models {
		if m.ID == id {
			return true
		}
	}
	return false
}

// Check verifies each account against upstream, bypassing the catalog cache.
func (e *Engine) Check(ctx context.Context) []backend.AccountCheck {
	auths := e.Snapshot()
	out := make([]backend.AccountCheck, 0, len(auths))
	for _, a := range auths {
		start := time.Now()
		models, err := e.modelsWith(ctx, a)
		e.Track(a, err)
		out = append(out, backend.AccountCheck{
			Account:   a.Label(),
			AccountID: a.AccountID,
			Models:    models,
			Err:       err,
			Latency:   time.Since(start),
		})
	}
	return out
}

func (e *Engine) fetchModels(ctx context.Context) ([]backend.Model, error) {
	n := e.Count()
	if n == 0 {
		return nil, errNoAccounts
	}
	var lastErr error
	for i := 0; i < n; i++ {
		a := e.Pick()
		models, err := e.modelsWith(ctx, a)
		e.Track(a, err)
		if err == nil {
			return models, nil
		}
		lastErr = err
		if ctx.Err() != nil || !(backend.IsQuotaError(err) || backend.IsAuthError(err)) {
			return nil, err
		}
	}
	return nil, lastErr
}

func (e *Engine) modelsWith(ctx context.Context, a *auth.Auth) ([]backend.Model, error) {
	var data struct {
		Data []struct {
			ID          string `json:"id"`
			DisplayName string `json:"display_name"`
			Type        string `json:"type"`
		} `json:"data"`
	}
	if err := e.getJSON(ctx, a, e.apiBase()+"/v1/models?limit=1000", &data); err != nil {
		return nil, err
	}
	models := make([]backend.Model, 0, len(data.Data))
	for _, m := range data.Data {
		if m.ID == "" || (m.Type != "" && m.Type != "model") {
			continue
		}
		name := m.DisplayName
		if name == "" {
			name = m.ID
		}
		models = append(models, backend.Model{ID: m.ID, Name: name})
	}
	if len(models) == 0 {
		return nil, errors.New("claude /v1/models returned no models")
	}
	return models, nil
}

// Complete runs one non-streaming prompt through the Messages path.
func (e *Engine) Complete(ctx context.Context, model, prompt string) (*backend.Result, error) {
	res, err := e.Chat(ctx, &backend.ChatRequest{
		Model:    model,
		Messages: []backend.ChatMessage{{Role: "user", Content: prompt}},
	}, nil)
	if err != nil {
		return nil, err
	}
	return &backend.Result{Status: "SUCCESS", Response: res.Content, Usage: res.Usage}, nil
}

// Stream runs one prompt and reports text as it arrives.
func (e *Engine) Stream(ctx context.Context, model, prompt string, onDelta func(string)) (*backend.Result, error) {
	return backend.StreamViaChat(ctx, e, model, prompt, onDelta)
}

// Chat always streams upstream and folds the SSE events into one result, so
// streaming and non-streaming callers share a single wire path.
func (e *Engine) Chat(ctx context.Context, req *backend.ChatRequest, onDelta func(backend.ChatDelta)) (*backend.ChatResult, error) {
	model := req.Model
	if model == "" {
		model = e.Default()
	}
	data, err := json.Marshal(buildMessagesRequest(model, req))
	if err != nil {
		return nil, err
	}
	var lastErr error
	for i, n := 0, e.Count(); i < n; i++ {
		a := e.Pick()
		result, started, err := e.chatOnce(ctx, a, data, onDelta)
		e.Track(a, err)
		if err == nil {
			result.Account = a.Label()
			return result, nil
		}
		lastErr = err
		if started || ctx.Err() != nil || !(backend.IsQuotaError(err) || backend.IsAuthError(err)) {
			return nil, err
		}
		slog.Warn("claude account failed, trying next", "account", a.Label(), "err", err)
	}
	if lastErr == nil {
		lastErr = errNoAccounts
	}
	return nil, lastErr
}

func (e *Engine) chatOnce(ctx context.Context, a *auth.Auth, data []byte, onDelta func(backend.ChatDelta)) (*backend.ChatResult, bool, error) {
	s := &stream{onDelta: onDelta}
	err := e.postSSE(ctx, a, data, func(reader *bufio.Reader, _ *http.Response) error {
		return s.read(reader)
	})
	if err != nil {
		return nil, s.started, err
	}
	if err := ctx.Err(); err != nil {
		return nil, s.started, err
	}
	return s.result(), s.started, nil
}

// postSSE sends one streaming Messages request for one account. The shared
// backend helper owns the single 401 retry; the token fetch and headers run
// per attempt, so the retry picks up a freshly refreshed token.
func (e *Engine) postSSE(ctx context.Context, a *auth.Auth, data []byte, consume backend.SSEConsumer) error {
	build := func() (*http.Request, error) {
		token, err := e.token(ctx, a)
		if err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, e.apiBase()+"/v1/messages?beta=true", bytes.NewReader(data))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		setHeaders(req, token, true)
		return req, nil
	}
	return backend.PostSSE(ctx, e.HTTP, build, func() { e.expire(a) }, consume)
}

// getJSON fetches one JSON document for one account, with the same single
// 401 retry as the streaming path.
func (e *Engine) getJSON(ctx context.Context, a *auth.Auth, target string, out any) error {
	for attempt := 0; ; attempt++ {
		token, err := e.token(ctx, a)
		if err != nil {
			return err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
		if err != nil {
			return err
		}
		setHeaders(req, token, false)
		resp, err := e.HTTP.Do(req)
		if err != nil {
			return err
		}
		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 {
			resp.Body.Close()
			e.expire(a)
			continue
		}
		if resp.StatusCode != http.StatusOK {
			err := backend.APIHTTPError(resp)
			resp.Body.Close()
			return err
		}
		err = json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(out)
		resp.Body.Close()
		return err
	}
}

func setHeaders(req *http.Request, token string, stream bool) {
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Anthropic-Version", anthropicVersion)
	req.Header.Set("Anthropic-Beta", claudeBeta)
	req.Header.Set("Anthropic-Dangerous-Direct-Browser-Access", "true")
	req.Header.Set("User-Agent", claudeUserAgent)
	req.Header.Set("X-App", "cli")
	if stream {
		req.Header.Set("Accept", "text/event-stream")
	} else {
		req.Header.Set("Accept", "application/json")
	}
}

// expire clears an account's access-token expiry so the next token call
// refreshes it, which is how a 401 is recovered.
func (e *Engine) expire(a *auth.Auth) {
	e.WithLock(func() { a.Expiry = time.Time{} })
}

func (e *Engine) token(ctx context.Context, a *auth.Auth) (string, error) {
	var (
		token string
		err   error
	)
	e.WithLock(func() { token, err = e.tokenLocked(ctx, a) })
	return token, err
}

// tokenLocked refreshes one account's access token when it is near expiry.
// Claude rotates the refresh token on every use, so the new one is persisted.
// The rotation lock is held.
func (e *Engine) tokenLocked(ctx context.Context, a *auth.Auth) (string, error) {
	if a.Expiry.After(time.Now().Add(refreshLead)) {
		return a.AccessToken, nil
	}
	tok, err := e.tokenRequest(ctx, map[string]any{
		"grant_type":    "refresh_token",
		"refresh_token": a.RefreshToken,
		"client_id":     claudeClientID,
		"scope":         refreshScopes,
	})
	if err != nil {
		return "", err
	}
	a.AccessToken = tok.AccessToken
	a.Expiry = time.Now().Add(tokenLifetime(tok))
	if tok.RefreshToken != "" {
		a.RefreshToken = tok.RefreshToken
	}
	if err := e.Store.Save(e.Current()); err != nil {
		slog.Warn("could not persist refreshed claude token", "err", err)
	}
	return a.AccessToken, nil
}

type tokenResponse struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
	Error        string `json:"error"`
}

func tokenLifetime(tok *tokenResponse) time.Duration {
	if tok.ExpiresIn <= 0 {
		return time.Hour
	}
	return time.Duration(tok.ExpiresIn) * time.Second
}

// tokenRequest posts one grant to the OAuth token endpoint. A refused grant
// is reported as an authentication failure, so combos and account rotation
// treat it like a dead credential; the response body is never echoed.
func (e *Engine) tokenRequest(ctx context.Context, body map[string]any) (*tokenResponse, error) {
	data, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, e.oauthBase()+"/v1/oauth/token", bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", claudeUserAgent)
	resp, err := e.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var tok tokenResponse
	decodeErr := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&tok)
	if resp.StatusCode != http.StatusOK || tok.Error != "" {
		status := resp.StatusCode
		if status == http.StatusOK || status == http.StatusBadRequest || status == http.StatusForbidden {
			status = http.StatusUnauthorized
		}
		msg := fmt.Sprintf("claude token endpoint refused the grant (HTTP %d)", resp.StatusCode)
		if tok.Error != "" {
			msg += ": " + tok.Error
		}
		return nil, &backend.HTTPError{Status: status, Message: msg}
	}
	if decodeErr != nil || tok.AccessToken == "" {
		return nil, errors.New("claude token endpoint returned an unusable response")
	}
	return &tok, nil
}

type profileResponse struct {
	Account struct {
		UUID         string `json:"uuid"`
		Email        string `json:"email"`
		HasClaudeMax bool   `json:"has_claude_max"`
		HasClaudePro bool   `json:"has_claude_pro"`
	} `json:"account"`
	Organization struct {
		UUID          string `json:"uuid"`
		RateLimitTier string `json:"rate_limit_tier"`
	} `json:"organization"`
}

func (e *Engine) fetchProfile(ctx context.Context, accessToken string) (*profileResponse, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, e.apiBase()+"/api/oauth/profile", nil)
	if err != nil {
		return nil, err
	}
	setHeaders(req, accessToken, false)
	resp, err := e.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, backend.APIHTTPError(resp)
	}
	var profile profileResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&profile); err != nil {
		return nil, err
	}
	if profile.Account.UUID == "" {
		return nil, errors.New("claude profile has no account")
	}
	return &profile, nil
}

// StartSignIn prepares a manual-paste sign-in. It returns the upstream state
// (kept server-side for the poller) and the authorize URL the operator opens.
func (e *Engine) StartSignIn(ctx context.Context) (state, authURL string, err error) {
	verifier, err := randomToken()
	if err != nil {
		return "", "", err
	}
	state, err = randomToken()
	if err != nil {
		return "", "", err
	}
	now := time.Now()
	e.signMu.Lock()
	for k, v := range e.signIns {
		if now.Sub(v.createdAt) > signInTTL {
			delete(e.signIns, k)
		}
	}
	e.signIns[state] = &signIn{verifier: verifier, createdAt: now}
	e.signMu.Unlock()

	sum := sha256.Sum256([]byte(verifier))
	params := url.Values{
		"code":                  {"true"},
		"client_id":             {claudeClientID},
		"response_type":         {"code"},
		"redirect_uri":          {claudeRedirectURI},
		"scope":                 {claudeScopes},
		"code_challenge":        {base64.RawURLEncoding.EncodeToString(sum[:])},
		"code_challenge_method": {"S256"},
		"state":                 {state},
	}
	return state, claudeAuthorizeURL + "?" + params.Encode(), nil
}

// SubmitSignInCode accepts the code#state string the sign-in page shows. The
// pasted state must match the attempt's state, and the code is recorded for
// the attempt's poller to exchange. It is accepted once per attempt.
func (e *Engine) SubmitSignInCode(state, pasted string) error {
	pasted = strings.TrimSpace(pasted)
	i := strings.LastIndex(pasted, "#")
	if i <= 0 || i == len(pasted)-1 {
		return errors.New("expected code#state from the sign-in page")
	}
	code, gotState := pasted[:i], pasted[i+1:]
	if subtle.ConstantTimeCompare([]byte(gotState), []byte(state)) != 1 {
		return errors.New("state does not match this sign-in attempt")
	}
	e.signMu.Lock()
	defer e.signMu.Unlock()
	att := e.signIns[state]
	if att == nil {
		return errSignInUnknown
	}
	if att.code != "" {
		return errCodeAlreadySubmitted
	}
	att.code = code
	return nil
}

// PollSignIn checks once whether a submitted code is waiting. It exchanges
// the code, reads the profile, and returns the account. The attempt is
// consumed as soon as the exchange starts, so a code is used at most once.
func (e *Engine) PollSignIn(ctx context.Context, state string) (*auth.Auth, bool, error) {
	e.signMu.Lock()
	att := e.signIns[state]
	if att == nil {
		e.signMu.Unlock()
		return nil, false, errSignInUnknown
	}
	if att.code == "" {
		e.signMu.Unlock()
		return nil, false, nil
	}
	code, verifier := att.code, att.verifier
	delete(e.signIns, state)
	e.signMu.Unlock()

	tok, err := e.tokenRequest(ctx, map[string]any{
		"grant_type":    "authorization_code",
		"code":          code,
		"redirect_uri":  claudeRedirectURI,
		"client_id":     claudeClientID,
		"code_verifier": verifier,
		"state":         state,
	})
	if err != nil {
		return nil, false, err
	}
	if tok.RefreshToken == "" {
		return nil, false, errors.New("claude sign-in returned no refresh token")
	}
	profile, err := e.fetchProfile(ctx, tok.AccessToken)
	if err != nil {
		return nil, false, err
	}
	return &auth.Auth{
		Provider:     "claude",
		AccessToken:  tok.AccessToken,
		RefreshToken: tok.RefreshToken,
		Expiry:       time.Now().Add(tokenLifetime(tok)),
		Email:        profile.Account.Email,
		AccountID:    profile.Account.UUID,
		Tier:         planTier(profile),
	}, true, nil
}

func planTier(p *profileResponse) string {
	switch {
	case p.Account.HasClaudeMax:
		return "max"
	case p.Account.HasClaudePro:
		return "pro"
	}
	return p.Organization.RateLimitTier
}

// StoreSignInAccount persists a completed sign-in. Save merges by account
// identity, so signing in again replaces that account in place.
func (e *Engine) StoreSignInAccount(acct *auth.Auth) (string, error) {
	if acct == nil || acct.Provider != "claude" {
		return "", errors.New("claude sign-in: refusing to store an account for another provider")
	}
	if err := e.Store.Save([]*auth.Auth{acct}); err != nil {
		return "", err
	}
	return acct.Label(), nil
}

// Quota reports per-account availability for GET /v1/quota, including the
// 5-hour and weekly windows from the usage endpoint.
func (e *Engine) Quota() auth.ProviderQuota {
	auths := e.Snapshot()
	windows := backend.ForEachAccount(auths, e.accountQuotaWindows)
	return e.ProviderQuota("claude", e.Default(), auths, func(a *auth.Auth, ac *auth.AccountQuota) {
		if w := windows[a]; len(w) > 0 {
			ac.Windows = append([]auth.QuotaWindow(nil), w...)
		}
	})
}

func (e *Engine) accountQuotaWindows(ctx context.Context, a *auth.Auth) []auth.QuotaWindow {
	e.quotaMu.Lock()
	snap, has := e.quotas[a]
	e.quotaMu.Unlock()
	if has && time.Since(snap.at) < quotaTTL {
		return snap.windows
	}
	windows, err := e.fetchUsage(ctx, a)
	if err != nil {
		slog.Warn("claude usage fetch failed", "account", a.Label(), "err", err)
		if has {
			return snap.windows
		}
		return nil
	}
	e.quotaMu.Lock()
	e.quotas[a] = quotaEntry{windows: windows, at: time.Now()}
	e.quotaMu.Unlock()
	return windows
}

type usageWindow struct {
	Utilization float64 `json:"utilization"`
	ResetsAt    string  `json:"resets_at"`
}

// fetchUsage reads the subscription usage windows. Utilization is taken as
// a 0-100 percentage, the unit its field name implies.
func (e *Engine) fetchUsage(ctx context.Context, a *auth.Auth) ([]auth.QuotaWindow, error) {
	var data struct {
		FiveHour *usageWindow `json:"five_hour"`
		SevenDay *usageWindow `json:"seven_day"`
	}
	if err := e.getJSON(ctx, a, e.apiBase()+"/api/oauth/usage", &data); err != nil {
		return nil, err
	}
	windows := []auth.QuotaWindow{}
	if w, ok := usageQuotaWindow("5h", 5*60, data.FiveHour); ok {
		windows = append(windows, w)
	}
	if w, ok := usageQuotaWindow("weekly", 7*24*60, data.SevenDay); ok {
		windows = append(windows, w)
	}
	return windows, nil
}

func usageQuotaWindow(name string, minutes int, w *usageWindow) (auth.QuotaWindow, bool) {
	if w == nil {
		return auth.QuotaWindow{}, false
	}
	used := math.Max(0, math.Min(100, w.Utilization))
	qw := auth.QuotaWindow{Name: name, WindowMinutes: minutes, UsedPercent: &used}
	if t, err := time.Parse(time.RFC3339Nano, w.ResetsAt); err == nil {
		utc := t.UTC()
		qw.ResetsAt = &utc
	}
	return qw, true
}

func randomToken() (string, error) {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b[:]), nil
}
