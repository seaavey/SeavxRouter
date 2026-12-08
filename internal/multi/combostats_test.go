package multi

import (
	"context"
	"errors"
	"testing"

	"seavxrouter/internal/backend"
)

func TestComboStatsCountAttemptsAcrossFailover(t *testing.T) {
	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs:   []error{errors.New("429 Too Many Requests: quota exhausted")},
	}
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Antigravity: agy,
		Codex:       codex,
		Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/gemini-3.8-flash", "codex/gpt-5"}}},
	}
	if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil); err != nil {
		t.Fatal(err)
	}

	stats := m.ComboStats()
	if len(stats) != 2 {
		t.Fatalf("stats = %+v, want 2 members", stats)
	}
	byMember := map[string]ComboMemberStats{}
	for _, st := range stats {
		byMember[st.Member] = st
		if st.Combo != "fast" {
			t.Fatalf("combo = %q, want fast", st.Combo)
		}
	}
	first := byMember["antigravity/gemini-3.8-flash"]
	if first.Attempts != 1 || first.Failures != 1 || first.Successes != 0 || first.LastError == "" {
		t.Fatalf("first member stats = %+v", first)
	}
	second := byMember["codex/gpt-5"]
	if second.Attempts != 1 || second.Successes != 1 || second.Failures != 0 {
		t.Fatalf("second member stats = %+v", second)
	}
}
