package multi

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
	"seavxrouter/internal/providers/workbuddy"
)

// countingBackend wraps fakeBackend with a catalog-fetch counter and a
// quota report, for disabled-provider and listing assertions.
type countingBackend struct {
	*fakeBackend
	modelCalls atomic.Int32
	provider   string
}

func (c *countingBackend) Models(ctx context.Context) ([]backend.Model, error) {
	c.modelCalls.Add(1)
	return c.fakeBackend.Models(ctx)
}

func (c *countingBackend) Quota() auth.ProviderQuota {
	return auth.ProviderQuota{Provider: c.provider, DefaultModel: c.def}
}

func wbFake() *countingBackend {
	return &countingBackend{
		fakeBackend: &fakeBackend{
			models: map[string]bool{"deepseek-v4.1-flash": true, "auto-chat": true},
			def:    "auto-chat",
		},
		provider: "workbuddy",
	}
}

func TestWorkBuddyNamedResolutionAndAttribution(t *testing.T) {
	ctx := context.Background()
	wb := wbFake()
	m := &MultiBackend{}
	m.SetWorkBuddy(wb)

	res, err := m.Chat(ctx, &backend.ChatRequest{
		Model:    "workbuddy/deepseek-v4.1-flash",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Provider != "workbuddy" || res.Model != "deepseek-v4.1-flash" {
		t.Fatalf("attribution = provider %q model %q, want workbuddy/deepseek-v4.1-flash",
			res.Provider, res.Model)
	}
	if got := m.Provider(ctx, "workbuddy/deepseek-v4.1-flash"); got != "workbuddy" {
		t.Fatalf("Provider() = %q, want workbuddy", got)
	}
	if !m.HasModel(ctx, "workbuddy/deepseek-v4.1-flash") {
		t.Fatal("HasModel false for named workbuddy model")
	}
	if m.HasModel(ctx, "workbuddy/nope") {
		t.Fatal("HasModel true for unknown workbuddy model")
	}
	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, mo := range models {
		if mo.ID == "workbuddy/deepseek-v4.1-flash" {
			found = true
		}
	}
	if !found {
		t.Fatalf("catalog missing workbuddy/deepseek-v4.1-flash: %+v", models)
	}
	// Quota listing carries the provider under its own name.
	quota := m.Quota()
	if len(quota) != 1 || quota[0].Provider != "workbuddy" {
		t.Fatalf("quota = %+v", quota)
	}
}

// Bare IDs both buddy providers serve keep resolving to CodeBuddy;
// WorkBuddy is immediately after it in the fallback chain.
func TestWorkBuddyBarePrecedenceAfterCodeBuddy(t *testing.T) {
	ctx := context.Background()
	cb := &fakeBackend{models: map[string]bool{"deepseek-v4.1-flash": true}, def: "auto-chat"}
	wb := wbFake()
	m := &MultiBackend{CodeBuddy: cb}
	m.SetWorkBuddy(wb)

	if _, _, provider, err := m.resolveNamed(ctx, "deepseek-v4.1-flash"); err != nil || provider != "codebuddy" {
		t.Fatalf("bare resolve provider = %q err=%v, want codebuddy", provider, err)
	}
	if got := m.Provider(ctx, "deepseek-v4.1-flash"); got != "codebuddy" {
		t.Fatalf("Provider(bare) = %q, want codebuddy", got)
	}
	if got := m.Default(); got != "auto-chat" {
		t.Fatalf("Default() = %q", got)
	}
	// Enumeration order: codebuddy immediately before workbuddy.
	entries := m.Providers()
	if len(entries) != 2 || entries[0].Name != "codebuddy" || entries[1].Name != "workbuddy" {
		t.Fatalf("Providers() = %+v", entries)
	}

	// Without CodeBuddy the bare ID lands on WorkBuddy.
	m2 := &MultiBackend{}
	m2.SetWorkBuddy(wbFake())
	if _, _, provider, err := m2.resolveNamed(ctx, "deepseek-v4.1-flash"); err != nil || provider != "workbuddy" {
		t.Fatalf("bare resolve without codebuddy provider = %q err=%v, want workbuddy", provider, err)
	}
	if got := m2.Provider(ctx, "deepseek-v4.1-flash"); got != "workbuddy" {
		t.Fatalf("Provider(bare) without codebuddy = %q, want workbuddy", got)
	}
}

// A disabled WorkBuddy provider is excluded everywhere and its
// catalog is never fetched.
func TestWorkBuddyDisabledExcluded(t *testing.T) {
	ctx := context.Background()
	wb := wbFake()
	store := NewFileDisabledProviders(filepath.Join(t.TempDir(), "disabled-providers.txt"))
	if err := store.SetDisabled("workbuddy", "builtin", true); err != nil {
		t.Fatal(err)
	}
	m := &MultiBackend{Disabled: store}
	m.SetWorkBuddy(wb)

	models, err := m.Models(ctx)
	if err == nil && len(models) != 0 {
		t.Fatalf("disabled catalog models = %+v", models)
	}
	if wb.modelCalls.Load() != 0 {
		t.Fatalf("disabled provider catalog fetched %d times, want 0", wb.modelCalls.Load())
	}
	if _, err := m.Chat(ctx, &backend.ChatRequest{Model: "workbuddy/deepseek-v4.1-flash"}, nil); err == nil ||
		!strings.Contains(err.Error(), "deleted or disabled") {
		t.Fatalf("Chat to disabled workbuddy = %v, want deleted or disabled", err)
	}
	if m.HasModel(ctx, "workbuddy/deepseek-v4.1-flash") {
		t.Fatal("HasModel true for disabled workbuddy")
	}
	if got := m.Provider(ctx, "workbuddy/deepseek-v4.1-flash"); got != "" {
		t.Fatalf("Provider() = %q, want empty", got)
	}
	// Enumeration still lists it, flagged disabled, so the panel can
	// re-enable it.
	entries := m.Providers()
	if len(entries) != 1 || entries[0].Name != "workbuddy" || !entries[0].Disabled {
		t.Fatalf("Providers() = %+v", entries)
	}
}

// Live activation: a router that booted with zero WorkBuddy accounts
// serves workbuddy/<model> as soon as SetWorkBuddy registers the
// engine built from the stored account — no restart. Concurrent
// registration and routing must not race (run with -race).
func TestWorkBuddyLiveActivation(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v3/config":
			fmt.Fprint(w, `{"code":0,"data":{"agents":[{"name":"cli","models":["deepseek-v4.1-flash"]}],`+
				`"models":[{"id":"deepseek-v4.1-flash","name":"DeepSeek V4.1 Flash"}]}}`)
		case "/v2/chat/completions":
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\n")
			fmt.Fprint(w, "data: [DONE]\n\n")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	ctx := context.Background()
	m := &MultiBackend{}
	req := &backend.ChatRequest{
		Model:    "workbuddy/deepseek-v4.1-flash",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}
	if _, err := m.Chat(ctx, req, nil); err == nil {
		t.Fatal("chat succeeded before any workbuddy engine was registered")
	}

	engine, err := workbuddy.NewWorkBuddyEngine(auth.AuthStore{}, []*auth.Auth{
		{Provider: "workbuddy", AccessToken: "tok", Email: "wb@example.com"},
	})
	if err != nil {
		t.Fatal(err)
	}
	engine.HTTP = &http.Client{}
	engine.BaseURL = srv.URL
	m.SetWorkBuddy(engine)

	res, err := m.Chat(ctx, req, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "ok" || res.Provider != "workbuddy" || res.Model != "deepseek-v4.1-flash" {
		t.Fatalf("result = %+v", res)
	}

	// Concurrent re-registration (second sign-in) against routing.
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				m.SetWorkBuddy(engine)
				_, _ = m.Chat(ctx, req, nil)
				_, _ = m.Models(ctx)
				_ = m.Provider(ctx, "workbuddy/deepseek-v4.1-flash")
				_ = m.Providers()
				_ = m.Quota()
				_ = m.Default()
			}
		}()
	}
	wg.Wait()
}
