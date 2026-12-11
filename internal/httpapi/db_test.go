package httpapi

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestOpenSeavxDBCreatesSchemaAndHandles(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "seavx.db")
	db, err := OpenSeavxDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	want := []string{"api_keys", "usage", "requests", "compression", "admin_audit", "app_secrets", "providers"}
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

// TestOpenSeavxDBAddsTTFTColumn guards that a requests table created before
// ttft_ms existed gains the column on open, keeping old rows at zero.
func TestOpenSeavxDBAddsTTFTColumn(t *testing.T) {
	path := filepath.Join(t.TempDir(), "seavx.db")
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(`CREATE TABLE requests (
		id TEXT PRIMARY KEY, ts TEXT NOT NULL, endpoint TEXT NOT NULL DEFAULT '',
		provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
		account TEXT NOT NULL DEFAULT '', user TEXT NOT NULL DEFAULT '',
		api_key_id INTEGER, status INTEGER NOT NULL DEFAULT 0,
		duration_ms INTEGER NOT NULL DEFAULT 0, stream INTEGER NOT NULL DEFAULT 0,
		prompt_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0,
		completion_tokens INTEGER NOT NULL DEFAULT 0, thinking_tokens INTEGER NOT NULL DEFAULT 0,
		total_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0,
		request_bytes INTEGER NOT NULL DEFAULT 0, response_bytes INTEGER NOT NULL DEFAULT 0,
		ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '')`); err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(`INSERT INTO requests (id, ts) VALUES ('old', '2026-12-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}

	db, err := OpenSeavxDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var ttft int64
	if err := db.Write().QueryRow(`SELECT ttft_ms FROM requests WHERE id='old'`).Scan(&ttft); err != nil {
		t.Fatalf("ttft_ms missing after migration: %v", err)
	}
	if ttft != 0 {
		t.Fatalf("ttft_ms = %d, want 0 for a pre-migration row", ttft)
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

func TestDBCloseIsIdempotent(t *testing.T) {
	db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("first Close = %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("second Close = %v, want nil", err)
	}
}

// seedLegacyKeys creates a legacy keys.db from the real legacy schema so the
// import tests run against the same shape as an old installation.
func seedLegacyKeys(t *testing.T, path string, stmts ...string) {
	t.Helper()
	db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, stmt := range append([]string{apiKeysSchema}, stmts...) {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
}

// seedLegacyUsage creates a legacy usage.db with the usage, request log and
// request stats tables an old installation would have.
func seedLegacyUsage(t *testing.T, path string, stmts ...string) {
	t.Helper()
	db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, stmt := range append([]string{usageSchema, requestLogSchema, requestStatsSchema}, stmts...) {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
}

// execLegacySQL runs raw statements against a legacy file, for tests that need
// a schema older or more broken than the current constants.
func execLegacySQL(t *testing.T, path string, stmts ...string) {
	t.Helper()
	db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
}

// importMarker decodes the legacy_import_v1 status document.
func importMarker(t *testing.T, db *DB) importStatus {
	t.Helper()
	var raw string
	if err := db.Write().QueryRow(`SELECT value FROM app_secrets WHERE key = 'legacy_import_v1'`).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var st importStatus
	if err := json.Unmarshal([]byte(raw), &st); err != nil {
		t.Fatalf("marker %q: %v", raw, err)
	}
	return st
}

func tableCount(t *testing.T, db *DB, table string) int {
	t.Helper()
	var n int
	if err := db.Write().QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func openSeavxForImport(t *testing.T, dir string) *DB {
	t.Helper()
	db, err := OpenSeavxDB(filepath.Join(dir, "seavx.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func TestImportLegacyPreservesKeysAndDerivesAttribution(t *testing.T) {
	tmp := t.TempDir()
	usagePath, keysPath := filepath.Join(tmp, "usage.db"), filepath.Join(tmp, "keys.db")
	seedLegacyKeys(t, keysPath, `INSERT INTO api_keys (id,name,key_hash,prefix,created_at,budget_usd,limit_token) VALUES (7,'acme','h','sk-svr-a','2026-01-01T00:00:00Z',5,100)`)
	seedLegacyUsage(t, usagePath,
		`INSERT INTO usage (ts,provider,model,user,prompt_tokens,total_tokens,cost_usd) VALUES ('2026-01-02T00:00:00Z','p','m','key:acme',1,2,0.5)`,
		`INSERT INTO request_stats (ts,provider,model,status,duration_ms,id,user,request_bytes,response_bytes) VALUES ('2026-01-02T00:00:00Z','p','m',200,12,'r1','key:acme',3,4)`,
	)
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, keysPath); err != nil {
		t.Fatal(err)
	}

	var id int64
	var name string
	if err := db.Write().QueryRow(`SELECT id, name FROM api_keys`).Scan(&id, &name); err != nil {
		t.Fatal(err)
	}
	if id != 7 || name != "acme" {
		t.Fatalf("key = %d/%s", id, name)
	}
	var apiKeyID int64
	if err := db.Write().QueryRow(`SELECT api_key_id FROM usage`).Scan(&apiKeyID); err != nil {
		t.Fatal(err)
	}
	if apiKeyID != 7 {
		t.Fatalf("usage api_key_id = %d", apiKeyID)
	}
	var reqBytes, resBytes int64
	if err := db.Write().QueryRow(`SELECT request_bytes, response_bytes FROM requests WHERE id='r1'`).Scan(&reqBytes, &resBytes); err != nil {
		t.Fatal(err)
	}
	if reqBytes != 3 || resBytes != 4 {
		t.Fatalf("bytes = %d/%d", reqBytes, resBytes)
	}
}

// TestImportLegacyCopiesCompressionAndAudit guards that the compression and
// admin audit history survive the one-time import with their fields intact.
func TestImportLegacyCopiesCompressionAndAudit(t *testing.T) {
	tmp := t.TempDir()
	usagePath := filepath.Join(tmp, "usage.db")
	seedLegacyUsage(t, usagePath,
		compressionSchema,
		auditSchema,
		`INSERT INTO compression (ts, endpoint, tool_results, compressed, bytes_before, bytes_after)
			VALUES ('2026-01-02T00:00:00Z','chat',5,4,1000,250)`,
		`INSERT INTO admin_audit (ts, actor, action, target, detail)
			VALUES ('2026-01-02T00:00:01Z','admin','provider.toggle','nvidia','enabled')`,
	)
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, ""); err != nil {
		t.Fatal(err)
	}

	var (
		ts, endpoint            string
		toolResults, compressed int64
		bytesBefore, bytesAfter int64
	)
	if err := db.Write().QueryRow(
		`SELECT ts, endpoint, tool_results, compressed, bytes_before, bytes_after FROM compression`,
	).Scan(&ts, &endpoint, &toolResults, &compressed, &bytesBefore, &bytesAfter); err != nil {
		t.Fatal(err)
	}
	if ts != "2026-01-02T00:00:00Z" || endpoint != "chat" || toolResults != 5 ||
		compressed != 4 || bytesBefore != 1000 || bytesAfter != 250 {
		t.Fatalf("compression = %q/%q/%d/%d/%d/%d", ts, endpoint, toolResults, compressed, bytesBefore, bytesAfter)
	}

	var auditTS, actor, action, target, detail string
	if err := db.Write().QueryRow(
		`SELECT ts, actor, action, target, detail FROM admin_audit`,
	).Scan(&auditTS, &actor, &action, &target, &detail); err != nil {
		t.Fatal(err)
	}
	if auditTS != "2026-01-02T00:00:01Z" || actor != "admin" || action != "provider.toggle" ||
		target != "nvidia" || detail != "enabled" {
		t.Fatalf("audit = %q/%q/%q/%q/%q", auditTS, actor, action, target, detail)
	}
}

func TestImportLegacySecondRunIsNoop(t *testing.T) {
	tmp := t.TempDir()
	usagePath, keysPath := filepath.Join(tmp, "usage.db"), filepath.Join(tmp, "keys.db")
	seedLegacyKeys(t, keysPath, `INSERT INTO api_keys (id,name,key_hash,prefix,created_at) VALUES (1,'acme','h','sk-svr-a','2026-01-01T00:00:00Z')`)
	seedLegacyUsage(t, usagePath,
		`INSERT INTO usage (ts,user,cost_usd) VALUES ('2026-01-02T00:00:00Z','key:acme',0.5)`,
		`INSERT INTO request_stats (ts,id,user) VALUES ('2026-01-02T00:00:00Z','r1','key:acme')`,
	)
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, keysPath); err != nil {
		t.Fatal(err)
	}
	before := [3]int{tableCount(t, db, "api_keys"), tableCount(t, db, "usage"), tableCount(t, db, "requests")}
	if err := ImportLegacy(db, usagePath, keysPath); err != nil {
		t.Fatal(err)
	}
	after := [3]int{tableCount(t, db, "api_keys"), tableCount(t, db, "usage"), tableCount(t, db, "requests")}
	if before != after {
		t.Fatalf("counts changed: %v -> %v", before, after)
	}
	var raw string
	if err := db.Write().QueryRow(`SELECT value FROM app_secrets WHERE key = 'legacy_import_v1'`).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(raw, `"done_at"`) {
		t.Fatalf("marker %q lacks done_at", raw)
	}
}

func TestImportLegacyHandlesMissingColumns(t *testing.T) {
	tmp := t.TempDir()
	usagePath := filepath.Join(tmp, "usage.db")
	execLegacySQL(t, usagePath,
		`CREATE TABLE usage (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			ts TEXT NOT NULL,
			provider TEXT NOT NULL DEFAULT '',
			model TEXT NOT NULL DEFAULT '',
			endpoint TEXT NOT NULL DEFAULT '',
			user TEXT NOT NULL DEFAULT '',
			prompt_tokens INTEGER NOT NULL DEFAULT 0,
			completion_tokens INTEGER NOT NULL DEFAULT 0,
			thinking_tokens INTEGER NOT NULL DEFAULT 0,
			cached_tokens INTEGER NOT NULL DEFAULT 0,
			total_tokens INTEGER NOT NULL DEFAULT 0)`,
		`CREATE TABLE request_stats (
			ts TEXT NOT NULL,
			provider TEXT NOT NULL DEFAULT '',
			model TEXT NOT NULL DEFAULT '',
			status INTEGER NOT NULL DEFAULT 0,
			duration_ms INTEGER NOT NULL DEFAULT 0)`,
		`INSERT INTO usage (ts,user,total_tokens) VALUES ('2026-01-02T00:00:00Z','key:acme',9)`,
		`INSERT INTO request_stats (ts,status,duration_ms) VALUES ('2026-01-02T00:00:00Z',200,12)`,
	)
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, ""); err != nil {
		t.Fatal(err)
	}
	var cost float64
	if err := db.Write().QueryRow(`SELECT cost_usd FROM usage`).Scan(&cost); err != nil {
		t.Fatal(err)
	}
	if cost != 0 {
		t.Fatalf("cost = %v", cost)
	}
	var endpoint, user string
	var reqBytes int64
	if err := db.Write().QueryRow(`SELECT endpoint, user, request_bytes FROM requests`).Scan(&endpoint, &user, &reqBytes); err != nil {
		t.Fatal(err)
	}
	if endpoint != "" || user != "" || reqBytes != 0 {
		t.Fatalf("defaults = %q/%q/%d", endpoint, user, reqBytes)
	}
}

func TestImportLegacyMissingTableIsZeroRows(t *testing.T) {
	tmp := t.TempDir()
	usagePath := filepath.Join(tmp, "usage.db")
	execLegacySQL(t, usagePath, usageSchema, `INSERT INTO usage (ts) VALUES ('2026-01-02T00:00:00Z')`)
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, ""); err != nil {
		t.Fatal(err)
	}
	if n := tableCount(t, db, "usage"); n != 1 {
		t.Fatalf("usage rows = %d", n)
	}
	st := importMarker(t, db)
	if st.Requests == nil || st.Requests.Status != "done" || st.Requests.Rows != 0 {
		t.Fatalf("requests = %+v", st.Requests)
	}
}

func TestImportLegacyConcurrent(t *testing.T) {
	tmp := t.TempDir()
	usagePath, keysPath := filepath.Join(tmp, "usage.db"), filepath.Join(tmp, "keys.db")
	seedLegacyKeys(t, keysPath, `INSERT INTO api_keys (id,name,key_hash,prefix,created_at) VALUES (1,'acme','h','sk-svr-a','2026-01-01T00:00:00Z')`)
	seedLegacyUsage(t, usagePath,
		`INSERT INTO usage (ts,user,cost_usd) VALUES ('2026-01-02T00:00:00Z','key:acme',0.5)`,
		`INSERT INTO request_stats (ts,id,user) VALUES ('2026-01-02T00:00:00Z','r1','key:acme')`,
	)
	path := filepath.Join(tmp, "seavx.db")
	first, err := OpenSeavxDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Close()
	second, err := OpenSeavxDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()

	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for _, d := range []*DB{first, second} {
		wg.Add(1)
		go func(d *DB) {
			defer wg.Done()
			errs <- ImportLegacy(d, usagePath, keysPath)
		}(d)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, table := range []string{"api_keys", "usage", "requests"} {
		if n := tableCount(t, first, table); n != 1 {
			t.Fatalf("%s rows = %d", table, n)
		}
	}
}

func TestImportLegacyCopiesUncheckpointedWAL(t *testing.T) {
	tmp := t.TempDir()
	usagePath := filepath.Join(tmp, "usage.db")
	legacy, err := sql.Open("sqlite", usagePath+"?_pragma=journal_mode(WAL)&_pragma=wal_autocheckpoint(0)&_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	defer legacy.Close()
	legacy.SetMaxOpenConns(1)
	for _, stmt := range []string{
		usageSchema,
		requestStatsSchema,
		`INSERT INTO usage (ts,user,cost_usd) VALUES ('2026-01-02T00:00:00Z','key:acme',0.5)`,
	} {
		if _, err := legacy.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, ""); err != nil {
		t.Fatal(err)
	}
	if n := tableCount(t, db, "usage"); n != 1 {
		t.Fatalf("usage rows = %d", n)
	}
}

func TestImportLegacyCorruptAndAbsentSources(t *testing.T) {
	tmp := t.TempDir()
	usagePath := filepath.Join(tmp, "usage.db")
	if err := os.WriteFile(usagePath, []byte("not a sqlite database"), 0o600); err != nil {
		t.Fatal(err)
	}
	keysPath := filepath.Join(tmp, "keys.db") // never created
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, keysPath); err != nil {
		t.Fatalf("ImportLegacy = %v, want nil", err)
	}
	st := importMarker(t, db)
	if st.Keys == nil || st.Keys.Status != "absent" {
		t.Fatalf("keys = %+v", st.Keys)
	}
	if st.Usage == nil || st.Usage.Status != "failed" || st.Usage.Error == "" {
		t.Fatalf("usage = %+v", st.Usage)
	}
	if st.DoneAt != "" {
		t.Fatalf("done_at = %q", st.DoneAt)
	}
}

func TestImportLegacySkipsDuplicateRequestIDs(t *testing.T) {
	tmp := t.TempDir()
	usagePath := filepath.Join(tmp, "usage.db")
	seedLegacyUsage(t, usagePath,
		`INSERT INTO request_stats (ts,id) VALUES ('2026-01-02T00:00:00Z','dup')`,
		`INSERT INTO request_stats (ts,id) VALUES ('2026-01-03T00:00:00Z','dup')`,
	)
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, ""); err != nil {
		t.Fatal(err)
	}
	if n := tableCount(t, db, "requests"); n != 1 {
		t.Fatalf("requests rows = %d", n)
	}
	st := importMarker(t, db)
	if st.Requests == nil || st.Requests.Rows != 1 || st.Requests.Skipped != 1 {
		t.Fatalf("requests = %+v", st.Requests)
	}
}

func TestImportLegacyDropsRequestLogs(t *testing.T) {
	tmp := t.TempDir()
	usagePath := filepath.Join(tmp, "usage.db")
	seedLegacyUsage(t, usagePath,
		`INSERT INTO request_logs (id,ts,request) VALUES ('r1','2026-01-02T00:00:00Z','SECRET-BODY')`,
	)
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, ""); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := db.Write().QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='request_logs'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatal("request_logs table imported")
	}
	for _, p := range []string{db.Path(), db.Path() + "-wal"} {
		data, err := os.ReadFile(p)
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			t.Fatal(err)
		}
		if bytes.Contains(data, []byte("SECRET-BODY")) {
			t.Fatalf("request body leaked into %s", p)
		}
	}
}

func TestImportLegacySpendStillEnforced(t *testing.T) {
	tmp := t.TempDir()
	usagePath, keysPath := filepath.Join(tmp, "usage.db"), filepath.Join(tmp, "keys.db")
	seedLegacyKeys(t, keysPath, `INSERT INTO api_keys (id,name,key_hash,prefix,created_at) VALUES (7,'acme','h','sk-svr-a','2026-01-01T00:00:00Z')`)
	seedLegacyUsage(t, usagePath,
		`INSERT INTO usage (ts,user,total_tokens,cost_usd) VALUES ('2026-01-02T00:00:00Z','key:acme',2,0.5)`,
	)
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, usagePath, keysPath); err != nil {
		t.Fatal(err)
	}
	store := OpenUnifiedUsageStore(db)
	defer store.Close()
	cost, tokens, err := store.SpendSince(context.Background(), "key:acme", time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if cost != 0.5 || tokens != 2 {
		t.Fatalf("spend = %v/%d", cost, tokens)
	}
}

func TestImportLegacyKeysOnlyLeavesPending(t *testing.T) {
	tmp := t.TempDir()
	usagePath, keysPath := filepath.Join(tmp, "usage.db"), filepath.Join(tmp, "keys.db")
	seedLegacyKeys(t, keysPath, `INSERT INTO api_keys (id,name,key_hash,prefix,created_at) VALUES (1,'acme','h','sk-svr-a','2026-01-01T00:00:00Z')`)
	seedLegacyUsage(t, usagePath,
		`INSERT INTO usage (ts,user) VALUES ('2026-01-02T00:00:00Z','key:acme')`,
	)
	db := openSeavxForImport(t, tmp)
	if err := ImportLegacy(db, "", keysPath); err != nil {
		t.Fatal(err)
	}
	if n := tableCount(t, db, "api_keys"); n != 1 {
		t.Fatalf("api_keys rows = %d", n)
	}
	if n := tableCount(t, db, "usage"); n != 0 {
		t.Fatalf("usage rows = %d", n)
	}
	if st := importMarker(t, db); st.DoneAt != "" {
		t.Fatalf("done_at = %q after keys-only import", st.DoneAt)
	}
	if err := ImportLegacy(db, usagePath, keysPath); err != nil {
		t.Fatal(err)
	}
	if n := tableCount(t, db, "usage"); n != 1 {
		t.Fatalf("usage rows = %d after second import", n)
	}
	if st := importMarker(t, db); st.DoneAt == "" {
		t.Fatal("done_at not set after full import")
	}
}
