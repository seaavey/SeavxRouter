package auth

import (
	"os"
	"strings"
	"testing"
)

func TestStripJSONC(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{"plain", `{"a":1}`, `{"a":1}`},
		{"line comment", "// header\n{\"a\":1}\n// tail", "{\"a\":1}\n"},
		{"block comment", "/* hi */{\"a\":1}", "{\"a\":1}"},
		{"slashes in string", `{"url":"https://x.dev/a//b"}`, `{"url":"https://x.dev/a//b"}`},
		{"escaped quote", `{"s":"a\"//b"}`, `{"s":"a\"//b"}`},
		{"trailing comment", "{\"a\":1} // note", "{\"a\":1} "},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := string(StripJSONC([]byte(tc.in)))
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestAuthLabel(t *testing.T) {
	cases := []struct {
		name string
		a    Auth
		want string
	}{
		{"email wins", Auth{Email: "a@x.dev", AccountID: "acc", AccessToken: "tok"}, "a@x.dev"},
		{"account id", Auth{AccountID: "acc", AccessToken: "tok"}, "acc"},
		{"key fingerprint", Auth{AccessToken: "tok"}, "key:1a7674eb"},
		{"empty", Auth{}, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := tc.a.Label(); got != tc.want {
				t.Fatalf("Label() = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestAuthRoundTrip(t *testing.T) {
	dir := t.TempDir()
	store := AuthStore{Path: dir + "/auth.jsonc"}
	in := []*Auth{
		{AccessToken: "at1", RefreshToken: "1//rt1", ProjectID: "proj1", Tier: "pro", Email: "a@x.dev"},
		{AccessToken: "at2", RefreshToken: "1//rt2", ProjectID: "proj2", Email: "b@x.dev"},
	}
	if err := store.Save(in); err != nil {
		t.Fatal(err)
	}
	out, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 2 || out[0].RefreshToken != "1//rt1" || out[1].ProjectID != "proj2" {
		t.Fatalf("round trip mismatch: %+v", out)
	}
}

func TestLoadLegacySingleObject(t *testing.T) {
	dir := t.TempDir()
	store := AuthStore{Path: dir + "/auth.jsonc"}
	legacy := "// legacy\n{\"access_token\":\"at\",\"refresh_token\":\"1//rt\",\"project_id\":\"p\"}\n"
	if err := os.WriteFile(store.Path, []byte(legacy), 0o600); err != nil {
		t.Fatal(err)
	}
	out, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 1 || out[0].RefreshToken != "1//rt" {
		t.Fatalf("legacy load mismatch: %+v", out)
	}
}

func TestSaveRotatedRefreshToken(t *testing.T) {
	dir := t.TempDir()
	store := AuthStore{Path: dir + "/auth.jsonc"}
	agy := []*Auth{
		{Provider: "antigravity", RefreshToken: "1//a", Email: "a@x.dev"},
		{Provider: "antigravity", RefreshToken: "1//b", Email: "b@x.dev"},
	}
	codex := []*Auth{{Provider: "codex", RefreshToken: "rt-c", Email: "c@x.dev"}}
	if err := store.Save(agy); err != nil {
		t.Fatal(err)
	}
	if err := store.Save(codex); err != nil {
		t.Fatal(err)
	}
	// codex refreshes its token and saves only its own subset
	codex[0].RefreshToken = "rt-c2"
	if err := store.Save(codex); err != nil {
		t.Fatal(err)
	}
	out, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 3 {
		t.Fatalf("expected 3 accounts, got %d: %+v", len(out), out)
	}
	counts := map[string]int{}
	for _, a := range out {
		counts[a.Provider]++
	}
	if counts["antigravity"] != 2 || counts["codex"] != 1 {
		t.Fatalf("provider counts wrong: %v", counts)
	}
}

func TestCustomProviderAccountsRoundTrip(t *testing.T) {
	dir := t.TempDir()
	store := AuthStore{Path: dir + "/auth.jsonc"}
	in := []*Auth{
		{Provider: "runcrate", AccessToken: "rc_1", BaseURL: "https://api.runcrate.ai/v1"},
		{Provider: "runcrate", AccessToken: "rc_2", BaseURL: "https://api.runcrate.ai/v1"},
	}
	if err := store.Save(in); err != nil {
		t.Fatal(err)
	}
	out, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 2 {
		t.Fatalf("accounts = %d, want 2: %+v", len(out), out)
	}
	for _, a := range out {
		if a.Provider != "runcrate" || a.BaseURL != "https://api.runcrate.ai/v1" || a.RefreshToken != "" {
			t.Fatalf("custom account mismatch: %+v", a)
		}
	}
}

func TestCCodeAPIKeyLoadsWithoutRefreshToken(t *testing.T) {
	store := AuthStore{Path: t.TempDir() + "/auth.jsonc"}
	if err := store.Save([]*Auth{{Provider: "ccode", AccessToken: "sk-test"}}); err != nil {
		t.Fatal(err)
	}
	accounts, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(accounts) != 1 || accounts[0].Provider != "ccode" {
		t.Fatalf("accounts = %+v", accounts)
	}
}

func TestRemoveProvider(t *testing.T) {
	dir := t.TempDir()
	store := AuthStore{Path: dir + "/auth.jsonc"}
	if err := store.Save([]*Auth{
		{Provider: "runcrate", AccessToken: "rc_1", BaseURL: "https://api.runcrate.ai/v1"},
		{Provider: "groq", AccessToken: "gsk_1"},
	}); err != nil {
		t.Fatal(err)
	}

	removed, err := store.RemoveProvider("runcrate")
	if err != nil || removed != 1 {
		t.Fatalf("remove = %d, %v", removed, err)
	}
	out, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 1 || out[0].Provider != "groq" {
		t.Fatalf("remaining accounts = %+v", out)
	}

	if removed, err := store.RemoveProvider("groq"); err != nil || removed != 1 {
		t.Fatalf("remove last = %d, %v", removed, err)
	}
	if _, err := os.Stat(store.Path); !os.IsNotExist(err) {
		t.Fatalf("credentials file remains after removing every account: %v", err)
	}
	if removed, err := store.RemoveProvider("runcrate"); err != nil || removed != 0 {
		t.Fatalf("remove missing = %d, %v", removed, err)
	}
}

// WorkBuddy accounts are bearer-keyed like CodeBuddy: distinct tokens
// with empty refresh tokens must never merge into one account.
func TestSameAccountWorkBuddyBearer(t *testing.T) {
	a := &Auth{Provider: "workbuddy", AccessToken: "tok-a"}
	b := &Auth{Provider: "workbuddy", AccessToken: "tok-b"}
	if SameAccount(a, b) {
		t.Fatal("distinct workbuddy tokens merged on empty refresh token")
	}
	if !SameAccount(a, &Auth{Provider: "workbuddy", AccessToken: "tok-a"}) {
		t.Fatal("same workbuddy token not recognized as same account")
	}
	if SameAccount(a, &Auth{Provider: "codebuddy", AccessToken: "tok-a"}) {
		t.Fatal("workbuddy and codebuddy accounts merged")
	}
}

// Built-in API-key providers have no refresh token either; their keys must
// stay distinct instead of all comparing equal on an empty refresh token.
func TestSameAccountDistinctAPIKeys(t *testing.T) {
	a := &Auth{Provider: "nvidia", AccessToken: "nvapi-a"}
	b := &Auth{Provider: "nvidia", AccessToken: "nvapi-b"}
	if SameAccount(a, b) {
		t.Fatal("distinct nvidia keys merged on empty refresh token")
	}
	if !SameAccount(a, &Auth{Provider: "nvidia", AccessToken: "nvapi-a"}) {
		t.Fatal("same nvidia key not recognized as same account")
	}
	// Cloudflare serves many accounts from one token: the account ID is
	// part of the identity.
	cf1 := &Auth{Provider: "cloudflare", AccessToken: "tok", AccountID: "acc-1"}
	cf2 := &Auth{Provider: "cloudflare", AccessToken: "tok", AccountID: "acc-2"}
	if SameAccount(cf1, cf2) {
		t.Fatal("cloudflare accounts with the same token but different account IDs merged")
	}
}

func TestAuthIdentity(t *testing.T) {
	cases := []struct {
		name string
		a    Auth
		want string
	}{
		{"email", Auth{Email: "A@X.dev", AccessToken: "tok"}, "email:a@x.dev"},
		{"account id", Auth{AccountID: "acc"}, "account:acc"},
		{"key fingerprint", Auth{AccessToken: "tok"}, "key:" + fingerprint("tok")},
		{"refresh fingerprint", Auth{RefreshToken: "rt"}, "refresh:" + fingerprint("rt")},
		{"empty", Auth{}, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := tc.a.Identity(); got != tc.want {
				t.Fatalf("Identity() = %q, want %q", got, tc.want)
			}
			// The identity must never carry the raw secret.
			if tc.a.AccessToken != "" && strings.Contains(tc.want, tc.a.AccessToken) {
				t.Fatalf("Identity() leaks the access token: %q", tc.want)
			}
		})
	}
}

func TestDeleteAccountKeepsBackup(t *testing.T) {
	store := AuthStore{Path: t.TempDir() + "/auth.jsonc"}
	gone := &Auth{Provider: "groq", AccessToken: "gsk-gone"}
	kept := &Auth{Provider: "groq", AccessToken: "gsk-kept"}
	if err := store.Save([]*Auth{gone, kept}); err != nil {
		t.Fatal(err)
	}

	removed, err := store.DeleteAccount("groq", AccountSelector{ID: gone.Identity()})
	if err != nil || removed != 1 {
		t.Fatalf("DeleteAccount = %d, %v", removed, err)
	}
	out, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 1 || out[0].AccessToken != "gsk-kept" {
		t.Fatalf("active accounts after delete = %+v", out)
	}
	raw, err := os.ReadFile(store.Path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "gsk-gone") || !strings.Contains(string(raw), "deleted_at") {
		t.Fatalf("deleted account is not kept as a backup: %s", raw)
	}

	// A later save of another account must preserve the backup.
	if err := store.Save([]*Auth{{Provider: "groq", AccessToken: "gsk-new"}}); err != nil {
		t.Fatal(err)
	}
	raw, _ = os.ReadFile(store.Path)
	if !strings.Contains(string(raw), "gsk-gone") {
		t.Fatalf("a later save dropped the deleted backup: %s", raw)
	}
	if out, err := store.Load(); err != nil || len(out) != 2 {
		t.Fatalf("active accounts after save = %+v, %v", out, err)
	}

	// Re-adding the same key restores it instead of duplicating it.
	if err := store.Save([]*Auth{{Provider: "groq", AccessToken: "gsk-gone"}}); err != nil {
		t.Fatal(err)
	}
	out, _ = store.Load()
	if len(out) != 3 {
		t.Fatalf("accounts after restore = %+v, want three active", out)
	}
	for _, a := range out {
		if a.AccessToken == "gsk-gone" && a.DeletedAt != nil {
			t.Fatalf("re-added account is still marked deleted: %+v", a)
		}
	}
}
