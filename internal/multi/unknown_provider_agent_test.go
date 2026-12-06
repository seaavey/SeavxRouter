package multi

import (
	"context"
	"errors"
	"strings"
	"testing"

	"seavxrouter/internal/backend"
)

// Regression tests for the P2 review finding on PR #8: an unknown
// slash-prefixed provider name (e.g. "custmo/model") was silently forwarded
// to the first configured custom provider instead of returning an
// unknown-provider resolution error. The legacy slash-containing model ID
// "deepseek-ai/deepseek-v3" must keep routing to the custom backend that
// serves it; the discriminator is whether a custom backend's model catalog
// (Models) serves the full model ID, not the prefix before the slash. A
// catalog that cannot be read fails closed instead of routing blindly.

// Test A: legacy slash-containing model ID still routes to the custom
// backend that serves it.
func TestResolveLegacySlashModelRoutesToCustomBackend(t *testing.T) {
	custom := &fakeBackend{models: map[string]bool{"deepseek-ai/deepseek-v3": true}, def: "deepseek-ai/deepseek-v3"}
	m := &MultiBackend{Custom: map[string]backend.BackendAPI{"runcrate": custom}}
	ctx := context.Background()

	b, id, provider, err := m.resolveNamed(ctx, "deepseek-ai/deepseek-v3")
	if err != nil {
		t.Fatalf("resolve = %v, want no error", err)
	}
	if b != backend.BackendAPI(custom) || id != "deepseek-ai/deepseek-v3" || provider != "runcrate" {
		t.Fatalf("resolve = backend=%v id=%q provider=%q, want runcrate/deepseek-ai/deepseek-v3", b == backend.BackendAPI(custom), id, provider)
	}
	res, err := m.Chat(ctx, &backend.ChatRequest{Model: "deepseek-ai/deepseek-v3"}, nil)
	if err != nil {
		t.Fatalf("Chat = %v, want no error", err)
	}
	if res.Content != "ok" || custom.calls != 1 || custom.lastModel != "deepseek-ai/deepseek-v3" {
		t.Fatalf("Chat result=%+v calls=%d model=%q", res, custom.calls, custom.lastModel)
	}
}

// Test B: an unknown provider prefix is rejected with an explicit error.
func TestResolveUnknownProviderPrefixRejected(t *testing.T) {
	custom := &fakeBackend{models: map[string]bool{"deepseek-ai/deepseek-v3": true}}
	m := &MultiBackend{Custom: map[string]backend.BackendAPI{"runcrate": custom}}
	ctx := context.Background()

	_, _, _, err := m.resolveNamed(ctx, "custmo/model")
	if err == nil {
		t.Fatal("resolve = no error, want unknown provider error")
	}
	if !strings.Contains(err.Error(), `unknown provider "custmo"`) {
		t.Fatalf("resolve error = %v, want unknown provider \"custmo\"", err)
	}
}

// Test C: an unknown provider prefix does not invoke any custom backend.
func TestResolveUnknownProviderDoesNotInvokeCustomBackend(t *testing.T) {
	first := &fakeBackend{models: map[string]bool{"deepseek-ai/deepseek-v3": true}}
	second := &fakeBackend{models: map[string]bool{"other/model": true}}
	m := &MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}}
	ctx := context.Background()

	if _, err := m.Chat(ctx, &backend.ChatRequest{Model: "custmo/model"}, nil); err == nil {
		t.Fatal("Chat = no error, want unknown provider error")
	}
	if first.calls != 0 || second.calls != 0 {
		t.Fatalf("custom backend Chat calls = %d/%d, want 0/0", first.calls, second.calls)
	}
	if m.HasModel(ctx, "custmo/model") {
		t.Fatal("HasModel(custmo/model) = true, want false")
	}
	// Note: resolving a slash-prefixed ID consults the custom backends'
	// model catalogs by design (customServingModel); that catalog probe is
	// not a backend invocation. The invocation metric is Chat/Complete/
	// Stream calls, which stay at zero above.
}

// Test E: a known custom provider still resolves normally.
func TestResolveKnownCustomProviderStillResolves(t *testing.T) {
	custom := &fakeBackend{models: map[string]bool{"gemini-flash": true}}
	m := &MultiBackend{Custom: map[string]backend.BackendAPI{"runcrate": custom}}
	ctx := context.Background()

	_, id, provider, err := m.resolveNamed(ctx, "runcrate/gemini-flash")
	if err != nil || id != "gemini-flash" || provider != "runcrate" {
		t.Fatalf("resolve = id=%q provider=%q err=%v, want gemini-flash/runcrate", id, provider, err)
	}
}

// Test F: provider ordering does not change the result. The legacy model is
// served by the alphabetically-last custom backend, proving resolution scans
// every custom backend instead of taking the first; the unknown prefix is
// rejected no matter which custom sorts first. A model claimed by two
// customs resolves deterministically to the alphabetically-first.
func TestResolveUnknownProviderOrderIndependent(t *testing.T) {
	alpha := &fakeBackend{models: map[string]bool{"other/model": true}}
	zeta := &fakeBackend{models: map[string]bool{"deepseek-ai/deepseek-v3": true}}
	ctx := context.Background()

	for _, customs := range []map[string]backend.BackendAPI{
		{"alpha": alpha, "zeta": zeta},
		{"zeta": zeta, "alpha": alpha},
	} {
		m := &MultiBackend{Custom: customs}
		_, id, provider, err := m.resolveNamed(ctx, "deepseek-ai/deepseek-v3")
		if err != nil || id != "deepseek-ai/deepseek-v3" || provider != "zeta" {
			t.Fatalf("legacy resolve = id=%q provider=%q err=%v, want deepseek-ai/deepseek-v3/zeta", id, provider, err)
		}
		if _, _, _, err := m.resolveNamed(ctx, "custmo/model"); err == nil || !strings.Contains(err.Error(), `unknown provider "custmo"`) {
			t.Fatalf("unknown resolve error = %v, want unknown provider \"custmo\"", err)
		}
	}

	shared := &fakeBackend{models: map[string]bool{"deepseek-ai/deepseek-v3": true}}
	tie := &MultiBackend{Custom: map[string]backend.BackendAPI{"zeta": zeta, "alpha": shared}}
	if _, _, provider, err := tie.resolveNamed(ctx, "deepseek-ai/deepseek-v3"); err != nil || provider != "alpha" {
		t.Fatalf("tie resolve = provider=%q err=%v, want alpha (alphabetically-first claimant)", provider, err)
	}
}

// errorModelsBackend is a custom backend whose model catalog cannot be read.
type errorModelsBackend struct {
	fakeBackend
}

func (b *errorModelsBackend) Models(context.Context) ([]backend.Model, error) {
	return nil, errors.New("catalog fetch failed")
}

// Test G: a custom backend whose catalog cannot be read fails closed. The
// unknown prefix is neither silently routed nor reported as unknown: the
// error says the catalog is unavailable. The same applies to the legacy
// model during an outage — it errors rather than misroutes. A healthy
// custom that serves the model still wins over an unreadable catalog.
func TestResolveUnknownProviderCatalogUnavailableFailsClosed(t *testing.T) {
	ctx := context.Background()
	broken := &errorModelsBackend{fakeBackend: fakeBackend{models: map[string]bool{"deepseek-ai/deepseek-v3": true}}}

	onlyBroken := &MultiBackend{Custom: map[string]backend.BackendAPI{"runcrate": broken}}
	if _, _, _, err := onlyBroken.resolveNamed(ctx, "custmo/model"); err == nil || !strings.Contains(err.Error(), "model catalog unavailable") {
		t.Fatalf("unknown resolve error = %v, want model catalog unavailable", err)
	}
	if _, _, _, err := onlyBroken.resolveNamed(ctx, "deepseek-ai/deepseek-v3"); err == nil || !strings.Contains(err.Error(), "model catalog unavailable") {
		t.Fatalf("legacy resolve during outage = %v, want model catalog unavailable (fail closed, not misroute)", err)
	}
	if broken.calls != 0 {
		t.Fatalf("outage resolve invoked the backend %d times, want 0", broken.calls)
	}

	healthy := &fakeBackend{models: map[string]bool{"deepseek-ai/deepseek-v3": true}}
	mixed := &MultiBackend{Custom: map[string]backend.BackendAPI{"broken": broken, "healthy": healthy}}
	if _, id, provider, err := mixed.resolveNamed(ctx, "deepseek-ai/deepseek-v3"); err != nil || id != "deepseek-ai/deepseek-v3" || provider != "healthy" {
		t.Fatalf("mixed resolve = id=%q provider=%q err=%v, want deepseek-ai/deepseek-v3/healthy", id, provider, err)
	}
	if _, _, _, err := mixed.resolveNamed(ctx, "custmo/model"); err == nil || !strings.Contains(err.Error(), "model catalog unavailable") {
		t.Fatalf("mixed unknown resolve error = %v, want model catalog unavailable", err)
	}
}

// Provider() must mirror resolveNamed for slash-prefixed IDs: an unknown
// prefix is unattributed (""), never the first builtin or custom, and a
// legacy slash model is attributed to the custom backend that serves it
// even when builtins are configured.
func TestProviderUnknownPrefixUnattributed(t *testing.T) {
	agy := &fakeBackend{models: map[string]bool{"gemini-3.8-flash-high": true}}
	custom := &fakeBackend{models: map[string]bool{"deepseek-ai/deepseek-v3": true}}
	m := &MultiBackend{Antigravity: agy, Custom: map[string]backend.BackendAPI{"runcrate": custom}}
	ctx := context.Background()

	if got := m.Provider(ctx, "custmo/model"); got != "" {
		t.Fatalf("Provider(custmo/model) = %q, want empty (unattributed)", got)
	}
	if got := m.Provider(ctx, "deepseek-ai/deepseek-v3"); got != "runcrate" {
		t.Fatalf("Provider(deepseek-ai/deepseek-v3) = %q, want runcrate", got)
	}
	if got := m.Provider(ctx, "runcrate/gemini-flash"); got != "runcrate" {
		t.Fatalf("Provider(runcrate/gemini-flash) = %q, want runcrate", got)
	}
}
