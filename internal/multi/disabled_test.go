package multi

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
)

func TestCanonicalProviderName(t *testing.T) {
	cases := map[string]string{
		"codex":       "codex",
		" Codex ":     "codex",
		"CF":          "cloudflare",
		"cf":          "cloudflare",
		"cloudflare":  "cloudflare",
		"antigravity": "antigravity",
	}
	for in, want := range cases {
		if got := CanonicalProviderName(in); got != want {
			t.Fatalf("CanonicalProviderName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestFileDisabledProvidersPersistsAndReloads(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "disabled-providers.txt")
	s := NewFileDisabledProviders(path)
	if s.Disabled("codex") {
		t.Fatal("missing file must not report any provider disabled")
	}
	if err := s.SetDisabled("Codex", "builtin", true); err != nil {
		t.Fatal(err)
	}
	if !s.Disabled("codex") || !s.Disabled("CODEX") {
		t.Fatal("disabled state not visible after SetDisabled")
	}
	reloaded := NewFileDisabledProviders(path)
	if !reloaded.Disabled("codex") {
		t.Fatal("reloaded store lost the disabled provider")
	}
	if names := reloaded.Names(); len(names) != 1 || names[0] != "codex" {
		t.Fatalf("Names() = %v, want [codex]", names)
	}
	// The cf alias folds to the canonical cloudflare name.
	if err := s.SetDisabled("cf", "builtin", true); err != nil {
		t.Fatal(err)
	}
	if !s.Disabled("cloudflare") {
		t.Fatal("disabling cf must disable cloudflare")
	}
	// Re-enabling removes the line again.
	if err := s.SetDisabled("codex", "", false); err != nil {
		t.Fatal(err)
	}
	if s.Disabled("codex") || NewFileDisabledProviders(path).Disabled("codex") {
		t.Fatal("re-enabled provider still disabled after reload")
	}
	// Delete drops the state entirely (custom provider deletion path).
	if err := s.Delete("cloudflare"); err != nil {
		t.Fatal(err)
	}
	if s.Disabled("cloudflare") || NewFileDisabledProviders(path).Disabled("cloudflare") {
		t.Fatal("deleted provider state still present after reload")
	}
}

func disabledRouter(t *testing.T) (*MultiBackend, *fakeBackend, *fakeBackend) {
	t.Helper()
	agy := &fakeBackend{models: map[string]bool{"gemini-x": true}, def: "gemini-x"}
	codex := &fakeBackend{models: map[string]bool{"gpt-x": true}, def: "gpt-x"}
	store := NewFileDisabledProviders(filepath.Join(t.TempDir(), "disabled-providers.txt"))
	if err := store.SetDisabled("antigravity", "builtin", true); err != nil {
		t.Fatal(err)
	}
	m := &MultiBackend{Antigravity: agy, Codex: codex, Disabled: store}
	return m, agy, codex
}

func TestDisabledProviderExcludedFromRouting(t *testing.T) {
	m, agy, codex := disabledRouter(t)
	ctx := context.Background()

	// Catalog: the disabled provider's models vanish.
	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, mo := range models {
		if strings.Contains(mo.ID, "gemini-x") {
			t.Fatalf("disabled provider model in catalog: %+v", models)
		}
	}
	if len(models) != 1 || models[0].ID != "gpt-x" {
		t.Fatalf("models = %+v, want only the codex model gpt-x (unprefixed, no collision)", models)
	}

	// Explicit prefixed request is rejected as disabled, never rerouted.
	if _, _, _, err := m.resolveNamed(ctx, "antigravity/gemini-x"); err == nil || !strings.Contains(err.Error(), "is deleted or disabled") {
		t.Fatalf("resolveNamed disabled = %v, want is disabled error", err)
	}
	if m.HasModel(ctx, "antigravity/gemini-x") {
		t.Fatal("HasModel must be false for a disabled provider model")
	}
	if _, err := m.Chat(ctx, &backend.ChatRequest{Model: "antigravity/gemini-x"}, nil); err == nil {
		t.Fatal("Chat to a disabled provider must fail")
	}
	if agy.calls != 0 {
		t.Fatalf("disabled backend called %d times, want 0", agy.calls)
	}

	// Default resolution skips the disabled provider.
	if got := m.Default(); got != "gpt-x" {
		t.Fatalf("Default() = %q, want codex default gpt-x", got)
	}

	// Bare-ID fallback skips the disabled provider and lands on codex.
	if _, _, provider, err := m.resolveNamed(ctx, "gpt-x"); err != nil || provider != "codex" {
		t.Fatalf("bare resolve provider = %q err=%v, want codex", provider, err)
	}
	if got := m.Provider(ctx, "antigravity/gemini-x"); got != "" {
		t.Fatalf("Provider() for disabled model = %q, want empty", got)
	}

	// Enumeration still lists the provider, flagged disabled.
	found := false
	for _, e := range m.Providers() {
		if e.Name == "antigravity" {
			found = true
			if !e.Disabled {
				t.Fatal("Providers() must flag the disabled provider")
			}
		}
		if e.Name == "codex" && e.Disabled {
			t.Fatal("codex must not be flagged disabled")
		}
	}
	if !found {
		t.Fatal("disabled provider missing from Providers() enumeration")
	}
	if codex.calls != 0 {
		t.Fatalf("codex called %d times during setup checks, want 0 (rejection paths only)", codex.calls)
	}
}

func TestDisabledProviderComboSkipsMember(t *testing.T) {
	m, agy, codex := disabledRouter(t)
	m.Combos = &Combos{entries: map[string][]string{"x": {"antigravity/gemini-x", "codex/gpt-x"}}}

	res, err := m.Chat(context.Background(), &backend.ChatRequest{Model: "combo/x"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "ok" || res.Provider != "codex" {
		t.Fatalf("combo result = %+v, want success via codex", res)
	}
	if agy.calls != 0 || codex.calls != 1 {
		t.Fatalf("calls antigravity=%d codex=%d, want 0/1", agy.calls, codex.calls)
	}
}

func TestDisabledProviderCustomModelsExcluded(t *testing.T) {
	m, _, _ := disabledRouter(t)
	registry := NewCustomModels(filepath.Join(t.TempDir(), "custom-models.txt"))
	if _, err := registry.Add("antigravity/custom-1"); err != nil {
		t.Fatal(err)
	}
	m.CustomModels = registry
	ctx := context.Background()

	if m.HasModel(ctx, "antigravity/custom-1") {
		t.Fatal("custom model of a disabled provider must not resolve")
	}
	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, mo := range models {
		if mo.ID == "antigravity/custom-1" {
			t.Fatalf("disabled custom model in catalog: %+v", models)
		}
	}
}

type quotaFakeBackend struct {
	fakeBackend
	provider string
}

func (q *quotaFakeBackend) Quota() auth.ProviderQuota {
	return auth.ProviderQuota{Provider: q.provider, Accounts: []auth.AccountQuota{{Provider: q.provider, Status: "ready"}}}
}

func TestQuotaStillReportsDisabledProviders(t *testing.T) {
	agy := &quotaFakeBackend{fakeBackend: fakeBackend{models: map[string]bool{"gemini-x": true}}, provider: "antigravity"}
	store := NewFileDisabledProviders(filepath.Join(t.TempDir(), "disabled-providers.txt"))
	if err := store.SetDisabled("antigravity", "builtin", true); err != nil {
		t.Fatal(err)
	}
	m := &MultiBackend{Antigravity: agy, Disabled: store}

	quota := m.Quota()
	if len(quota) != 1 {
		t.Fatalf("quota = %+v, want the disabled provider still reported", quota)
	}
	if !quota[0].Disabled {
		t.Fatalf("quota.Disabled = false, want true for %+v", quota[0])
	}
}

// Re-enabling a provider that has no accounts must clear its Disabled flag in
// both the provider list and the quota report: "no accounts" is a separate
// state, and conflating the two left the panel badge stuck on Disabled after
// the operator turned the provider back on.
func TestReenabledProviderWithoutAccountsIsNotReportedDisabled(t *testing.T) {
	agy := &quotaFakeBackend{fakeBackend: fakeBackend{models: map[string]bool{"gemini-x": true}}, provider: "antigravity"}
	store := NewFileDisabledProviders(filepath.Join(t.TempDir(), "disabled-providers.txt"))
	stored := &storedAccountsStub{present: map[string]bool{}}
	m := &MultiBackend{Antigravity: agy, Disabled: store, StoredAccounts: stored}

	state := func() (ProviderEntry, auth.ProviderQuota) {
		entries := m.Providers()
		quota := m.Quota()
		if len(entries) != 1 || len(quota) != 1 {
			t.Fatalf("entries=%+v quota=%+v, want one each", entries, quota)
		}
		return entries[0], quota[0]
	}

	if err := store.SetDisabled("antigravity", "builtin", true); err != nil {
		t.Fatal(err)
	}
	if e, q := state(); !e.Disabled || !q.Disabled {
		t.Fatalf("disabled provider: entry.Disabled=%v quota.Disabled=%v, want both true", e.Disabled, q.Disabled)
	}

	if err := store.SetDisabled("antigravity", "builtin", false); err != nil {
		t.Fatal(err)
	}
	e, q := state()
	if e.Disabled || q.Disabled {
		t.Fatalf("re-enabled provider: entry.Disabled=%v quota.Disabled=%v, want both false", e.Disabled, q.Disabled)
	}
	if !e.Unconfigured {
		t.Fatal("a provider with no stored accounts must still be reported Unconfigured")
	}
}

// storedAccountsStub is a StoredAccountsStore whose answer the test flips,
// standing in for a provider deleted from the panel.
type storedAccountsStub struct {
	present map[string]bool
}

func (s *storedAccountsStub) HasAccounts(name string) bool { return s.present[name] }

// A provider whose stored accounts are gone leaves routing and the catalog on
// the next request, without waiting for a restart: the engine object still
// exists in memory, so only the guard keeps it out.
func TestDeletedProviderExcludedWithoutRestart(t *testing.T) {
	ctx := context.Background()
	agy := &fakeBackend{models: map[string]bool{"gemini-x": true}, def: "gemini-x"}
	codex := &fakeBackend{models: map[string]bool{"gpt-x": true}, def: "gpt-x"}
	stored := &storedAccountsStub{present: map[string]bool{"antigravity": true, "codex": true}}
	m := &MultiBackend{Antigravity: agy, Codex: codex, StoredAccounts: stored}

	if _, _, name, err := m.resolveNamed(ctx, "antigravity/gemini-x"); err != nil || name != "antigravity" {
		t.Fatalf("configured provider must resolve: name=%q err=%v", name, err)
	}

	// The panel deletes antigravity: its accounts are gone from storage.
	delete(stored.present, "antigravity")

	if _, _, _, err := m.resolveNamed(ctx, "antigravity/gemini-x"); err == nil {
		t.Fatal("a provider without stored accounts must not resolve")
	}
	if m.HasModel(ctx, "antigravity/gemini-x") {
		t.Fatal("HasModel must be false for a deleted provider")
	}
	if _, err := m.Chat(ctx, &backend.ChatRequest{Model: "antigravity/gemini-x"}, nil); err == nil {
		t.Fatal("Chat to a deleted provider must fail")
	}
	if agy.calls != 0 {
		t.Fatalf("deleted backend called %d times, want 0", agy.calls)
	}
	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || models[0].ID != "gpt-x" {
		t.Fatalf("models = %+v, want only gpt-x", models)
	}
	if got := m.Default(); got != "gpt-x" {
		t.Fatalf("Default() = %q, want gpt-x", got)
	}
	entries := m.Providers()
	for _, e := range entries {
		if e.Name == "antigravity" && !e.Unconfigured {
			t.Fatal("the deleted provider must be reported as unconfigured")
		}
		if e.Name == "antigravity" && e.Disabled {
			t.Fatal("deleting accounts must not read as the operator toggle")
		}
	}

	// A later login stores an account again and revives it in place.
	stored.present["antigravity"] = true
	if _, _, _, err := m.resolveNamed(ctx, "antigravity/gemini-x"); err != nil {
		t.Fatalf("re-logged provider must resolve again: %v", err)
	}
}

// A provider whose first account is added from the panel while the router is
// serving becomes routable at once: SetAntigravity swaps the engine in under
// the builtin lock and every read goes through it.
func TestSetAntigravityRoutesWithoutRestart(t *testing.T) {
	ctx := context.Background()
	m := &MultiBackend{}
	if _, _, _, err := m.resolveNamed(ctx, "antigravity/gemini-x"); err == nil {
		t.Fatal("an unconfigured antigravity must not resolve")
	}
	for _, e := range m.Providers() {
		if e.Name == "antigravity" {
			t.Fatal("an unregistered engine must not be listed")
		}
	}

	m.SetAntigravity(&fakeBackend{models: map[string]bool{"gemini-x": true}, def: "gemini-x"})

	if _, _, name, err := m.resolveNamed(ctx, "antigravity/gemini-x"); err != nil || name != "antigravity" {
		t.Fatalf("after SetAntigravity: name=%q err=%v", name, err)
	}
	if got := m.Default(); got != "gemini-x" {
		t.Fatalf("Default() = %q, want gemini-x", got)
	}
	found := false
	for _, e := range m.Providers() {
		found = found || e.Name == "antigravity"
	}
	if !found {
		t.Fatal("the registered engine must be listed")
	}

	m.SetAntigravity(nil)
	if _, _, _, err := m.resolveNamed(ctx, "antigravity/gemini-x"); err == nil {
		t.Fatal("a nil engine must unregister the provider")
	}
}
