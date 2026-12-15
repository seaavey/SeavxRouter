package main

import (
	"os"
	"path/filepath"
	"testing"

	"seavxrouter/internal/auth"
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
