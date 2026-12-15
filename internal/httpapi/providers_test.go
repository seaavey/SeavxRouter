package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/multi"
)

// newUpstreamStub starts a fake OpenAI-compatible endpoint. When ok is true it
// lists one model and answers a chat; otherwise it rejects with 401.
func newUpstreamStub(t *testing.T, ok bool) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !ok {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":{"message":"invalid api key"}}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/models"):
			_, _ = w.Write([]byte(`{"data":[{"id":"gpt-4o-mini"}]}`))
		case strings.HasSuffix(r.URL.Path, "/chat/completions"):
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"pong"},"finish_reason":"stop"}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestAdminCreateProviderStoresVerifiedKey(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	upstreamSrv := newUpstreamStub(t, true)
	authPath := filepath.Join(t.TempDir(), "auth.jsonc")
	s.authStore = &auth.AuthStore{Path: authPath}
	h := s.Handler()

	body := `{"name":"my-openai","base_url":"` + upstreamSrv.URL + `/v1","api_key":"sk-test","type":"openai"}`
	rec := doRequest(h, "POST", "/v1/admin/providers", "admin", body)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Name      string   `json:"name"`
		Models    []string `json:"models"`
		ModelCunt int      `json:"model_count"`
	}
	decodeBody(t, rec, &resp)
	if resp.Name != "my-openai" || resp.ModelCunt != 1 || len(resp.Models) != 1 {
		t.Fatalf("response = %+v", resp)
	}

	stored, err := os.ReadFile(authPath)
	if err != nil {
		t.Fatalf("auth file not written: %v", err)
	}
	if !strings.Contains(string(stored), "my-openai") || !strings.Contains(string(stored), "sk-test") {
		t.Fatalf("auth file missing account: %s", stored)
	}
}

func TestAdminCreateProviderRejectsBadKey(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	upstreamSrv := newUpstreamStub(t, false)
	authPath := filepath.Join(t.TempDir(), "auth.jsonc")
	s.authStore = &auth.AuthStore{Path: authPath}
	h := s.Handler()

	body := `{"name":"my-openai","base_url":"` + upstreamSrv.URL + `/v1","api_key":"sk-bad","type":"openai"}`
	rec := doRequest(h, "POST", "/v1/admin/providers", "admin", body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(authPath); !os.IsNotExist(err) {
		t.Fatalf("auth file must not be written on failure, stat err = %v", err)
	}
}

func TestAdminCreateProviderValidatesInput(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	s.authStore = &auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	h := s.Handler()

	cases := []struct {
		name string
		body string
	}{
		{"bad name", `{"name":"Bad Name!","base_url":"https://x.test/v1","api_key":"k"}`},
		{"builtin name", `{"name":"groq","base_url":"https://x.test/v1","api_key":"k"}`},
		{"workbuddy shadow", `{"name":"workbuddy","base_url":"https://x.test/v1","api_key":"k"}`},
		{"bad url", `{"name":"ok","base_url":"ftp://x.test","api_key":"k"}`},
		{"missing key", `{"name":"ok","base_url":"https://x.test/v1","api_key":""}`},
		{"bad type", `{"name":"ok","base_url":"https://x.test/v1","api_key":"k","type":"weird"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := doRequest(h, "POST", "/v1/admin/providers", "admin", tc.body)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
			}
		})
	}
}

func TestAdminCreateProviderRequiresStore(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	// newAdminServer does not set authStore, so the endpoint is disabled.
	rec := doRequest(s.Handler(), "POST", "/v1/admin/providers", "admin", `{}`)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
}

// With a ProviderSync wired, the panel's add endpoint must register the
// engine before it answers: the provider is routable with no restart.
func TestAdminCreateProviderActivatesWithoutRestart(t *testing.T) {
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

	body := `{"name":"SubQ","base_url":"` + up.URL + `/v1","api_key":"sk-test","type":"openai"}`
	rec := doRequest(s.Handler(), "POST", "/v1/admin/providers", "admin", body)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Name            string `json:"name"`
		RestartRequired bool   `json:"restart_required"`
	}
	decodeBody(t, rec, &resp)
	if resp.Name != "subq" || resp.RestartRequired {
		t.Fatalf("response = %+v, want subq active without a restart", resp)
	}

	// The engine is live: a request for its model reaches the upstream now.
	if _, err := router.Complete(context.Background(), "subq/gpt-4o-mini", "hi"); err != nil {
		t.Fatalf("complete through newly added provider: %v", err)
	}

	// And the new engine reports its account in /v1/quota, so the panel's
	// Account health is not empty for a provider whose key is stored.
	quota := router.Quota()
	found := false
	for _, q := range quota {
		if q.Provider == "subq" {
			found = true
			if len(q.Accounts) != 1 || q.Accounts[0].Status != "ready" {
				t.Fatalf("subq quota = %+v, want one ready account", q)
			}
		}
	}
	if !found {
		t.Fatalf("quota = %+v, want subq reported", quota)
	}
}
