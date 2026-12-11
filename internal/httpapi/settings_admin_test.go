package httpapi

import (
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"seavxrouter/internal/backend"
)

// settingsDB opens a real seavx.db for the settings endpoint tests: the
// handler persists through the same SetRequireKeys the CLI uses.
func settingsDB(t *testing.T) *DB {
	t.Helper()
	db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
	if err != nil {
		t.Fatalf("OpenSeavxDB: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func newSettingsServer(t *testing.T, master, listen string, requireKeys bool, db *DB) *Server {
	t.Helper()
	opts := []ServerOption{
		WithKeys(newTestKeyStore(t)),
		WithListenAddr(listen),
		WithRequireKeys(requireKeys),
		WithHiddenModelsFile(filepath.Join(t.TempDir(), "hidden-models.txt")),
	}
	if db != nil {
		opts = append(opts, WithSettingsStore(db))
	}
	return NewServer(&chatStub{result: &backend.ChatResult{Content: "ok"}}, master, newTestUsageStore(t), opts...)
}

func TestAdminSettingsTogglesRequireKeysWithoutRestart(t *testing.T) {
	db := settingsDB(t)
	s := newSettingsServer(t, "", "127.0.0.1:20128", true, db)
	h := s.Handler()

	// Locked by default: /v1/keys needs a master key.
	if rec := doRequest(h, "GET", "/v1/keys", "", ""); rec.Code != http.StatusForbidden {
		t.Fatalf("GET /v1/keys before opt-out status = %d body %s", rec.Code, rec.Body.String())
	}

	rec := doRequest(h, "POST", "/v1/admin/settings", "", `{"require_keys":false}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /v1/admin/settings status = %d body %s", rec.Code, rec.Body.String())
	}
	if body := rec.Body.String(); !strings.Contains(body, `"key_management_open":true`) {
		t.Fatalf("settings response = %s, want key_management_open true", body)
	}
	// The change applies immediately, without a restart.
	if rec := doRequest(h, "GET", "/v1/keys", "", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /v1/keys after opt-out status = %d body %s", rec.Code, rec.Body.String())
	}
	// ...and it is persisted for the next start.
	if required, err := db.RequireKeys(); err != nil || required {
		t.Fatalf("RequireKeys after opt-out = %v, %v; want false, nil", required, err)
	}

	// Turning it back on locks the page again.
	if rec := doRequest(h, "POST", "/v1/admin/settings", "", `{"require_keys":true}`); rec.Code != http.StatusOK {
		t.Fatalf("POST /v1/admin/settings (on) status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/keys", "", ""); rec.Code != http.StatusForbidden {
		t.Fatalf("GET /v1/keys after re-enable status = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestAdminSettingsRejectsOptOutWithMasterKey(t *testing.T) {
	db := settingsDB(t)
	s := newSettingsServer(t, "master", "127.0.0.1:20128", true, db)
	h := s.Handler()

	rec := doRequest(h, "POST", "/v1/admin/settings", "master", `{"require_keys":false}`)
	if rec.Code != http.StatusConflict || !containsCode(rec.Body.String(), "master_key_configured") {
		t.Fatalf("opt-out with master key status = %d body %s", rec.Code, rec.Body.String())
	}
	if required, err := db.RequireKeys(); err != nil || !required {
		t.Fatalf("RequireKeys after rejected opt-out = %v, %v; want true, nil", required, err)
	}
}

func TestAdminSettingsRejectsOptOutOnPublicListener(t *testing.T) {
	db := settingsDB(t)
	s := newSettingsServer(t, "", "0.0.0.0:20128", true, db)
	h := s.Handler()

	rec := doRequest(h, "POST", "/v1/admin/settings", "", `{"require_keys":false}`)
	if rec.Code != http.StatusConflict || !containsCode(rec.Body.String(), "listener_not_loopback") {
		t.Fatalf("opt-out on public listener status = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestAdminSettingsValidation(t *testing.T) {
	db := settingsDB(t)
	s := newSettingsServer(t, "", "127.0.0.1:20128", true, db)
	h := s.Handler()

	if rec := doRequest(h, "POST", "/v1/admin/settings", "", `{`); rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid JSON status = %d, want 400", rec.Code)
	}
	if rec := doRequest(h, "POST", "/v1/admin/settings", "", `{}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty body status = %d, want 400", rec.Code)
	}
}

func TestAdminSettingsUnavailableWithoutSettingsStore(t *testing.T) {
	s := newSettingsServer(t, "", "127.0.0.1:20128", true, nil)
	h := s.Handler()

	rec := doRequest(h, "POST", "/v1/admin/settings", "", `{"require_keys":false}`)
	if rec.Code != http.StatusServiceUnavailable || !containsCode(rec.Body.String(), "settings_unavailable") {
		t.Fatalf("no settings store status = %d body %s", rec.Code, rec.Body.String())
	}
}
