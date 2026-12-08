package multi

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"seavxrouter/internal/backend"
)

func TestLoadCombosFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "combos.jsonc")
	content := `// ordered fallback lists
{
  "fast": ["groq/llama-3.3-70b", " nvidia/deepseek-v3 ", ""],
  "smart": ["codex/gpt-5"]
}`
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	entries, err := LoadCombosFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := entries["fast"]; len(got) != 2 || got[0] != "groq/llama-3.3-70b" || got[1] != "nvidia/deepseek-v3" {
		t.Fatalf("fast = %#v", got)
	}
	if got := entries["smart"]; len(got) != 1 || got[0] != "codex/gpt-5" {
		t.Fatalf("smart = %#v", got)
	}
}

func TestLoadCombosFileMissingIsEmpty(t *testing.T) {
	entries, err := LoadCombosFile(filepath.Join(t.TempDir(), "combos.jsonc"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("entries = %#v", entries)
	}
}

func TestLoadCombosFileRejectsMalformed(t *testing.T) {
	path := filepath.Join(t.TempDir(), "combos.jsonc")
	if err := os.WriteFile(path, []byte(`{"fast": "groq/llama"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadCombosFile(path); err == nil {
		t.Fatal("expected an error for a non-array combo")
	}
}

func TestSaveCombosFileRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "combos.jsonc")
	want := map[string][]string{"fast": {"groq/llama", "codex/gpt-5"}}
	if err := SaveCombosFile(path, want); err != nil {
		t.Fatal(err)
	}
	got, err := LoadCombosFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(got["fast"]) != 2 || got["fast"][1] != "codex/gpt-5" {
		t.Fatalf("round trip = %#v", got)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %v, want 0600", info.Mode().Perm())
	}
}

func TestCombosReloadOnChange(t *testing.T) {
	path := filepath.Join(t.TempDir(), "combos.jsonc")
	if err := os.WriteFile(path, []byte(`{"fast": ["groq/old"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	c := NewCombos(path)
	if got, ok := c.Get("fast"); !ok || got[0] != "groq/old" {
		t.Fatalf("initial = %#v, %v", got, ok)
	}
	if err := os.WriteFile(path, []byte(`{"fast": ["groq/new"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	touch := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(path, touch, touch); err != nil {
		t.Fatal(err)
	}
	if got, ok := c.Get("fast"); !ok || got[0] != "groq/new" {
		t.Fatalf("after edit = %#v, %v", got, ok)
	}
}

func TestComboFailsOverAcrossProviders(t *testing.T) {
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
	res, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "ok" || agy.calls != 1 || codex.calls != 1 {
		t.Fatalf("result = %+v, antigravity=%d codex=%d", res, agy.calls, codex.calls)
	}
	if res.Model != "gpt-5" || res.Provider != "codex" {
		t.Fatalf("served model attribution = %q/%q", res.Provider, res.Model)
	}
}

func TestComboFailsOverAfterInStreamProviderError(t *testing.T) {
	first := &fakeBackend{
		models: map[string]bool{"deepseek-4-1-flash": true},
		errs:   []error{&backend.StreamError{Provider: "ccode", Message: "The model provider returned an error during generation. Please retry."}},
	}
	second := &fakeBackend{models: map[string]bool{"deepseek-4-1-flash": true}}
	m := &MultiBackend{
		Custom: map[string]backend.BackendAPI{"first": first, "backup": second},
		Combos: &Combos{entries: map[string][]string{"deepseek-4-1-flash": {"first/deepseek-4-1-flash", "backup/deepseek-4-1-flash"}}},
	}
	result, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/deepseek-4-1-flash"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if first.calls != 1 || second.calls != 1 || result.Provider != "backup" {
		t.Fatalf("calls first=%d backup=%d result=%+v", first.calls, second.calls, result)
	}
}

func TestComboFailsOverOnUnsupportedToolCalling(t *testing.T) {
	first := &fakeBackend{
		models: map[string]bool{"deepseek-4-1-flash": true},
		errs: []error{&backend.HTTPError{
			Status:  http.StatusBadRequest,
			Message: "400 Bad Request: messages[3].role must be one of system, user, assistant (tool calling is not supported)",
		}},
	}
	second := &fakeBackend{models: map[string]bool{"deepseek-4-1-flash": true}}
	m := &MultiBackend{
		Custom: map[string]backend.BackendAPI{"cantrustai": first, "backup": second},
		Combos: &Combos{entries: map[string][]string{"tools": {"cantrustai/deepseek-4-1-flash", "backup/deepseek-4-1-flash"}}},
	}
	result, err := m.Chat(context.Background(), &backend.ChatRequest{
		Model: "combo/tools",
		Tools: []backend.ToolDefinition{{Name: "shell"}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if first.calls != 1 || second.calls != 1 || result.Provider != "backup" {
		t.Fatalf("calls cantrustai=%d backup=%d result=%+v", first.calls, second.calls, result)
	}
}

func TestComboFailsOverOn422TrialBalanceAndKeepsContextAmbiguous(t *testing.T) {
	first := &fakeBackend{
		models: map[string]bool{"deepseek-4-1-flash": true},
		errs:   []error{&backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "422 Unprocessable Entity: This request is too large for the remaining trial balance or model context."}},
	}
	second := &fakeBackend{models: map[string]bool{"deepseek-4-1-flash": true}}
	m := &MultiBackend{
		Custom: map[string]backend.BackendAPI{"custom": first, "backup": second},
		Combos: &Combos{entries: map[string][]string{"deepseek-4-1-flash": {"custom/deepseek-4-1-flash", "backup/deepseek-4-1-flash"}}},
	}
	result, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/deepseek-4-1-flash"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if first.calls != 1 || second.calls != 1 || result.Provider != "backup" {
		t.Fatalf("calls custom=%d backup=%d result=%+v", first.calls, second.calls, result)
	}
}

func TestComboStopsOnUnknown422(t *testing.T) {
	first := &fakeBackend{models: map[string]bool{"m": true}, errs: []error{&backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "422 invalid field"}}}
	second := &fakeBackend{models: map[string]bool{"m": true}}
	m := &MultiBackend{Custom: map[string]backend.BackendAPI{"a": first, "b": second}, Combos: &Combos{entries: map[string][]string{"x": {"a/m", "b/m"}}}}
	if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/x"}, nil); err == nil {
		t.Fatal("expected client error")
	}
	if first.calls != 1 || second.calls != 0 {
		t.Fatalf("calls first=%d second=%d", first.calls, second.calls)
	}
}

func TestComboFailsOverOnForbiddenError(t *testing.T) {
	for _, operation := range []string{"chat", "complete", "stream"} {
		t.Run(operation, func(t *testing.T) {
			forbidden := &backend.HTTPError{
				Status:  http.StatusForbidden,
				Message: "403 Forbidden: account restricted",
			}
			agy := &fakeBackend{
				models:      map[string]bool{"deepseek-4-1-flash": true},
				errs:        []error{forbidden},
				completeErr: forbidden,
				streamErr:   forbidden,
			}
			codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
			m := &MultiBackend{
				Antigravity: agy,
				Codex:       codex,
				Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/deepseek-4-1-flash", "codex/gpt-5"}}},
			}

			switch operation {
			case "chat":
				result, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil)
				if err != nil {
					t.Fatal(err)
				}
				if result.Provider != "codex" || agy.calls != 1 || codex.calls != 1 {
					t.Fatalf("chat result = %+v, antigravity=%d codex=%d", result, agy.calls, codex.calls)
				}
			case "complete":
				result, err := m.Complete(context.Background(), "combo/fast", "hi")
				if err != nil {
					t.Fatal(err)
				}
				if result.Response != "hello" || agy.completeCalls != 1 || codex.completeCalls != 1 {
					t.Fatalf("complete result = %+v, antigravity=%d codex=%d", result, agy.completeCalls, codex.completeCalls)
				}
			case "stream":
				result, err := m.Stream(context.Background(), "combo/fast", "hi", nil)
				if err != nil {
					t.Fatal(err)
				}
				if result.Response != "hello" || agy.streamCalls != 1 || codex.streamCalls != 1 {
					t.Fatalf("stream result = %+v, antigravity=%d codex=%d", result, agy.streamCalls, codex.streamCalls)
				}
			}
		})
	}
}

func TestComboSkipsUnconfiguredMember(t *testing.T) {
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Codex:  codex,
		Combos: &Combos{entries: map[string][]string{"fast": {"nvidia/llama-3", "codex/gpt-5"}}},
	}
	if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil); err != nil {
		t.Fatal(err)
	}
	if codex.calls != 1 {
		t.Fatalf("codex calls = %d", codex.calls)
	}
}

func TestComboStopsAfterOutput(t *testing.T) {
	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs: []error{&backend.HTTPError{
			Status:  http.StatusForbidden,
			Message: "403 Forbidden: account restricted",
		}},
		deltas: []backend.ChatDelta{{Content: "partial"}},
	}
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Antigravity: agy,
		Codex:       codex,
		Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/gemini-3.8-flash", "codex/gpt-5"}}},
	}
	var got strings.Builder
	_, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, func(d backend.ChatDelta) {
		got.WriteString(d.Content)
	})
	if err == nil {
		t.Fatal("expected error")
	}
	if got.String() != "partial" {
		t.Fatalf("deltas = %q", got.String())
	}
	if codex.calls != 0 {
		t.Fatalf("switched providers after output: codex calls = %d", codex.calls)
	}
}

func TestComboStopsOnNonRetryableError(t *testing.T) {
	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs: []error{&backend.HTTPError{
			Status:  http.StatusBadRequest,
			Message: "400 Bad Request: invalid request",
		}},
	}
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Antigravity: agy,
		Codex:       codex,
		Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/gemini-3.8-flash", "codex/gpt-5"}}},
	}
	if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil); err == nil {
		t.Fatal("expected error")
	}
	if codex.calls != 0 {
		t.Fatalf("fell over on a non-retryable error: codex calls = %d", codex.calls)
	}
}

func TestComboFallsOverOn409Conflict(t *testing.T) {
	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs: []error{&backend.HTTPError{
			Status:  http.StatusConflict,
			Message: "409 Conflict: This trial requires an eligible model and text-only content. Check the model and request content.",
		}},
	}
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Antigravity: agy,
		Codex:       codex,
		Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/gemini-3.8-flash", "codex/gpt-5"}}},
	}
	res, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil)
	if err != nil {
		t.Fatalf("combo should fall over on 409: %v", err)
	}
	if codex.calls != 1 || res.Provider != "codex" {
		t.Fatalf("codex calls = %d, provider = %q", codex.calls, res.Provider)
	}
}

func TestChatDoesNotFallbackOnForbiddenError(t *testing.T) {
	agy := &fakeBackend{
		models: map[string]bool{"deepseek-4-1-flash": true},
		errs:   []error{errors.New("403 Forbidden: account restricted")},
	}
	codex := &fakeBackend{models: map[string]bool{"deepseek-4-1-flash": true}}
	m := &MultiBackend{Antigravity: agy, Codex: codex}

	if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "antigravity/deepseek-4-1-flash"}, nil); err == nil {
		t.Fatal("expected error")
	}
	if agy.calls != 1 || codex.calls != 0 {
		t.Fatalf("standalone model switched providers: antigravity=%d codex=%d", agy.calls, codex.calls)
	}
}
func TestComboExhaustedKeepsQuotaClassification(t *testing.T) {
	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs:   []error{errors.New("429 Too Many Requests: quota exhausted")},
	}
	codex := &fakeBackend{
		models: map[string]bool{"gpt-5": true},
		errs:   []error{errors.New("429 Too Many Requests: quota exhausted")},
	}
	m := &MultiBackend{
		Antigravity: agy,
		Codex:       codex,
		Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/gemini-3.8-flash", "codex/gpt-5"}}},
	}
	_, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil)
	if err == nil {
		t.Fatal("expected error")
	}
	if !backend.IsQuotaError(err) {
		t.Fatalf("quota classification lost: %v", err)
	}
	if !strings.Contains(err.Error(), `combo "fast" exhausted`) {
		t.Fatalf("error = %v", err)
	}
}

func TestComboRejectsNestedCombo(t *testing.T) {
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Codex:  codex,
		Combos: &Combos{entries: map[string][]string{"loop": {"combo/loop"}}},
	}
	_, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/loop"}, nil)
	if err == nil {
		t.Fatal("expected error")
	}
	if codex.calls != 0 {
		t.Fatalf("nested combo reached a provider: %d", codex.calls)
	}
}

func TestComboModelDiscovery(t *testing.T) {
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Codex:  codex,
		Combos: &Combos{entries: map[string][]string{"fast": {"codex/gpt-5"}}},
	}
	ctx := context.Background()
	if !m.HasModel(ctx, "combo/fast") {
		t.Fatal("HasModel(combo/fast) = false")
	}
	if m.HasModel(ctx, "combo/missing") {
		t.Fatal("HasModel(combo/missing) = true")
	}
	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, mo := range models {
		if mo.ID == "combo/fast" {
			found = true
		}
	}
	if !found {
		t.Fatalf("combo missing from Models: %+v", models)
	}
	if got := m.Provider(ctx, "combo/fast"); got != ComboOwner {
		t.Fatalf("provider = %q", got)
	}
}

func TestComboCompleteAndStreamFallback(t *testing.T) {
	agy := &fakeBackend{
		models:      map[string]bool{"gemini-3.8-flash-high": true},
		completeErr: errors.New("503 Service Unavailable"),
		streamErr:   errors.New("503 Service Unavailable"),
	}
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Antigravity: agy,
		Codex:       codex,
		Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/gemini-3.8-flash", "codex/gpt-5"}}},
	}
	if res, err := m.Complete(context.Background(), "combo/fast", "hi"); err != nil || res.Response != "hello" {
		t.Fatalf("Complete = %+v, %v", res, err)
	}
	if res, err := m.Stream(context.Background(), "combo/fast", "hi", nil); err != nil || res.Response != "hello" {
		t.Fatalf("Stream = %+v, %v", res, err)
	}
	if agy.completeCalls != 1 || codex.completeCalls != 1 || agy.streamCalls != 1 || codex.streamCalls != 1 {
		t.Fatalf("calls: agy complete=%d stream=%d, codex complete=%d stream=%d", agy.completeCalls, agy.streamCalls, codex.completeCalls, codex.streamCalls)
	}
}

func TestComboSkipsTransientlyFailingMember(t *testing.T) {
	oldThreshold, oldCooldown := comboBreakerThreshold, comboBreakerCooldown
	comboBreakerThreshold, comboBreakerCooldown = 2, time.Hour
	t.Cleanup(func() { comboBreakerThreshold, comboBreakerCooldown = oldThreshold, oldCooldown })

	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs:   []error{errors.New("503 Service Unavailable"), errors.New("503 Service Unavailable")},
	}
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Antigravity: agy,
		Codex:       codex,
		Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/gemini-3.8-flash", "codex/gpt-5"}}},
	}
	for i := 0; i < 3; i++ {
		if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil); err != nil {
			t.Fatalf("request %d: %v", i+1, err)
		}
	}
	if agy.calls != 2 {
		t.Fatalf("breaker should skip the member after 2 transient failures, agy calls = %d", agy.calls)
	}
	if codex.calls != 3 {
		t.Fatalf("healthy member calls = %d, want 3", codex.calls)
	}
}

func TestComboBreakerNeverDeadEnds(t *testing.T) {
	oldThreshold, oldCooldown := comboBreakerThreshold, comboBreakerCooldown
	comboBreakerThreshold, comboBreakerCooldown = 1, time.Hour
	t.Cleanup(func() { comboBreakerThreshold, comboBreakerCooldown = oldThreshold, oldCooldown })

	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs:   []error{errors.New("503 Service Unavailable"), errors.New("503 Service Unavailable"), errors.New("503 Service Unavailable")},
	}
	m := &MultiBackend{
		Antigravity: agy,
		Combos:      &Combos{entries: map[string][]string{"solo": {"antigravity/gemini-3.8-flash"}}},
	}
	for i := 0; i < 3; i++ {
		if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/solo"}, nil); err == nil {
			t.Fatalf("request %d should fail", i+1)
		}
	}
	if agy.calls != 3 {
		t.Fatalf("an all-cooling-down combo must still be attempted, agy calls = %d", agy.calls)
	}
}

func TestComboBreakerResetsOnSuccessAndExpires(t *testing.T) {
	oldThreshold, oldCooldown := comboBreakerThreshold, comboBreakerCooldown
	comboBreakerThreshold, comboBreakerCooldown = 2, 10*time.Millisecond
	t.Cleanup(func() { comboBreakerThreshold, comboBreakerCooldown = oldThreshold, oldCooldown })

	var b comboBreaker
	b.fail("m")
	if !b.allow("m") {
		t.Fatal("one failure must not open the breaker")
	}
	b.succeed("m")
	b.fail("m")
	if !b.allow("m") {
		t.Fatal("success must reset the failure count")
	}
	b.fail("m")
	if b.allow("m") {
		t.Fatal("two consecutive failures must open the breaker")
	}
	time.Sleep(20 * time.Millisecond)
	if !b.allow("m") {
		t.Fatal("breaker must half-open after the cooldown")
	}
}

func TestComboBreakerCountsQuotaFailures(t *testing.T) {
	oldThreshold, oldCooldown := comboBreakerThreshold, comboBreakerCooldown
	comboBreakerThreshold, comboBreakerCooldown = 1, time.Hour
	t.Cleanup(func() { comboBreakerThreshold, comboBreakerCooldown = oldThreshold, oldCooldown })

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
	for i := 0; i < 2; i++ {
		if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil); err != nil {
			t.Fatalf("request %d: %v", i+1, err)
		}
	}
	if agy.calls != 1 {
		t.Fatalf("quota failure should open the breaker, agy calls = %d", agy.calls)
	}
	if codex.calls != 2 {
		t.Fatalf("healthy member calls = %d, want 2", codex.calls)
	}
}

func TestComboBreakerCountsAmbiguousFailures(t *testing.T) {
	oldThreshold, oldCooldown := comboBreakerThreshold, comboBreakerCooldown
	comboBreakerThreshold, comboBreakerCooldown = 1, time.Hour
	t.Cleanup(func() { comboBreakerThreshold, comboBreakerCooldown = oldThreshold, oldCooldown })

	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs: []error{&backend.HTTPError{
			Status:  http.StatusUnprocessableEntity,
			Message: "422 Unprocessable Entity: This request is too large for the remaining trial balance or model context. Reduce the conversation context or upgrade your plan.",
		}},
	}
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Antigravity: agy,
		Codex:       codex,
		Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/gemini-3.8-flash", "codex/gpt-5"}}},
	}
	for i := 0; i < 2; i++ {
		if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil); err != nil {
			t.Fatalf("request %d: %v", i+1, err)
		}
	}
	if agy.calls != 1 {
		t.Fatalf("ambiguous failure should open the breaker, agy calls = %d", agy.calls)
	}
	if codex.calls != 2 {
		t.Fatalf("healthy member calls = %d, want 2", codex.calls)
	}
}

func TestComboFallsOverOn413(t *testing.T) {
	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs: []error{&backend.HTTPError{
			Status:  http.StatusRequestEntityTooLarge,
			Message: "413 Request Entity Too Large: Request body too large",
		}},
	}
	codex := &fakeBackend{models: map[string]bool{"gpt-5": true}}
	m := &MultiBackend{
		Antigravity: agy,
		Codex:       codex,
		Combos:      &Combos{entries: map[string][]string{"fast": {"antigravity/gemini-3.8-flash", "codex/gpt-5"}}},
	}
	res, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/fast"}, nil)
	if err != nil {
		t.Fatalf("combo should fall over on 413: %v", err)
	}
	if codex.calls != 1 || res.Provider != "codex" {
		t.Fatalf("codex calls = %d, provider = %q", codex.calls, res.Provider)
	}
}
