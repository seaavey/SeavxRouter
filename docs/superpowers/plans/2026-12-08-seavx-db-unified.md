# Unified `seavx.db` (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Phase 1 of the unified database design: one `seavx.db` for tenant keys, usage, and request metadata, with a one-time import from the legacy `usage.db`/`keys.db`, while `-db off` keeps today's behaviour exactly.

**Architecture:** `OpenSeavxDB` owns a single-connection write handle and a pooled read handle on the same SQLite file. `UsageStore` and `KeyStore` gain constructors that use those handles and branch their SQL on a `unified` flag; legacy constructors and the `request_logs`/`request_stats` path stay untouched. `ImportLegacy` copies each legacy file to a temp dir and imports it inside `BEGIN IMMEDIATE` transactions guarded by an `app_secrets` marker. The panel keeps today's master-key auth; admin auth and provider controls are later specs.

**Tech Stack:** Go 1.27, `modernc.org/sqlite` (already in `go.mod`), React + TanStack Query panel.

**Spec:** `docs/specs/2026-12-08-seavx-db-unified-design.md` (index: `docs/specs/2026-12-08-seavx-db-admin-auth-design.md`)

**Phase 1 scope:** unified storage, request metadata, legacy import, status/dashboard/panel changes. The `admin_users`, `admin_sessions`, `login_attempts`, and `providers` tables and the auth/provider routes ship in the later specs and are not created here.

## Global Constraints

- No new Go dependencies. `crypto/*` stdlib and `modernc.org/sqlite` only.
- Unified mode never stores request or response bodies; `requests` has no body columns.
- Legacy mode (`-db off`) keeps today's behaviour: `request_logs` + `request_stats`, 1000-row body retention, `usage_db_path`/`keys_db_path`/`log_retention` in `/v1/admin/status`.
- Timestamps use `usageTimestampLayout` (`2006-01-02T15:04:05Z`, UTC) so TEXT comparison stays valid.
- Write handle: `MaxOpenConns(1)`, `_txlock=immediate`, WAL, `synchronous(NORMAL)`, `busy_timeout(5000)`. Read handle: `MaxOpenConns(4)`, same busy timeout.
- `foreign_keys` is enabled per connection through the DSN, never with a one-off `PRAGMA` on a pooled handle.
- One serving process only. The TUI is a separate read-only process.
- Repository conventions: code, comments, docs, tests, and commit messages in English; chat with the user in Bahasa Indonesia.
- Web files follow `.agents/rules/web-naming.md`: `PascalCase.tsx` outside `components/ui/`, hooks as `useX.ts`, single-export files use `export default function`.
- Do not modify the user's uncommitted work in `internal/httpapi/hidden.go`, `internal/httpapi/hidden_test.go`, or `internal/multi/*`.
- Stage only the files named by each task; never `git add -A`.
- Run `gofmt -w` on every touched Go file. `go test ./...` must pass before each commit.

## Review Focus

These are the failure modes the spec implies but no single task's happy path exercises. Each has a test in the task that owns the code.

1. A legacy database that predates `cost_usd` or the later `request_stats` metadata columns must import without SQL errors (Task 6).
2. A legacy WAL that was never checkpointed, or a copy of it, must still import (Task 6).
3. Two processes importing at the same moment must produce one import, not duplicates (Task 6).
4. A counting `ResponseWriter` that drops `http.Flusher` breaks `/v1/logging/stream` with `500 streaming_unsupported` (Task 4).
5. PII redaction must clear fields without deleting rows, including rows straddling the 30-day boundary (Task 7).
6. A handler that reads only part of a request body (client abort, early validation) must still record the bytes actually read and a log row (Task 4).

---

### Task 1: `seavx.db` opener and Phase 1 schema

**Files:**
- Create: `internal/httpapi/db.go`
- Create: `internal/httpapi/db_test.go`
- Modify: `internal/httpapi/keys.go` (extract `ensureKeySchema`; no behaviour change)

**Interfaces:**
- Produces:
  - `func DefaultDBPath() string`
  - `type DB struct { /* write, read *sql.DB */ }`
  - `func OpenSeavxDB(path string) (*DB, error)`
  - `func (d *DB) Write() *sql.DB`
  - `func (d *DB) Read() *sql.DB`
  - `func (d *DB) Path() string`
  - `func (d *DB) Close() error`
  - `func DBSize(path string) int64`
  - `func ensureSeavxSchema(db *sql.DB) error` (unexported)
  - `func ensureKeySchema(db *sql.DB) error` (unexported, in `keys.go`)

- [ ] **Step 1: Write the failing test**

`db_test.go`:

```go
func TestOpenSeavxDBCreatesSchemaAndHandles(t *testing.T) {
    dir := t.TempDir()
    path := filepath.Join(dir, "seavx.db")
    db, err := OpenSeavxDB(path)
    if err != nil { t.Fatal(err) }
    defer db.Close()

    want := []string{"api_keys", "usage", "requests", "compression", "admin_audit", "app_secrets"}
    for _, table := range want {
        var n int
        if err := db.Write().QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&n); err != nil { t.Fatal(err) }
        if n != 1 { t.Fatalf("table %s missing", table) }
    }
    var mode string
    if err := db.Write().QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil { t.Fatal(err) }
    if mode != "wal" { t.Fatalf("journal_mode = %q", mode) }
    for name, handle := range map[string]*sql.DB{"write": db.Write(), "read": db.Read()} {
        var fk int
        if err := handle.QueryRow("PRAGMA foreign_keys").Scan(&fk); err != nil { t.Fatal(err) }
        if fk != 1 { t.Fatalf("%s foreign_keys = %d", name, fk) }
    }
}

func TestOpenSeavxDBFilePermissions(t *testing.T) {
    if runtime.GOOS == "windows" { t.Skip("unix permissions") }
    path := filepath.Join(t.TempDir(), "seavx.db")
    db, err := OpenSeavxDB(path)
    if err != nil { t.Fatal(err) }
    defer db.Close()
    info, err := os.Stat(path)
    if err != nil { t.Fatal(err) }
    if got := info.Mode().Perm(); got != 0o600 { t.Fatalf("mode = %o", got) }
}

func TestOpenSeavxDBEnforcesForeignKey(t *testing.T) {
    db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
    if err != nil { t.Fatal(err) }
    defer db.Close()
    _, err = db.Write().Exec(`INSERT INTO requests (id, ts, api_key_id) VALUES ('r1', '2026-12-08T00:00:00Z', 999)`)
    if err == nil { t.Fatal("expected foreign-key violation") }
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/httpapi -run 'TestOpenSeavxDB' -v`
Expected: FAIL with `undefined: OpenSeavxDB`.

- [ ] **Step 3: Implement**

In `db.go`:
- `DefaultDBPath()` returns `~/.seavx/seavx.db` (fallback `.seavx/seavx.db`), mirroring `DefaultUsageDBPath`.
- DSNs:
  - write: `path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(1)&_pragma=wal_autocheckpoint(256)&_pragma=journal_size_limit(1048576)&_txlock=immediate"`
  - read: `path + "?_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)"` — no `journal_mode`; WAL is a persistent property set by the write handle, and a second `journal_mode(WAL)` pragma can race the first open.
- Create the directory `0700`; open the **write** handle first, run `ensureSeavxSchema` on it (this forces the lazy `sql.Open` and establishes WAL), then chmod `path`, `path+"-wal"`, and `path+"-shm"` to `0600` (best effort, log on failure), and only then open the read handle.
- `sql.Open` is lazy, so the chmod must happen after a statement has actually created the file.
- `DB.Close` closes the read handle, runs `PRAGMA wal_checkpoint(TRUNCATE)` on the write handle, closes it, and returns `errors.Join` of the three errors.
- `DBSize` sums `path` and `path+"-wal"` sizes.
- Schema in `ensureSeavxSchema`, in this order: `api_keys` (via `ensureKeySchema`), `usage`, `requests`, `compression`, `admin_audit`, `app_secrets`, then indexes.
- Declare a separate `seavxUsageSchema` constant in `db.go`; do **not** add `api_key_id`/`request_id` to the legacy `usageSchema`, so `-db off` files keep their exact schema. Reuse `compressionSchema` and `auditSchema` for those two tables.
- `usage` columns exactly: `id INTEGER PRIMARY KEY AUTOINCREMENT, ts, provider, model, endpoint, user, prompt_tokens, completion_tokens, thinking_tokens, cached_tokens, total_tokens, cost_usd, api_key_id INTEGER REFERENCES api_keys(id) ON DELETE SET NULL, request_id TEXT`.
- `requests` columns exactly as the spec: `id TEXT PRIMARY KEY, ts, endpoint, provider, model, account, user, api_key_id INTEGER REFERENCES api_keys(id) ON DELETE SET NULL, status, duration_ms, stream, prompt_tokens, cached_tokens, completion_tokens, thinking_tokens, total_tokens, cost_usd, request_bytes, response_bytes, ip, user_agent`.
- Indexes: `usage(ts)`, `usage(user, ts)`, `usage(request_id)`, `requests(ts)`, `requests(user, ts)`, `requests(provider, ts)`, `requests(duration_ms)`, `requests(api_key_id, ts)`, `compression(ts)`, `admin_audit(id)` is the PK.
- `app_secrets(key TEXT PRIMARY KEY, value TEXT NOT NULL, created_at TEXT NOT NULL)`.
- Extract the body of `OpenKeyStore`'s `apiKeysSchema` + `ensureKeyLimitColumn` calls into `ensureKeySchema(db *sql.DB) error` in `keys.go`; `OpenKeyStore` calls it and keeps its exact error messages.

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/httpapi -run 'TestOpenSeavxDB' -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
gofmt -w internal/httpapi/db.go internal/httpapi/db_test.go internal/httpapi/keys.go
git add internal/httpapi/db.go internal/httpapi/db_test.go internal/httpapi/keys.go
git commit -m "feat(db): add seavx.db opener and unified schema"
```

---

### Task 2: Shared-DB `KeyStore`

**Files:**
- Modify: `internal/httpapi/keys.go`
- Test: `internal/httpapi/keys_test.go`

**Interfaces:**
- Consumes: `OpenSeavxDB` (Task 1).
- Produces: `func NewKeyStore(write, read *sql.DB) *KeyStore`; `KeyStore.Close` becomes a no-op unless the store opened the handles itself. `List`/`Get`/`Lookup` use `read`; `Create`/`SetLimits`/`Revoke` use `write`.

- [ ] **Step 1: Write the failing test**

```go
func TestNewKeyStoreUsesSharedDBAndDoesNotCloseIt(t *testing.T) {
    db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
    if err != nil { t.Fatal(err) }
    defer db.Close()
    ks := NewKeyStore(db.Write(), db.Read())
    created, plaintext, err := ks.Create("acme", 5, 100)
    if err != nil { t.Fatal(err) }
    if created.ID == 0 || plaintext == "" { t.Fatalf("created = %+v", created) }
    got, err := ks.Lookup(plaintext)
    if err != nil || got == nil || got.Name != "acme" { t.Fatalf("Lookup = %+v, %v", got, err) }
    if err := ks.Close(); err != nil { t.Fatal(err) }
    if err := db.Write().Ping(); err != nil { t.Fatalf("shared db closed: %v", err) }
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/httpapi -run TestNewKeyStore -v`
Expected: FAIL with `undefined: NewKeyStore`.

- [ ] **Step 3: Implement**

Add `read *sql.DB` and `ownsDB bool` to `KeyStore`. Legacy `OpenKeyStore` sets `read = db`, `ownsDB = true`, and keeps checkpoint-on-close; `NewKeyStore(write, read)` sets `ownsDB = false` and `Close` returns nil. No schema work in `NewKeyStore` (`OpenSeavxDB` already ran `ensureKeySchema`).

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/httpapi -run TestNewKeyStore -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
gofmt -w internal/httpapi/keys.go internal/httpapi/keys_test.go
git add internal/httpapi/keys.go internal/httpapi/keys_test.go
git commit -m "feat(db): let KeyStore share the unified handle"
```

---

### Task 3: Unified usage and request writes

**Files:**
- Modify: `internal/httpapi/usage.go`
- Modify: `internal/httpapi/logging.go`
- Modify: `internal/httpapi/audit.go` (`QueryAudit` reads via `s.read`)
- Modify: `internal/dashboard/sse.go` (move byte fields into `RequestLog`)
- Modify: `internal/dashboard/dashboard_test.go` (same literal fix)
- Test: `internal/httpapi/usage_test.go`, `internal/httpapi/logging_test.go`

**Interfaces:**
- Consumes: `DB` (Task 1), `NewKeyStore` (Task 2).
- Produces:
  - `func OpenUnifiedUsageStore(db *DB) *UsageStore`
  - `func (s *UsageStore) Unified() bool`
  - `UsageEntry` gains `RequestID string`, `APIKeyID int64`.
  - `RequestLog` gains `APIKeyID int64`, `CostUSD float64`, `RequestBytes int64`, `ResponseBytes int64`, `IP string`, `UserAgent string`.
  - `LogSummary` loses its own byte fields (they move to the embedded `RequestLog`).

- [ ] **Step 1: Write the failing test**

```go
func TestUnifiedStoreWritesRequestsAndUsage(t *testing.T) {
    db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
    if err != nil { t.Fatal(err) }
    defer db.Close()
    ks := NewKeyStore(db.Write(), db.Read())
    key, _, err := ks.Create("acme", 0, 0)
    if err != nil { t.Fatal(err) }
    store := OpenUnifiedUsageStore(db)
    defer store.Close()

    if err := store.Record(UsageEntry{TS: "2026-12-08T00:00:00Z", User: "key:acme", TotalTokens: 7, RequestID: "r1", APIKeyID: key.ID}); err != nil { t.Fatal(err) }
    if err := store.RecordLog(RequestLog{ID: "r1", TS: "2026-12-08T00:00:00Z", User: "key:acme", APIKeyID: key.ID, Status: 200, RequestBytes: 12, ResponseBytes: 34, IP: "127.0.0.1", UserAgent: "test"}); err != nil { t.Fatal(err) }
    if err := store.Flush(); err != nil { t.Fatal(err) }

    var requestID, ip string
    var apiKeyID int64
    if err := db.Write().QueryRow(`SELECT request_id, api_key_id FROM usage WHERE user='key:acme'`).Scan(&requestID, &apiKeyID); err != nil { t.Fatal(err) }
    if requestID != "r1" || apiKeyID != key.ID { t.Fatalf("usage link = %q/%d", requestID, apiKeyID) }
    var reqBytes, resBytes int64
    if err := db.Write().QueryRow(`SELECT request_bytes, response_bytes, ip FROM requests WHERE id='r1'`).Scan(&reqBytes, &resBytes, &ip); err != nil { t.Fatal(err) }
    if reqBytes != 12 || resBytes != 34 || ip != "127.0.0.1" { t.Fatalf("request row = %d/%d/%q", reqBytes, resBytes, ip) }
    var legacy int
    if err := db.Write().QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE name IN ('request_logs','request_stats')`).Scan(&legacy); err != nil { t.Fatal(err) }
    if legacy != 0 { t.Fatal("legacy tables created in unified mode") }
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/httpapi -run TestUnifiedStoreWrites -v`
Expected: FAIL with `undefined: OpenUnifiedUsageStore`.

- [ ] **Step 3: Implement**

- `UsageStore` fields: `read *sql.DB`, `unified bool`, `owned bool`, `readOnly bool`. Legacy `OpenUsageStore` sets `read = db`, `owned = true`. Every read method (`Query`, `SpendSince`, `QueryCompressionTotals`, `QueryLog*`, `HasStatsEntry`, `QueryAudit`) uses `s.read`; every write uses `s.db`.
- `OpenUnifiedUsageStore(db)` sets `db: db.Write()`, `read: db.Read()`, `unified: true`, starts `writer()`. Do not start a writer for a read-only store.
- `insertUsage` becomes a method on `*UsageStore`; unified SQL adds `cost_usd, api_key_id, request_id`, passing `NULL` for a zero `APIKeyID` and empty `RequestID`. Legacy SQL is unchanged.
- `insertRequestLog` becomes `s.insertLog`: legacy calls the existing two-insert function; unified calls `insertRequest`.
- `insertRequest` writes all `requests` columns; `api_key_id` is `NULL` when zero.
- `commitBatch` and `writeOne` call `s.insertUsage(tx, ...)` / `s.insertLog(tx, ...)`; the `pruneRequestLogsSQL` call runs only when `!s.unified` (unified mode never prunes).
- `LogSummary` keeps only `HasBody bool` and embeds `RequestLog`; update legacy `QueryLogSummaries` scanning to `&e.RequestBytes`/`&e.ResponseBytes`.
- Promoted fields cannot be set in a `LogSummary` composite literal, so move `RequestBytes`/`ResponseBytes` inside the embedded `RequestLog` in `dashboard/sse.go` and `dashboard_test.go`, and in `handleLogStream` set `e.RequestBytes = int64(len(e.Request))` / `e.ResponseBytes = int64(len(e.Response))` before building `LogSummary{RequestLog: e}` (Task 5 keeps this fallback for legacy mode only, so `-db off` SSE numbers stay exactly as today, and lets unified mode use the counted fields from Task 4).
- `logEntry` post-processing in `logged` computes `entry.CostUSD = s.pricing.Load().Cost(entry.Model, entry.Usage)` when the model is known (used only by unified insert).
- `Close` must tolerate `s.ops == nil` (read-only store): when it is nil, skip `close(s.ops)` **and** `<-s.done` (a nil `done` channel would block forever). When `owned`, checkpoint only if `!readOnly`, then close `s.db`. A unified store has `owned == false` and leaves both handles to `DB.Close`; the read-only store created in Task 10 has `owned == true`, `readOnly == true`, and `closed == true` at construction.
- Add a comment on the writer: `Flush`/`SpendSince` must never be called from inside a transaction on the same handle — the single write connection would wait on itself. All new code follows that rule.

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/httpapi -run 'TestUnifiedStoreWrites|TestUsage|TestLog' -v`
Expected: PASS, including all existing legacy tests.

- [ ] **Step 5: Commit**

```bash
gofmt -w internal/httpapi/usage.go internal/httpapi/logging.go internal/httpapi/audit.go internal/httpapi/usage_test.go internal/httpapi/logging_test.go internal/dashboard/sse.go internal/dashboard/dashboard_test.go
git add internal/httpapi/usage.go internal/httpapi/logging.go internal/httpapi/audit.go internal/httpapi/usage_test.go internal/httpapi/logging_test.go internal/dashboard/sse.go internal/dashboard/dashboard_test.go
git commit -m "feat(db): write usage and requests to seavx.db"
```

---

### Task 4: Byte counting, `X-Request-Id`, and usage linkage

**Files:**
- Modify: `internal/httpapi/logging.go`
- Modify: `internal/httpapi/server.go`
- Modify: `internal/completions/server.go`
- Test: `internal/httpapi/logging_test.go`, `internal/completions/openai_test.go` (stub signature only)

**Interfaces:**
- Consumes: Task 3 fields.
- Produces:
  - `completions.UsageRecorder.RecordUsage(ctx context.Context, endpoint, model, provider, user string, usage backend.Usage, status int)`
  - `func (s *Server) RecordUsage(ctx context.Context, ...)`
  - `func remoteIP(r *http.Request) string`
  - `func truncateRunes(s string, max int) string`

- [ ] **Step 1: Write the failing tests**

First add the shared helper to `logging_test.go` (used by Tasks 4 and 5):

```go
// newUnifiedServer returns a Server over its own seavx.db.
func newUnifiedServer(t *testing.T) (*Server, *KeyStore, *UsageStore) {
    t.Helper()
    db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
    if err != nil { t.Fatal(err) }
    t.Cleanup(func() { db.Close() })
    ks := NewKeyStore(db.Write(), db.Read())
    usage := OpenUnifiedUsageStore(db)
    t.Cleanup(func() { usage.Close() })
    return NewServer(&chatStub{}, "master", usage, WithKeys(ks)), ks, usage
}
```

Then the tests:

```go
func TestLoggedCountsBytesAndSetsRequestID(t *testing.T) {
    s, _, usage := newUnifiedServer(t)
    var seen string
    h := s.logged("chat", func(w http.ResponseWriter, r *http.Request) {
        seen = w.Header().Get("X-Request-Id")
        body, _ := io.ReadAll(r.Body)
        _ = body
        io.WriteString(w, "hello")
    })
    req := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader("abcdef"))
    rec := httptest.NewRecorder()
    h(rec, req)
    if seen == "" || rec.Header().Get("X-Request-Id") != seen { t.Fatalf("request id = %q / %q", seen, rec.Header().Get("X-Request-Id")) }
    if err := usage.Flush(); err != nil { t.Fatal(err) }
    var reqBytes, resBytes int64
    if err := s.usage.db.QueryRow(`SELECT request_bytes, response_bytes FROM requests WHERE id=?`, seen).Scan(&reqBytes, &resBytes); err != nil { t.Fatal(err) }
    if reqBytes != 6 || resBytes != 5 { t.Fatalf("bytes = %d/%d", reqBytes, resBytes) }
}

func TestCountingWriterKeepsFlusher(t *testing.T) {
    s, _, _ := newUnifiedServer(t)
    h := s.logged("chat", func(w http.ResponseWriter, r *http.Request) {
        f, ok := w.(http.Flusher)
        if !ok { t.Error("counting writer dropped http.Flusher"); return }
        w.Header().Set("Content-Type", "text/event-stream")
        w.WriteHeader(200)
        f.Flush()
    })
    rec := httptest.NewRecorder()
    h(rec, httptest.NewRequest("POST", "/v1/chat/completions", nil))
    if rec.Code != 200 { t.Fatalf("status = %d", rec.Code) }
}
```

Plus assertions in `TestUsageLinksRequestID`: build a context with a `logEntry{RequestLog: RequestLog{ID: "r9"}}`, call `s.RecordUsage(ctx, ...)`, flush, and assert `usage.request_id = 'r9'`. Plus `TestClientRequestIDIgnored`: send `X-Request-Id: client`, assert the response header is a server UUID and the DB row uses it. Plus `TestRequestBytesPartialRead`: handler reads 4 of 10 bytes; `request_bytes = 4`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/httpapi -run 'TestLoggedCounts|TestCountingWriter|TestUsageLinks|TestClientRequestID|TestRequestBytesPartial' -v`
Expected: FAIL (no byte counts / request id / ctx parameter).

- [ ] **Step 3: Implement**

- `countingReadCloser` wraps `r.Body` in `logged`, counts `Read` bytes, delegates `Close`.
- `logResponseWriter`: add `written int64`; `Write` adds `n`; add `Unwrap() http.ResponseWriter`; keep `Flush` exactly as today.
- `logged`: create `entry.ID`; set `entry.APIKeyID` from `tenantKeyFromContext`; `entry.IP = remoteIP(r)`; `entry.UserAgent = truncateRunes(r.UserAgent(), 256)`; wrap `r.Body`; set `X-Request-Id` before `next`; after `next` assign `entry.RequestBytes`/`entry.ResponseBytes`; buffer bodies when `s.usage == nil || !s.usage.Unified()` (preserves today's SSE payload when usage is disabled; unified never buffers). When unified, clear `entry.Request`/`entry.Response` before `RecordLog`/`publishLog`, because `SetResult`/`SetError` in `completions` still populate them and they must not reach the SSE subscribers.
- `remoteIP` uses `net.SplitHostPort(r.RemoteAddr)` and falls back to the trimmed value; it does **not** trust `X-Forwarded-For` (that flag ships with admin auth).
- `server.go`: add `net`, `io`, `unicode/utf8` imports as needed; change `RecordUsage` signature and read `logFromContext(ctx)` + `tenantKeyFromContext(ctx)`.
- `completions/server.go`: interface and call site pass `r.Context()`. Update the test stub signature only.

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/httpapi ./internal/completions -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
gofmt -w internal/httpapi/logging.go internal/httpapi/server.go internal/completions/server.go internal/httpapi/logging_test.go internal/completions/openai_test.go
git add internal/httpapi/logging.go internal/httpapi/server.go internal/completions/server.go internal/httpapi/logging_test.go internal/completions/openai_test.go
git commit -m "feat(logging): record request ids, bytes, and usage links"
```

---

### Task 5: Read paths over `requests`

**Files:**
- Modify: `internal/httpapi/logging.go`
- Modify: `web/src/lib/apiTypes.ts`
- Test: `internal/httpapi/logging_test.go`

**Interfaces:**
- Consumes: Task 3/4.
- Produces: `func (s *UsageStore) statsTable() string`, `func (s *UsageStore) logsTable() string` (unexported).

- [ ] **Step 1: Write the failing test**

```go
func TestUnifiedLogHistoryAndDetail(t *testing.T) {
    s, _, usage := newUnifiedServer(t)
    for _, e := range []RequestLog{
        {ID: "a", TS: "2026-12-08T10:00:00Z", Provider: "p", Model: "m", Status: 200, DurationMS: 10, RequestBytes: 11, ResponseBytes: 22, TotalTokens: 3},
        {ID: "b", TS: "2026-12-08T10:01:00Z", Provider: "p", Model: "m", Status: 500, DurationMS: 30, TotalTokens: 4},
    } {
        if err := usage.RecordLog(e); err != nil { t.Fatal(err) }
    }
    if err := usage.Flush(); err != nil { t.Fatal(err) }

    summaries, err := usage.QueryLogSummaries(10, 0)
    if err != nil { t.Fatal(err) }
    if len(summaries) != 2 || summaries[1].RequestBytes != 11 || summaries[1].HasBody { t.Fatalf("summaries = %+v", summaries) }

    detail, err := usage.QueryLog("a")
    if err != nil || detail == nil { t.Fatalf("detail = %+v, %v", detail, err) }
    if detail.Request != "" || detail.Response != "" { t.Fatalf("bodies stored: %+v", detail) }

    stats, err := usage.QueryLogStats(LogStatsFilter{})
    if err != nil || stats.Requests != 2 || stats.ServerErrors != 1 { t.Fatalf("stats = %+v, %v", stats, err) }

    hist, total, _, err := usage.QueryLogHistory(LogHistoryFilter{}, "", 10, 0)
    if err != nil || total != 2 || len(hist) != 2 { t.Fatalf("history = %d/%d, %v", total, len(hist), err) }

    buckets, err := usage.QueryLogBuckets(LogHistoryFilter{})
    if err != nil || len(buckets) == 0 { t.Fatalf("buckets = %+v, %v", buckets, err) }
}
```

Plus a handler test asserting `/v1/logging?include=all` returns no `"request"`/`"response"` keys and `/v1/logging/a` returns 200 with empty bodies in unified mode.

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/httpapi -run TestUnifiedLogHistoryAndDetail -v`
Expected: FAIL (queries still read `request_stats`).

- [ ] **Step 3: Implement**

- Add the two table-name helpers. Replace the hardcoded `request_stats`/`request_logs` table names in `QueryLogStats`, `QueryLogHistory`, `QueryLogBuckets`, `HasStatsEntry`.
- `logHistoryColumns` contains an `EXISTS(... request_logs ...)` expression for `has_body`; in unified mode select `0` for that column instead (bodies are never stored), and scan it exactly as today.
- `QueryLogSummaries` unified SQL selects `request_bytes, response_bytes` from `requests`, `ORDER BY ts DESC, id DESC`, sets `HasBody = false`.
- `QueryLog` unified SQL selects `'' AS request, '' AS response` plus the metadata columns; scan into the same struct. Legacy `QueryLog` fills `e.RequestBytes = int64(len(e.Request))` and `e.ResponseBytes = int64(len(e.Response))` after scanning, so the detail metadata is accurate in both modes.
- `QueryLogs` unified returns the same rows as summaries (no bodies) for compatibility.
- `handleLogging`: in unified mode `include=all` is a no-op and always calls `QueryLogSummaries`; in legacy mode keep today's `include=all` → `QueryLogs` path so `-db off` is unchanged. `requestLogMeta` now includes `request_bytes`, `response_bytes`, `ip`, `user_agent`; `requestLogSummaryView` only adds `has_body`.
- `handleLogStream`: build `LogSummary{RequestLog: e}`. Keep the legacy fallback (`e.RequestBytes = int64(len(e.Request))`, same for response) only when `!s.usage.Unified()`; unified uses the wire counts from Task 4. `include=all` is a no-op.
- `handleLog`: unified detail always returns 200 for an existing ID; the 410 branch stays for legacy. `handleLogging`'s `limit` clamp stays `min(n, logRetention)` (1000 in both modes).
- `web/src/lib/apiTypes.ts`: add `ip?: string` and `user_agent?: string` to `LogEntry`; keep `request`/`response` optional for legacy servers.

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/httpapi -run 'TestUnifiedLog|TestLog|TestAdmin' -v`
Expected: PASS, legacy tests included.

- [ ] **Step 5: Commit**

```bash
gofmt -w internal/httpapi/logging.go internal/httpapi/logging_test.go
git add internal/httpapi/logging.go internal/httpapi/logging_test.go web/src/lib/apiTypes.ts
git commit -m "feat(logging): read request metadata from seavx.db"
```

---

### Task 6: One-time legacy import

**Files:**
- Modify: `internal/httpapi/db.go`
- Test: `internal/httpapi/db_test.go`

**Interfaces:**
- Consumes: `DB`, unified schema (Task 1).
- Produces: `func ImportLegacy(d *DB, usagePath, keysPath string) error`; unexported `importStatus` JSON document stored under `app_secrets.legacy_import_v1`.

- [ ] **Step 1: Write the failing tests**

Shared helpers in `db_test.go` (they reuse the legacy schema constants so the seed matches a real old file):

```go
func seedLegacyKeys(t *testing.T, path string, stmts ...string) {
    t.Helper()
    db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)")
    if err != nil { t.Fatal(err) }
    defer db.Close()
    for _, stmt := range append([]string{apiKeysSchema}, stmts...) {
        if _, err := db.Exec(stmt); err != nil { t.Fatal(err) }
    }
}

func seedLegacyUsage(t *testing.T, path string, stmts ...string) {
    t.Helper()
    db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)")
    if err != nil { t.Fatal(err) }
    defer db.Close()
    for _, stmt := range append([]string{usageSchema, requestLogSchema, requestStatsSchema}, stmts...) {
        if _, err := db.Exec(stmt); err != nil { t.Fatal(err) }
    }
}
```

Then:

```go
func TestImportLegacyPreservesKeysAndDerivesAttribution(t *testing.T) {
    tmp := t.TempDir()
    usagePath, keysPath := filepath.Join(tmp, "usage.db"), filepath.Join(tmp, "keys.db")
    seedLegacyKeys(t, keysPath, `INSERT INTO api_keys (id,name,key_hash,prefix,created_at,budget_usd,limit_token) VALUES (7,'acme','h','sk-svr-a','2026-01-01T00:00:00Z',5,100)`)
    seedLegacyUsage(t, usagePath,
        `INSERT INTO usage (ts,provider,model,user,prompt_tokens,total_tokens,cost_usd) VALUES ('2026-01-02T00:00:00Z','p','m','key:acme',1,2,0.5)`,
        `INSERT INTO request_stats (ts,provider,model,status,duration_ms,id,user,request_bytes,response_bytes) VALUES ('2026-01-02T00:00:00Z','p','m',200,12,'r1','key:acme',3,4)`,
    )
    db, err := OpenSeavxDB(filepath.Join(tmp, "seavx.db"))
    if err != nil { t.Fatal(err) }
    defer db.Close()
    if err := ImportLegacy(db, usagePath, keysPath); err != nil { t.Fatal(err) }

    var id int64
    var name string
    if err := db.Write().QueryRow(`SELECT id, name FROM api_keys`).Scan(&id, &name); err != nil { t.Fatal(err) }
    if id != 7 || name != "acme" { t.Fatalf("key = %d/%s", id, name) }
    var apiKeyID int64
    if err := db.Write().QueryRow(`SELECT api_key_id FROM usage`).Scan(&apiKeyID); err != nil { t.Fatal(err) }
    if apiKeyID != 7 { t.Fatalf("usage api_key_id = %d", apiKeyID) }
    var reqBytes, resBytes int64
    if err := db.Write().QueryRow(`SELECT request_bytes, response_bytes FROM requests WHERE id='r1'`).Scan(&reqBytes, &resBytes); err != nil { t.Fatal(err) }
    if reqBytes != 3 || resBytes != 4 { t.Fatalf("bytes = %d/%d", reqBytes, resBytes) }
}
```

Additional tests:
- `TestImportLegacySecondRunIsNoop` — import twice; counts stay the same and `app_secrets.legacy_import_v1` contains `"done_at"`.
- `TestImportLegacyHandlesMissingColumns` — create legacy `usage` without `cost_usd` and `request_stats` with only the original five columns; import succeeds and defaults are zero/empty.
- `TestImportLegacyMissingTableIsZeroRows` — a legacy file with no `request_stats` table imports as `rows: 0` and status `done`.
- `TestImportLegacyConcurrent` — two `OpenSeavxDB` handles on the same file, `ImportLegacy` in two goroutines; exactly one copy of each row.
- `TestImportLegacyCopiesUncheckpointedWAL` — open a legacy WAL DB with `wal_autocheckpoint=0`, insert, keep it open, import; row is present.
- `TestImportLegacyCorruptAndAbsentSources` — corrupt file logs and boots; missing files are recorded `absent`.
- `TestImportLegacySkipsDuplicateRequestIDs` — two `request_stats` rows with the same non-empty `id`; only one lands and the marker row count reports the skip.
- `TestImportLegacyDropsRequestLogs` — seed `request_logs` with a body; after import no `request_logs` table exists in `seavx.db` and the body string appears nowhere.
- `TestImportLegacySpendStillEnforced` — after importing a `usage` row with `cost_usd`, `OpenUnifiedUsageStore(db).SpendSince(ctx, "key:acme", start)` returns that cost, so tenant budgets keep enforcing.
- `TestImportLegacyKeysOnlyLeavesPending` — call `ImportLegacy(db, "", keysPath)`; keys import, `done_at` stays unset, then a second call with the usage path imports usage.

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/httpapi -run TestImportLegacy -v`
Expected: FAIL with `undefined: ImportLegacy`.

- [ ] **Step 3: Implement**

- `ImportLegacy`:
  - Load the marker first; if `done_at` is set, return nil. If the marker JSON is invalid, log and return an error-free no-op (never re-import into a possibly populated DB).
  - A source whose path is empty/`off`/`none` is **skipped without changing its marker status** (still `pending`). This lets the key CLI import only keys and leaves the server free to import usage later. If both paths are skipped, return nil without writing a marker.
  - For each source in order `keys`, `usage`, `requests`, `compression`, `audit`: skip when its status is `done` or `absent`; skip with status `absent` when the file is missing; otherwise copy `path`, `path-wal`, `path-shm` into `os.MkdirTemp("", "seavx-import-*")` (`0700`) with `io.Copy` (these files can be large), open the copy with `busy_timeout(5000)`, and close/remove it after the source commits.
  - Each source runs `BeginTx` on the write handle (`_txlock=immediate` makes it `BEGIN IMMEDIATE`), re-reads the marker inside the tx, re-checks the target table is empty (`SELECT COUNT(*)`), imports rows, updates only its status entry in the marker, and commits. If the target is already non-empty without a `done` marker, log a warning and mark the source `done` with `rows: 0` instead of duplicating.
  - `done_at` is written in the same transaction as the source that leaves **no source `pending` or `failed`** (a source counts as `pending` when it has no marker entry yet); a keys-only CLI import therefore leaves `done_at` unset and a later server boot still imports usage.
  - A source that returns an error rolls back, then records `failed` (with the error string) in a separate marker update; later sources still run and the server boots. `failed` sources are retried on the next call, as the spec requires.
- Column detection: `columns(db, table)` via `PRAGMA table_info`; build the `SELECT` expression list with `COALESCE(col, default)` only for columns that exist, otherwise a literal default. This covers old `usage.cost_usd` and old `request_stats` metadata.
- A missing source table (very old `usage.db` without `request_stats`, or a keys file without `api_keys`) counts as zero rows and is marked `done`, not `failed`.
- `importKeys`: copy every row preserving `id` (`INSERT INTO api_keys (id,name,key_hash,prefix,created_at,revoked_at,budget_usd,limit_token)`); scan `revoked_at` into `sql.NullString` so a NULL stays NULL. After the copy, backfill attribution for rows imported earlier with no keys (`UPDATE usage SET api_key_id = ? WHERE api_key_id IS NULL AND user = ?` and the same for `requests`), so a later keys retry still links usage.
- `importUsage`: build `map[name]id` from the target `api_keys` after keys import; `api_key_id = map[strings.CutPrefix(user,"key:")]` else NULL. Drop `id`; leave `request_id` NULL.
- `importRequests`: generate `backend.UUID()` when the legacy `id` is empty; skip duplicate non-empty IDs and count them; `ip`/`user_agent` empty, `cost_usd` from the legacy column when present else 0; derive `api_key_id` the same way.
- `importCompression` / `importAudit`: straight column copy; audit `id` is not preserved.
- Never read or modify `auth.jsonc`.
- `ImportLegacy` is called by `main` before opening the stores (Task 8), and by the key CLI with an empty usage path; never by `OpenSeavxDB` itself, so plain store tests do not trigger an import.

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/httpapi -run TestImportLegacy -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
gofmt -w internal/httpapi/db.go internal/httpapi/db_test.go
git add internal/httpapi/db.go internal/httpapi/db_test.go
git commit -m "feat(db): import legacy usage and keys once"
```

---

### Task 7: PII retention maintenance

**Files:**
- Modify: `internal/httpapi/usage.go`
- Test: `internal/httpapi/usage_test.go`

**Interfaces:**
- Consumes: unified store (Task 3).
- Produces: `func (s *UsageStore) redactOldRequests(now time.Time) error` (unexported); hourly ticker inside `writer()`.

- [ ] **Step 1: Write the failing test**

Define the helper once in `usage_test.go`:

```go
func newUnifiedStore(t *testing.T) (*DB, *UsageStore) {
    t.Helper()
    db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
    if err != nil { t.Fatal(err) }
    store := OpenUnifiedUsageStore(db)
    t.Cleanup(func() { store.Close(); db.Close() })
    return db, store
}
```

Then the test:

```go
func TestRedactOldRequests(t *testing.T) {
    db, store := newUnifiedStore(t)
    now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
    for id, ts := range map[string]string{
        "old":  now.AddDate(0, 0, -31).Format(usageTimestampLayout),
        "edge": now.AddDate(0, 0, -30).Add(time.Second).Format(usageTimestampLayout),
        "new":  now.Add(-time.Hour).Format(usageTimestampLayout),
    } {
        if _, err := db.Write().Exec(`INSERT INTO requests (id, ts, ip, user_agent) VALUES (?,?, '1.2.3.4','ua')`, id, ts); err != nil { t.Fatal(err) }
    }
    if err := store.redactOldRequests(now); err != nil { t.Fatal(err) }
    for id, want := range map[string]string{"old": "", "edge": "1.2.3.4", "new": "1.2.3.4"} {
        var ip string
        if err := db.Write().QueryRow(`SELECT ip FROM requests WHERE id=?`, id).Scan(&ip); err != nil { t.Fatal(err) }
        if ip != want { t.Fatalf("%s ip = %q, want %q", id, ip, want) }
    }
    var n int
    if err := db.Write().QueryRow(`SELECT COUNT(*) FROM requests`).Scan(&n); err != nil || n != 3 { t.Fatalf("rows = %d, %v", n, err) }
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/httpapi -run TestRedactOldRequests -v`
Expected: FAIL with `store.redactOldRequests undefined`.

- [ ] **Step 3: Implement**

- `redactOldRequests(now)` runs `UPDATE requests SET ip='', user_agent='' WHERE ts < ? AND (ip <> '' OR user_agent <> '')` with `now.AddDate(0, 0, -30).Format(usageTimestampLayout)`; log failures, return the error for the test.
- Call it once from `OpenUnifiedUsageStore`; in the writer loop add a `time.NewTicker(time.Hour)` case that calls it and logs warnings. Stop the ticker on close.
- Do not prune `requests` or `usage` rows.

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/httpapi -run 'TestRedactOldRequests|TestUnified' -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
gofmt -w internal/httpapi/usage.go internal/httpapi/usage_test.go
git add internal/httpapi/usage.go internal/httpapi/usage_test.go
git commit -m "feat(db): redact request IP and user agent after 30 days"
```

---

### Task 8: `-db` flag, mode matrix, and key CLI

**Files:**
- Modify: `main.go`
- Modify: `internal/httpapi/server.go`
- Test: `main_test.go`

**Interfaces:**
- Consumes: `OpenSeavxDB`, `ImportLegacy`, `OpenUnifiedUsageStore`, `NewKeyStore`.
- Produces:
  - `func storeDisabled(value string) bool` (unexported), used for `-db`, `-usage-db`, and `-keys-db`.
  - `func WithSeavxDB(path string) ServerOption`; sets `Server.dbPath` and `Server.unifiedDB`.

- [ ] **Step 1: Write the failing test**

```go
func TestStoreDisabled(t *testing.T) {
    for _, tc := range []struct{ in string; want bool }{
        {"", true}, {"off", true}, {" OFF ", true}, {"none", true},
        {"/tmp/seavx.db", false}, {"usage.db", false},
    } {
        if got := storeDisabled(tc.in); got != tc.want { t.Fatalf("storeDisabled(%q) = %v", tc.in, got) }
    }
}
```

Rewrite `TestRunKeyCmd` so every invocation passes `-db <tmp>/seavx.db` **and** `-keys-db <tmp>/legacy.db` (the test must never read or write `~/.seavx`; an absent legacy path is imported as `absent`), then add two subtests:
1. `key create acme -db <tmp>/seavx.db -keys-db <tmp>/legacy.db` then `key list -db <tmp>/seavx.db -keys-db <tmp>/legacy.db` shows `acme`, and no `keys.db`/`usage.db` is created in the temp dir.
2. Create a key with `-db off -keys-db <tmp>/legacy.db`, then `key list -db <tmp>/seavx.db -keys-db <tmp>/legacy.db` shows it (the CLI imports keys, not usage).

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test . -run 'TestStoreDisabled|TestRunKeyCmd' -v`
Expected: FAIL (`-db` unknown / `storeDisabled` undefined).

- [ ] **Step 3: Implement**

- Add `-db` with default `httpapi.DefaultDBPath()` and help text `SQLite state file (empty or "off" = legacy usage.db/keys.db)`.
- `storeDisabled` trims space, lowercases, and treats `""`, `off`, `none` as disabled. Use it for `-db` and for the unified-mode checks of `-usage-db`/`-keys-db`; leave the legacy `-db off` branch's `case "", "off", "none"` switches exactly as today so legacy mode is byte-for-byte unchanged.
- Unified branch: `OpenSeavxDB(*dbFlag)`; log `slog.Info("unified database enabled", "db", *dbFlag)`; `defer seavxDB.Close()`; `ImportLegacy(seavxDB, *usageDB, *keysDB)`; usage store when `!storeDisabled(*usageDB)` via `OpenUnifiedUsageStore` (defer `Close`); key store when `!storeDisabled(*keysDB)` via `NewKeyStore(seavxDB.Write(), seavxDB.Read())`.
- Legacy branch (`storeDisabled(*dbFlag)`): keep the existing two switches verbatim.
- `server.go`: add `dbPath string`, `unifiedDB bool`, and `WithSeavxDB(path)`.
- Warn (once per flag) when unified mode receives a non-default, non-disabled legacy path: `slog.Warn("legacy -usage-db path is import-only; new data goes to -db", ...)`; same for `-keys-db`. In unified mode, do not call `WithUsageDBPath`/`WithKeysDBPath`; add `WithSeavxDB(*dbFlag)`.
- Defer order in unified mode: `defer seavxDB.Close()` is registered before the usage-store defer, so the store stops its writer first.
- `runKeyCmd`: add `-db` with default `httpapi.DefaultDBPath()` (same as the server, so a key minted from the CLI is visible to a unified server). When `-db` is not `off`, open `OpenSeavxDB`, call `ImportLegacy(db, "", *keysDB)` unless `*keysDB` is disabled, then `NewKeyStore(db.Write(), db.Read())`; otherwise keep `OpenKeyStore(-keys-db)`. Close the DB after the command. Update the usage text to show `-db`.
- Keep the existing nil-usage warning about unenforced budgets unchanged: it already fires exactly when no usage store was opened, in both modes.

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test . -run 'TestStoreDisabled|TestRunKeyCmd' -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
gofmt -w main.go main_test.go internal/httpapi/server.go
git add main.go main_test.go internal/httpapi/server.go
git commit -m "feat: add -db mode and unified key CLI"
```

---

### Task 9: Admin status and storage card

**Files:**
- Modify: `internal/httpapi/admin.go`
- Modify: `internal/httpapi/admin_completion_test.go`
- Modify: `web/src/lib/apiTypes.ts`
- Modify: `web/src/pages/settings/StorageCard.tsx`

**Interfaces:**
- Consumes: `DBSize` (Task 1), `Server.dbPath`/`Server.unifiedDB` (Task 8).
- Produces: the unified `storage` object in `GET /v1/admin/status`.

- [ ] **Step 1: Write the failing test**

Add a new unified case to `admin_completion_test.go` (leave the existing `TestAdminStatusConfigAndStorage` untouched as the legacy assertion):

```go
func TestAdminStatusReportsUnifiedStorage(t *testing.T) {
    s, _, _, _, _ := newAdminServer(t)
    s.unifiedDB = true
    s.dbPath = filepath.Join(t.TempDir(), "seavx.db")
    if err := os.WriteFile(s.dbPath, []byte("x"), 0o600); err != nil { t.Fatal(err) }
    h := s.Handler()
    rec := doRequest(h, "GET", "/v1/admin/status", "admin", "")
    var status struct {
        Storage struct {
            SeavxDBPath         string `json:"seavx_db_path"`
            SeavxDBBytes        int64  `json:"seavx_db_bytes"`
            MetadataRetention   int    `json:"metadata_retention_days"`
            LogRetention        int    `json:"log_retention"`
        } `json:"storage"`
    }
    decodeBody(t, rec, &status)
    if status.Storage.SeavxDBPath != s.dbPath || status.Storage.SeavxDBBytes != 1 || status.Storage.MetadataRetention != 30 {
        t.Fatalf("storage = %+v", status.Storage)
    }
    if status.Storage.LogRetention != 0 { t.Fatalf("log_retention = %d in unified mode", status.Storage.LogRetention) }
}
```

Keep a legacy assertion (existing `TestAdminStatusConfigAndStorage`) that `log_retention == logRetention` when `unifiedDB` is false.

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/httpapi -run TestAdminStatusReportsUnifiedStorage -v`
Expected: FAIL (`seavx_db_path` absent).

- [ ] **Step 3: Implement**

- `handleAdminStatus` builds `storage` conditionally from the fields added in Task 8:
  - unified: `{"seavx_db_path": s.dbPath, "seavx_db_bytes": DBSize(s.dbPath), "metadata_retention_days": 30}`;
  - legacy: today's five fields (`usage_db_path`, `usage_db_bytes`, `keys_db_path`, `keys_db_bytes`, `log_retention`).
- Keep `usage_db`/`keys_db` booleans unchanged.
- `apiTypes.ts`: add `seavx_db_path?`, `seavx_db_bytes?`, `metadata_retention_days?` to `AdminStorage`; keep legacy fields optional.
- `StorageCard.tsx`: update the component comment and card subtitle ("File state server dan retensi metadata"). When `storage.seavx_db_path` is present, render one "Database" entry (path + `fmtBytes` + active badge) and a "Retensi metadata" entry: `Permanen; IP dan user-agent dianonimkan setelah ${storage.metadata_retention_days ?? 30} hari`. Otherwise keep the existing three entries unchanged (including their legacy copy).
- Do not change `web/src/pages/dashboard/HealthAlerts.tsx`: its `usage_db === false` / `keys_db === false` checks stay valid because both booleans are still emitted.

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/httpapi -run TestAdminStatus -v`
Then: `cd web && bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
gofmt -w internal/httpapi/admin.go internal/httpapi/admin_completion_test.go
git add internal/httpapi/admin.go internal/httpapi/admin_completion_test.go web/src/lib/apiTypes.ts web/src/pages/settings/StorageCard.tsx
git commit -m "feat(admin): report seavx.db storage"
```

---

### Task 10: Dashboard on `seavx.db`

**Files:**
- Modify: `internal/dashboard/dashboard.go`
- Modify: `internal/dashboard/dashboard_test.go`
- Modify: `internal/httpapi/usage.go` (read-only constructor)
- Modify: `main.go` (pass `Unified`)

**Interfaces:**
- Consumes: `OpenSeavxDB`, `UsageStore`.
- Produces:
  - `func OpenUnifiedUsageStoreReadOnly(path string) (*UsageStore, error)`
  - `dashboard.Options.Unified bool`

- [ ] **Step 1: Write the failing test**

```go
func TestOpenUnifiedDashboard(t *testing.T) {
    path := filepath.Join(t.TempDir(), "seavx.db")
    db, err := httpapi.OpenSeavxDB(path)
    if err != nil { t.Fatal(err) }
    store := httpapi.OpenUnifiedUsageStore(db)
    if err := store.Record(httpapi.UsageEntry{TS: "2026-12-08T00:00:00Z", TotalTokens: 42}); err != nil { t.Fatal(err) }
    if err := store.Close(); err != nil { t.Fatal(err) }
    if err := db.Close(); err != nil { t.Fatal(err) }

    dash, err := Open(Options{UsageDB: path, Unified: true, Once: true})
    if err != nil { t.Fatal(err) }
    defer dash.Close()
    snap, err := dash.Load()
    if err != nil { t.Fatal(err) }
    if snap.Total.TotalTokens != 42 { t.Fatalf("total = %+v", snap.Total) }
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/dashboard -run TestOpenUnifiedDashboard -v`
Expected: FAIL (`Unified` unknown / schema creation on unified file).

- [ ] **Step 3: Implement**

- `OpenUnifiedUsageStoreReadOnly(path)`:
  - `os.Stat` must succeed; error message names `-db`.
  - Open `"file:" + path + "?mode=ro&_pragma=busy_timeout(5000)"` with `MaxOpenConns(1)`.
  - Return `&UsageStore{db: db, read: db, unified: true, readOnly: true, owned: true, closed: true}` with `ops`/`done` nil and no writer goroutine; `closed: true` makes the queued write paths (`Record`, `RecordLog`, `RecordCompression`) return `errUsageStoreClosed` instead of hitting a read-only handle. `RecordAudit` writes synchronously and is never called by the dashboard.
  - `Close` uses the nil-writer path from Task 3 and, because `readOnly` is set, skips the WAL checkpoint before closing the read-only handle.
- `dashboard.Options.Unified`; `Open` chooses the read-only unified constructor, and its "not available" message mentions `-db` in unified mode.
- `dashboard.dbSize` is replaced by `httpapi.DBSize`: update `Load` and `TestDBSize` (which currently calls the unexported helper) to use the exported function, then delete the duplicate.
- `main.go` TUI branch: `Unified: !storeDisabled(*dbFlag)`; pass `-db` as `UsageDB` in unified mode, otherwise `-usage-db` as today.

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/dashboard -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
gofmt -w internal/dashboard/dashboard.go internal/dashboard/dashboard_test.go internal/httpapi/usage.go main.go
git add internal/dashboard/dashboard.go internal/dashboard/dashboard_test.go internal/httpapi/usage.go main.go
git commit -m "feat(dashboard): read the unified database"
```

---

### Task 11: Log detail without bodies

**Files:**
- Modify: `web/src/components/dialogs/LogDetailDialog.tsx`
- Modify: `web/src/pages/logs/LogsTable.tsx`
- Modify: `web/src/pages/logs/LogsPage.tsx` (stale retention copy)
- Test: `web/src/components/dialogs/LogDetailDialog.test.tsx`

**Interfaces:**
- Consumes: `/v1/logging/{id}` returns metadata with `request_bytes`/`response_bytes`, `ip`, `user_agent`; in unified mode the body fields are empty. Legacy mode keeps bodies and the 410 path.

- [ ] **Step 1: Update the failing test**

Rewrite the current 410-only test into three cases:
1. A success case: mock `fetch` to return a `LogEntry` with `request: ""`, `response: ""`, `request_bytes: 12`, `response_bytes: 34`, `ip: "127.0.0.1"`, `user_agent: "test"`. Assert the dialog shows `Request bytes`/`Response bytes` and does **not** render headings `Request` or `Response`.
2. A 404 case: "Log dengan ID ini tidak ditemukan di server", no generic unsupported-feature error.
3. Keep the existing 410 case: legacy servers still prune bodies; the retention copy must remain.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && bun test src/components/dialogs/LogDetailDialog.test.tsx`
Expected: FAIL (payload headings still rendered for empty bodies).

- [ ] **Step 3: Implement**

- Keep `redact`/`prettyPayload`/`Payload`: `-db off` still returns legacy bodies, and hiding credentials remains useful.
- Render the two `Payload` sections only when `detail.request` or `detail.response` is non-empty; unified detail rows therefore show metadata only.
- Keep both `unavailable` branches: 404 = "Log dengan ID ini tidak ditemukan di server."; 410 = the existing retention copy (legacy only).
- Keep the metadata grid and add `IP` and `User agent` entries using `detail.ip` / `detail.user_agent` (legacy servers send empty strings and render "—").
- Update the component comment: the dialog shows metadata, and payloads only when a legacy server still has them.
- `LogsTable.tsx`: every row opens the detail dialog (metadata is always available); delete the `has_body` gate and the "Body request sudah tidak tersedia" tooltip. Keep the row cursor/focus styles unconditional and drop the now-unused `cn` import if nothing else uses it.
- `LogsPage.tsx`: update the history comment and the table description ("Klik baris untuk detail." instead of "bila body masih tersedia").

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && bun test src/components/dialogs/LogDetailDialog.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/dialogs/LogDetailDialog.tsx web/src/components/dialogs/LogDetailDialog.test.tsx web/src/pages/logs/LogsTable.tsx web/src/pages/logs/LogsPage.tsx
git commit -m "feat(web): show request metadata without stored bodies"
```

---

### Task 12: Full verification

**Files:** none expected (fix regressions in the owning task).

- [ ] **Step 1: Backend checks**

Run:
```bash
gofmt -l $(git ls-files '*.go')
go vet ./...
go test ./...
```
Expected: no unformatted files, no vet diagnostics, all packages PASS. If a failure comes from the user's uncommitted work in `hidden.go`/`hidden_test.go`/`internal/multi/*`, report it and do not modify those files.

- [ ] **Step 2: Frontend checks**

Run:
```bash
cd web
bun run typecheck
bun test
```
Expected: typecheck clean, all tests PASS.

- [ ] **Step 3: Mode smoke test**

Run, with a temp state dir (build first so the sleep is not a compile race):
```bash
tmp=$(mktemp -d)
go build -o "$tmp/seavxrouter" .
"$tmp/seavxrouter" -listen 127.0.0.1:0 -db "$tmp/seavx.db" -usage-db off -keys-db off &
pid=$!
sleep 1
kill $pid
wait $pid 2>/dev/null || true
ls -l "$tmp/seavx.db"
```
Expected: log line says the unified database is enabled, `seavx.db` exists with mode `-rw-------`, no `usage.db`/`keys.db` created. Repeat with `-db off -usage-db "$tmp/usage.db" -keys-db "$tmp/keys.db"` and confirm the legacy log lines appear.

- [ ] **Step 4: Worktree check**

Run: `git status --short`
Expected: only the task files above plus the user's pre-existing `hidden.go`/`multi/*` edits; no generated DBs or temp files.

- [ ] **Step 5: Final commit (only if Task 12 changed files)**

```bash
git add <files fixed in this task>
git commit -m "test: verify unified database phase 1"
```
