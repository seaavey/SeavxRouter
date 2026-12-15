package httpapi

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
	"seavxrouter/internal/multi"
	"seavxrouter/internal/providers/workbuddy"
)

// stubLoginProvider is a scriptable LoginProvider. Each start mints a
// distinct state/auth URL pair so tests can prove neither value leaks
// into status responses, errors, audit entries, or logs.
type stubLoginProvider struct {
	provider string

	mu       sync.Mutex
	starts   int
	polls    int
	stored   []*auth.Auth
	startErr error
	storeErr error
	pollFn   func(poll int, state string) (*auth.Auth, bool, error)
}

func (p *stubLoginProvider) StartSignIn(context.Context) (string, string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.startErr != nil {
		return "", "", p.startErr
	}
	p.starts++
	state := fmt.Sprintf("state-secret-%d", p.starts)
	return state, "https://example.test/login?state=" + state, nil
}

func (p *stubLoginProvider) PollSignIn(_ context.Context, state string) (*auth.Auth, bool, error) {
	p.mu.Lock()
	p.polls++
	n := p.polls
	fn := p.pollFn
	p.mu.Unlock()
	if fn != nil {
		return fn(n, state)
	}
	return nil, false, nil
}

func (p *stubLoginProvider) StoreSignInAccount(acct *auth.Auth) (string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.storeErr != nil {
		return "", p.storeErr
	}
	p.stored = append(p.stored, acct)
	return acct.Email, nil
}

func (p *stubLoginProvider) pollCount() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.polls
}

func (p *stubLoginProvider) storedCount() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.stored)
}

func newLoginServer(t *testing.T, regs map[string]LoginRegistration) (*Server, http.Handler, *KeyStore, *UsageStore) {
	t.Helper()
	keys := newTestKeyStore(t)
	usage := newTestUsageStore(t)
	s := NewServer(&chatStub{result: &backend.ChatResult{Content: "ok", FinishReason: "stop"}}, "admin", usage,
		WithKeys(keys),
		WithHiddenModelsFile(filepath.Join(t.TempDir(), "hidden-models.txt")),
		WithLoginProviders(regs),
	)
	s.login.pollInterval = 5 * time.Millisecond
	return s, s.Handler(), keys, usage
}

type loginStartResponse struct {
	Provider        string `json:"provider"`
	AttemptID       string `json:"attempt_id"`
	AuthURL         string `json:"auth_url"`
	ExpiresAt       string `json:"expires_at"`
	Status          string `json:"status"`
	RestartRequired bool   `json:"restart_required"`
}

type loginStatusResponse struct {
	Provider        string `json:"provider"`
	AttemptID       string `json:"attempt_id"`
	Status          string `json:"status"`
	Account         string `json:"account"`
	Reason          string `json:"reason"`
	RestartRequired bool   `json:"restart_required"`
}

func startLogin(t *testing.T, h http.Handler, provider string) loginStartResponse {
	t.Helper()
	rec := doRequest(h, "POST", "/v1/admin/providers/"+provider+"/login", "admin", "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("start login %s = %d body %s", provider, rec.Code, rec.Body.String())
	}
	var resp loginStartResponse
	decodeBody(t, rec, &resp)
	if resp.AttemptID == "" || resp.AuthURL == "" || resp.ExpiresAt == "" || resp.Status != "pending" {
		t.Fatalf("start response = %+v", resp)
	}
	return resp
}

func loginStatus(t *testing.T, h http.Handler, provider, id string) (loginStatusResponse, string) {
	t.Helper()
	rec := doRequest(h, "GET", "/v1/admin/providers/"+provider+"/login/"+id, "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("login status = %d body %s", rec.Code, rec.Body.String())
	}
	var resp loginStatusResponse
	decodeBody(t, rec, &resp)
	return resp, rec.Body.String()
}

func waitLoginStatus(t *testing.T, h http.Handler, provider, id, want string) (loginStatusResponse, string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		resp, body := loginStatus(t, h, provider, id)
		if resp.Status == want {
			return resp, body
		}
		if time.Now().After(deadline) {
			t.Fatalf("login status = %q, want %q (body %s)", resp.Status, want, body)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestProviderLoginLifecycleComplete(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"}
	stub.pollFn = func(poll int, state string) (*auth.Auth, bool, error) {
		if poll == 1 {
			return nil, false, nil
		}
		return &auth.Auth{Provider: "stublogin", Email: "op@example.com", AccessToken: "tok-secret"}, true, nil
	}
	var hookMu sync.Mutex
	var hookProvider string
	_, h, _, usage := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {
			Provider: stub,
			OnComplete: func(_ context.Context, provider string, _ *auth.Auth) error {
				hookMu.Lock()
				hookProvider = provider
				hookMu.Unlock()
				return nil
			},
		},
	})

	start := startLogin(t, h, "stublogin")
	if start.RestartRequired {
		t.Fatal("start with activation hook reports restart_required")
	}
	resp, body := waitLoginStatus(t, h, "stublogin", start.AttemptID, "complete")
	if resp.Account != "op@example.com" || resp.RestartRequired {
		t.Fatalf("complete response = %+v", resp)
	}
	// The auth URL, state, and credential are returned exactly once
	// (start) and never again.
	for _, secret := range []string{start.AuthURL, "state-secret", "tok-secret", "auth_url"} {
		if strings.Contains(body, secret) {
			t.Fatalf("status body leaks %q: %s", secret, body)
		}
	}
	if stub.storedCount() != 1 {
		t.Fatalf("stored accounts = %d, want 1", stub.storedCount())
	}
	hookMu.Lock()
	if hookProvider != "stublogin" {
		t.Fatalf("activation hook provider = %q", hookProvider)
	}
	hookMu.Unlock()

	// Single-use: a completed attempt is never polled or stored again.
	polls := stub.pollCount()
	time.Sleep(40 * time.Millisecond)
	if stub.pollCount() != polls || stub.storedCount() != 1 {
		t.Fatalf("completed attempt replayed: polls %d->%d stored %d", polls, stub.pollCount(), stub.storedCount())
	}

	// Starting a login is audited, without state or auth URL.
	entries, err := usage.QueryAudit(10)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, e := range entries {
		if e.Action == "provider.login.start" && e.Target == "stublogin" && e.Actor == "master" {
			found = true
		}
		if strings.Contains(e.Detail+e.Target, "state-secret") || strings.Contains(e.Detail, "example.test") {
			t.Fatalf("audit entry leaks sign-in secret: %+v", e)
		}
	}
	if !found {
		t.Fatalf("no provider.login.start audit entry in %+v", entries)
	}
}

func TestProviderLoginRestartRequiredWithoutHook(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"}
	stub.pollFn = func(int, string) (*auth.Auth, bool, error) {
		return &auth.Auth{Provider: "stublogin", Email: "op@example.com", AccessToken: "tok"}, true, nil
	}
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub}, // no activation hook
	})
	start := startLogin(t, h, "stublogin")
	if !start.RestartRequired {
		t.Fatal("start without activation hook must report restart_required")
	}
	resp, _ := waitLoginStatus(t, h, "stublogin", start.AttemptID, "complete")
	if !resp.RestartRequired {
		t.Fatalf("complete without hook = %+v, want restart_required", resp)
	}
}

func TestProviderLoginHookFailureStillCompletes(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"}
	stub.pollFn = func(int, string) (*auth.Auth, bool, error) {
		return &auth.Auth{Provider: "stublogin", Email: "op@example.com", AccessToken: "tok"}, true, nil
	}
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {
			Provider:   stub,
			OnComplete: func(context.Context, string, *auth.Auth) error { return errors.New("engine build failed") },
		},
	})
	start := startLogin(t, h, "stublogin")
	resp, _ := waitLoginStatus(t, h, "stublogin", start.AttemptID, "complete")
	if !resp.RestartRequired {
		t.Fatalf("hook failure must fall back to restart_required: %+v", resp)
	}
	if stub.storedCount() != 1 {
		t.Fatal("account was not stored before the hook ran")
	}
}

func TestProviderLoginExpired(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"} // pending forever
	s, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub},
	})
	s.login.ttl = 60 * time.Millisecond
	start := startLogin(t, h, "stublogin")
	resp, body := waitLoginStatus(t, h, "stublogin", start.AttemptID, "expired")
	if resp.Account != "" || strings.Contains(body, "state-secret") {
		t.Fatalf("expired response = %s", body)
	}
	polls := stub.pollCount()
	time.Sleep(40 * time.Millisecond)
	if stub.pollCount() != polls {
		t.Fatal("expired attempt kept polling upstream")
	}
	if stub.storedCount() != 0 {
		t.Fatal("expired attempt stored an account")
	}
}

func TestProviderLoginFailedSanitized(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"}
	stub.pollFn = func(_ int, state string) (*auth.Auth, bool, error) {
		// A careless provider error embedding the state must not reach
		// the panel.
		return nil, false, fmt.Errorf("GET https://example.test/token?state=%s failed", state)
	}
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub},
	})
	start := startLogin(t, h, "stublogin")
	resp, body := waitLoginStatus(t, h, "stublogin", start.AttemptID, "failed")
	if resp.Reason == "" {
		t.Fatal("failed attempt carries no reason")
	}
	if strings.Contains(body, "state-secret") || strings.Contains(body, "example.test") {
		t.Fatalf("failed body leaks upstream detail: %s", body)
	}
	if stub.storedCount() != 0 {
		t.Fatal("failed attempt stored an account")
	}
}

func TestProviderLoginCancelStopsPolling(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"} // pending forever
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub},
	})
	start := startLogin(t, h, "stublogin")
	deadline := time.Now().Add(2 * time.Second)
	for stub.pollCount() < 2 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	rec := doRequest(h, "DELETE", "/v1/admin/providers/stublogin/login/"+start.AttemptID, "admin", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"cancelled"`) {
		t.Fatalf("cancel = %d body %s", rec.Code, rec.Body.String())
	}
	polls := stub.pollCount()
	time.Sleep(50 * time.Millisecond)
	if stub.pollCount() != polls {
		t.Fatalf("cancelled attempt kept polling: %d -> %d", polls, stub.pollCount())
	}
	// The record is discarded: status and a second cancel both 404.
	if rec := doRequest(h, "GET", "/v1/admin/providers/stublogin/login/"+start.AttemptID, "admin", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("status after cancel = %d, want 404", rec.Code)
	}
	if rec := doRequest(h, "DELETE", "/v1/admin/providers/stublogin/login/"+start.AttemptID, "admin", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("second cancel = %d, want 404", rec.Code)
	}
}

func TestProviderLoginTenantKeyRefused(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"}
	_, h, keys, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub},
	})
	_, tenantKey, err := keys.Create("acme", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	start := startLogin(t, h, "stublogin")
	for _, tc := range []struct{ method, path string }{
		{"POST", "/v1/admin/providers/stublogin/login"},
		{"GET", "/v1/admin/providers/stublogin/login/" + start.AttemptID},
		{"DELETE", "/v1/admin/providers/stublogin/login/" + start.AttemptID},
	} {
		if rec := doRequest(h, tc.method, tc.path, tenantKey, ""); rec.Code != http.StatusForbidden {
			t.Fatalf("tenant %s %s = %d body %s, want 403", tc.method, tc.path, rec.Code, rec.Body.String())
		}
	}
	// The tenant's cancel attempt must not have disturbed the attempt.
	if resp, _ := loginStatus(t, h, "stublogin", start.AttemptID); resp.Status != "pending" {
		t.Fatalf("attempt after tenant probes = %q, want pending", resp.Status)
	}
	doRequest(h, "DELETE", "/v1/admin/providers/stublogin/login/"+start.AttemptID, "admin", "")
}

func TestProviderLoginUnregisteredRefuses(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"}
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub},
	})
	// Built-in OAuth providers that are not wired into the framework
	// yet, and unknown names, refuse cleanly.
	for _, name := range []string{"codebuddy", "antigravity", "nope"} {
		rec := doRequest(h, "POST", "/v1/admin/providers/"+name+"/login", "admin", "")
		if rec.Code != http.StatusNotImplemented || !strings.Contains(rec.Body.String(), "not supported yet") {
			t.Fatalf("start %s = %d body %s, want 501 not supported yet", name, rec.Code, rec.Body.String())
		}
	}
	// The admin listing tells the panel where Sign in may be offered,
	// including the registered provider at zero accounts.
	rec := doRequest(h, "GET", "/v1/admin/providers", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("admin providers = %d body %s", rec.Code, rec.Body.String())
	}
	var listing struct {
		Data []struct {
			Name           string `json:"name"`
			LoginSupported bool   `json:"login_supported"`
			Accounts       []any  `json:"accounts"`
		} `json:"data"`
	}
	decodeBody(t, rec, &listing)
	byName := map[string]bool{}
	for _, p := range listing.Data {
		byName[p.Name] = p.LoginSupported
		if p.Name == "stublogin" && len(p.Accounts) != 0 {
			t.Fatalf("stublogin accounts = %v, want zero", p.Accounts)
		}
	}
	if !byName["stublogin"] {
		t.Fatal("registered provider not listed with login_supported")
	}
	if byName["codebuddy"] {
		t.Fatal("unregistered codebuddy listed with login_supported")
	}
}

func TestProviderLoginBoundToProvider(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"}
	other := &stubLoginProvider{provider: "otherlogin"}
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin":  {Provider: stub},
		"otherlogin": {Provider: other},
	})
	start := startLogin(t, h, "stublogin")
	// The same attempt_id under another provider's name does not exist.
	if rec := doRequest(h, "GET", "/v1/admin/providers/otherlogin/login/"+start.AttemptID, "admin", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("cross-provider status = %d, want 404", rec.Code)
	}
	if rec := doRequest(h, "DELETE", "/v1/admin/providers/otherlogin/login/"+start.AttemptID, "admin", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("cross-provider cancel = %d, want 404", rec.Code)
	}
	if resp, _ := loginStatus(t, h, "stublogin", start.AttemptID); resp.Status != "pending" {
		t.Fatalf("attempt after cross-provider probes = %q, want pending", resp.Status)
	}
	doRequest(h, "DELETE", "/v1/admin/providers/stublogin/login/"+start.AttemptID, "admin", "")
}

// TestProviderLoginWrongProviderAccountRefused is the wrong-host guard:
// a completion that minted another provider's account stores nothing.
func TestProviderLoginWrongProviderAccountRefused(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"}
	stub.pollFn = func(int, string) (*auth.Auth, bool, error) {
		return &auth.Auth{Provider: "codebuddy", Email: "op@example.com", AccessToken: "tok"}, true, nil
	}
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub},
	})
	start := startLogin(t, h, "stublogin")
	resp, _ := waitLoginStatus(t, h, "stublogin", start.AttemptID, "failed")
	if resp.Reason == "" {
		t.Fatal("wrong-provider completion carries no reason")
	}
	if stub.storedCount() != 0 {
		t.Fatal("account for another provider was stored")
	}
}

func TestProviderLoginConcurrentAttemptsIndependent(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"}
	stub.pollFn = func(_ int, state string) (*auth.Auth, bool, error) {
		if state == "state-secret-1" {
			return &auth.Auth{Provider: "stublogin", Email: "one@example.com", AccessToken: "tok-1"}, true, nil
		}
		return nil, false, nil
	}
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub},
	})
	first := startLogin(t, h, "stublogin")
	second := startLogin(t, h, "stublogin")
	if first.AttemptID == second.AttemptID {
		t.Fatal("concurrent attempts share an attempt_id")
	}
	waitLoginStatus(t, h, "stublogin", first.AttemptID, "complete")
	if resp, _ := loginStatus(t, h, "stublogin", second.AttemptID); resp.Status != "pending" {
		t.Fatalf("second attempt = %q after first completed, want pending", resp.Status)
	}
	if stub.storedCount() != 1 {
		t.Fatalf("stored = %d, want exactly the completed attempt", stub.storedCount())
	}
	doRequest(h, "DELETE", "/v1/admin/providers/stublogin/login/"+second.AttemptID, "admin", "")
}

func TestProviderLoginStartErrorSanitized(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin",
		startErr: errors.New("POST https://example.test/state?nonce=nonce-secret failed")}
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub},
	})
	rec := doRequest(h, "POST", "/v1/admin/providers/stublogin/login", "admin", "")
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("start error = %d body %s, want 502", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "nonce-secret") || strings.Contains(rec.Body.String(), "example.test") {
		t.Fatalf("start error body leaks upstream detail: %s", rec.Body.String())
	}
}

// TestProviderLoginNeverLogsSecrets captures the server log across a
// full attempt and proves attempt_id, state, and auth URL stay out.
func TestProviderLoginNeverLogsSecrets(t *testing.T) {
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, nil)))
	defer slog.SetDefault(prev)

	stub := &stubLoginProvider{provider: "stublogin"}
	stub.pollFn = func(int, string) (*auth.Auth, bool, error) {
		return &auth.Auth{Provider: "stublogin", Email: "op@example.com", AccessToken: "tok-secret"}, true, nil
	}
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: stub},
	})
	start := startLogin(t, h, "stublogin")
	waitLoginStatus(t, h, "stublogin", start.AttemptID, "complete")
	doRequest(h, "DELETE", "/v1/admin/providers/stublogin/login/"+start.AttemptID, "admin", "")

	logs := buf.String()
	for _, secret := range []string{start.AttemptID, start.AuthURL, "state-secret", "tok-secret"} {
		if strings.Contains(logs, secret) {
			t.Fatalf("server log leaks %q:\n%s", secret, logs)
		}
	}
	if got := redactedLogPath("/v1/admin/providers/stublogin/login/abc123"); got != "/v1/admin/providers/stublogin/login/{attempt_id}" {
		t.Fatalf("redactedLogPath = %q", got)
	}
}

// WorkBuddy at zero accounts: the admin listing shows it as a built-in
// OAuth provider with login_supported, and a completed panel sign-in
// activates the serving engine live (restart_required=false) through
// the same OnComplete shape main.go wires.
func TestWorkBuddyZeroAccountListingAndLiveActivation(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v3/config":
			fmt.Fprint(w, `{"code":0,"data":{"agents":[{"name":"cli","models":["deepseek-v4.1-flash"]}],`+
				`"models":[{"id":"deepseek-v4.1-flash","name":"DeepSeek V4.1 Flash"}]}}`)
		case "/v2/chat/completions":
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\n")
			fmt.Fprint(w, "data: [DONE]\n\n")
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	m := &multi.MultiBackend{}
	stub := &stubLoginProvider{provider: "workbuddy"}
	stub.pollFn = func(int, string) (*auth.Auth, bool, error) {
		return &auth.Auth{Provider: "workbuddy", Email: "wb@example.com", AccessToken: "tok-wb"}, true, nil
	}
	keys := newTestKeyStore(t)
	usage := newTestUsageStore(t)
	s := NewServer(m, "admin", usage,
		WithKeys(keys),
		WithHiddenModelsFile(filepath.Join(t.TempDir(), "hidden-models.txt")),
		WithLoginProviders(map[string]LoginRegistration{
			"workbuddy": {
				Provider: stub,
				OnComplete: func(_ context.Context, _ string, account *auth.Auth) error {
					// Mirror main.activateWorkBuddy: build the serving
					// engine from the stored account and register it.
					engine, err := workbuddy.NewWorkBuddyEngine(store, []*auth.Auth{account})
					if err != nil {
						return err
					}
					engine.HTTP = &http.Client{}
					engine.BaseURL = upstream.URL
					m.SetWorkBuddy(engine)
					return nil
				},
			},
		}),
	)
	s.login.pollInterval = 5 * time.Millisecond
	h := s.Handler()

	// Zero accounts: listed, built-in, OAuth, login supported.
	rec := doRequest(h, "GET", "/v1/admin/providers", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("admin providers = %d body %s", rec.Code, rec.Body.String())
	}
	var listing struct {
		Data []struct {
			Name           string `json:"name"`
			Type           string `json:"type"`
			AuthType       string `json:"auth_type"`
			LoginSupported bool   `json:"login_supported"`
			Accounts       []any  `json:"accounts"`
		} `json:"data"`
	}
	decodeBody(t, rec, &listing)
	var wb *struct {
		Name           string `json:"name"`
		Type           string `json:"type"`
		AuthType       string `json:"auth_type"`
		LoginSupported bool   `json:"login_supported"`
		Accounts       []any  `json:"accounts"`
	}
	for i := range listing.Data {
		if listing.Data[i].Name == "workbuddy" {
			wb = &listing.Data[i]
		}
	}
	if wb == nil || wb.Type != "builtin" || wb.AuthType != "oauth" ||
		!wb.LoginSupported || len(wb.Accounts) != 0 {
		t.Fatalf("zero-account workbuddy listing = %+v", wb)
	}

	// Before sign-in the provider cannot serve.
	if _, err := m.Chat(context.Background(), &backend.ChatRequest{
		Model:    "workbuddy/deepseek-v4.1-flash",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, nil); err == nil {
		t.Fatal("chat succeeded before sign-in activation")
	}

	start := startLogin(t, h, "workbuddy")
	if start.RestartRequired {
		t.Fatal("start reports restart_required despite activation hook")
	}
	resp, _ := waitLoginStatus(t, h, "workbuddy", start.AttemptID, "complete")
	if resp.RestartRequired {
		t.Fatalf("complete = %+v, want live activation", resp)
	}

	// The provider now serves without a restart.
	res, err := m.Chat(context.Background(), &backend.ChatRequest{
		Model:    "workbuddy/deepseek-v4.1-flash",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "ok" || res.Provider != "workbuddy" {
		t.Fatalf("result after activation = %+v", res)
	}
}
