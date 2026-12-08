# Request Stats Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make dashboard and provider metrics come from every recorded request, not the newest 100/1000 logs.

**Architecture:** Add a compact `request_stats` SQLite table written in the same transaction as `request_logs` and never pruned. Aggregate it through `GET /v1/logging/stats` with SQL, then point the dashboard and provider detail at that endpoint. `request_logs` keeps its 1000-row retention for request/response bodies.

**Tech Stack:** Go 1.27, `database/sql` + `modernc.org/sqlite`, React 19, TanStack Query, TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-request-stats-design.md`

## Global Constraints

- Do not commit. The working tree already contains unrelated uncommitted changes; stage nothing unless the user asks.
- Do not change `logRetention` (1000) or body capture limits.
- Do not change the `usage` table or tenant billing.
- Stats rows must be inserted in the same SQLite transaction as the matching `request_logs` row.
- API error shape stays `{"error":{"message":...,"type":...,"code":...}}` via `writeError`.
- UI copy is Indonesian, matching the existing panel.

## Review Focus

- No requests / no matching filter: API returns zeroed stats, UI shows `—` or empty state, never NaN or a divide-by-zero.
- Old database: opening it creates `request_stats`, backfills once from `request_logs`, and reopening does not duplicate rows.
- p95 edge cases: one request, two requests, and an even count use the nearest-rank index `floor(n * 0.95)` clamped to `n - 1`.
- Large history: aggregate and p95 queries filter with `ts` / provider indexes and never select request/response bodies.
- Stats endpoint failure: dashboard/provider cards show their error or `—` state without blocking the usage cards.

---

### Task 1: Persist and backfill the stats ledger

**Files:**
- Modify: `internal/httpapi/logging.go:20-99`
- Modify: `internal/httpapi/usage.go:168-232`
- Test: `internal/httpapi/logging_test.go`

**Interfaces:**
- Consumes: existing `RequestLog` fields `TS`, `Provider`, `Model`, `Status`, `DurationMS`.
- Produces: `request_stats` table and indexes; every `RecordLog` writes both tables in one transaction; opening an old DB backfills once.

- [ ] **Step 1: Write the failing tests**

Add to `internal/httpapi/logging_test.go`:

```go
func TestRecordLogWritesRequestStats(t *testing.T) {
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()

	if err := store.RecordLog(RequestLog{
		ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex",
		Model: "gpt-x", Status: 500, DurationMS: 250,
	}); err != nil {
		t.Fatalf("RecordLog: %v", err)
	}
	if err := store.Flush(); err != nil {
		t.Fatalf("Flush: %v", err)
	}

	var provider, model string
	var status, duration int
	err = store.db.QueryRow(
		`SELECT provider, model, status, duration_ms FROM request_stats`,
	).Scan(&provider, &model, &status, &duration)
	if err != nil {
		t.Fatalf("query request_stats: %v", err)
	}
	if provider != "codex" || model != "gpt-x" || status != 500 || duration != 250 {
		t.Fatalf("stats row = %s/%s/%d/%d", provider, model, status, duration)
	}
}

func TestOpenUsageStoreBackfillsRequestStats(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`CREATE TABLE request_logs (
		id TEXT PRIMARY KEY, ts TEXT NOT NULL, endpoint TEXT NOT NULL DEFAULT '',
		provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
		account TEXT NOT NULL DEFAULT '', user TEXT NOT NULL DEFAULT '',
		status INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER NOT NULL DEFAULT 0,
		stream INTEGER NOT NULL DEFAULT 0,
		request TEXT NOT NULL DEFAULT '', response TEXT NOT NULL DEFAULT '',
		prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0,
		thinking_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0,
		total_tokens INTEGER NOT NULL DEFAULT 0)`)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO request_logs (id, ts, provider, model, status, duration_ms) VALUES
		('a', '2026-12-07T10:00:00Z', 'codex', 'm', 200, 100),
		('b', '2026-12-07T10:01:00Z', 'codex', 'm', 500, 300)`)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := OpenUsageStore(path)
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	var count int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM request_stats`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("backfilled rows = %d, want 2", count)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	store, err = OpenUsageStore(path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer store.Close()
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM request_stats`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("reopen duplicated rows: %d", count)
	}
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/httpapi -run 'TestRecordLogWritesRequestStats|TestOpenUsageStoreBackfillsRequestStats' -v`

Expected: FAIL because `request_stats` does not exist.

- [ ] **Step 3: Add schema and dual insert in `logging.go`**

Add above `requestLogSchema`:

```go
const requestStatsSchema = `CREATE TABLE IF NOT EXISTS request_stats (
	ts TEXT NOT NULL,
	provider TEXT NOT NULL DEFAULT '',
	model TEXT NOT NULL DEFAULT '',
	status INTEGER NOT NULL DEFAULT 0,
	duration_ms INTEGER NOT NULL DEFAULT 0
)`

const insertRequestStatSQL = `INSERT INTO request_stats (ts, provider, model, status, duration_ms)
 VALUES (?, ?, ?, ?, ?)`
```

At the end of `insertRequestLog`, after the `request_logs` insert succeeds, insert the stat row with the same values:

```go
_, err = db.Exec(insertRequestStatSQL, e.TS, e.Provider, e.Model, e.Status, e.DurationMS)
return err
```

- [ ] **Step 4: Create the table, backfill, and index it in `usage.go`**

In `OpenUsageStore`, after `requestLogSchema` is created and its columns migrated, add:

```go
if _, err := db.Exec(requestStatsSchema); err != nil {
	db.Close()
	return nil, fmt.Errorf("creating request stats table: %w", err)
}
// Backfill once for databases created before request_stats existed. The
// uncorrelated NOT EXISTS makes restarts a no-op after the first row lands.
if _, err := db.Exec(`INSERT INTO request_stats (ts, provider, model, status, duration_ms)
	SELECT ts, provider, model, status, duration_ms FROM request_logs
	WHERE NOT EXISTS (SELECT 1 FROM request_stats)`); err != nil {
	db.Close()
	return nil, fmt.Errorf("backfilling request stats: %w", err)
}
```

Next to the existing `request_logs_ts` index, add:

```go
if _, err := db.Exec("CREATE INDEX IF NOT EXISTS request_stats_ts ON request_stats(ts)"); err != nil {
	db.Close()
	return nil, fmt.Errorf("creating request stats index: %w", err)
}
if _, err := db.Exec("CREATE INDEX IF NOT EXISTS request_stats_provider_ts ON request_stats(provider, ts)"); err != nil {
	db.Close()
	return nil, fmt.Errorf("creating request stats provider index: %w", err)
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `go test ./internal/httpapi -run 'TestRecordLogWritesRequestStats|TestOpenUsageStoreBackfillsRequestStats' -v`

Expected: PASS.

---

### Task 2: Aggregate stats and expose the endpoint

**Files:**
- Modify: `internal/httpapi/logging.go` (after `LogSummary`, add stats types/query; after `handleLogging`, add handler)
- Modify: `internal/httpapi/server.go:169-171` (add route)
- Test: `internal/httpapi/logging_test.go`

**Interfaces:**
- Consumes: `request_stats` from Task 1; `parseUsageTime`, `writeError`, `writeJSON`, `requireMaster`.
- Produces:
  - `type LogStats struct { Requests, Successful, ClientErrors, ServerErrors, Other int; SuccessRate float64; AvgDurationMS, P95DurationMS int64 }` with JSON tags `requests`, `successful`, `client_errors`, `server_errors`, `other`, `success_rate`, `avg_duration_ms`, `p95_duration_ms`.
  - `type LogStatsFilter struct { Start, End *time.Time; Provider, Model string }`
  - `func (s *UsageStore) QueryLogStats(f LogStatsFilter) (LogStats, error)`
  - `GET /v1/logging/stats` returning `{"object":"logging.stats","generated_at":...,"data":LogStats}`.

- [ ] **Step 1: Write the failing aggregation test**

Add to `internal/httpapi/logging_test.go`:

```go
func TestQueryLogStats(t *testing.T) {
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()

	entries := []RequestLog{
		{ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex", Model: "m1", Status: 200, DurationMS: 100},
		{ID: "b", TS: "2026-12-07T10:01:00Z", Provider: "codex", Model: "m1", Status: 500, DurationMS: 300},
		{ID: "c", TS: "2026-12-06T10:00:00Z", Provider: "opencode", Model: "m2", Status: 404, DurationMS: 200},
		{ID: "d", TS: "2026-12-07T10:02:00Z", Provider: "codex", Model: "m2", Status: 302, DurationMS: 400},
	}
	for _, e := range entries {
		if err := store.RecordLog(e); err != nil {
			t.Fatalf("RecordLog: %v", err)
		}
	}

	all, err := store.QueryLogStats(LogStatsFilter{})
	if err != nil {
		t.Fatalf("QueryLogStats: %v", err)
	}
	if all.Requests != 4 || all.Successful != 1 || all.ClientErrors != 1 ||
		all.ServerErrors != 1 || all.Other != 1 || all.SuccessRate != 25 ||
		all.AvgDurationMS != 250 || all.P95DurationMS != 400 {
		t.Fatalf("all stats = %+v", all)
	}

	codex, err := store.QueryLogStats(LogStatsFilter{Provider: "codex"})
	if err != nil {
		t.Fatal(err)
	}
	// Durations 100, 300, 400 -> average 267; p95 index floor(3*0.95)=2 -> 400.
	if codex.Requests != 3 || codex.Successful != 1 || codex.ClientErrors != 0 ||
		codex.ServerErrors != 1 || codex.Other != 1 || codex.AvgDurationMS != 267 ||
		codex.P95DurationMS != 400 {
		t.Fatalf("codex stats = %+v", codex)
	}

	start := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	recent, err := store.QueryLogStats(LogStatsFilter{Start: &start})
	if err != nil {
		t.Fatal(err)
	}
	if recent.Requests != 3 || recent.ClientErrors != 0 {
		t.Fatalf("recent stats = %+v", recent)
	}

	empty, err := store.QueryLogStats(LogStatsFilter{Provider: "missing"})
	if err != nil {
		t.Fatal(err)
	}
	if empty.Requests != 0 || empty.SuccessRate != 0 || empty.AvgDurationMS != 0 || empty.P95DurationMS != 0 {
		t.Fatalf("empty stats = %+v", empty)
	}
}
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `go test ./internal/httpapi -run TestQueryLogStats -v`

Expected: FAIL with `undefined: LogStatsFilter`.

- [ ] **Step 3: Implement `LogStats`, `LogStatsFilter`, and `QueryLogStats` in `logging.go`**

Use `math.Round` for the average and nearest-rank for p95, in two queries. `QueryLogStats` starts with `s.Flush()` exactly like the other read methods. The WHERE helper filters `ts >= ?`, `ts <= ?`, `provider = ?`, `model = ?`.

```go
type LogStats struct {
	Requests      int     `json:"requests"`
	Successful    int     `json:"successful"`
	ClientErrors  int     `json:"client_errors"`
	ServerErrors  int     `json:"server_errors"`
	Other         int     `json:"other"`
	SuccessRate   float64 `json:"success_rate"`
	AvgDurationMS int64   `json:"avg_duration_ms"`
	P95DurationMS int64   `json:"p95_duration_ms"`
}

type LogStatsFilter struct {
	Start    *time.Time
	End      *time.Time
	Provider string
	Model    string
}
```

Aggregate SQL: `COUNT(*)`, three `COALESCE(SUM(CASE WHEN ... THEN 1 ELSE 0 END), 0)` status buckets, and `COALESCE(SUM(duration_ms), 0)`. Set `Other = Requests - Successful - ClientErrors - ServerErrors`. If `Requests == 0`, return the zero struct. Otherwise compute `SuccessRate`, `AvgDurationMS`, and:

```go
idx := int(float64(st.Requests) * 0.95)
if idx >= st.Requests {
	idx = st.Requests - 1
}
err = s.db.QueryRow(
	"SELECT duration_ms FROM request_stats"+where+" ORDER BY duration_ms LIMIT 1 OFFSET ?",
	append(args, idx)...,
).Scan(&st.P95DurationMS)
```

- [ ] **Step 4: Add the handler and route**

In `logging.go`:

```go
func (s *Server) handleLogStats(w http.ResponseWriter, r *http.Request) {
	if s.usage == nil {
		writeError(w, &apiError{http.StatusNotFound, "logging is disabled", "invalid_request_error", "logging_disabled"})
		return
	}
	q := r.URL.Query()
	f := LogStatsFilter{Provider: q.Get("provider"), Model: q.Get("model")}
	var err error
	if f.Start, err = parseUsageTime(q.Get("start")); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid start: " + err.Error(), "invalid_request_error", "invalid_time"})
		return
	}
	if f.End, err = parseUsageTime(q.Get("end")); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid end: " + err.Error(), "invalid_request_error", "invalid_time"})
		return
	}
	stats, err := s.usage.QueryLogStats(f)
	if err != nil {
		slog.Warn("log stats query failed", "err", err)
		writeError(w, &apiError{http.StatusInternalServerError, "log stats query failed", "server_error", "log_stats_failed"})
		return
	}
	writeJSON(w, map[string]any{
		"object":       "logging.stats",
		"generated_at": time.Now().UTC(),
		"data":         stats,
	})
}
```

In `server.go`, immediately after the `GET /v1/logging` route:

```go
mux.HandleFunc("GET /v1/logging/stats", s.auth(s.requireMaster(s.handleLogStats)))
```

Go's ServeMux prefers the literal `/v1/logging/stats` over `/v1/logging/{id}`.

- [ ] **Step 5: Write the failing handler test, then make it pass**

Add:

```go
func TestLogStatsHandler(t *testing.T) {
	s, _ := newLoggingServer(t, &chatStub{})
	if err := s.usage.RecordLog(RequestLog{
		ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex", Status: 200, DurationMS: 120,
	}); err != nil {
		t.Fatalf("RecordLog: %v", err)
	}

	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/stats?provider=codex", nil))
	if w.Code != 200 {
		t.Fatalf("stats code %d body %s", w.Code, w.Body.String())
	}
	var got struct {
		Object string   `json:"object"`
		Data   LogStats `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Object != "logging.stats" || got.Data.Requests != 1 ||
		got.Data.Successful != 1 || got.Data.SuccessRate != 100 ||
		got.Data.AvgDurationMS != 120 || got.Data.P95DurationMS != 120 {
		t.Fatalf("stats = %s", w.Body.String())
	}

	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/stats?start=not-a-date", nil))
	if w.Code != 400 {
		t.Fatalf("invalid start code %d body %s", w.Code, w.Body.String())
	}
}
```

Run: `go test ./internal/httpapi -run 'TestQueryLogStats|TestLogStatsHandler' -v`

Expected: PASS.

---

### Task 3: Add the frontend API client and query options

**Files:**
- Modify: `web/src/lib/api.ts:231-236` (types) and `web/src/lib/api.ts:309-360` (`api` object)
- Modify: `web/src/lib/queries.ts:1-8` imports and after `logsQueryOptions`
- Test: `web/src/lib/api.test.ts`

**Interfaces:**
- Consumes: `GET /v1/logging/stats`.
- Produces: `LogStats`, `LogStatsResponse`, `api.logStats(params)`, `LogStatsParams`, `logStatsQueryOptions(params)`.

- [ ] **Step 1: Write the failing client test**

Append to `web/src/lib/api.test.ts`:

```ts
import { afterEach, vi } from 'vitest'
import { api } from './api'

describe('api.logStats', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('mengirim filter sebagai query string', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      new Response(JSON.stringify({ object: 'logging.stats', data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await api.logStats({ start: '2026-12-01T00:00:00Z', provider: 'codex' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/v1/logging/stats?start=2026-12-01T00%3A00%3A00Z&provider=codex',
    )
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd web && npm test -- src/lib/api.test.ts`

Expected: FAIL because `api.logStats` does not exist.

- [ ] **Step 3: Implement the types and method**

Add next to `LogsResponse`:

```ts
export interface LogStats {
  requests: number
  successful: number
  client_errors: number
  server_errors: number
  other: number
  success_rate: number
  avg_duration_ms: number
  p95_duration_ms: number
}
export interface LogStatsResponse {
  object: string
  generated_at: string
  data: LogStats
}
```

Add to the `api` object after `logs`:

```ts
logStats: (params: { start?: string; end?: string; provider?: string; model?: string } = {}) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v) q.set(k, v)
  }
  const qs = q.toString()
  return apiFetch<LogStatsResponse>(`/v1/logging/stats${qs ? `?${qs}` : ''}`)
},
```

- [ ] **Step 4: Add the shared query options**

In `queries.ts`, add:

```ts
export interface LogStatsParams {
  start?: string
  end?: string
  provider?: string
  model?: string
}

export const logStatsQueryOptions = (params: LogStatsParams = {}) =>
  queryOptions({
    queryKey: ['log-stats', params],
    queryFn: () => api.logStats(params),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
```

- [ ] **Step 5: Run the test and typecheck**

Run: `cd web && npm test -- src/lib/api.test.ts && npm run typecheck`

Expected: PASS.

---

### Task 4: Point the dashboard at server stats

**Files:**
- Modify: `web/src/pages/Dashboard.tsx:6-135` (imports, queries, derived stats)
- Modify: `web/src/pages/Dashboard.tsx:193-208` (stat cards)
- Modify: `web/src/pages/Dashboard.tsx:305-327` (status card)

**Interfaces:**
- Consumes: `logStatsQueryOptions`, `usageRangeStart` (already imported), `fmtNum`, `fmtTime`.
- Produces: dashboard success/latency/status from the full selected range; recent-request table still uses `logsQ`.

- [ ] **Step 1: Add the stats query and remove client-side aggregation**

Import `logStatsQueryOptions`. Add after `logsQ`:

```tsx
const statsQ = useQuery(logStatsQueryOptions({ start }))
const stats = statsQ.data
```

Remove the `okCount`, `clientErrors`, `serverErrors`, `successRate`, `avgLatency`, and `statusBuckets` computations that use `logs`. Keep `logs`, `logCount`, and the live-tail merge for the recent-request table.

Build buckets from stats:

```tsx
const statusBuckets = [
  { label: '2xx sukses', count: stats?.successful ?? 0, tone: 'bg-success' },
  { label: '4xx client', count: stats?.client_errors ?? 0, tone: 'bg-warning' },
  { label: '5xx server', count: stats?.server_errors ?? 0, tone: 'bg-danger' },
  { label: 'Lainnya', count: stats?.other ?? 0, tone: 'bg-faint' },
]
const statusMax = Math.max(1, ...statusBuckets.map((b) => b.count))
```

In the SSE refresh effect, also invalidate `['log-stats']` next to the existing usage invalidations.

- [ ] **Step 2: Replace the two stat cards**

```tsx
<Stat
  label="Success rate"
  value={<AnimatedNumber value={stats?.requests ? stats.success_rate : undefined} format={fmtPercent} />}
  hint={
    statsQ.isError
      ? 'Tidak tersedia'
      : statsQ.isPending
        ? 'Memuat…'
        : stats && stats.requests > 0
          ? `${fmtNum(stats.successful)}/${fmtNum(stats.requests)} request · sejak ${fmtTime(start)}`
          : 'Belum ada request'
  }
/>
<Stat
  label="Latency rata-rata"
  value={<AnimatedNumber value={stats?.requests ? stats.avg_duration_ms : undefined} format={fmtDuration} />}
  hint={
    statsQ.isError
      ? 'Tidak tersedia'
      : stats && stats.requests > 0
        ? `${fmtNum(stats.requests)} request pada rentang ini`
        : 'Belum ada data'
  }
/>
```

- [ ] **Step 3: Replace the status card**

Title stays `Status request`; subtitle becomes `Distribusi seluruh request pada rentang ini`. Render skeleton while `statsQ.isPending`, `ErrorBox` on error, the existing empty message when `!stats || stats.requests === 0`, otherwise the buckets above.

- [ ] **Step 4: Verify the frontend**

Run: `cd web && npm run typecheck && npm test`

Expected: PASS. No remaining `successRate`/`avgLatency`/`okCount` references tied to `logs`.

---

### Task 5: Point provider detail at server stats

**Files:**
- Modify: `web/src/pages/ProviderDetail.tsx:1-50` (imports)
- Modify: `web/src/pages/ProviderDetail.tsx:279-282` (queries)
- Modify: `web/src/pages/ProviderDetail.tsx:368-415` (derived stats)
- Modify: `web/src/pages/ProviderDetail.tsx:444-472` (refresh)
- Modify: `web/src/pages/ProviderDetail.tsx:629-644`, `777-813` (hints)

**Interfaces:**
- Consumes: `logStatsQueryOptions({ provider: name })`, `LogStats` JSON fields.
- Produces: provider success rate, avg, p95, and error counts from all recorded provider requests; recent-request table still uses `logsQ` + SSE.

- [ ] **Step 1: Swap the query and derived values**

- Remove the `logWindowQueryOptions` import, the `LOG_WINDOW, summarizeProviderLogs` import, and the `windowQ` query.
- Add the `logStatsQueryOptions` import and:

```tsx
const statsQ = useQuery(logStatsQueryOptions({ provider: name }))
```

- Delete the `logStats` memo. Replace the destructure with:

```tsx
const logTotal = statsQ.data?.requests ?? 0
const successful = statsQ.data?.successful ?? 0
const clientErrors = statsQ.data?.client_errors ?? 0
const serverErrors = statsQ.data?.server_errors ?? 0
const successRate = logTotal > 0 ? statsQ.data?.success_rate : undefined
const avgLatency = logTotal > 0 ? statsQ.data?.avg_duration_ms : undefined
const p95Latency = logTotal > 0 ? statsQ.data?.p95_duration_ms : undefined
const errorCount = logTotal - successful
```

The `logTotal` guards keep the existing `—` display when the provider has no
logged request, instead of showing `0%` with an empty title.

- In `refreshing` and `refresh()`, replace `windowQ` with `statsQ`.

- [ ] **Step 2: Update the copy**

- Header success title: `logTotal > 0 ? `${successful}/${logTotal} log tercatat` : 'Belum ada log'`.
- Header p95 title and the health-card avg/p95 hints: `logTotal > 0 ? 'Dari semua log tercatat' : 'Belum ada log'`.
- Replace the stale comment `Kesehatan request dari 100 log terakhir.` with `Kesehatan request dari semua log tercatat.`

- [ ] **Step 3: Verify**

Run: `cd web && npm run typecheck && npm test`

Expected: PASS. The untracked `providerStats.ts` and its test stay in place; they are no longer imported by pages, but removing them is a separate decision.

---

### Task 6: Build, test the whole tree, and verify the embedded panel

**Files:**
- Modify: `internal/webui/web/dist/*` (generated by Vite)
- Test: full Go suite + frontend build

**Interfaces:**
- Consumes: all previous tasks.
- Produces: a Go binary that embeds the updated panel and a stats endpoint verified end-to-end.

- [ ] **Step 1: Run the Go suite**

Run: `go test ./...`

Expected: PASS.

- [ ] **Step 2: Run the frontend suite and production build**

Run: `cd web && npm test && npm run build`

Expected: tests PASS; Vite writes `internal/webui/web/dist/index.html` and hashed assets.

- [ ] **Step 3: Build the Go binary**

Run: `go build ./...`

Expected: exit 0.

- [ ] **Step 4: Review the diff**

Run: `git status --short` and `git diff --stat`.

Expected: only the files named in Tasks 1–6 changed. Do not stage or commit unrelated pre-existing modifications.
