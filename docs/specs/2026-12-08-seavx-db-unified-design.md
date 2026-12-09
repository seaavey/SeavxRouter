# Design: Unified `seavx.db` (Keys, Usage, Request Metadata)

Status: Implemented (keys, usage, request metadata, audit, admin auth,
provider toggles and provider credentials)
Date: 2026-12-08
Part of a three-spec split; see
[`2026-12-08-seavx-db-admin-auth-design.md`](2026-12-08-seavx-db-admin-auth-design.md)
for the index. Admin auth lives in
[`2026-12-08-admin-auth-design.md`](2026-12-08-admin-auth-design.md);
provider disable and `hide_except` live in
[`2026-12-08-provider-controls-design.md`](2026-12-08-provider-controls-design.md).

## Context

SeavxRouter keeps state in three places:

1. `~/.seavx/usage.db` (`-usage-db`) — `UsageStore` tables: `usage`,
   `request_logs`, `request_stats`, `compression`, `admin_audit`
   (`internal/httpapi/usage.go`, `logging.go`, `audit.go`).
2. `~/.seavx/keys.db` (`-keys-db`) — tenant API keys in `api_keys`
   (`internal/httpapi/keys.go`).
3. `~/.seavx/auth.jsonc` — upstream provider credentials
   (`internal/auth/auth.go`). Unified mode imports this file once into
   `providers.accounts` (see below) and then deletes it, so the database
   is the only credential store; under `-db off` the file is the store
   again and a login recreates it.

`request_logs` exists only because it stores request/response bodies
(pruned to the newest 1000 rows, `logRetention`); `request_stats` stores
one small metadata row per request forever. With bodies never stored, a
single metadata table is enough.

## Goals

1. One SQLite file, `~/.seavx/seavx.db`, holding keys, usage, request
   metadata, compression stats, audit rows, admin auth tables, and
   provider state.
2. Never store a request body, a response body, or a credential header.
3. Import the important legacy data once, without touching the legacy
   files (see Legacy Import).
4. `-db off` remains a working rollback to the legacy split files.
5. No new Go dependencies (`modernc.org/sqlite` is already in `go.mod`).

## Non-Goals

- Storing, replaying, or redacting request/response bodies.
- Changing wire formats, routing, compression, or provider engines.
- Admin authentication and provider toggles; those are separate specs.

## Flags and modes

New flag `-db`, default `~/.seavx/seavx.db`. `off` or an empty value
selects legacy mode. The sentinel is matched case-insensitively
(`off`, `OFF`); whitespace is trimmed.

| Invocation                            | Mode    | Usage store        | Tenant keys        |
| ------------------------------------- | ------- | ------------------ | ------------------ |
| `-db <path>` (default)                | unified | `seavx.db`         | `seavx.db`         |
| `-db off`                             | legacy  | `-usage-db`        | `-keys-db`         |
| `-db <path>` + `-usage-db off`        | unified | disabled (compat)  | `seavx.db`         |
| `-db <path>` + `-keys-db off`         | unified | `seavx.db`         | disabled (compat)  |
| `-db off` + `-usage-db off`           | legacy  | disabled           | `-keys-db`         |

Rules:

- In unified mode, `-usage-db` and `-keys-db` are **read-only import
  sources**. New writes always go to `seavx.db`. A non-default legacy
  path logs a warning that new data no longer lands there.
- A literal `off`/`""` in either legacy flag still disables that
  subsystem in unified mode, preserving today's behaviour for operators
  who deliberately run without usage tracking or without tenant keys.
  The log notes that the flag is deprecated in unified mode.
- `seavxrouter key` accepts `-db` (alias `-keys-db`) and operates on the
  unified file; in legacy mode it keeps today's behaviour.
- The TUI dashboard (`internal/dashboard`) opens whatever store the
  server mode selected; it never writes.

## Opening the database

`OpenSeavxDB(path) (*DB, error)` returns two handles on the same file:

- **Write handle**: `MaxOpenConns(1)`, `busy_timeout(5000)`,
  `journal_mode(WAL)`, `synchronous(NORMAL)`, the existing
  `wal_autocheckpoint` and `journal_size_limit` pragmas.
- **Read handle**: `MaxOpenConns(4)`, same `busy_timeout` and WAL mode,
  used by panel/dashboard reads (log lists, session lookups, provider
  state).

Both handles enable `foreign_keys` **per connection** (DSN pragma, like
the existing `busy_timeout`/WAL pragmas), not once per pool — with
`database/sql` pooling a one-off `PRAGMA` would only affect whichever
connection happened to serve it. Mutations run only on the write handle.

Permissions: create the directory `0700`. The database file is
`chmod 0600` immediately after open. SQLite creates `-wal` and `-shm`
lazily on the first write, so chmod them after the first schema write
and best-effort on every open; failures are logged, never fatal. The
`0700` directory is the real security boundary — the chmod is defence
in depth, not a guarantee.

Connection discipline:

- Transactions run only on the write handle and code inside a
  transaction may use only its `*sql.Tx` — never the pool.
- `UsageStore.Flush()` / `SpendSince()` (which flushes first) must never
  be called from inside a transaction, or the single write connection
  deadlocks waiting on itself.
- Streaming handlers stream from the SSE broker, never from a held
  `*sql.Rows` cursor.
- Only one serving process is supported. The TUI dashboard is a separate
  read-only connection; WAL plus `busy_timeout` covers it. The provider
  state cache is per-process (see the provider-controls spec).

All schemas use the existing idempotent pattern (`CREATE TABLE IF NOT
EXISTS` + `ensureColumn` migrations).

## Schema

### `api_keys` (unchanged)

Columns: `id`, `name` (UNIQUE), `key_hash` (UNIQUE), `prefix`,
`created_at`, `revoked_at`, `budget_usd`, `limit_token`. Plaintext keys
are never persisted; lookup stays `SHA-256(token)` + not revoked.
`DELETE /v1/keys/{id}` revokes, it does not delete the row.

### `usage`

Unchanged columns plus:

```sql
ALTER TABLE usage ADD COLUMN api_key_id INTEGER REFERENCES api_keys(id) ON DELETE SET NULL;
ALTER TABLE usage ADD COLUMN request_id TEXT;   -- links to requests.id
```

`api_key_id` is `NULL` for the master key and for unknown attribution.
Index: `usage(request_id)`, `usage(user, ts)` for `SpendSince`.

### `requests` — replaces `request_logs` + `request_stats`

```sql
CREATE TABLE IF NOT EXISTS requests (
    id            TEXT PRIMARY KEY,             -- UUID, also the X-Request-Id
    ts            TEXT NOT NULL,                -- 2006-01-02T15:04:05Z (UTC)
    endpoint      TEXT NOT NULL DEFAULT '',     -- chat | messages | responses
    provider      TEXT NOT NULL DEFAULT '',
    model         TEXT NOT NULL DEFAULT '',
    account       TEXT NOT NULL DEFAULT '',     -- upstream account label, not a token
    user          TEXT NOT NULL DEFAULT '',     -- key:<tenant> | X-Seavx-User | bearer hash
    api_key_id    INTEGER REFERENCES api_keys(id) ON DELETE SET NULL,
    status        INTEGER NOT NULL DEFAULT 0,
    duration_ms   INTEGER NOT NULL DEFAULT 0,
    stream        INTEGER NOT NULL DEFAULT 0,
    prompt_tokens     INTEGER NOT NULL DEFAULT 0,
    cached_tokens     INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    thinking_tokens   INTEGER NOT NULL DEFAULT 0,
    total_tokens      INTEGER NOT NULL DEFAULT 0,
    cost_usd      REAL NOT NULL DEFAULT 0,
    request_bytes  INTEGER NOT NULL DEFAULT 0,
    response_bytes INTEGER NOT NULL DEFAULT 0,
    ip            TEXT NOT NULL DEFAULT '',
    user_agent    TEXT NOT NULL DEFAULT ''      -- capped at 256 chars
);

CREATE INDEX IF NOT EXISTS requests_ts          ON requests(ts);
CREATE INDEX IF NOT EXISTS requests_user_ts     ON requests(user, ts);
CREATE INDEX IF NOT EXISTS requests_provider_ts ON requests(provider, ts);
CREATE INDEX IF NOT EXISTS requests_duration    ON requests(duration_ms);
CREATE INDEX IF NOT EXISTS requests_key_ts      ON requests(api_key_id, ts);
```

Retention: metadata rows are never pruned. `ip` and `user_agent` are
cleared by the hourly maintenance once the row is older than **30 days**
(`UPDATE requests SET ip='', user_agent='' WHERE ts < ?`). This is a new
PII policy: the legacy `request_stats` table never stored either field,
and `request_logs` was pruned at 1000 rows, so "forever" is new.
`requests` has no body columns at all.

### `compression`

Unchanged.

### `admin_audit`

Unchanged columns (`id`, `ts`, `actor`, `action`, `target`, `detail`).
`actor` carries the admin username for panel sessions, `"master"` for
master-Bearer calls, and `"system:setup"` for the first-run wizard.

### `admin_users`

```sql
CREATE TABLE IF NOT EXISTS admin_users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,   -- pbkdf2-sha256$<iter>$<salt b64>$<hash b64>
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
```

### `admin_sessions` (opaque session tokens, no JWT)

```sql
CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash   TEXT PRIMARY KEY,   -- hex SHA-256 of the cookie token
    user_id      INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    created_at   TEXT NOT NULL,
    expires_at   TEXT NOT NULL,      -- created_at + 24h
    last_seen_at TEXT,
    revoked_at   TEXT,
    ip           TEXT NOT NULL DEFAULT '',
    user_agent   TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS admin_sessions_expires ON admin_sessions(expires_at);
CREATE INDEX IF NOT EXISTS admin_sessions_user    ON admin_sessions(user_id, revoked_at);
```

The raw cookie token is never stored, only its SHA-256. There is no
signing key, no `jwt_signing_key` row, and no `SEAVX_JWT_SECRET`.

### `app_secrets`

```sql
CREATE TABLE IF NOT EXISTS app_secrets (
    key        TEXT PRIMARY KEY,   -- 'setup_token', 'legacy_import_v1', 'auth_import_v1'
    value      TEXT NOT NULL,
    created_at TEXT NOT NULL
);
```

### `login_attempts`

```sql
CREATE TABLE IF NOT EXISTS login_attempts (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    ts       TEXT NOT NULL,
    ip       TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',   -- matched admin, '' when none
    success  INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS login_attempts_ip_ts ON login_attempts(ip, ts);
CREATE INDEX IF NOT EXISTS login_attempts_ts    ON login_attempts(ts);
```

### `providers` (operator state plus credentials)

```sql
CREATE TABLE IF NOT EXISTS providers (
    name        TEXT PRIMARY KEY,          -- canonical provider name
    type        TEXT NOT NULL DEFAULT '',  -- builtin | custom (last known)
    disabled    INTEGER NOT NULL DEFAULT 0,
    disabled_at TEXT,                      -- first disable time; NULL while enabled
    updated_at  TEXT NOT NULL,
    updated_by  TEXT NOT NULL DEFAULT '',  -- admin username, or "master"
    accounts    TEXT NOT NULL DEFAULT '[]' -- stored credentials (JSON array)
);
```

Rows are upserted on the first toggle or credential write and kept after
re-enable (`disabled` flips to 0, `disabled_at` clears). `accounts` holds
the same JSON array `auth.jsonc` used to hold, so a provider row carries
both its operator toggle and its credentials; deleting the provider
deletes the row. `accounts` is added to pre-existing databases by a
`pragma_table_info` check (`CREATE TABLE IF NOT EXISTS` does not alter an
existing table). Semantics live in the provider-controls spec.

## Maintenance

The batched writer prunes, at startup and once an hour:

- `admin_sessions` rows expired for more than 7 days (revoked or not);
- `login_attempts` older than 30 days;
- `requests.ip` / `requests.user_agent` older than 30 days.

`requests` rows and `usage` rows are never pruned.

## Legacy Import

The first unified boot imports the important subset once. Import order
matters: keys first, so `usage` and `requests` rows can be attributed.

### Trigger and safety

- Runs only in unified mode, when the target tables are empty and the
  `legacy_import_v1` marker is absent/incomplete.
- Each source imports inside its own `BEGIN IMMEDIATE` transaction. The
  marker and the target-table emptiness are re-checked **inside** that
  transaction, so two processes booting at once produce exactly one
  import (the second waits on the write lock, then sees the marker).
- Legacy files are copied to a private `0700` temp directory (including
  `-wal` / `-shm` when present) and the copy is opened. This avoids two
  problems: a read-only open of a WAL database that needs crash recovery
  fails, and the original files are guaranteed untouched. The temp copy
  is deleted afterwards.
- Failure is soft per source: missing file → status `absent`; corrupt or
  unreadable → status `failed` with a warning and an empty source; the
  server still boots. `failed` sources are retried on the next boot
  (their transaction rolled back, so the target is still empty).
- `app_secrets.legacy_import_v1` stores a JSON status document
  (`keys`, `usage`, `requests`, `compression`, `audit`, each
  `done|absent|failed` plus row counts, and `done_at` when every source
  is done/absent). The import is skipped once complete.

### What is imported

| Source (`usage.db` / `keys.db`) | Target (`seavx.db`) | Kept | Dropped |
| --- | --- | --- | --- |
| `api_keys` | `api_keys` | **All rows, IDs preserved**: `key_hash`, `prefix`, `created_at`, `revoked_at`, `budget_usd`, `limit_token` | — (no plaintext exists to migrate) |
| `usage` | `usage` | All rows: `ts`, provider/model/endpoint/user, token counts, `cost_usd`; `api_key_id` derived from `user = "key:<name>"` when that key exists, else `NULL` | `usage.id` (nothing references it); `request_id` (no counterpart → `NULL`) |
| `request_stats` | `requests` | All rows: metadata + token counts + byte counts; `id` kept when non-empty, generated UUID when empty; `api_key_id` derived from `user` exactly like `usage` | — (rows with a duplicate non-empty `id` are skipped and counted) |
| `compression` | `compression` | All rows | — |
| `admin_audit` | `admin_audit` | All rows (`ts`, actor, action, target, detail) | — |
| `request_logs` | — | Nothing | **The whole table**: bodies and its detail rows. Metadata survives via `request_stats`; rows from before `request_stats` was populated may have empty later-added columns (accepted loss, logged with counts) |
| `auth.jsonc` | `providers.accounts` | Every account, one row per provider, same merge/identity rules as the file store | — |

- Imported `request_stats.response_bytes` / `request_bytes` keep the
  legacy meaning (handler bytes, uncompressed). New rows use the wire
  semantics defined below; both are byte counts of the same kind in
  practice because the server does not gzip HTTP responses today.
- Revoked keys are imported too — history attribution stays joinable
  and the rows are cheap.
- The usage/keys import never reads, copies, or modifies `auth.jsonc`.
  Provider credentials are imported separately, guarded by the
  `app_secrets` row `auth_import_v1`: the file is parsed once, its
  accounts copied into `providers.accounts`, and the file is then
  deleted so it cannot become a stale copy that edits no longer reach.
  An unreadable file is kept and retried on the next boot. The marker
  stores a `sha256` fingerprint of the imported content, so an older
  "done" marker without one (or a boot with no file) does not suppress a
  later import. Because the file is gone afterwards, a provider deleted
  from the panel does not come back on the next boot.

### Rollback caveat

`-db off` restores the legacy files exactly as they were before the
switch, so it is lossless only for pre-switch data. Anything written
while unified mode was active (new tenant keys, usage, audit rows,
provider toggles, provider credentials, admin credentials/sessions)
lives only in `seavx.db` and is never written back. Rolling back drops it
from the running server's view. Admin credentials and provider toggles
have no legacy equivalent; credentials fall back to `auth.jsonc` as it
was before the switch. See the auth spec for the legacy-mode behaviour.

## What Is Stored From a Chat Request

| Group          | Fields |
| -------------- | ------ |
| Tokens         | `prompt_tokens` (input), `cached_tokens` (input cache), `completion_tokens` (output), `thinking_tokens`, `total_tokens`, `cost_usd` (priced at record time) |
| Routing        | `endpoint`, `provider`, `model`, `account`, `stream` |
| Identity       | `user`, `api_key_id` |
| Result         | `status`, `duration_ms`, `request_bytes`, `response_bytes` |
| Header-derived | `ip`, `user_agent` (capped at 256 chars) |

Never stored: request body, response body, `Authorization`, `Cookie`,
`X-Api-Key`, or any other credential header.

## Byte Counting and Request IDs

- `request_bytes`: bytes read from the request body through a counting
  `io.Reader` wrapping `r.Body` in the `logged` middleware.
  `Content-Length` is a hint only and is never trusted.
- `response_bytes`: bytes written by the handler, counted by a
  `ResponseWriter` wrapper that discards content. It **must** keep
  `Flush()` — `/v1/logging/stream` does `w.(http.Flusher)` and returns
  `500 streaming_unsupported` when the assertion fails
  (`internal/httpapi/logging.go`), and streaming completions do the same.
  Reuse the existing `logResponseWriter` pattern and implement
  `Flush()`; add `ReadFrom` if `io.Copy` paths are introduced.
- `X-Request-Id` is always the server-generated UUID stored in
  `requests.id`. A client-supplied value is ignored.
- Streaming responses are never captured; status, duration, and token
  usage come from the handler and the log entry.

## Request Flow: `/v1/chat/completions` → `seavx.db`

Identical for `/v1/messages` and `/v1/responses` (different `endpoint`).

1. **`auth`** — Bearer vs master key (constant-time compare); on miss,
   tenant-key lookup by `key_hash`, attaching the key (including
   `api_key_id`) to the request context; both miss → `401
   invalid_api_key`. Panel sessions are not consulted here.
2. **`limits`** — tenant keys only: `SpendSince(user, monthStart)` over
   `usage`; budget or token cap exhausted → `429 insufficient_quota`.
3. **`logged`** — create the log entry `{id: UUID, endpoint, user, ip,
   user_agent, started}` in context; wrap the body and response writer
   with byte counters; set `X-Request-Id`.
4. **Handler** (`internal/completions`) — parse `model`/`stream`
   (`SetRequestMeta`), apply compression, route via `MultiBackend`, then
   `SetModel`/`SetAccount`/`SetUsage`. No body capture replaces today's
   `SetResult`.
5. **Record** — the existing batched writer (75 ms / 128 ops) commits:
   `RecordUsage` → `usage` (tokens, `cost_usd`, `api_key_id`, and
   `request_id` from the log entry in context) and `RecordLog` →
   `requests`. Then `publishLog` fans out to the SSE broker.

## Backend Change Map

- `internal/httpapi/db.go` (new): `OpenSeavxDB` (write + read handles,
  WAL, foreign keys, permissions), unified schemas, `DefaultDBPath()`,
  the legacy importer (`copy → open copy → per-source BEGIN IMMEDIATE →
  marker inside tx`), and the maintenance job (`admin_sessions`,
  `login_attempts`, `requests` PII redaction).
- `internal/httpapi/usage.go` / `logging.go`: `requests` replaces
  `request_logs` + `request_stats`; body capture, `maxLogBody`, and
  retention pruning are removed; byte counting added; `usage` gains
  `api_key_id` / `request_id`; `/v1/logging*` handlers read metadata
  rows only (`include=all` becomes a no-op for compatibility).
- `internal/httpapi/keys.go`: `KeyStore` over the shared DB; `Lookup`
  also resolves `api_key_id` for attribution.
- `internal/httpapi/admin.go`: status reports `seavx_db_path` /
  `seavx_db_bytes`; keeps the `usage_db` / `keys_db` booleans (they
  still mean "subsystem enabled") and drops `usage_db_path`,
  `usage_db_bytes`, `keys_db_path`, `keys_db_bytes`, and
  `log_retention`.
- `internal/httpapi/audit.go`: `actor` comes from the authenticated
  admin (or `"master"`), no longer hardcoded.
- `internal/dashboard`: open the unified DB instead of only
  `-usage-db`; read-only.
- `main.go`: `-db` flag, mode matrix, wiring of the shared DB, legacy
  path warnings; `key` subcommand accepts `-db`.

Frontend (this spec only):

- `web/src/lib/apiTypes.ts`: `AdminStorage` becomes
  `{ seavx_db_path?, seavx_db_bytes?, metadata_retention_days? }`;
  `AdminStatus` keeps `usage_db` / `keys_db`, drops `log_retention`.
- `web/src/pages/settings/StorageCard.tsx`: one "Database" row instead
  of "Usage DB" / "Keys DB"; replace "Retensi body log — N request
  terbaru" (no longer true) with "Retensi metadata: permanen; IP dan
  user-agent dianonimkan setelah 30 hari".
- `web/src/pages/dashboard/HealthAlerts.tsx`: the `usage_db === false`
  / `keys_db === false` checks stay valid because the booleans remain.
- Log detail views: remove request/response body sections; show
  metadata and token counts from `requests`.

## Testing

- Fresh `seavx.db` is created with all tables, indexes, and foreign
  keys; `-db off` still boots against legacy files; legacy files are
  untouched in unified mode.
- Mode matrix: `-db off`, `-usage-db off` in unified mode, and a
  non-default `-usage-db` path all behave as specified and log the
  deprecation warning.
- Legacy import: seeded `usage.db`/`keys.db` → keys keep IDs/hashes and
  authenticate; budgets still enforce against imported spend;
  `usage`/`compression`/`admin_audit` counts match; `request_stats`
  lands with generated IDs where empty; no `request_logs` body string
  exists anywhere in `seavx.db`; second boot imports nothing.
- Import concurrency: two processes boot simultaneously → exactly one
  import, no duplicate rows.
- Import robustness: a legacy DB with an unflushed WAL (simulated
  crash) imports successfully from the copy; a corrupt file logs a
  warning and boots empty.
- Recording: a chat completion (streaming and non-streaming) produces
  one `requests` row with correct token counts/provider/model/status/
  duration/bytes, one `usage` row linked by `request_id`, no body
  anywhere, and an `X-Request-Id` equal to the row id.
- Streaming still flushes: `/v1/logging/stream` and streaming
  completions work through the counting writer.
- Maintenance: expired sessions, old login attempts, and `ip` /
  `user_agent` older than 30 days are cleared; recent rows survive.
- Limits: tenant budget/token exhaustion still enforced from `usage`
  after the DB switch.
- `-db off` after unified boot sees only the pre-import legacy data.

## Rollout

Phase 1 only: `seavx.db` is created empty on first boot with `-db`
default; auth behaviour unchanged (master Bearer); the one-time legacy
import runs. Reverting to `-db off` restores the legacy files (see the
rollback caveat). Admin auth and provider controls ship in their own
specs.
