package upstream

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
)

// TestCCodeUserAgentOnEveryRequest pins the client string CCode's gateway
// demands: without it the free plan answers 403 plan_required and publishes an
// empty model catalog, so both the catalog fetch and the chat call must carry
// it.
func TestCCodeUserAgentOnEveryRequest(t *testing.T) {
	var seen []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.URL.Path+" "+r.Header.Get("User-Agent"))
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/models" {
			_, _ = w.Write([]byte(`{"object":"list","data":[{"id":"glm-5.3"}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`))
	}))
	defer srv.Close()

	p := Providers["ccode"]
	p.BaseURL = srv.URL
	p.BaseURLEnv = ""
	e, err := NewProviderEngine(p, auth.AuthStore{}, []*auth.Auth{{Provider: "ccode", AccessToken: "sk-test"}})
	if err != nil {
		t.Fatal(err)
	}
	e.HTTP = srv.Client()

	if _, err := e.Models(context.Background()); err != nil {
		t.Fatalf("models: %v", err)
	}
	maxTokens := 8
	if _, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:     "glm-5.3",
		Messages:  []backend.ChatMessage{{Role: "user", Content: "ping"}},
		MaxTokens: &maxTokens,
	}, nil); err != nil {
		t.Fatalf("chat: %v", err)
	}

	if len(seen) != 2 {
		t.Fatalf("requests = %v", seen)
	}
	for _, s := range seen {
		if !strings.HasSuffix(s, " "+CCodeUserAgent) {
			t.Errorf("request %q missing the CCode user agent", s)
		}
	}
}

// TestProviderWithoutUserAgentSendsNone keeps every other provider on Go's
// default client string.
func TestProviderWithoutUserAgentSendsNone(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ua := r.Header.Get("User-Agent"); strings.HasPrefix(ua, "ccode/") {
			t.Errorf("unexpected pinned user agent %q", ua)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"openai/gpt-oss-120b"}]}`))
	}))
	defer srv.Close()

	e, err := NewEngine("groq", srv.URL, auth.AuthStore{}, []*auth.Auth{{Provider: "groq", AccessToken: "gsk_test"}})
	if err != nil {
		t.Fatal(err)
	}
	e.HTTP = srv.Client()
	if _, err := e.Models(context.Background()); err != nil {
		t.Fatal(err)
	}
}
