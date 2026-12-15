package httpapi

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"seavxrouter/internal/backend"
)

// newAdminAuthServer builds a unified-mode server with an admin password
// store, which is what enables password login (POST /v1/admin/setup|login).
func newAdminAuthServer(t *testing.T, master, listen string, db *DB) (*Server, *AdminAuth) {
	t.Helper()
	auth, err := NewAdminAuth(db)
	if err != nil {
		t.Fatalf("NewAdminAuth: %v", err)
	}
	s := NewServer(&chatStub{result: &backend.ChatResult{Content: "ok"}}, master, newTestUsageStore(t),
		WithKeys(newTestKeyStore(t)),
		WithListenAddr(listen),
		WithSettingsStore(db),
		WithAdminAuth(auth),
		WithHiddenModelsFile(filepath.Join(t.TempDir(), "hidden-models.txt")),
	)
	return s, auth
}

// doRequestFrom is doRequest with an explicit RemoteAddr, so the loopback
// guard on first-run setup can be exercised. httptest's default RemoteAddr
// is 192.0.2.1 (TEST-NET-1), not a loopback address, so tests that exercise
// the loopback path must say so.
func doRequestFrom(h http.Handler, method, path, token, body, remote string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.RemoteAddr = remote
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

const loopbackRemote = "127.0.0.1:54321"

func extractSessionToken(t *testing.T, body string) string {
	t.Helper()
	const marker = `"token":"`
	idx := strings.Index(body, marker)
	if idx < 0 {
		t.Fatalf("no token in body %s", body)
	}
	rest := body[idx+len(marker):]
	end := strings.Index(rest, `"`)
	if end < 0 {
		t.Fatalf("unterminated token in body %s", body)
	}
	return rest[:end]
}

func TestAdminPasswordHashRoundTrip(t *testing.T) {
	hash, err := hashAdminPassword("correct horse battery")
	if err != nil {
		t.Fatalf("hashAdminPassword: %v", err)
	}
	if !strings.HasPrefix(hash, "$argon2id$") {
		t.Fatalf("hash = %q, want an argon2id PHC string", hash)
	}
	if strings.Contains(hash, "correct horse") {
		t.Fatalf("hash leaks the password: %q", hash)
	}
	if !verifyAdminPassword("correct horse battery", hash) {
		t.Fatal("verify rejected the right password")
	}
	if verifyAdminPassword("wrong", hash) {
		t.Fatal("verify accepted a wrong password")
	}
	if verifyAdminPassword("correct horse battery", "$argon2id$v=19$m=0,t=3,p=2$c2FsdA$aGFzaA") {
		t.Fatal("verify accepted an unbounded memory cost")
	}
	if verifyAdminPassword("correct horse battery", "not-a-hash") {
		t.Fatal("verify accepted a malformed hash")
	}
}

func TestAdminAuthPersistsOnlyTheHash(t *testing.T) {
	db := settingsDB(t)
	auth, err := NewAdminAuth(db)
	if err != nil {
		t.Fatal(err)
	}
	if auth.HasPassword() {
		t.Fatal("fresh db reports a password")
	}
	if err := auth.SetPassword("short"); err == nil {
		t.Fatal("SetPassword accepted a 5-char password")
	}
	if err := auth.SetPassword("admin-password-1"); err != nil {
		t.Fatalf("SetPassword: %v", err)
	}
	stored, ok, err := db.GetSetting(SettingAdminPasswordHash)
	if err != nil || !ok {
		t.Fatalf("stored hash = %q, %v, %v", stored, ok, err)
	}
	if strings.Contains(stored, "admin-password-1") || !strings.HasPrefix(stored, "$argon2id$") {
		t.Fatalf("stored value = %q, want only the argon2id hash", stored)
	}
	// A new AdminAuth over the same db loads the hash back.
	reloaded, err := NewAdminAuth(db)
	if err != nil {
		t.Fatal(err)
	}
	if !reloaded.Verify("admin-password-1") || reloaded.Verify("other") {
		t.Fatal("reloaded hash does not verify correctly")
	}
}

func TestAdminSetupAndLogin(t *testing.T) {
	db := settingsDB(t)
	s, _ := newAdminAuthServer(t, "", "127.0.0.1:20128", db)
	h := s.Handler()

	// Before a password exists the server is open, as it always was.
	if rec := doRequest(h, "GET", "/v1/admin/status", "", ""); rec.Code != http.StatusOK {
		t.Fatalf("status before setup = %d body %s", rec.Code, rec.Body.String())
	}
	rec := doRequestFrom(h, "GET", "/v1/admin/auth", "", "", loopbackRemote)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"password_set":false`) || !strings.Contains(rec.Body.String(), `"setup_allowed":true`) {
		t.Fatalf("auth info = %d %s", rec.Code, rec.Body.String())
	}

	// Setup from a non-loopback client is refused even on a loopback listener.
	rec = doRequestFrom(h, "POST", "/v1/admin/setup", "", `{"password":"admin-password-1"}`, "203.0.113.9:5000")
	if rec.Code != http.StatusForbidden || !containsCode(rec.Body.String(), "admin_setup_not_allowed") {
		t.Fatalf("remote setup = %d %s", rec.Code, rec.Body.String())
	}

	// A tunnel/proxy also arrives from loopback; forwarding headers must
	// disqualify the claim, or anyone opening the public panel could take it.
	for _, header := range []string{"Cf-Connecting-Ip", "X-Forwarded-For", "Forwarded", "X-Real-Ip"} {
		req := httptest.NewRequest("POST", "/v1/admin/setup", strings.NewReader(`{"password":"admin-password-1"}`))
		req.RemoteAddr = loopbackRemote
		req.Header.Set(header, "203.0.113.9")
		rec = httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden || !containsCode(rec.Body.String(), "admin_setup_not_allowed") {
			t.Fatalf("proxied setup via %s = %d %s", header, rec.Code, rec.Body.String())
		}
	}

	rec = doRequestFrom(h, "POST", "/v1/admin/setup", "", `{"password":"admin-password-1"}`, loopbackRemote)
	if rec.Code != http.StatusCreated {
		t.Fatalf("setup = %d %s", rec.Code, rec.Body.String())
	}
	session := extractSessionToken(t, rec.Body.String())

	// Once set, routes demand a credential.
	if rec := doRequest(h, "GET", "/v1/admin/status", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("status without credential after setup = %d", rec.Code)
	}
	if rec := doRequest(h, "GET", "/v1/admin/status", session, ""); rec.Code != http.StatusOK {
		t.Fatalf("status with session = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/chat/completions", session, ""); rec.Code == http.StatusUnauthorized {
		t.Fatalf("session rejected on /v1 route: %d", rec.Code)
	}

	// A second setup cannot overwrite the password.
	rec = doRequest(h, "POST", "/v1/admin/setup", "", `{"password":"another-password"}`)
	if rec.Code != http.StatusConflict || !containsCode(rec.Body.String(), "admin_password_exists") {
		t.Fatalf("second setup = %d %s", rec.Code, rec.Body.String())
	}

	// Wrong password is 401; the right one mints a fresh session.
	rec = doRequest(h, "POST", "/v1/admin/login", "", `{"password":"nope-nope-nope"}`)
	if rec.Code != http.StatusUnauthorized || !containsCode(rec.Body.String(), "invalid_admin_password") {
		t.Fatalf("bad login = %d %s", rec.Code, rec.Body.String())
	}
	rec = doRequest(h, "POST", "/v1/admin/login", "", `{"password":"admin-password-1"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("login = %d %s", rec.Code, rec.Body.String())
	}
	loginSession := extractSessionToken(t, rec.Body.String())

	// Logout revokes only that session.
	if rec := doRequest(h, "POST", "/v1/admin/logout", loginSession, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("logout = %d", rec.Code)
	}
	if rec := doRequest(h, "GET", "/v1/admin/status", loginSession, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session accepted: %d", rec.Code)
	}
	if rec := doRequest(h, "GET", "/v1/admin/status", session, ""); rec.Code != http.StatusOK {
		t.Fatalf("other session was revoked too: %d", rec.Code)
	}
}

func TestAdminLoginRateLimit(t *testing.T) {
	db := settingsDB(t)
	s, _ := newAdminAuthServer(t, "", "127.0.0.1:20128", db)
	h := s.Handler()
	doRequestFrom(h, "POST", "/v1/admin/setup", "", `{"password":"admin-password-1"}`, loopbackRemote)

	for i := 0; i < loginMaxFailures; i++ {
		if rec := doRequest(h, "POST", "/v1/admin/login", "", `{"password":"wrong-password"}`); rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d = %d", i, rec.Code)
		}
	}
	rec := doRequest(h, "POST", "/v1/admin/login", "", `{"password":"admin-password-1"}`)
	if rec.Code != http.StatusTooManyRequests || !containsCode(rec.Body.String(), "admin_login_rate_limited") {
		t.Fatalf("blocked login = %d %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Retry-After") == "" {
		t.Fatal("rate-limited response has no Retry-After")
	}
}

func TestAdminSessionExpires(t *testing.T) {
	sessions := newSessionStore(time.Minute)
	now := time.Now()
	sessions.now = func() time.Time { return now }
	token, _, err := sessions.create()
	if err != nil {
		t.Fatal(err)
	}
	if !sessions.valid(token) {
		t.Fatal("fresh session invalid")
	}
	now = now.Add(2 * time.Minute)
	if sessions.valid(token) {
		t.Fatal("expired session still valid")
	}
}

func TestMasterKeyStillWinsWithAdminPassword(t *testing.T) {
	db := settingsDB(t)
	s, _ := newAdminAuthServer(t, "master", "127.0.0.1:20128", db)
	h := s.Handler()
	doRequestFrom(h, "POST", "/v1/admin/setup", "", `{"password":"admin-password-1"}`, loopbackRemote)

	if rec := doRequest(h, "GET", "/v1/admin/status", "master", ""); rec.Code != http.StatusOK {
		t.Fatalf("master key rejected: %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/admin/status", "wrong", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong credential accepted: %d", rec.Code)
	}
}

func TestAdminAuthWithoutPasswordKeepsOldBehavior(t *testing.T) {
	db := settingsDB(t)
	s, _ := newAdminAuthServer(t, "", "127.0.0.1:20128", db)
	h := s.Handler()
	// No password and no master key: open, like every server before this.
	if rec := doRequest(h, "GET", "/v1/usage", "", ""); rec.Code != http.StatusOK {
		t.Fatalf("open server /v1/usage = %d body %s", rec.Code, rec.Body.String())
	}
	// Login before setup is a clear 409, not a 401 loop.
	if rec := doRequest(h, "POST", "/v1/admin/login", "", `{"password":"admin-password-1"}`); rec.Code != http.StatusConflict {
		t.Fatalf("login before setup = %d body %s", rec.Code, rec.Body.String())
	}
}
