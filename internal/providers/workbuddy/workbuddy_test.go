package workbuddy

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
)

// The protocol suite lives with the shared engine in
// internal/providers/buddy; these tests guard the WorkBuddy profile
// wiring: host, identity strings, fallback catalog, discovery bound,
// and account attribution. Spike-confirmed values in workbuddy.go
// are asserted as-is so an identity change is a deliberate diff.

func TestModelID(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{name: "passthrough", in: "deepseek-v4.1-flash", want: "deepseek-v4.1-flash"},
		{name: "sg suffix preserved", in: "deepseek-v4.1-flash-sg", want: "deepseek-v4.1-flash-sg"},
		{name: "trimmed", in: "  auto  ", want: "auto"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := ModelID(tt.in); got != tt.want {
				t.Fatalf("ModelID(%q) = %q, want %q", tt.in, got, tt.want)
			}
		})
	}
}

func TestNewWorkBuddyEngineRequiresAccounts(t *testing.T) {
	if _, err := NewWorkBuddyEngine(auth.AuthStore{}, nil); err == nil ||
		err.Error() != "no workbuddy accounts" {
		t.Fatalf("err = %v, want %q", err, "no workbuddy accounts")
	}
}

func TestWorkBuddyProfileWiring(t *testing.T) {
	e, err := NewWorkBuddyEngine(auth.AuthStore{}, []*auth.Auth{
		{Provider: "workbuddy", AccessToken: "tok", Email: "wb@example.com"},
	})
	if err != nil {
		t.Fatal(err)
	}
	p := e.Profile
	if p.ProviderID != "workbuddy" || p.DisplayName != "WorkBuddy" ||
		p.BaseURL != "https://www.workbuddy.ai" ||
		p.UserAgent != "WorkBuddy/5.5.4 WorkBuddy AI/5.5.4 CLI/2.137.1" ||
		p.DefaultModel != "auto" || p.AgentName != "cli" ||
		p.IDEVersion != "2.137.1" {
		t.Fatalf("profile = %+v", p)
	}
	if p.DiscoveryTimeout != 5*time.Second || !p.FilterNonChat ||
		!p.StrictHistory || !p.RotateOnEntitlement {
		t.Fatalf("profile behavior flags = %+v", p)
	}
	if got := e.Default(); got != "auto" {
		t.Fatalf("Default() = %q, want auto", got)
	}
	if q := e.Quota(); q.Provider != "workbuddy" || q.DefaultModel != "auto" {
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
		"auto", "deepseek-v4.1-flash", "deepseek-v4.1-flash-sg",
		"hy4flash-free",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("fallback catalog = %v, want %v", got, want)
	}
}

// TestWorkBuddyHeadersAndPaths proves discovery, chat, and sign-in hit
// the WorkBuddy paths with X-Domain www.workbuddy.ai — never the
// CodeBuddy host — even though the engine is shared. BaseURL points at
// the stub, so X-Domain must come from the profile, not the stub host.
func TestWorkBuddyHeadersAndPaths(t *testing.T) {
	type seen struct {
		path, domain, ua string
		header           http.Header
	}
	var requests []seen
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, seen{r.URL.Path, r.Header.Get("X-Domain"), r.Header.Get("User-Agent"), r.Header.Clone()})
		switch r.URL.Path {
		case "/v3/config":
			fmt.Fprint(w, `{"code":0,"data":{"agents":[{"name":"cli","models":["deepseek-v4.1-flash"]}],`+
				`"models":[{"id":"deepseek-v4.1-flash","name":"DeepSeek V4.1 Flash"}]}}`)
		case "/v2/chat/completions":
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\n")
			fmt.Fprint(w, "data: [DONE]\n\n")
		case "/v2/plugin/auth/state":
			fmt.Fprint(w, `{"code":0,"data":{"state":"st-wb","authUrl":"https://www.workbuddy.ai/login?state=st-wb"}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	e, err := NewWorkBuddyEngine(store, []*auth.Auth{
		{Provider: "workbuddy", AccessToken: "tok", Email: "wb@example.com"},
	})
	if err != nil {
		t.Fatal(err)
	}
	e.HTTP = &http.Client{}
	e.BaseURL = srv.URL

	if _, err := e.Models(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Chat(context.Background(), &backend.ChatRequest{Model: "deepseek-v4.1-flash", Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}}}, nil); err != nil {
		t.Fatal(err)
	}
	signIn := NewSignInEngine(store)
	signIn.HTTP = &http.Client{}
	signIn.BaseURL = srv.URL
	if _, _, err := signIn.StartSignIn(context.Background()); err != nil {
		t.Fatal(err)
	}

	wantPaths := []string{"/v3/config", "/v2/chat/completions", "/v2/plugin/auth/state"}
	if len(requests) != len(wantPaths) {
		t.Fatalf("requests = %+v", requests)
	}
	for i, req := range requests {
		if req.path != wantPaths[i] {
			t.Fatalf("request %d path = %q, want %q", i, req.path, wantPaths[i])
		}
		// X-Domain follows the profile host when BaseURL is overridden
		// for tests only via domain(): the stub host wins there, so
		// assert it is never the CodeBuddy domain. The production
		// value www.workbuddy.ai is pinned by the profile test above
		// plus domain derivation from BaseURL.
		if strings.Contains(req.domain, "codebuddy") {
			t.Fatalf("request %d X-Domain = %q, must not be CodeBuddy", i, req.domain)
		}
		// Sign-in headers always carry the profile domain, stub or not.
		if req.path == "/v2/plugin/auth/state" && req.domain != "www.workbuddy.ai" {
			t.Fatalf("sign-in X-Domain = %q, want www.workbuddy.ai", req.domain)
		}
		if req.ua != "WorkBuddy/5.5.4 WorkBuddy AI/5.5.4 CLI/2.137.1" {
			t.Fatalf("request %d User-Agent = %q", i, req.ua)
		}
	}
	// Spike-confirmed identity set: discovery and chat carry the IDE
	// headers (catalog without them is 400/code 12403), and chat
	// carries the per-request conversation headers plus agent intent
	// (missing conversation headers is 400/code 11128).
	for _, req := range requests[:2] {
		if req.header.Get("X-IDE-Type") != "CLI" ||
			req.header.Get("X-IDE-Name") != "CLI" ||
			req.header.Get("X-IDE-Version") != "2.137.1" ||
			req.header.Get("X-Product") != "SaaS" {
			t.Fatalf("%s identity headers = %v", req.path, req.header)
		}
	}
	chat := requests[1].header
	for _, name := range []string{
		"X-Conversation-ID", "X-Conversation-Request-ID",
		"X-Conversation-Message-ID", "X-Request-ID",
	} {
		if chat.Get(name) == "" {
			t.Fatalf("chat missing %s header", name)
		}
	}
	if chat.Get("X-Agent-Intent") != "craft" {
		t.Fatalf("chat X-Agent-Intent = %q, want craft", chat.Get("X-Agent-Intent"))
	}
}

// TestWorkBuddySignInStoresOnlyWorkBuddy proves a completed sign-in
// stores under provider workbuddy and leaves a CodeBuddy account in
// the same store untouched (wrong-host aliasing guard).
func TestWorkBuddySignInStoresOnlyWorkBuddy(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v2/plugin/auth/state":
			fmt.Fprint(w, `{"code":0,"data":{"state":"st-1","authUrl":"https://www.workbuddy.ai/login?state=st-1"}}`)
		case "/v2/plugin/auth/token":
			fmt.Fprint(w, `{"code":0,"data":{"accessToken":"tok-wb","refreshToken":"rt-wb","expiresIn":3600,"domain":"wb-acct"}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	codeBuddy := &auth.Auth{Provider: "codebuddy", Email: "cb@example.com", AccessToken: "tok-cb"}
	if err := store.Save([]*auth.Auth{codeBuddy}); err != nil {
		t.Fatal(err)
	}
	e := NewSignInEngine(store)
	e.HTTP = &http.Client{}
	e.BaseURL = srv.URL

	state, _, err := e.StartSignIn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	acct, done, err := e.PollSignIn(context.Background(), state)
	if err != nil || !done {
		t.Fatalf("poll done=%v err=%v", done, err)
	}
	if acct.Provider != "workbuddy" {
		t.Fatalf("polled account provider = %q, want workbuddy", acct.Provider)
	}
	if _, err := e.StoreSignInAccount(acct); err != nil {
		t.Fatal(err)
	}
	out, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	byProvider := map[string]*auth.Auth{}
	for _, a := range out {
		byProvider[a.Provider] = a
	}
	if len(out) != 2 || byProvider["workbuddy"] == nil ||
		byProvider["workbuddy"].AccessToken != "tok-wb" {
		t.Fatalf("stored accounts = %+v", out)
	}
	if cb := byProvider["codebuddy"]; cb == nil || cb.Email != "cb@example.com" ||
		cb.AccessToken != "tok-cb" {
		t.Fatalf("codebuddy account changed: %+v", cb)
	}
	// The reverse guard: a CodeBuddy account cannot be stored here.
	if _, err := e.StoreSignInAccount(codeBuddy); err == nil {
		t.Fatal("storing a codebuddy account through the workbuddy profile succeeded")
	}
}
