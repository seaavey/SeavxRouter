package antigravity

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"seavxrouter/internal/auth"
)

// fakeGoogle serves the token, userinfo, and loadCodeAssist endpoints.
func fakeGoogle(t *testing.T, refreshToken string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/token":
			body, _ := io.ReadAll(r.Body)
			form, _ := url.ParseQuery(string(body))
			if form.Get("grant_type") != "authorization_code" || form.Get("code") != "the-code" {
				w.WriteHeader(http.StatusBadRequest)
				json.NewEncoder(w).Encode(map[string]string{"error": "invalid_grant"})
				return
			}
			json.NewEncoder(w).Encode(map[string]any{
				"access_token": "at-1", "refresh_token": refreshToken, "expires_in": 3600,
			})
		case r.URL.Path == "/userinfo":
			json.NewEncoder(w).Encode(map[string]string{"email": "Op@Example.com"})
		case strings.HasSuffix(r.URL.Path, ":loadCodeAssist"):
			json.NewEncoder(w).Encode(map[string]any{
				"cloudaicompanionProject": "proj-1",
				"paidTier":                map[string]string{"id": "pro"},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func newSignInTestEngine(t *testing.T, google *httptest.Server) *Engine {
	t.Helper()
	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	e := NewSignInEngine(store)
	e.BaseURL = google.URL
	e.tokenURL = google.URL + "/token"
	e.userInfoURL = google.URL + "/userinfo"
	return e
}

// callback plays the browser: Google redirects to the loopback listener.
func callback(t *testing.T, authURL string, query url.Values) *http.Response {
	t.Helper()
	u, err := url.Parse(authURL)
	if err != nil {
		t.Fatal(err)
	}
	redirect := u.Query().Get("redirect_uri")
	resp, err := http.Get(redirect + "/?" + query.Encode())
	if err != nil {
		t.Fatalf("callback: %v", err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return resp
}

func TestSignInCompletesAfterBrowserRedirect(t *testing.T) {
	e := newSignInEngine(t)
	state, authURL, err := e.StartSignIn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(authURL)
	if got := u.Query().Get("state"); got != state {
		t.Fatalf("authorize URL state = %q, want %q", got, state)
	}
	if u.Query().Get("client_id") != agyClientID || u.Query().Get("access_type") != "offline" {
		t.Fatalf("authorize URL lost its OAuth parameters: %s", authURL)
	}

	// Nothing has come back yet: not done, not an error.
	if acct, done, err := e.PollSignIn(context.Background(), state); acct != nil || done || err != nil {
		t.Fatalf("before the redirect: acct=%v done=%v err=%v", acct, done, err)
	}

	if resp := callback(t, authURL, url.Values{"state": {state}, "code": {"the-code"}}); resp.StatusCode != http.StatusOK {
		t.Fatalf("callback status = %d, want 200", resp.StatusCode)
	}
	acct, done, err := e.PollSignIn(context.Background(), state)
	if err != nil || !done {
		t.Fatalf("after the redirect: done=%v err=%v", done, err)
	}
	if acct.Provider != "antigravity" || acct.RefreshToken != "rt-1" || acct.Email != "Op@Example.com" ||
		acct.ProjectID != "proj-1" || acct.Tier != "pro" {
		t.Fatalf("account = %+v", acct)
	}
	if time.Until(acct.Expiry) < 50*time.Minute {
		t.Fatalf("expiry = %v, want about an hour out", acct.Expiry)
	}

	// The attempt is consumed and its listener is gone.
	if _, _, err := e.PollSignIn(context.Background(), state); err == nil {
		t.Fatal("a finished attempt must not poll again")
	}
	if _, err := http.Get(u.Query().Get("redirect_uri") + "/?state=" + state + "&code=the-code"); err == nil {
		t.Fatal("the loopback listener must be closed once the attempt finishes")
	}
}

func newSignInEngine(t *testing.T) *Engine {
	return newSignInTestEngine(t, fakeGoogle(t, "rt-1"))
}

func TestSignInRejectsAWrongState(t *testing.T) {
	e := newSignInEngine(t)
	state, authURL, err := e.StartSignIn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if resp := callback(t, authURL, url.Values{"state": {"forged"}, "code": {"the-code"}}); resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("forged state status = %d, want 400", resp.StatusCode)
	}
	if acct, done, err := e.PollSignIn(context.Background(), state); acct != nil || done || err != nil {
		t.Fatalf("a forged callback must not advance the attempt: acct=%v done=%v err=%v", acct, done, err)
	}
	e.dropSignIn(state)
}

func TestSignInReportsAGoogleError(t *testing.T) {
	e := newSignInEngine(t)
	state, authURL, err := e.StartSignIn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	callback(t, authURL, url.Values{"state": {state}, "error": {"access_denied"}})
	if _, done, err := e.PollSignIn(context.Background(), state); done || err == nil {
		t.Fatalf("a denied sign-in must fail: done=%v err=%v", done, err)
	}
}

func TestSignInNeedsARefreshToken(t *testing.T) {
	e := newSignInTestEngine(t, fakeGoogle(t, ""))
	state, authURL, err := e.StartSignIn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	callback(t, authURL, url.Values{"state": {state}, "code": {"the-code"}})
	if _, done, err := e.PollSignIn(context.Background(), state); done || err == nil {
		t.Fatalf("a response without a refresh token must fail: done=%v err=%v", done, err)
	}
}

func TestStoreSignInAccountMergesByEmail(t *testing.T) {
	e := newSignInEngine(t)
	first := &auth.Auth{Provider: "antigravity", Email: "op@example.com", RefreshToken: "old", AccessToken: "a"}
	if _, err := e.StoreSignInAccount(first); err != nil {
		t.Fatal(err)
	}
	again := &auth.Auth{Provider: "antigravity", Email: "OP@example.com", RefreshToken: "new", AccessToken: "b"}
	label, err := e.StoreSignInAccount(again)
	if err != nil || label == "" {
		t.Fatalf("label=%q err=%v", label, err)
	}
	stored, err := e.Store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(stored) != 1 || stored[0].RefreshToken != "new" {
		t.Fatalf("signing in again must replace the account in place: %+v", stored)
	}
	if _, err := e.StoreSignInAccount(&auth.Auth{Provider: "codex"}); err == nil {
		t.Fatal("must refuse an account for another provider")
	}
}
