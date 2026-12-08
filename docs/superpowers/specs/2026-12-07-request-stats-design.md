# Request Stats Ledger Design

## Intent

The dashboard reports success rate and average latency from the last 100 logs,
and the provider detail page from the last 1000. Both numbers are real, but they
are samples: `request_logs` is pruned to 1000 rows because each row can carry a
10 MiB request/response body. Users read the result as incomplete or fake data.

Add a compact, never-pruned request stats ledger and a server-side aggregate
endpoint so the panel can report every request ever recorded, while request and
response bodies stay bounded.

## Goals

- Report success rate, client/server error counts, average latency, and p95
  latency over all recorded requests.
- Support `start`, `end`, `provider`, and `model` filters.
- Return one small JSON response; the browser must not download logs to compute
  metrics.
- Backfill existing `request_logs` rows once so the change is visible
  immediately.
- Keep `request_logs` retention and body capture unchanged.

## Non-goals

- Recovering logs pruned before this change is deployed.
- Logging requests rejected before the completion handlers (auth, tenant limits).
- Changing the `usage` table, billing, or tenant quota semantics.
- Adding per-day status history or new charts.

## Approaches

1. **Aggregate over `request_logs` (rejected):** simple, but still capped at
   1000 logs, so it does not answer "all logs".
2. **Keep metadata forever and clear bodies after retention (rejected):**
   avoids a second table, but the table grows without bound, old log detail
   rows silently lose their payloads, and summary pagination degrades over time.
3. **Separate compact stats ledger (selected):** one small row per logged
   request in `request_stats`; written in the same SQLite transaction as the
   request log; never pruned. `request_logs` remains the bounded detail store.

## Design

### Storage

```sql
CREATE TABLE IF NOT EXISTS request_stats (
    ts          TEXT    NOT NULL,
    provider    TEXT    NOT NULL DEFAULT '',
    model       TEXT    NOT NULL DEFAULT '',
    status      INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS request_stats_ts ON request_stats(ts);
CREATE INDEX IF NOT EXISTS request_stats_provider_ts ON request_stats(provider, ts);
```

- `insertRequestLog` writes both `request_logs` and `request_stats` in the same
  transaction, so a request is either fully recorded or not recorded at all.
- On `OpenUsageStore`, after creating the table, backfill once:

```sql
INSERT INTO request_stats (ts, provider, model, status, duration_ms)
SELECT ts, provider, model, status, duration_ms FROM request_logs
WHERE NOT EXISTS (SELECT 1 FROM request_stats);
```

- The stats row is ~40–60 bytes; 100k requests are a few MiB. No pruning.
- `duration_ms` is recorded for every logged request, including failures, so
  latency describes the full request population.

### Aggregation

`UsageStore.QueryLogStats(filter)` runs one aggregate query and one percentile
query:

```sql
SELECT COUNT(*),
       SUM(status BETWEEN 200 AND 299),
       SUM(status BETWEEN 400 AND 499),
       SUM(status >= 500),
       SUM(duration_ms)
FROM request_stats
WHERE ...;
```

- `other = requests - successful - client_errors - server_errors`.
- `success_rate = successful / requests * 100`; `0` when there are no requests.
- `avg_duration_ms = round(sum(duration_ms) / requests)`.
- p95 uses the same nearest-rank rule as the current UI: sort durations
  ascending, take index `floor(n * 0.95)`, clamped to `n - 1`:

```sql
SELECT duration_ms FROM request_stats
WHERE ... ORDER BY duration_ms LIMIT 1 OFFSET ?;
```

### API

```
GET /v1/logging/stats?start=&end=&provider=&model=
```

- `start`/`end` accept RFC3339 or `YYYY-MM-DD` via the existing
  `parseUsageTime`.
- Invalid times return 400 with the existing `invalid_time` error shape.
- Response:

```json
{
  "object": "logging.stats",
  "generated_at": "2026-12-07T10:00:00Z",
  "data": {
    "requests": 12480,
    "successful": 11980,
    "client_errors": 300,
    "server_errors": 200,
    "other": 0,
    "success_rate": 96.0,
    "avg_duration_ms": 3900,
    "p95_duration_ms": 8200
  }
}
```

- Empty range returns `requests: 0` and zeroed fields, not an error.
- The route is master-key protected like the other logging routes.

### Frontend

- `api.logStats(params)` and `logStatsQueryOptions(params)` join the shared
  query layer.
- Dashboard: metrics follow the selected range (`start = usageRangeStart(range)`);
  the status distribution card uses the aggregate buckets. Hints become
  `96/100 request · sejak …` and `12.480 request pada rentang ini`.
- Provider detail: stats use `provider=<name>` with no start filter, so they
  cover all recorded requests; hints say "semua log tercatat".
- New logs from the SSE stream invalidate `['log-stats']` (throttled like the
  existing usage invalidation), so numbers move without a manual refresh.
- Stats query failure shows `—` and the existing card error/retry state; it does
  not block the usage cards.

### Tests

- Go unit tests for aggregation: counts, success rate, average, p95, provider
  filter, time range, and empty result.
- Migration test: a database with only `request_logs` gets the table and
  backfilled rows on open.
- Handler test: valid response shape and invalid `start` → 400.
- Frontend: `npm run typecheck`, `npm test`, and `npm run build`.
- Go: `go test ./...`.

### Rollout

- Existing databases migrate on startup; no flag or config change.
- Stats before the deployment are limited to the 1000 rows still present in
  `request_logs`; older pruned requests cannot be recovered.
