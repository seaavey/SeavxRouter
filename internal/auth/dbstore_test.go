package auth

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

// newTestDB creates a minimal providers table that matches the unified
// schema's credential columns. The real schema lives in internal/httpapi;
// this package only needs the columns its SQL touches.
func newTestDB(t *testing.T) (*sql.DB, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "seavx.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(`CREATE TABLE providers (
		name       TEXT PRIMARY KEY,
		type       TEXT NOT NULL DEFAULT '',
		disabled   INTEGER NOT NULL DEFAULT 0,
		disabled_at TEXT,
		updated_at TEXT NOT NULL DEFAULT '',
		updated_by TEXT NOT NULL DEFAULT '',
		accounts   TEXT NOT NULL DEFAULT '[]'
	)`); err != nil {
		t.Fatal(err)
	}
	return db, path
}

func dbStore(db *sql.DB) AuthStore {
	return AuthStore{DB: db, ReadDB: db}
}

func TestAuthStoreDBLoadSaveRemove(t *testing.T) {
	db, _ := newTestDB(t)
	store := dbStore(db)

	if _, err := store.Load(); err != ErrNoAccounts {
		t.Fatalf("empty Load = %v, want ErrNoAccounts", err)
	}

	first := &Auth{Provider: "antigravity", Email: "a@example.com", AccessToken: "a1", RefreshToken: "r1"}
	if err := store.Save([]*Auth{first}); err != nil {
		t.Fatal(err)
	}
	if err := store.Save([]*Auth{{Provider: "groq", AccessToken: "gsk"}}); err != nil {
		t.Fatal(err)
	}

	auths, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(auths) != 2 {
		t.Fatalf("accounts = %+v, want two providers", auths)
	}

	// Rotating one account replaces it in place instead of appending.
	rotated := &Auth{Provider: "antigravity", Email: "a@example.com", AccessToken: "a2", RefreshToken: "r2"}
	if err := store.Save([]*Auth{rotated}); err != nil {
		t.Fatal(err)
	}
	auths, _ = store.Load()
	if len(auths) != 2 {
		t.Fatalf("accounts after rotate = %+v, want two", auths)
	}
	for _, a := range auths {
		if a.Provider == "antigravity" && a.AccessToken != "a2" {
			t.Fatalf("rotated account = %+v", a)
		}
	}

	// Missing refresh_token on a rotating provider is rejected on load,
	// matching the file store (Save does not validate, Load does).
	if err := store.Save([]*Auth{{Provider: "codex", Email: "b@example.com"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Load(); err == nil {
		t.Fatal("a codex account without refresh_token must be rejected on Load")
	}
	if _, err := store.RemoveProvider("codex"); err != nil {
		t.Fatal(err)
	}

	removed, err := store.RemoveProvider("antigravity")
	if err != nil || removed != 1 {
		t.Fatalf("RemoveProvider = %d, %v", removed, err)
	}
	if removed, err := store.RemoveProvider("antigravity"); err != nil || removed != 0 {
		t.Fatalf("second RemoveProvider = %d, %v", removed, err)
	}
	auths, _ = store.Load()
	if len(auths) != 1 || auths[0].Provider != "groq" {
		t.Fatalf("accounts after remove = %+v", auths)
	}
}

func TestAuthStoreDBCanonicalizesCF(t *testing.T) {
	db, _ := newTestDB(t)
	store := dbStore(db)
	if err := store.Save([]*Auth{{Provider: "cf", AccessToken: "cf-key"}}); err != nil {
		t.Fatal(err)
	}
	var name string
	if err := db.QueryRow(`SELECT name FROM providers`).Scan(&name); err != nil {
		t.Fatal(err)
	}
	if name != "cloudflare" {
		t.Fatalf("stored name = %q, want cloudflare", name)
	}
}

func TestAccountCacheRefreshDB(t *testing.T) {
	db, path := newTestDB(t)
	store := dbStore(db)
	if err := store.Save([]*Auth{{Provider: "codebuddy", Email: "a@example.com", AccessToken: "tok-a"}}); err != nil {
		t.Fatal(err)
	}

	c := NewAccountCache(AuthStore{Path: path, DB: db, ReadDB: db}, "codebuddy")
	current := c.Refresh(nil)
	if len(current) != 1 || current[0].Email != "a@example.com" {
		t.Fatalf("refresh = %+v", current)
	}
	first := current[0]

	// The cache treats a changed database as the reload signal, so a login
	// that wrote a new account reaches the running engine.
	if err := store.Save([]*Auth{{Provider: "codebuddy", Email: "b@example.com", AccessToken: "tok-b"}}); err != nil {
		t.Fatal(err)
	}
	// SQLite may not bump the main file's mtime between two fast writes, so
	// touch the database file the way a real write would before refreshing.
	bump := time.Now().Add(time.Second)
	if err := os.Chtimes(path, bump, bump); err != nil {
		t.Fatal(err)
	}
	current = c.Refresh(current)
	if len(current) != 2 {
		t.Fatalf("after add = %+v, want both accounts", current)
	}
	// The unchanged account keeps its pointer; the new one is adopted.
	if current[0] != first {
		t.Fatalf("existing account lost its pointer")
	}
}

func TestAuthStoreDBSoftDeleteAccount(t *testing.T) {
	db, _ := newTestDB(t)
	store := dbStore(db)
	gone := &Auth{Provider: "nvidia", AccessToken: "nvapi-gone"}
	kept := &Auth{Provider: "nvidia", AccessToken: "nvapi-kept"}
	if err := store.Save([]*Auth{gone, kept}); err != nil {
		t.Fatal(err)
	}
	// Two distinct API keys of one provider must stay two accounts.
	if auths, _ := store.Load(); len(auths) != 2 {
		t.Fatalf("stored accounts = %+v, want two", auths)
	}

	removed, err := store.DeleteAccount("nvidia", AccountSelector{ID: gone.Identity()})
	if err != nil || removed != 1 {
		t.Fatalf("DeleteAccount = %d, %v", removed, err)
	}
	auths, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(auths) != 1 || auths[0].AccessToken != "nvapi-kept" {
		t.Fatalf("active accounts after delete = %+v", auths)
	}
	var raw string
	if err := db.QueryRow(`SELECT accounts FROM providers WHERE name = 'nvidia'`).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(raw, "nvapi-gone") || !strings.Contains(raw, "deleted_at") {
		t.Fatalf("deleted account is not kept as a backup: %s", raw)
	}

	// Deleting the last active account leaves the row (and its backup) and
	// makes Load report ErrNoAccounts.
	if removed, err := store.DeleteAccount("nvidia", AccountSelector{ID: kept.Identity()}); err != nil || removed != 1 {
		t.Fatalf("delete last = %d, %v", removed, err)
	}
	if _, err := store.Load(); err != ErrNoAccounts {
		t.Fatalf("Load after deleting every account = %v, want ErrNoAccounts", err)
	}
}

func TestAccountCacheRefreshDBDropsLastAccount(t *testing.T) {
	db, path := newTestDB(t)
	store := dbStore(db)
	if err := store.Save([]*Auth{{Provider: "codebuddy", Email: "a@example.com", AccessToken: "tok-a"}}); err != nil {
		t.Fatal(err)
	}
	c := NewAccountCache(AuthStore{Path: path, DB: db, ReadDB: db}, "codebuddy")
	current := c.Refresh(nil)
	if len(current) != 1 {
		t.Fatalf("refresh = %+v", current)
	}
	if _, err := store.DeleteAccount("codebuddy", AccountSelector{ID: current[0].Identity()}); err != nil {
		t.Fatal(err)
	}
	if got := c.Refresh(current); len(got) != 0 {
		t.Fatalf("deleted last account still served: %+v", got)
	}
}
