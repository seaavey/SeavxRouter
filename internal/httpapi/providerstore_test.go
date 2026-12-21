package httpapi

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/multi"
)

func newProviderStoreDB(t *testing.T) (*DB, *ProviderStore, string) {
	t.Helper()
	dir := t.TempDir()
	db, err := OpenSeavxDB(filepath.Join(dir, "seavx.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db, NewProviderStore(db), dir
}

func TestProviderStoreImportsAuthFileOnce(t *testing.T) {
	_, store, dir := newProviderStoreDB(t)
	authPath := filepath.Join(dir, "auth.jsonc")
	file := auth.AuthStore{Path: authPath}
	if err := file.Save([]*auth.Auth{
		{Provider: "runcrate", AccessToken: "rc-key", BaseURL: "https://api.example.com/v1"},
		{Provider: "groq", AccessToken: "gsk-key"},
	}); err != nil {
		t.Fatal(err)
	}

	if err := store.ImportAuthFile(authPath); err != nil {
		t.Fatal(err)
	}
	auths, err := store.Accounts()
	if err != nil {
		t.Fatal(err)
	}
	if len(auths) != 2 {
		t.Fatalf("imported accounts = %d, want 2: %+v", len(auths), auths)
	}

	// The file is deleted once every account is in the database: it would
	// otherwise be a stale copy that editing no longer affects.
	if _, err := os.Stat(authPath); !os.IsNotExist(err) {
		t.Fatalf("auth.jsonc must be removed after a successful import, stat err = %v", err)
	}

	// Deleting a provider after the import must survive a second boot: the
	// marker prevents a re-import from resurrecting it.
	if _, err := store.authStore.RemoveProvider("runcrate"); err != nil {
		t.Fatal(err)
	}
	if err := store.ImportAuthFile(authPath); err != nil {
		t.Fatal(err)
	}
	auths, err = store.Accounts()
	if err != nil {
		t.Fatal(err)
	}
	if len(auths) != 1 || auths[0].Provider != "groq" {
		t.Fatalf("accounts after re-import = %+v, want only groq", auths)
	}
}

// A malformed auth.jsonc must not be deleted: nothing was imported, so the
// file is still the only copy and the next boot retries.
func TestProviderStoreKeepsUnreadableAuthFile(t *testing.T) {
	_, store, dir := newProviderStoreDB(t)
	authPath := filepath.Join(dir, "auth.jsonc")
	if err := os.WriteFile(authPath, []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := store.ImportAuthFile(authPath); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(authPath); err != nil {
		t.Fatalf("an unreadable auth.jsonc must be kept for the next boot: %v", err)
	}
	// No marker was recorded, so the retry is not suppressed.
	if _, err := store.Accounts(); !errors.Is(err, auth.ErrNoAccounts) {
		t.Fatalf("accounts after a failed import = %v, want ErrNoAccounts", err)
	}
}

func TestProviderStoreAuthStoreDBMergeAndDelete(t *testing.T) {
	_, store, _ := newProviderStoreDB(t)
	dbStore := store.authStore

	first := &auth.Auth{Provider: "runcrate", AccessToken: "rc-1", BaseURL: "https://api.example.com/v1"}
	if err := dbStore.Save([]*auth.Auth{first}); err != nil {
		t.Fatal(err)
	}
	// Saving an unrelated provider keeps the first one.
	if err := dbStore.Save([]*auth.Auth{{Provider: "groq", AccessToken: "gsk"}}); err != nil {
		t.Fatal(err)
	}
	// Replacing the same account updates it in place instead of duplicating.
	// Email-keyed accounts (antigravity) are the identity the merge uses;
	// bearer-only providers are identified by their key, which never rotates.
	if err := dbStore.Save([]*auth.Auth{{Provider: "antigravity", Email: "a@example.com", AccessToken: "old", RefreshToken: "r1"}}); err != nil {
		t.Fatal(err)
	}
	rotated := &auth.Auth{Provider: "antigravity", Email: "a@example.com", AccessToken: "new", RefreshToken: "r2"}
	if err := dbStore.Save([]*auth.Auth{rotated}); err != nil {
		t.Fatal(err)
	}
	auths, err := dbStore.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(auths) != 3 {
		t.Fatalf("accounts = %+v, want each provider once plus the rotated account", auths)
	}
	var got *auth.Auth
	for _, a := range auths {
		if a.Provider == "antigravity" {
			if got != nil {
				t.Fatalf("antigravity account duplicated: %+v", auths)
			}
			got = a
		}
	}
	if got == nil || got.AccessToken != "new" {
		t.Fatalf("antigravity account = %+v, want the rotated token", got)
	}

	// Removing a provider drops its row entirely, including toggle state, so
	// a re-add starts enabled and empty.
	if err := store.SetDisabled("runcrate", "custom", true); err != nil {
		t.Fatal(err)
	}
	removed, err := dbStore.RemoveProvider("runcrate")
	if err != nil || removed != 1 {
		t.Fatalf("RemoveProvider = %d, %v", removed, err)
	}
	// The delete handler drops the toggle state right after the accounts;
	// do the same here to exercise the whole row disappearing.
	if err := store.Delete("runcrate"); err != nil {
		t.Fatal(err)
	}
	if store.Disabled("runcrate") {
		t.Fatal("deleted provider still disabled in the snapshot")
	}
	auths, err = dbStore.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(auths) != 2 {
		t.Fatalf("accounts after delete = %+v, want groq and antigravity", auths)
	}
	for _, a := range auths {
		if a.Provider == "runcrate" {
			t.Fatalf("deleted provider account remains: %+v", auths)
		}
	}
	if removed, err := dbStore.RemoveProvider("runcrate"); err != nil || removed != 0 {
		t.Fatalf("second RemoveProvider = %d, %v, want 0/nil", removed, err)
	}
}

func TestAdminDeleteProviderBuiltinAppliesAtOnce(t *testing.T) {
	_, store, dir := newProviderStoreDB(t)
	dbStore := store.authStore
	if err := dbStore.Save([]*auth.Auth{{Provider: "codex", AccessToken: "t", RefreshToken: "r"}}); err != nil {
		t.Fatal(err)
	}

	router := &multi.MultiBackend{
		Codex:  &integrationStub{},
		Combos: multi.NewCombos(filepath.Join(dir, "combos.jsonc")),
	}
	router.Disabled = store
	s := NewServer(router, "admin", newTestUsageStore(t),
		WithAuthStore(dbStore),
		WithProviderStore(store),
		WithCombos(router.Combos),
	)
	h := s.Handler()

	// A built-in provider is deletable from the panel now (the credentials
	// can be restored with `seavxrouter login`).
	rec := doRequest(h, "DELETE", "/v1/admin/providers/codex", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete builtin = %d body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Name            string `json:"name"`
		RemovedAccounts int    `json:"removed_accounts"`
		RestartRequired bool   `json:"restart_required"`
	}
	decodeBody(t, rec, &resp)
	if resp.Name != "codex" || resp.RemovedAccounts != 1 || resp.RestartRequired {
		t.Fatalf("delete response = %+v, want one account removed without a restart", resp)
	}
	if auths, err := dbStore.Load(); err == nil && len(auths) != 0 {
		t.Fatalf("accounts after delete = %+v", auths)
	}

	// Unknown provider: 404, and reserved names stay rejected.
	if rec := doRequest(h, "DELETE", "/v1/admin/providers/codex", "admin", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("second delete = %d body %s, want 404", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "DELETE", "/v1/admin/providers/combo", "admin", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("reserved delete = %d body %s, want 400", rec.Code, rec.Body.String())
	}
}

// integrationStub is the minimal backend the provider endpoints touch.
type integrationStub struct{ chatStub }

// Deleting a provider through the panel must take it out of routing at once,
// so HasAccounts has to follow the row without waiting for the process to
// restart. A re-saved account (a later login) must revive it the same way.
func TestProviderStoreHasAccountsFollowsDelete(t *testing.T) {
	_, store, _ := newProviderStoreDB(t)
	dbStore := store.authStore
	if err := dbStore.Save([]*auth.Auth{
		{Provider: "codex", AccessToken: "t1", RefreshToken: "r1"},
		{Provider: "groq", AccessToken: "gsk"},
	}); err != nil {
		t.Fatal(err)
	}
	if !store.HasAccounts("codex") || !store.HasAccounts("groq") {
		t.Fatal("providers with stored accounts must report HasAccounts")
	}
	if store.HasAccounts("antigravity") {
		t.Fatal("a provider with no row must report no accounts")
	}

	// Delete through the admin path: routing stops seeing the provider
	// before any restart.
	if err := store.Delete("codex"); err != nil {
		t.Fatal(err)
	}
	if store.HasAccounts("codex") {
		t.Fatal("a deleted provider must report no accounts immediately")
	}
	if !store.HasAccounts("groq") {
		t.Fatal("deleting one provider must not touch another")
	}

	// A login writes the account again and revives the provider.
	if err := dbStore.Save([]*auth.Auth{{Provider: "codex", AccessToken: "t2", RefreshToken: "r2"}}); err != nil {
		t.Fatal(err)
	}
	if !store.HasAccounts("codex") {
		t.Fatal("a re-saved account must revive the provider")
	}
}

// The routing hot path reads Disabled while the admin endpoints write it;
// this must stay race-free (run with -race).
func TestProviderStoreDisabledConcurrentReadWrite(t *testing.T) {
	_, store, _ := newProviderStoreDB(t)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			for j := 0; j < 50; j++ {
				_ = store.Disabled("groq")
			}
		}()
		go func(n int) {
			defer wg.Done()
			for j := 0; j < 50; j++ {
				if err := store.SetDisabled("groq", "custom", n%2 == 0); err != nil {
					t.Error(err)
					return
				}
			}
		}(i)
	}
	wg.Wait()
}

// A marker written without a fingerprint (an older build, or a boot without
// auth.jsonc) must not lock out a file that appears later: that is how an
// operator's accounts could sit unimported forever.
func TestProviderStoreImportsAfterStaleMarker(t *testing.T) {
	_, store, dir := newProviderStoreDB(t)
	authPath := filepath.Join(dir, "auth.jsonc")

	// Simulate the stale marker: "done" with no fingerprint and 0 accounts.
	if _, err := store.db.Write().Exec(
		`INSERT INTO app_secrets (key, value, created_at) VALUES (?, ?, ?)`,
		authImportKey, `{"accounts":0,"done_at":"2026-12-09T04:39:39Z"}`, "2026-12-09T04:39:39Z",
	); err != nil {
		t.Fatal(err)
	}
	if err := (auth.AuthStore{Path: authPath}).Save([]*auth.Auth{{Provider: "groq", AccessToken: "gsk"}}); err != nil {
		t.Fatal(err)
	}

	if err := store.ImportAuthFile(authPath); err != nil {
		t.Fatal(err)
	}
	auths, err := store.Accounts()
	if err != nil || len(auths) != 1 || auths[0].Provider != "groq" {
		t.Fatalf("accounts after import over a stale marker = %+v, %v", auths, err)
	}
	if _, err := os.Stat(authPath); !os.IsNotExist(err) {
		t.Fatalf("auth.jsonc must be removed after a successful import, stat err = %v", err)
	}
}

// A boot without auth.jsonc must not record a marker: a file created later is
// still a first import.
func TestProviderStoreMissingFileDoesNotBlockLaterImport(t *testing.T) {
	_, store, dir := newProviderStoreDB(t)
	authPath := filepath.Join(dir, "auth.jsonc")

	if err := store.ImportAuthFile(authPath); err != nil {
		t.Fatal(err)
	}
	if err := (auth.AuthStore{Path: authPath}).Save([]*auth.Auth{{Provider: "groq", AccessToken: "gsk"}}); err != nil {
		t.Fatal(err)
	}
	if err := store.ImportAuthFile(authPath); err != nil {
		t.Fatal(err)
	}
	auths, err := store.Accounts()
	if err != nil || len(auths) != 1 {
		t.Fatalf("accounts = %+v, %v; want the later file imported", auths, err)
	}
}

// A soft-deleted account must not keep its provider in routing: the stored
// count used by the StoredAccounts guard only counts active entries.
func TestProviderStoreHasAccountsIgnoresSoftDeleted(t *testing.T) {
	_, store, _ := newProviderStoreDB(t)
	acct := &auth.Auth{Provider: "nvidia", AccessToken: "nvapi-a"}
	if err := store.authStore.Save([]*auth.Auth{acct}); err != nil {
		t.Fatal(err)
	}
	if !store.HasAccounts("nvidia") {
		t.Fatal("a stored account must keep the provider configured")
	}
	if _, err := store.authStore.DeleteAccount("nvidia", auth.AccountSelector{ID: acct.Identity()}); err != nil {
		t.Fatal(err)
	}
	store.InvalidateAccounts()
	if store.HasAccounts("nvidia") {
		t.Fatal("a soft-deleted account still keeps the provider in routing")
	}
}
