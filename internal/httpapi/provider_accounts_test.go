package httpapi

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/multi"
)

// The per-row delete must leave the account stored with deleted_at (a
// backup), drop it from every load, and refuse a second delete.
func TestAdminDeleteProviderAccountSoftDeletes(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	s.authStore = &store
	gone := &auth.Auth{Provider: "nvidia", AccessToken: "nvapi-gone"}
	kept := &auth.Auth{Provider: "nvidia", AccessToken: "nvapi-kept"}
	if err := store.Save([]*auth.Auth{gone, kept}); err != nil {
		t.Fatal(err)
	}

	body := `{"id":"` + gone.Identity() + `"}`
	rec := doRequest(s.Handler(), "DELETE", "/v1/admin/providers/nvidia/accounts", "admin", body)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Provider        string `json:"provider"`
		Removed         int    `json:"removed"`
		RestartRequired bool   `json:"restart_required"`
	}
	decodeBody(t, rec, &resp)
	if resp.Provider != "nvidia" || resp.Removed != 1 || resp.RestartRequired {
		t.Fatalf("response = %+v", resp)
	}

	active, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(active) != 1 || active[0].AccessToken != "nvapi-kept" {
		t.Fatalf("active accounts = %+v, want only the kept key", active)
	}
	raw, err := os.ReadFile(store.Path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "nvapi-gone") || !strings.Contains(string(raw), "deleted_at") {
		t.Fatalf("deleted account is not kept as a backup: %s", raw)
	}

	rec = doRequest(s.Handler(), "DELETE", "/v1/admin/providers/nvidia/accounts", "admin", body)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("second delete status = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestAdminDeleteProviderAccountValidates(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	s.authStore = &auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	h := s.Handler()

	if rec := doRequest(h, "DELETE", "/v1/admin/providers/nvidia/accounts", "admin", `{}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty selector status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "DELETE", "/v1/admin/providers/nvidia/accounts", "admin", `{"id":"key:nope"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown selector status = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestAdminAddProviderAccountValidates(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	s.authStore = &auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	h := s.Handler()

	cases := []struct {
		name string
		path string
		body string
	}{
		{"missing key", "/v1/admin/providers/nvidia/accounts", `{}`},
		{"oauth provider", "/v1/admin/providers/antigravity/accounts", `{"api_key":"k"}`},
		{"custom without base", "/v1/admin/providers/my-custom/accounts", `{"api_key":"k"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := doRequest(h, "POST", tc.path, "admin", tc.body)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
			}
		})
	}
}

// A built-in API-key provider is probed against its endpoint and stored; with
// no engine for it yet the response reports the honest restart requirement.
func TestAdminAddProviderAccountBuiltin(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	up := newUpstreamStub(t, true)
	t.Setenv("NVIDIA_BASE_URL", up.URL+"/v1")
	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	s.authStore = &store

	rec := doRequest(s.Handler(), "POST", "/v1/admin/providers/nvidia/accounts", "admin", `{"api_key":"nvapi-test"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Provider        string `json:"provider"`
		Label           string `json:"label"`
		RestartRequired bool   `json:"restart_required"`
	}
	decodeBody(t, rec, &resp)
	if resp.Provider != "nvidia" || resp.Label == "" || !resp.RestartRequired {
		t.Fatalf("response = %+v", resp)
	}
	auths, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(auths) != 1 || auths[0].Provider != "nvidia" || auths[0].AccessToken != "nvapi-test" {
		t.Fatalf("stored accounts = %+v", auths)
	}
}

// A built-in probe failure must not store the key.
func TestAdminAddProviderAccountRejectsBadKey(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	up := newUpstreamStub(t, false)
	t.Setenv("GROQ_BASE_URL", up.URL+"/openai/v1")
	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	s.authStore = &store

	rec := doRequest(s.Handler(), "POST", "/v1/admin/providers/groq/accounts", "admin", `{"api_key":"gsk-bad"}`)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
	if _, err := store.Load(); err == nil {
		t.Fatal("a rejected key must not be stored")
	}
}

// A custom provider's new account is activated through ProviderSync, so the
// response says no restart is needed.
func TestAdminAddProviderAccountCustomActivates(t *testing.T) {
	up := newUpstreamStub(t, true)
	dir := t.TempDir()
	store := auth.AuthStore{Path: filepath.Join(dir, "auth.jsonc")}
	router := &multi.MultiBackend{Combos: multi.NewCombos(filepath.Join(dir, "combos.jsonc"))}
	sync := NewProviderSync(store, router, "")
	router.CustomSync = sync
	s := NewServer(router, "admin", newTestUsageStore(t),
		WithAuthStore(store),
		WithProviderSync(sync),
		WithCombos(router.Combos),
		WithHiddenModelsFile(filepath.Join(dir, "hidden-models.txt")),
	)

	body := `{"api_key":"sk-test","base_url":"` + up.URL + `/v1"}`
	rec := doRequest(s.Handler(), "POST", "/v1/admin/providers/subq/accounts", "admin", body)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Provider        string `json:"provider"`
		RestartRequired bool   `json:"restart_required"`
	}
	decodeBody(t, rec, &resp)
	if resp.Provider != "subq" || resp.RestartRequired {
		t.Fatalf("response = %+v, want subq active without a restart", resp)
	}
	if _, ok := router.Custom["subq"]; !ok {
		t.Fatalf("custom engine not registered: %+v", router.Custom)
	}
}
