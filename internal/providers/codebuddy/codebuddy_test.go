package codebuddy

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"seavxrouter/internal/auth"
)

// The protocol suite lives with the shared engine in
// internal/providers/buddy; these tests guard the CodeBuddy profile
// wiring so the extraction cannot silently change hosts, identity
// strings, the fallback catalog, or account attribution.

func TestModelID(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{name: "alias", in: "glm5.1", want: "glm-5.1"},
		{name: "alias case-insensitive", in: "GLM5.0-Turbo", want: "glm-5.0-turbo"},
		{name: "trimmed", in: "  glm5v-turbo  ", want: "glm-5v-turbo"},
		{name: "passthrough", in: "deepseek-v4.1-flash", want: "deepseek-v4.1-flash"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := ModelID(tt.in); got != tt.want {
				t.Fatalf("ModelID(%q) = %q, want %q", tt.in, got, tt.want)
			}
		})
	}
}

func TestNewCodeBuddyEngineRequiresAccounts(t *testing.T) {
	if _, err := NewCodeBuddyEngine(auth.AuthStore{}, nil); err == nil ||
		err.Error() != "no codebuddy accounts" {
		t.Fatalf("err = %v, want %q", err, "no codebuddy accounts")
	}
}

func TestCodeBuddyProfileWiring(t *testing.T) {
	e, err := NewCodeBuddyEngine(auth.AuthStore{}, []*auth.Auth{
		{Provider: "codebuddy", AccessToken: "tok", Email: "cb@example.com"},
	})
	if err != nil {
		t.Fatal(err)
	}
	p := e.Profile
	if p.ProviderID != "codebuddy" || p.DisplayName != "CodeBuddy" ||
		p.BaseURL != "https://www.codebuddy.ai" ||
		p.UserAgent != "CLI/1.0.7 CodeBuddy/1.0.7" ||
		p.DefaultModel != "auto-chat" || p.AgentName != "cli" {
		t.Fatalf("profile = %+v", p)
	}
	if got := e.Default(); got != "auto-chat" {
		t.Fatalf("Default() = %q, want auto-chat", got)
	}
	if q := e.Quota(); q.Provider != "codebuddy" || q.DefaultModel != "auto-chat" {
		t.Fatalf("quota = %+v", q)
	}

	// Discovery failure serves the exact built-in fallback catalog.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()
	e.HTTP = &http.Client{}
	e.BaseURL = srv.URL
	models, err := e.Models(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := make([]string, 0, len(models))
	for _, m := range models {
		got = append(got, m.ID)
	}
	want := []string{
		"default-model", "fast-model", "balanced-model", "primary-model",
		"hy4-preview", "hy3", "deepseek-v4.1-flash", "deepseek-v4.1-flash-sg",
		"gpt-6-astra", "gpt-6.1-sol", "gpt-6-sol", "gpt-6-luna",
		"gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5", "gpt-5.4",
		"grok-4.7", "gemini-3.8-flash", "glm-5.3-flash", "glm-5.3", "glm-5.2",
		"minimax-m3.1-flash", "kimi-k3.1-pro", "kimi-k3.1-pro-highspeed",
		"kimi-k3", "auto-chat",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("fallback catalog = %v, want %v", got, want)
	}
}
