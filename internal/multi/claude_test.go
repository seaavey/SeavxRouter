package multi

import (
	"context"
	"testing"

	"seavxrouter/internal/backend"
)

// claudeFake stands in for the Claude engine: a fixed catalog and a chat
// that records the model ID it was asked for.
type claudeFake struct {
	models []string
	seen   []string
}

func (f *claudeFake) Models(context.Context) ([]backend.Model, error) {
	out := make([]backend.Model, 0, len(f.models))
	for _, id := range f.models {
		out = append(out, backend.Model{ID: id, Name: id})
	}
	return out, nil
}

func (f *claudeFake) HasModel(_ context.Context, id string) bool {
	for _, m := range f.models {
		if m == id {
			return true
		}
	}
	return false
}

func (f *claudeFake) Complete(context.Context, string, string) (*backend.Result, error) {
	return &backend.Result{Response: "ok"}, nil
}

func (f *claudeFake) Stream(context.Context, string, string, func(string)) (*backend.Result, error) {
	return &backend.Result{Response: "ok"}, nil
}

func (f *claudeFake) Chat(_ context.Context, req *backend.ChatRequest, _ func(backend.ChatDelta)) (*backend.ChatResult, error) {
	f.seen = append(f.seen, req.Model)
	return &backend.ChatResult{Content: "ok", FinishReason: "stop"}, nil
}

func (f *claudeFake) Default() string { return "claude-sonnet-5-5" }

func TestClaudeRoutesOnlyThroughPrefix(t *testing.T) {
	ctx := context.Background()
	fake := &claudeFake{models: []string{"claude-sonnet-5-5", "claude-opus-5-5"}}
	m := &MultiBackend{}
	m.SetClaude(fake)

	if !m.HasModel(ctx, "claude/claude-sonnet-5-5") {
		t.Fatal("claude/<id> not routed to the Claude engine")
	}
	if m.HasModel(ctx, "claude/claude-haiku-5-5") {
		t.Fatal("unlisted Claude model reported as served")
	}

	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	listed := map[string]bool{}
	for _, mo := range models {
		listed[mo.ID] = true
	}
	if !listed["claude/claude-sonnet-5-5"] || !listed["claude/claude-opus-5-5"] {
		t.Fatalf("catalog = %v, want claude/-prefixed entries", listed)
	}

	res, err := m.Chat(ctx, &backend.ChatRequest{Model: "claude/claude-sonnet-5-5", Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Provider != "claude" || res.Model != "claude-sonnet-5-5" {
		t.Fatalf("result provider/model = %q / %q", res.Provider, res.Model)
	}
	if len(fake.seen) != 1 || fake.seen[0] != "claude-sonnet-5-5" {
		t.Fatalf("engine saw %v, want the bare model ID", fake.seen)
	}

	// A bare ID must never fall through to Claude, even when it is the only
	// provider configured.
	if _, err := m.Chat(ctx, &backend.ChatRequest{Model: "claude-sonnet-5-5", Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}}}, nil); err == nil {
		t.Fatal("bare Claude model ID was routed to the Claude engine")
	}
	if m.Provider(ctx, "claude/claude-sonnet-5-5") != "claude" {
		t.Fatal("usage attribution for claude/<id> is not claude")
	}
}

func TestClaudeUnregisteredIsNotConfigured(t *testing.T) {
	m := &MultiBackend{}
	m.SetClaude(&claudeFake{models: []string{"claude-sonnet-5-5"}})
	m.SetClaude(nil)
	if _, _, _, err := m.resolveNamed(context.Background(), "claude/claude-sonnet-5-5"); err == nil {
		t.Fatal("unregistered Claude still resolves")
	}
	for _, p := range m.Providers() {
		if p.Name == "claude" {
			t.Fatal("unregistered Claude listed as a provider")
		}
	}
}
