package httpapi

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"seavxrouter/internal/auth"
)

// manualCodeStub is a stub login provider whose sign-in ends with a pasted
// code, like Claude's code#state flow. It accepts only the value the stub
// itself issued (state-secret-1), and records each accepted code.
type manualCodeStub struct {
	*stubLoginProvider
	mu        sync.Mutex
	submitted []string
}

func (p *manualCodeStub) SubmitSignInCode(state, pasted string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if pasted != "good-code#"+state {
		return fmt.Errorf("rejected %q", pasted)
	}
	p.submitted = append(p.submitted, pasted)
	return nil
}

func (p *manualCodeStub) submittedCount() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.submitted)
}

// newManualCodeServer registers the manual stub whose poller only completes
// once a code has been accepted, so completion proves the code was used.
func newManualCodeServer(t *testing.T) (*manualCodeStub, http.Handler, *KeyStore, *UsageStore) {
	t.Helper()
	inner := &stubLoginProvider{provider: "stublogin"}
	manual := &manualCodeStub{stubLoginProvider: inner}
	inner.pollFn = func(int, string) (*auth.Auth, bool, error) {
		if manual.submittedCount() == 0 {
			return nil, false, nil
		}
		return &auth.Auth{Provider: "stublogin", Email: "op@example.com", AccessToken: "tok-secret"}, true, nil
	}
	_, h, keys, usage := newLoginServer(t, map[string]LoginRegistration{
		"stublogin": {Provider: manual},
	})
	return manual, h, keys, usage
}

func postLoginCode(h http.Handler, provider, attemptID, token, code string) *httptest.ResponseRecorder {
	body := fmt.Sprintf(`{"code":%q}`, code)
	return doRequest(h, "POST", "/v1/admin/providers/"+provider+"/login/"+attemptID+"/code", token, body)
}

func TestProviderLoginManualCodeCompletes(t *testing.T) {
	stub, h, _, usage := newManualCodeServer(t)

	rec := doRequest(h, "POST", "/v1/admin/providers/stublogin/login", "admin", "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("start = %d body %s", rec.Code, rec.Body.String())
	}
	var start struct {
		AttemptID  string `json:"attempt_id"`
		CodeSubmit bool   `json:"code_submit"`
	}
	decodeBody(t, rec, &start)
	if !start.CodeSubmit {
		t.Fatal("start response does not advertise the code step")
	}

	// A wrong code is refused with a generic message that never echoes the
	// pasted value, and the attempt stays pending.
	bad := postLoginCode(h, "stublogin", start.AttemptID, "admin", "not-the-code")
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("bad code = %d body %s, want 400", bad.Code, bad.Body.String())
	}
	if strings.Contains(bad.Body.String(), "not-the-code") || strings.Contains(bad.Body.String(), "state-secret") {
		t.Fatalf("refusal echoes pasted input: %s", bad.Body.String())
	}
	if resp, _ := loginStatus(t, h, "stublogin", start.AttemptID); resp.Status != "pending" {
		t.Fatalf("status after refused code = %q, want pending", resp.Status)
	}

	// The correct code is accepted with 202 and the poller completes the
	// attempt.
	ok := postLoginCode(h, "stublogin", start.AttemptID, "admin", "good-code#state-secret-1")
	if ok.Code != http.StatusAccepted {
		t.Fatalf("good code = %d body %s, want 202", ok.Code, ok.Body.String())
	}
	if strings.Contains(ok.Body.String(), "good-code") {
		t.Fatalf("accepted response echoes the code: %s", ok.Body.String())
	}
	resp, body := waitLoginStatus(t, h, "stublogin", start.AttemptID, "complete")
	if resp.Account != "op@example.com" {
		t.Fatalf("complete = %+v", resp)
	}
	if strings.Contains(body, "good-code") || strings.Contains(body, "tok-secret") {
		t.Fatalf("status body leaks the code or credential: %s", body)
	}
	if stub.storedCount() != 1 {
		t.Fatalf("stored = %d, want 1", stub.storedCount())
	}

	// Single-use: the completed attempt takes no second code.
	if again := postLoginCode(h, "stublogin", start.AttemptID, "admin", "good-code#state-secret-1"); again.Code != http.StatusConflict {
		t.Fatalf("code on completed attempt = %d, want 409", again.Code)
	}

	// The submission is audited without the code.
	entries, err := usage.QueryAudit(20)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, e := range entries {
		if e.Action == "provider.login.code" && e.Target == "stublogin" {
			found = true
			if strings.Contains(e.Detail+e.Target, "good-code") {
				t.Fatalf("audit leaks the code: %+v", e)
			}
		}
	}
	if !found {
		t.Fatalf("no provider.login.code audit entry in %+v", entries)
	}
}

func TestProviderLoginCodeRefusedWithoutManualSupport(t *testing.T) {
	stub := &stubLoginProvider{provider: "stublogin"} // no SubmitSignInCode
	_, h, _, _ := newLoginServer(t, map[string]LoginRegistration{"stublogin": {Provider: stub}})
	start := startLogin(t, h, "stublogin")
	rec := postLoginCode(h, "stublogin", start.AttemptID, "admin", "x#y")
	if rec.Code != http.StatusNotImplemented || !strings.Contains(rec.Body.String(), "does not take a pasted code") {
		t.Fatalf("code on oauth-only provider = %d body %s, want 501", rec.Code, rec.Body.String())
	}
	doRequest(h, "DELETE", "/v1/admin/providers/stublogin/login/"+start.AttemptID, "admin", "")
}

func TestProviderLoginCodeGuards(t *testing.T) {
	_, h, keys, _ := newManualCodeServer(t)
	start := startLogin(t, h, "stublogin")

	if rec := postLoginCode(h, "stublogin", "no-such-attempt", "admin", "good-code#state-secret-1"); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown attempt = %d, want 404", rec.Code)
	}
	if rec := doRequest(h, "POST", "/v1/admin/providers/stublogin/login/"+start.AttemptID+"/code", "admin", `{"code":""}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty code = %d, want 400", rec.Code)
	}
	if rec := doRequest(h, "POST", "/v1/admin/providers/stublogin/login/"+start.AttemptID+"/code", "admin", `not json`); rec.Code != http.StatusBadRequest {
		t.Fatalf("malformed body = %d, want 400", rec.Code)
	}

	_, tenantKey, err := keys.Create("acme", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if rec := postLoginCode(h, "stublogin", start.AttemptID, tenantKey, "good-code#state-secret-1"); rec.Code != http.StatusForbidden {
		t.Fatalf("tenant code = %d, want 403", rec.Code)
	}

	// Cancelled attempts take no code.
	doRequest(h, "DELETE", "/v1/admin/providers/stublogin/login/"+start.AttemptID, "admin", "")
	if rec := postLoginCode(h, "stublogin", start.AttemptID, "admin", "good-code#state-secret-1"); rec.Code != http.StatusNotFound {
		t.Fatalf("code on cancelled attempt = %d, want 404", rec.Code)
	}
}

func TestRedactedLogPathHidesCodeRouteAttemptID(t *testing.T) {
	got := redactedLogPath("/v1/admin/providers/claude/login/abc123/code")
	if got != "/v1/admin/providers/claude/login/{attempt_id}/code" {
		t.Fatalf("redactedLogPath = %q", got)
	}
	if strings.Contains(redactedLogPath("/v1/admin/providers/claude/login/abc123/codex"), "{attempt_id}") {
		t.Fatal("non-code suffix must not be treated as the code route")
	}
}
