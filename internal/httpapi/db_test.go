package httpapi

import (
	"database/sql"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestOpenSeavxDBCreatesSchemaAndHandles(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "seavx.db")
	db, err := OpenSeavxDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	want := []string{"api_keys", "usage", "requests", "compression", "admin_audit", "app_secrets"}
	for _, table := range want {
		var n int
		if err := db.Write().QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Fatalf("table %s missing", table)
		}
	}
	var mode string
	if err := db.Write().QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil {
		t.Fatal(err)
	}
	if mode != "wal" {
		t.Fatalf("journal_mode = %q", mode)
	}
	for name, handle := range map[string]*sql.DB{"write": db.Write(), "read": db.Read()} {
		var fk int
		if err := handle.QueryRow("PRAGMA foreign_keys").Scan(&fk); err != nil {
			t.Fatal(err)
		}
		if fk != 1 {
			t.Fatalf("%s foreign_keys = %d", name, fk)
		}
	}
}

func TestOpenSeavxDBFilePermissions(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix permissions")
	}
	path := filepath.Join(t.TempDir(), "seavx.db")
	db, err := OpenSeavxDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := info.Mode().Perm(); got != 0o600 {
		t.Fatalf("mode = %o", got)
	}
}

func TestOpenSeavxDBEnforcesForeignKey(t *testing.T) {
	db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Write().Exec(`INSERT INTO requests (id, ts, api_key_id) VALUES ('r1', '2026-12-08T00:00:00Z', 999)`)
	if err == nil {
		t.Fatal("expected foreign-key violation")
	}
}
