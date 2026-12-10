package httpapi

import (
	"context"
	"path/filepath"
	"testing"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/multi"
)

// A provider added by the CLI (a separate process writing the account store)
// must serve requests on the running server without a restart.
func TestProviderSyncActivatesCustomProviderAtRuntime(t *testing.T) {
	upstreamSrv := newUpstreamStub(t, true)
	authPath := filepath.Join(t.TempDir(), "auth.jsonc")
	store := auth.AuthStore{Path: authPath}
	if err := store.Save([]*auth.Auth{{Provider: "groq", AccessToken: "gsk"}}); err != nil {
		t.Fatal(err)
	}

	router := &multi.MultiBackend{Combos: multi.NewCombos(filepath.Join(t.TempDir(), "combos.jsonc"))}
	sync := NewProviderSync(store, router, "")
	router.CustomSync = sync

	if got := router.Providers(); len(got) != 0 {
		t.Fatalf("providers before add = %+v, want none", got)
	}

	// The add path lowercases the name, so "SubQ" is stored as "subq".
	if err := store.Save([]*auth.Auth{{Provider: "subq", AccessToken: "sk-test", BaseURL: upstreamSrv.URL + "/v1"}}); err != nil {
		t.Fatal(err)
	}

	entries := router.Providers()
	if len(entries) != 1 || entries[0].Name != "subq" || !entries[0].Custom {
		t.Fatalf("providers after add = %+v, want custom subq", entries)
	}
	models, err := router.Models(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || models[0].ID != "subq/gpt-4o-mini" {
		t.Fatalf("models = %+v, want subq/gpt-4o-mini", models)
	}
	res, err := router.Complete(context.Background(), "subq/gpt-4o-mini", "hello")
	if err != nil {
		t.Fatal(err)
	}
	if res.Response != "pong" {
		t.Fatalf("completion = %+v, want the upstream stub answer", res)
	}

	// Removing the provider drops its engine on the next sync.
	if _, err := store.RemoveProvider("subq"); err != nil {
		t.Fatal(err)
	}
	if err := sync.Sync(); err != nil {
		t.Fatal(err)
	}
	if got := router.Providers(); len(got) != 0 {
		t.Fatalf("providers after remove = %+v, want none", got)
	}
}

// Unified mode stores accounts in seavx.db; the sync signal is the database
// (and WAL) stat, not the legacy auth file.
func TestProviderSyncActivatesUnifiedDBProvider(t *testing.T) {
	db, _, _ := newProviderStoreDB(t)
	upstreamSrv := newUpstreamStub(t, true)
	store := auth.AuthStore{Path: db.Path(), DB: db.Write(), ReadDB: db.Read()}

	router := &multi.MultiBackend{Combos: multi.NewCombos(filepath.Join(t.TempDir(), "combos.jsonc"))}
	sync := NewProviderSync(store, router, "")
	router.CustomSync = sync

	if err := store.Save([]*auth.Auth{{Provider: "subq", AccessToken: "sk-test", BaseURL: upstreamSrv.URL + "/v1"}}); err != nil {
		t.Fatal(err)
	}
	// The write just happened in-process; force the re-read instead of
	// relying on the SQLite stat stamp moving.
	sync.Invalidate()
	if err := sync.Sync(); err != nil {
		t.Fatal(err)
	}

	entries := router.Providers()
	if len(entries) != 1 || entries[0].Name != "subq" || !entries[0].Custom {
		t.Fatalf("providers = %+v, want custom subq", entries)
	}
	if _, err := router.Complete(context.Background(), "subq/gpt-4o-mini", "hello"); err != nil {
		t.Fatal(err)
	}
}
