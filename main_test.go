package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/multi"
)

func TestStoreDisabled(t *testing.T) {
	for _, tc := range []struct {
		in   string
		want bool
	}{
		{"", true}, {"off", true}, {" OFF ", true}, {"none", true},
		{"/tmp/seavx.db", false}, {"usage.db", false},
	} {
		if got := storeDisabled(tc.in); got != tc.want {
			t.Fatalf("storeDisabled(%q) = %v", tc.in, got)
		}
	}
}

func TestGroupAuthsCustom(t *testing.T) {
	accounts := groupAuths([]*auth.Auth{
		{Provider: "runcrate", AccessToken: "rc", BaseURL: "https://api.runcrate.ai/v1"},
		{Provider: "legacy-unknown", AccessToken: "x", RefreshToken: "rt"},
	})
	if got := len(accounts.custom["runcrate"]); got != 1 {
		t.Fatalf("custom accounts = %d", got)
	}
	if len(accounts.custom) != 1 {
		t.Fatalf("custom groups = %v", accounts.custom)
	}
	// An unknown provider without a base_url has no endpoint to talk to, so it
	// is logged and ignored rather than silently filed under a built-in.
	if len(accounts.antigravity) != 0 {
		t.Fatalf("legacy unknown provider must not group with antigravity, got %d", len(accounts.antigravity))
	}
}

func TestResolveAPIKey(t *testing.T) {
	if got, err := resolveAPIKey("flag-key", ""); err != nil || got != "flag-key" {
		t.Fatalf("flag only: got %q, err %v", got, err)
	}
	file := filepath.Join(t.TempDir(), "master.key")
	if err := os.WriteFile(file, []byte("  file-key\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got, err := resolveAPIKey("", file); err != nil || got != "file-key" {
		t.Fatalf("file only: got %q, err %v", got, err)
	}
	if _, err := resolveAPIKey("flag-key", file); err == nil {
		t.Fatal("both flag and file must fail")
	}
	empty := filepath.Join(t.TempDir(), "empty.key")
	if err := os.WriteFile(empty, []byte("\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := resolveAPIKey("", empty); err == nil {
		t.Fatal("empty file must fail")
	}
	if _, err := resolveAPIKey("", filepath.Join(t.TempDir(), "missing.key")); err == nil {
		t.Fatal("missing file must fail")
	}
}

func TestGroupAuthsWorkBuddy(t *testing.T) {
	accounts := groupAuths([]*auth.Auth{
		{Provider: "workbuddy", Email: "wb@example.com", AccessToken: "tok-wb"},
		{Provider: "codebuddy", Email: "cb@example.com", AccessToken: "tok-cb"},
	})
	if len(accounts.workbuddy) != 1 || accounts.workbuddy[0].Email != "wb@example.com" {
		t.Fatalf("workbuddy bucket = %+v", accounts.workbuddy)
	}
	if len(accounts.codebuddy) != 1 || len(accounts.custom) != 0 {
		t.Fatalf("codebuddy/custom buckets = %+v / %+v", accounts.codebuddy, accounts.custom)
	}
}

// activateWorkBuddy is the login OnComplete hook: it builds the
// serving engine from stored accounts and registers it live, and it
// fails honestly (restart_required upstream) when no account exists.
func TestActivateWorkBuddy(t *testing.T) {
	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	m := &multi.MultiBackend{}
	if err := activateWorkBuddy(m, store, ""); err == nil {
		t.Fatal("activation without stored accounts succeeded")
	}
	if err := store.Save([]*auth.Auth{
		{Provider: "codebuddy", Email: "cb@example.com", AccessToken: "tok-cb"},
		{Provider: "workbuddy", Email: "wb@example.com", AccessToken: "tok-wb"},
	}); err != nil {
		t.Fatal(err)
	}
	if err := activateWorkBuddy(m, store, ""); err != nil {
		t.Fatal(err)
	}
	entries := m.Providers()
	if len(entries) != 1 || entries[0].Name != "workbuddy" {
		t.Fatalf("providers after activation = %+v", entries)
	}
	if got := m.Default(); got != "auto" {
		t.Fatalf("Default() = %q, want profile default auto", got)
	}
	if got := m.Provider(context.Background(), "workbuddy/deepseek-v4.1-flash"); got != "workbuddy" {
		t.Fatalf("Provider() = %q, want workbuddy", got)
	}
	// Operator -default-model wins over the profile default.
	if err := activateWorkBuddy(m, store, "deepseek-v4.1-flash"); err != nil {
		t.Fatal(err)
	}
	if got := m.Default(); got != "deepseek-v4.1-flash" {
		t.Fatalf("Default() with operator override = %q", got)
	}
}
