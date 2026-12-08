# Design Document: Unified `seavx.db` and Admin Password/JWT Auth

Status: Proposed (spec only — no implementation in this change)
Date: 2026-12-08

## Context & Motivation

Today SeavxRouter keeps state in three places:

1. `~/.seavx/usage.db` (`-usage-db`) — `UsageStore` tables: `usage`,
   `request_logs`, `request_stats`, `compression`, `admin_audit`
   (`internal/httpapi/usage.go`, `logging.go`, `audit.go`).
2. `~/.seavx/keys.db` (`-keys-db`) — tenant API keys in `api_keys`
   (`internal/httpapi/keys.go`).
3. `~/.seavx/auth.jsonc` — upstream provider credentials
   (`internal/auth/auth.go`). This file is **not** in scope; provider
   credentials stay there.

Authentication today has two gaps:

- Inference endpoints (`POST /v1/chat/completions`, `POST /v1/messages`,
  `POST /v1/responses`, `GET /v1/models`) accept the master key from
  `-api-key` or a tenant key (`server.go auth` / `limits`). This works and
  must not change shape for OpenAI-compatible clients.
- The admin panel has **no backend login at all**. The browser stores the
  master key in `localStorage` (`seavx-master-key:v1`) and sends it as
  `Authorization: Bearer …` on every panel request
  (`web/src/contexts/AuthProvider.tsx`, `web/src/lib/apiClient.ts`).
  `AuthProvider.tsx` already documents the intended swap point:
  *"When POST /v1/admin/login lands, replace only the body of `login`"*.

There is no admin password, no session, no JWT, and no cookie anywhere in
the codebase today. This spec designs all of them, plus consolidating the
two SQLite files into one `seavx.db`.

## Decisions

| # | Decision | Choice |
|---|----------|--------|
| 1 | JWT on inference endpoints | **No.** Two separate auth planes (below). Panel JWT/cookie is never accepted on `/v1/chat/completions`, `/v1/messages`, `/v1/responses`. |
| 2 | Request/response bodies in DB | **Never stored.** Only token counts + metadata (including header-derived metadata). |
| 3 | First admin password | **First-run setup wizard in the panel**, guarded when bound to a non-loopback address (see Setup Wizard). |
| 4 | Session/JWT model | **One JWT (24 h) + server-side session row (`jti`)** so logout/revocation takes effect immediately. |
| 5 | Existing DB files | **`seavx.db` starts empty.** `usage.db` / `keys.db` are left untouched on disk; tenant keys must be re-created in the new DB. Rollback = restart with `-db off` (legacy split files). |

## Goals

1. One SQLite file, `~/.seavx/seavx.db`, holding keys, usage, request
   metadata, admin credentials, sessions, and secrets.
2. A real admin login: password → JWT in an `HttpOnly` cookie + revocable
   server-side session, stored in `seavx.db`.
3. Record every chat/messages/responses request as metadata + token counts
   only — never bodies, never credential headers.
4. Keep every existing client working: master Bearer key and tenant keys
   keep working exactly as today for inference; master Bearer remains
   accepted on admin routes for CLI/TUI/script compatibility.
5. No new Go dependencies: password hashing via stdlib `crypto/pbkdf2`,
   JWT HS256 via stdlib `crypto/hmac` + `encoding/base64`.

## Non-Goals

- Moving upstream provider credentials (`auth.jsonc`) into SQLite.
- Multi-admin user management UI (schema allows it; UI ships one admin).
- Refresh-token rotation (single 24 h JWT + session row is the MVP).
- Storing, replaying, or redacting request/response bodies.
- Changing wire formats, routing, compression, or provider engines.

## Auth Planes

| Route group | Accepted credentials |
|---|---|
| `POST /v1/chat/completions`, `POST /v1/messages`, `POST /v1/responses`, `GET /v1/models` | Master Bearer key **or** tenant Bearer key. Panel JWT/cookie: **rejected**. |
| Admin API: `/v1/admin/*`, `/v1/keys`, `/v1/usage`, `/v1/logging*`, `/v1/quota`, `/v1/compression` | Valid panel session (JWT cookie + active `admin_sessions` row) **or** master Bearer key. Tenant keys: `403` (existing `requireMaster` behavior). |
| `POST /v1/admin/setup` | Only while `admin_users` is empty (see wizard guard). |
| `POST /v1/admin/login` | Password (rate-limited). |
| `POST /v1/admin/logout` | Panel session cookie (idempotent). |
| `GET /healthz`, `GET /admin/` SPA shell | Public, as today. |

## Database: `seavx.db`

New flag `-db`, default `~/.seavx/seavx.db`. One `*sql.DB` opened by
`OpenSeavxDB` (WAL, `busy_timeout(5000)`, `MaxOpenConns(1)`, directory
`0700`, file `0600` — the file now contains password hashes and the JWT
signing key). `UsageStore`, `KeyStore`, and the new auth store become
wrappers over this single handle. `-db off` restores today's legacy mode
(`-usage-db` / `-keys-db` split files) as the rollback path.

All schemas use the existing idempotent pattern
(`CREATE TABLE IF NOT EXISTS` + `ensureColumn` migrations).

### New tables (auth)

```sql
CREATE TABLE IF NOT EXISTS admin_users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,          -- pbkdf2-sha256$<iter>$<salt b64>$<hash b64>
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
    jti          TEXT PRIMARY KEY,        -- UUID, equals the JWT `jti` claim
    user_id      INTEGER NOT NULL REFERENCES admin_users(id),
    created_at   TEXT NOT NULL,
    expires_at   TEXT NOT NULL,           -- created_at + 24h
    last_seen_at TEXT,
    revoked_at   TEXT,
    ip           TEXT NOT NULL DEFAULT '',
    user_agent   TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS app_secrets (
    key        TEXT PRIMARY KEY,          -- 'jwt_signing_key', 'setup_token'
    value      TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    ts       TEXT NOT NULL,
    ip       TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    success  INTEGER NOT NULL DEFAULT 0
);
```

### Existing tables carried into `seavx.db`

- **`api_keys`** — unchanged columns (`id`, `name`, `key_hash`, `prefix`,
  `created_at`, `revoked_at`, `budget_usd`, `limit_token`). Plaintext keys
  are still never persisted; lookup stays `SHA-256(token)` + not revoked.
- **`usage`** — billing ledger, unchanged, plus:
  `api_key_id INTEGER REFERENCES api_keys(id)` (`NULL` for master key) and
  `request_id TEXT` (links to `requests.id`).
- **`compression`** — unchanged.
- **`admin_audit`** — unchanged; `actor` now records the real admin
  username for panel sessions, `"master"` for Bearer-master calls, and
  `"system:setup"` for the wizard creation.

### `requests` — replaces `request_logs` + `request_stats`

Those two tables existed only because one kept bodies (pruned to the
newest 1000) and the other kept metadata forever. With bodies never
stored, one metadata table suffices. Rows are small and are never pruned.

```sql
CREATE TABLE IF NOT EXISTS requests (
    id            TEXT PRIMARY KEY,       -- UUID, also returned as X-Request-Id
    ts            TEXT NOT NULL,
    endpoint      TEXT NOT NULL DEFAULT '',   -- chat | messages | responses
    provider      TEXT NOT NULL DEFAULT '',
    model         TEXT NOT NULL DEFAULT '',
    account       TEXT NOT NULL DEFAULT '',   -- upstream account label, not a token
    user          TEXT NOT NULL DEFAULT '',   -- key:<tenant> | X-Seavx-User | bearer hash
    api_key_id    INTEGER REFERENCES api_keys(id),
    status        INTEGER NOT NULL DEFAULT 0,
    duration_ms   INTEGER NOT NULL DEFAULT 0,
    stream        INTEGER NOT NULL DEFAULT 0,
    prompt_tokens     INTEGER NOT NULL DEFAULT 0,  -- input tokens
    cached_tokens     INTEGER NOT NULL DEFAULT 0,  -- cache-read subset of input
    completion_tokens INTEGER NOT NULL DEFAULT 0,  -- output tokens
    thinking_tokens   INTEGER NOT NULL DEFAULT 0,
    total_tokens      INTEGER NOT NULL DEFAULT 0,
    cost_usd      REAL NOT NULL DEFAULT 0,
    request_bytes INTEGER NOT NULL DEFAULT 0,   -- counted, body discarded
    response_bytes INTEGER NOT NULL DEFAULT 0,  -- counted, body discarded
    ip            TEXT NOT NULL DEFAULT '',     -- RemoteAddr
    user_agent    TEXT NOT NULL DEFAULT ''      -- User-Agent header, cap 256 chars
);
-- indexes: (ts), (user, ts), (provider, ts), (duration_ms)
```

## What Is Stored From a Chat Request

Stored:

| Group | Fields |
|---|---|
| Tokens | `prompt_tokens` (input), `cached_tokens` (input cache), `completion_tokens` (output), `thinking_tokens`, `total_tokens`, `cost_usd` (priced at record time) |
| Routing | `endpoint`, `provider`, `model`, `account`, `stream` |
| Identity | `user`, `api_key_id` |
| Result | `status`, `duration_ms`, `request_bytes`, `response_bytes` |
| Header-derived | `ip`, `user_agent`, `request_bytes` (from `Content-Length` or a counting reader) |

Never stored: request body, response body, `Authorization`, `Cookie`,
`X-Api-Key`, or any other credential header. Byte counts are obtained from
a counting `io.Reader`/`ResponseWriter` wrapper that discards content.

## Request Flow: `/v1/chat/completions` → `seavx.db`

Identical for `/v1/messages` and `/v1/responses` (different `endpoint`).

1. **`auth`** — Bearer vs master key (constant-time compare); on miss,
   tenant-key lookup by `key_hash` in `api_keys`, attaching the key to the
   request context; both miss → `401 invalid_api_key`. Panel JWT is not
   consulted here.
2. **`limits`** — tenant keys only: `SpendSince(user, monthStart)` over
   `usage`; budget or token cap exhausted → `429 insufficient_quota`.
3. **`logged`** — create the log entry `{id: UUID, endpoint, user, ip,
   user_agent, request_bytes, started}` in context. The response header
   `X-Request-Id: <id>` is set so clients can correlate.
4. **Handler** (`internal/completions`) — parse `model`/`stream`
   (`SetRequestMeta`), apply compression, route via `MultiBackend`, then
   `SetModel`/`SetAccount`/`SetUsage`. No body capture replaces today's
   `SetResult` response capture.
5. **Record** — the existing batched writer (75 ms / 128 ops) commits:
   `RecordUsage` → `usage` (tokens, `cost_usd`, `api_key_id`, and
   `request_id` read from the log entry in context) and `RecordLog` →
   `requests` (full metadata row). Then `publishLog` fans out to the SSE
   broker for the panel.

## Admin Password Authentication

### Password hashing

PBKDF2-HMAC-SHA256 from the standard library (`crypto/pbkdf2`), 600,000
iterations, 16-byte random salt, 32-byte derived key, stored as
`pbkdf2-sha256$<iterations>$<salt>$<hash>` (base64). Verification is
constant-time. Passwords are never stored or logged in plaintext.

### Setup wizard (first password)

1. While `admin_users` is empty, `GET /v1/admin/me` returns
   `200 {"setup_required": true}`. The SPA renders the wizard instead of
   the lock screen.
2. `POST /v1/admin/setup {"username", "password"}` is accepted **only**
   while `admin_users` is empty; afterwards it returns `409`. It creates
   the admin row, writes audit `admin.setup` (actor `system:setup`), and
   immediately issues a session (step “Login” below) so the operator lands
   in the panel without re-entering the password.
3. Guard: when the listen address is non-loopback, setup additionally
   requires the one-time `setup_token` generated into `app_secrets` at
   first boot and printed to the server log; the wizard form carries it as
   an extra field. Default loopback binds (`127.0.0.1:20128`) need no
   token. The first visitor to an exposed, unconfigured server would
   otherwise own the panel — this closes that hole without changing the
   localhost experience.
4. Recovery: `seavxrouter admin set-password` (hidden terminal prompt)
   rewrites the hash and revokes all sessions. It exists regardless of the
   wizard, for forgotten passwords.

### Login, JWT, cookie, session

```
POST /v1/admin/login {"username", "password"}
  → count login_attempts failures for IP in last 15 min
      ≥ 5 → 429 login_rate_limited        (attempt recorded either way)
  → load admin_users by username → verify PBKDF2 (constant-time)
      fail → record attempt, 401 invalid_credentials (generic message)
  → INSERT admin_sessions (jti = new UUID, expires_at = now + 24h, ip, UA)
  → sign JWT (HS256):
      header  {"alg":"HS256","typ":"JWT"}
      claims  {"iss":"seavxrouter","sub":<user_id>,"username":…,
               "role":"admin","jti":<session jti>,"iat":…,"exp":…}
  → Set-Cookie: seavx_session=<JWT>; HttpOnly; Path=/;
                Max-Age=86400; SameSite=Lax
                (Secure only when the request is HTTPS)
  → audit admin.login (actor = username) → 200 {"expires_at": …}
```

Signing key: 64 random bytes generated on first use into
`app_secrets.jwt_signing_key`. Env `SEAVX_JWT_SECRET`, when set, overrides
the stored key. Risk note: anyone with a copy of `seavx.db` and no env
override can forge tokens — mitigated by `0700` directory / `0600` file
permissions and by preferring the env secret in deployments.

Verification pins `alg=HS256` and compares signatures in constant time
(no alg-confusion), checks `exp`, then loads `admin_sessions` by `jti`:
the row must exist, have no `revoked_at`, and be unexpired. `last_seen_at`
is updated (throttled to at most once a minute per session).

```
POST /v1/admin/logout      → revoked_at = now for the cookie's jti;
                             clear cookie (Max-Age=0); audit admin.logout
POST /v1/admin/password    → verify current password → store new hash →
                             revoke all other sessions → audit admin.password_change
GET  /v1/admin/me          → 200 {username, expires_at} for SPA boot,
                             or {setup_required:true} / 401
```

### Middleware and CSRF

Admin routes accept either credential:

- **Session cookie**: valid JWT + active session row → context carries the
  admin user. State-changing methods (`POST`/`PATCH`/`DELETE`) via cookie
  additionally require the custom header `X-Seavx-Requested: 1`, which the
  same-origin SPA always sends and cross-site forms cannot — this is the
  CSRF defense on top of `SameSite=Lax`.
- **Master Bearer key**: unchanged behavior (`requireMaster` semantics;
  tenant keys still get `403`). Exempt from the CSRF header because it is
  not an ambient browser credential. Used by TUI, CLI, and scripts.

## Frontend Changes

Follow `.agents/rules/web-naming.md` (`PascalCase.tsx`, `useX.ts` hooks,
single-export `export default function`).

- `web/src/pages/.../SetupWizard.tsx` (new): shown when `/v1/admin/me`
  reports `setup_required`; optional setup-token field.
- `web/src/contexts/AuthProvider.tsx`: `login(password)` becomes an async
  `POST /v1/admin/login`; `logout()` calls `POST /v1/admin/logout`; boot
  state comes from `GET /v1/admin/me`. The exported shape
  (`apiKey` → session state) is adjusted here only; `useAdmin` consumers
  stay stable.
- `web/src/lib/apiClient.ts`: drop master-key storage in `localStorage`
  and the manual `Authorization` header for panel calls; rely on the
  same-origin cookie (`credentials: 'same-origin'`) and send
  `X-Seavx-Requested: 1`.
- `web/src/components/LockScreen.tsx`: surface server `401`/`429`
  messages from the login call.
- `web/src/hooks/useSSE.ts` / `streamSSE`: log stream authenticates via
  cookie; no header injection needed.
- Log detail views: remove request/response body sections; show metadata
  and token counts from the unified `requests` row.

## Backend Change Map

- `internal/httpapi/db.go` (new): `OpenSeavxDB`, unified schemas,
  `DefaultDBPath()`.
- `internal/httpapi/server.go`: `Server` holds the shared `*sql.DB` and
  auth store (`WithDB`/`WithAuthStore` options supersede `WithKeys` /
  `WithUsageDBPath` / `WithKeysDBPath` reporting); route registration for
  setup/login/logout/me/password; `auth` (inference, unchanged),
  `adminAuth` (cookie-or-master), `requireMaster` retained.
- `internal/httpapi/usage.go` / `logging.go`: `requests` table replaces
  `request_logs` + `request_stats`; body-capture writer and retention
  pruning are removed; byte counting added; `usage` gains `api_key_id` /
  `request_id`; `/v1/logging*` handlers read metadata rows only
  (`include=all` becomes a no-op for compatibility).
- `internal/httpapi/keys.go`: `KeyStore` over the shared DB;
  `Lookup` also resolves `api_key_id` for attribution.
- `internal/httpapi/admin.go`: status reports `seavx_db_path`/
  `seavx_db_bytes` instead of separate usage/keys paths.
- `internal/httpapi/audit.go`: actor comes from the authenticated admin
  (or `"master"`), no longer hardcoded.
- `internal/httpapi/auth_admin.go` (new): password verify, JWT
  sign/verify, session store, login handlers, rate limiting.
- `internal/dashboard`: open the unified DB (`-db` flag plumbed through
  the TUI options) instead of a separate usage path.
- `main.go`: `-db` flag (default `~/.seavx/seavx.db`, `off` = legacy
  split mode), wiring of the shared DB, `admin set-password` subcommand,
  `key` subcommand accepts `-db` (alias `-keys-db`).

## Rollout

1. **Phase 1 — unified DB:** `seavx.db` created empty on first boot with
   `-db` default; auth behavior unchanged. `-db off` rolls back to the
   legacy files, which are never modified by the new mode. Tenant keys
   from `keys.db` do not carry over (by decision #5) and are re-created
   via panel/CLI.
2. **Phase 2 — admin auth backend:** tables, wizard/setup, login/logout/
   me/password, cookie middleware alongside master Bearer.
3. **Phase 3 — frontend cutover:** panel switches to cookie sessions;
   master key removed from `localStorage`.

Open follow-up (not decided here): whether the setup wizard should also
generate a master API key once at setup time. Inference stays open when
`-api-key` is empty, exactly as today.

## Testing

- Migration/boot: fresh `seavx.db` is created with all tables; `-db off`
  still boots against legacy files; legacy files untouched in new mode.
- Setup: `POST /v1/admin/setup` works once, then `409`; after setup the
  response sets a usable session cookie.
- Login: correct password → cookie + session row; wrong password →
  `401` and a `login_attempts` row; 6th failure within 15 min → `429`.
- JWT: tampered signature, `alg` confusion, and expired tokens rejected;
  token whose session was revoked rejected even before `exp`.
- Planes: tenant key → `403` on admin routes; panel cookie → `401` on
  `/v1/chat/completions`; master Bearer works on both planes.
- CSRF: cookie-authenticated `POST /v1/keys` without
  `X-Seavx-Requested` → `403`; with header → succeeds.
- Recording: a chat completion (streaming and non-streaming) produces one
  `requests` row with correct token counts/provider/model/status/duration
  and byte counts, one `usage` row linked by `request_id`, and stores no
  request/response body anywhere; `X-Request-Id` matches the row id.
- Limits: tenant budget/token exhaustion still enforced from `usage`
  after the DB switch.
- Logout/password change: old cookie stops working immediately; other
  sessions revoked on password change; audit rows carry the real actor.
