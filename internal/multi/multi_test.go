package multi

import (
	"context"
	"errors"
	"testing"
	"time"

	"seavxrouter/internal/backend"
)

func TestNormalizeModel(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"gemini.3.8-flash", "gemini-3.8-flash-high"},
		{"gemini-3.8-flash", "gemini-3.8-flash-high"},
		{"gemini-3.8-flash-preview", "gemini-3.8-flash-high"},
		{"gemini.3.8-flash-preview", "gemini-3.8-flash-high"},
		{"gemini-flash", "gemini-3.8-flash-high"},
		{"gemini.2.5-flash", "gemini-2.5-flash"},
		{"gemini-2.5-flash", "gemini-2.5-flash"},
		{"gemini.2.5-pro", "gemini-2.5-pro"},
		{"gemini-2.5-pro", "gemini-2.5-pro"},
		{"claude-3-7-sonnet", "claude-sonnet-4-6"},
		{"claude-3-7-sonnet-20250219", "claude-sonnet-4-6"},
		{"claude-3-5-sonnet", "claude-sonnet-4-6"},
		{"claude-3-5-sonnet-20241022", "claude-sonnet-4-6"},
		{"claude-3-opus", "claude-opus-4-6-thinking"},
		{"claude-3-opus-20240229", "claude-opus-4-6-thinking"},
		// Unrecognized models fall back cleanly.
		{"gpt-5.1-codex", "gpt-5.1-codex"},
		{"gemini-3.8-flash-high", "gemini-3.8-flash-high"},
		{"claude-sonnet-4-6", "claude-sonnet-4-6"},
		{"", ""},
	}
	for _, tc := range cases {
		t.Run(tc.in, func(t *testing.T) {
			if got := normalizeModel(tc.in); got != tc.want {
				t.Fatalf("normalizeModel(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestOpenCodeRouting(t *testing.T) {
	oc := &fakeBackend{models: map[string]bool{"big-pickle": true}, def: "big-pickle"}
	m := &MultiBackend{OpenCode: oc}
	ctx := context.Background()

	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || models[0].ID != "opencode/big-pickle" {
		t.Fatalf("models = %+v", models)
	}
	res, err := m.Chat(ctx, &backend.ChatRequest{Model: "opencode/big-pickle"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "ok" || oc.calls != 1 || oc.lastModel != "big-pickle" {
		t.Fatalf("result = %+v, calls = %d, model = %q", res, oc.calls, oc.lastModel)
	}
	if res.Model != "big-pickle" || res.Provider != "opencode" {
		t.Fatalf("served attribution = %q/%q", res.Provider, res.Model)
	}
	if got := m.Provider(ctx, "opencode/big-pickle"); got != "opencode" {
		t.Fatalf("provider = %q", got)
	}
}

func TestCCodeBuiltinRouting(t *testing.T) {
	ccode := &fakeBackend{models: map[string]bool{"glm-5.3": true}, def: "glm-5.3"}
	m := &MultiBackend{CCode: ccode}
	ctx := context.Background()

	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || models[0].ID != "ccode/glm-5.3" {
		t.Fatalf("models = %+v", models)
	}
	result, err := m.Chat(ctx, &backend.ChatRequest{Model: "ccode/glm-5.3"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if result.Content != "ok" || ccode.calls != 1 || ccode.lastModel != "glm-5.3" {
		t.Fatalf("result = %+v, calls = %d, model = %q", result, ccode.calls, ccode.lastModel)
	}
	if got := m.Provider(ctx, "ccode/glm-5.3"); got != "ccode" {
		t.Fatalf("provider = %q, want ccode", got)
	}
}

func TestCustomProviderRouting(t *testing.T) {
	custom := &fakeBackend{models: map[string]bool{"deepseek-ai/deepseek-v3": true}, def: "deepseek-ai/deepseek-v3"}
	m := &MultiBackend{Custom: map[string]backend.BackendAPI{"runcrate": custom}}
	ctx := context.Background()

	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || models[0].ID != "runcrate/deepseek-ai/deepseek-v3" {
		t.Fatalf("models = %+v", models)
	}
	res, err := m.Chat(ctx, &backend.ChatRequest{Model: "runcrate/deepseek-ai/deepseek-v3"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "ok" || custom.calls != 1 || custom.lastModel != "deepseek-ai/deepseek-v3" {
		t.Fatalf("result = %+v, calls = %d, model = %q", res, custom.calls, custom.lastModel)
	}
	if got := m.Provider(ctx, "runcrate/deepseek-ai/deepseek-v3"); got != "runcrate" {
		t.Fatalf("provider = %q", got)
	}
	if got := m.Default(); got != "deepseek-ai/deepseek-v3" {
		t.Fatalf("default = %q", got)
	}
	// Bare IDs fall through to a custom provider when no built-in is set.
	if _, id, err := m.resolve(ctx, "deepseek-ai/deepseek-v3"); err != nil || id != "deepseek-ai/deepseek-v3" {
		t.Fatalf("bare resolve = %q, %v", id, err)
	}
}

func TestCustomProviderKeepsModelIDsUnchanged(t *testing.T) {
	custom := &fakeBackend{models: map[string]bool{"gemini-flash": true}}
	m := &MultiBackend{Custom: map[string]backend.BackendAPI{"runcrate": custom}}
	ctx := context.Background()
	if _, id, err := m.resolve(ctx, "runcrate/gemini-flash"); err != nil || id != "gemini-flash" {
		t.Fatalf("custom model alias was rewritten: id=%q err=%v", id, err)
	}
}

func TestResolveDefaultNormalizesBuiltInAliases(t *testing.T) {
	agy := &orderedModelsBackend{
		fakeBackend: fakeBackend{def: "gemini-flash"},
		models: []backend.Model{
			{ID: "aaa"},
			{ID: "gemini-3.8-flash-high"},
		},
	}
	m := &MultiBackend{Antigravity: agy}

	got, _, err := m.ResolveDefault(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got != "gemini-3.8-flash-high" {
		t.Fatalf("ResolveDefault() = %q, want normalized alias target", got)
	}
}

func TestResolveDefaultFindsDefaultOwnedByLaterProvider(t *testing.T) {
	agy := &orderedModelsBackend{
		fakeBackend: fakeBackend{def: "gpt-5"},
		models:      []backend.Model{{ID: "gemini-3.8-flash-high"}},
	}
	codex := &orderedModelsBackend{
		fakeBackend: fakeBackend{def: "gpt-5"},
		models:      []backend.Model{{ID: "gpt-5"}},
	}
	m := &MultiBackend{Antigravity: agy, Codex: codex}

	got, _, err := m.ResolveDefault(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got != "gpt-5" {
		t.Fatalf("ResolveDefault() = %q, want later provider's listed default", got)
	}
}

func TestModelsFetchProvidersConcurrentlyAndKeepOrder(t *testing.T) {
	arrived := make(chan struct{}, 2)
	release := make(chan struct{})
	allStarted := make(chan struct{})
	go func() {
		timer := time.NewTimer(time.Second)
		defer timer.Stop()
		for i := 0; i < 2; i++ {
			select {
			case <-arrived:
			case <-timer.C:
				close(release)
				return
			}
		}
		close(allStarted)
		close(release)
	}()

	alpha := &gatedModelsBackend{arrived: arrived, release: release}
	beta := &gatedModelsBackend{arrived: arrived, release: release}
	m := &MultiBackend{Custom: map[string]backend.BackendAPI{"alpha": alpha, "beta": beta}}
	models, err := m.Models(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-allStarted:
	default:
		t.Fatal("provider model catalogs were not fetched concurrently")
	}
	if len(models) != 2 || models[0].ID != "alpha/model" || models[1].ID != "beta/model" {
		t.Fatalf("models = %+v, want providers in stable order", models)
	}
}

type gatedModelsBackend struct {
	fakeBackend
	arrived chan<- struct{}
	release <-chan struct{}
}

type orderedModelsBackend struct {
	fakeBackend
	models []backend.Model
}

func (b *orderedModelsBackend) Models(context.Context) ([]backend.Model, error) {
	return b.models, nil
}

func (b *gatedModelsBackend) Models(ctx context.Context) ([]backend.Model, error) {
	b.arrived <- struct{}{}
	select {
	case <-b.release:
		return []backend.Model{{ID: "model", Name: "model"}}, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

type fakeBackend struct {
	models    map[string]bool
	lastModel string
	def       string
	calls     int
	errs      []error
	deltas    []backend.ChatDelta

	completeErr   error
	streamErr     error
	completeCalls int
	streamCalls   int
}

func (f *fakeBackend) Models(context.Context) ([]backend.Model, error) {
	out := make([]backend.Model, 0, len(f.models))
	for id := range f.models {
		out = append(out, backend.Model{ID: id, Name: id})
	}
	return out, nil
}
func (f *fakeBackend) HasModel(_ context.Context, id string) bool {
	f.lastModel = id
	return f.models[id]
}
func (f *fakeBackend) Complete(_ context.Context, model, _ string) (*backend.Result, error) {
	f.completeCalls++
	f.lastModel = model
	if f.completeErr != nil {
		return nil, f.completeErr
	}
	return &backend.Result{Status: "SUCCESS", Response: "hello"}, nil
}
func (f *fakeBackend) Stream(_ context.Context, model, _ string, onDelta func(string)) (*backend.Result, error) {
	f.streamCalls++
	f.lastModel = model
	if f.streamErr != nil {
		return nil, f.streamErr
	}
	if onDelta != nil {
		onDelta("hello")
	}
	return &backend.Result{Status: "SUCCESS", Response: "hello"}, nil
}
func (f *fakeBackend) Chat(_ context.Context, req *backend.ChatRequest, onDelta func(backend.ChatDelta)) (*backend.ChatResult, error) {
	f.calls++
	f.lastModel = req.Model
	for _, d := range f.deltas {
		if onDelta != nil {
			onDelta(d)
		}
	}
	if i := f.calls - 1; i < len(f.errs) && f.errs[i] != nil {
		return nil, f.errs[i]
	}
	return &backend.ChatResult{Content: "ok", FinishReason: "stop"}, nil
}
func (f *fakeBackend) Default() string { return f.def }

func TestMultiBackendResolveNormalizes(t *testing.T) {
	ctx := context.Background()
	agy := &fakeBackend{models: map[string]bool{"gemini-3.8-flash-high": true, "claude-sonnet-4-6": true}}
	m := &MultiBackend{Antigravity: agy}

	if _, id, err := m.resolve(ctx, "gemini.3.8-flash"); err != nil || id != "gemini-3.8-flash-high" {
		t.Fatalf("bare alias: id=%q err=%v, want gemini-3.8-flash-high", id, err)
	}
	if _, id, err := m.resolve(ctx, "antigravity/gemini-3.8-flash"); err != nil || id != "gemini-3.8-flash-high" {
		t.Fatalf("prefixed alias: id=%q err=%v, want gemini-3.8-flash-high", id, err)
	}
	if _, id, err := m.resolve(ctx, "claude-3-5-sonnet-20241022"); err != nil || id != "claude-sonnet-4-6" {
		t.Fatalf("claude alias: id=%q err=%v, want claude-sonnet-4-6", id, err)
	}
	if !m.HasModel(ctx, "gemini.3.8-flash") {
		t.Fatalf("HasModel should resolve alias gemini.3.8-flash")
	}
	if agy.lastModel != "gemini-3.8-flash-high" {
		t.Fatalf("HasModel passed %q to backend, want normalized id", agy.lastModel)
	}
}

func TestChatRetriesTransientFailure(t *testing.T) {
	old := retryBackoff
	retryBackoff = 0
	defer func() { retryBackoff = old }()

	agy := &fakeBackend{models: map[string]bool{"gemini-3.8-flash-high": true}, errs: []error{errors.New("503 Service Unavailable")}}
	m := &MultiBackend{Antigravity: agy}
	res, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "gemini-3.8-flash"}, nil)
	if err != nil {
		t.Fatalf("retry failed: %v", err)
	}
	if res.Content != "ok" || agy.calls != 2 {
		t.Fatalf("calls = %d, result = %+v", agy.calls, res)
	}
	if agy.lastModel != "gemini-3.8-flash-high" {
		t.Fatalf("model = %q", agy.lastModel)
	}
}

func TestChatStaysOnProviderOnQuotaError(t *testing.T) {
	qoder := &fakeBackend{
		models: map[string]bool{"DeepSeek-Flash": true},
		errs:   []error{errors.New("qoder HTTP 403: Billing daily count exceeded")},
	}
	codex := &fakeBackend{models: map[string]bool{"DeepSeek-Flash": true}}
	m := &MultiBackend{Qoder: qoder, Codex: codex}
	if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "qoder/DeepSeek-Flash"}, nil); err == nil {
		t.Fatal("expected error")
	}
	if qoder.calls != 1 || codex.calls != 0 {
		t.Fatalf("switched providers: qoder=%d codex=%d", qoder.calls, codex.calls)
	}
}

func TestChatNoRetryAfterOutput(t *testing.T) {
	old := retryBackoff
	retryBackoff = 0
	defer func() { retryBackoff = old }()

	agy := &fakeBackend{
		models: map[string]bool{"gemini-3.8-flash-high": true},
		errs:   []error{errors.New("503 Service Unavailable")},
		deltas: []backend.ChatDelta{{Content: "partial"}},
	}
	codex := &fakeBackend{models: map[string]bool{"gemini-3.8-flash-high": true}}
	m := &MultiBackend{Antigravity: agy, Codex: codex}
	if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "antigravity/gemini-3.8-flash"}, nil); err == nil {
		t.Fatal("expected error")
	}
	if agy.calls != 1 || codex.calls != 0 {
		t.Fatalf("retried after output: antigravity=%d codex=%d", agy.calls, codex.calls)
	}
}

func TestChatNoFallbackOnNonRetryableError(t *testing.T) {
	agy := &fakeBackend{models: map[string]bool{"claude-sonnet-4-6": true}, errs: []error{errors.New("400 Bad Request: invalid model")}}
	codex := &fakeBackend{models: map[string]bool{"claude-sonnet-4-6": true}}
	m := &MultiBackend{Antigravity: agy, Codex: codex}
	if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "antigravity/claude-sonnet-4-6"}, nil); err == nil {
		t.Fatal("expected error")
	}
	if agy.calls != 1 || codex.calls != 0 {
		t.Fatalf("fallback on non-retryable: antigravity=%d codex=%d", agy.calls, codex.calls)
	}
}

func TestChatRetriesSameProviderOnTransientFailure(t *testing.T) {
	old := retryBackoff
	retryBackoff = 0
	defer func() { retryBackoff = old }()

	agy := &fakeBackend{
		models: map[string]bool{"claude-sonnet-4-6": true},
		errs:   []error{errors.New("503 Service Unavailable"), errors.New("503 Service Unavailable")},
	}
	codex := &fakeBackend{models: map[string]bool{"claude-sonnet-4-6": true}}
	m := &MultiBackend{Antigravity: agy, Codex: codex}
	if _, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "antigravity/claude-sonnet-4-6"}, nil); err == nil {
		t.Fatal("expected error")
	}
	if agy.calls != 2 || codex.calls != 0 {
		t.Fatalf("calls: antigravity=%d codex=%d", agy.calls, codex.calls)
	}
}
