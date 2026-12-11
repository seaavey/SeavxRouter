package httpapi

import (
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"seavxrouter/internal/backend"
)

func TestRequireKeysSettingDefaultsToTrue(t *testing.T) {
	db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
	if err != nil {
		t.Fatalf("OpenSeavxDB: %v", err)
	}
	defer db.Close()

	required, err := db.RequireKeys()
	if err != nil {
		t.Fatalf("RequireKeys: %v", err)
	}
	if !required {
		t.Fatalf("default require_keys = false, want true")
	}
}

func TestRequireKeysSettingRoundTrip(t *testing.T) {
	db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
	if err != nil {
		t.Fatalf("OpenSeavxDB: %v", err)
	}
	defer db.Close()

	if err := db.SetRequireKeys(false); err != nil {
		t.Fatalf("SetRequireKeys(false): %v", err)
	}
	if required, err := db.RequireKeys(); err != nil || required {
		t.Fatalf("RequireKeys after false = %v, %v; want false, nil", required, err)
	}
	if err := db.SetRequireKeys(true); err != nil {
		t.Fatalf("SetRequireKeys(true): %v", err)
	}
	if required, err := db.RequireKeys(); err != nil || !required {
		t.Fatalf("RequireKeys after true = %v, %v; want true, nil", required, err)
	}
}

func TestIsLoopbackAddr(t *testing.T) {
	loopback := []string{"", "127.0.0.1:20128", "localhost:20128", "[::1]:20128", "127.0.0.1"}
	for _, addr := range loopback {
		if !IsLoopbackAddr(addr) {
			t.Errorf("IsLoopbackAddr(%q) = false, want true", addr)
		}
	}
	// ":20128" has no host, so net.Listen binds every interface: it must not
	// count as loopback.
	public := []string{":20128", "0.0.0.0:20128", "192.168.1.10:20128", "10.0.0.5:8080", "[::]:20128", "example.com:443"}
	for _, addr := range public {
		if IsLoopbackAddr(addr) {
			t.Errorf("IsLoopbackAddr(%q) = true, want false", addr)
		}
	}
}

func newOpenKeysServer(t *testing.T, master, listen string, requireKeys bool) *Server {
	t.Helper()
	return NewServer(&chatStub{result: &backend.ChatResult{Content: "ok"}},
		master, newTestUsageStore(t),
		WithKeys(newTestKeyStore(t)),
		WithListenAddr(listen),
		WithRequireKeys(requireKeys),
		WithHiddenModelsFile(filepath.Join(t.TempDir(), "hidden-models.txt")),
	)
}

func TestKeysManagementOpenWithoutMasterWhenRequireKeysFalse(t *testing.T) {
	s := newOpenKeysServer(t, "", "127.0.0.1:20128", false)
	h := s.Handler()

	if rec := doRequest(h, "GET", "/v1/keys", "", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /v1/keys with require_keys=false status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "POST", "/v1/keys", "", `{"name":"lokal"}`); rec.Code != http.StatusCreated {
		t.Fatalf("POST /v1/keys with require_keys=false status = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestKeysManagementStaysClosedOnPublicListener(t *testing.T) {
	s := newOpenKeysServer(t, "", "0.0.0.0:20128", false)
	h := s.Handler()

	rec := doRequest(h, "GET", "/v1/keys", "", "")
	if rec.Code != http.StatusForbidden || !containsCode(rec.Body.String(), "key_management_disabled") {
		t.Fatalf("public listener with require_keys=false status = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestKeysManagementClosedWhenRequireKeysTrue(t *testing.T) {
	s := newOpenKeysServer(t, "", "127.0.0.1:20128", true)
	h := s.Handler()

	rec := doRequest(h, "GET", "/v1/keys", "", "")
	if rec.Code != http.StatusForbidden || !containsCode(rec.Body.String(), "key_management_disabled") {
		t.Fatalf("require_keys=true without master status = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestMasterKeyOpensKeysManagementRegardlessOfSetting(t *testing.T) {
	s := newOpenKeysServer(t, "master", "0.0.0.0:20128", true)
	h := s.Handler()

	if rec := doRequest(h, "GET", "/v1/keys", "master", ""); rec.Code != http.StatusOK {
		t.Fatalf("master key on /v1/keys status = %d body %s", rec.Code, rec.Body.String())
	}
}

// containsCode keeps the assertion readable at the call sites above.
func containsCode(body, code string) bool {
	return len(body) > 0 && strings.Contains(body, code)
}
