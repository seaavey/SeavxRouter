# Design: Admin Password Login and Opaque Session Tokens

Status: Proposed (spec only — no implementation in this change)
Date: 2026-12-08
Part of a three-spec split; see
[`2026-12-08-seavx-db-admin-auth-design.md`](2026-12-08-seavx-db-admin-auth-design.md)
for the index. Storage lives in
[`2026-12-08-seavx-db-unified-design.md`](2026-12-08-seavx-db-unified-design.md).

## Context

The admin panel has **no backend login**. The browser stores the master
key in `localStorage` (`seavx-master-key:v1`, `web/src/lib/apiClient.ts`)
and sends it as `Authorization: Bearer …` on every panel request
(`web/src/contexts/AuthProvider.tsx`). `AuthProvider.tsx` documents the
intended swap point:

> When one lands (e.g. POST /v1/admin/login returning a token), replace
> only the body of `login` below with that request and store the
> returned token via `setStoredApiKey`.

There is no admin password, session, token, or cookie in the codebase
today. Inference endpoints (`POST /v1/chat/completions`, `POST
/v1/messages`, `POST /v1/responses`, `GET /v1/models`) accept the master
key from `-api-key` or a tenant key (`server.go auth` / `limits`) and
must keep working exactly as today.

## Decisions

| # | Decision | Choice |
| - | -------- | ------ |
| 1 | Session credential | **Opaque 256-bit token in an `HttpOnly` cookie**, SHA-256 stored server-side. No JWT, no signing key, no alg-confusion surface. |
| 2 | Revocation | Server-side row, so logout and password change take effect immediately. |
| 3 | Login input | **Password only** (one admin in the MVP). `username` is optional in the body and required only if more than one admin row exists. |
| 4 | First admin password | First-run setup wizard guarded by a one-time setup token, **always** required (loopback included; a loopback bind can sit behind a same-host reverse proxy). |
| 5 | Master Bearer on admin routes | Still accepted while `-api-key` is set (TUI/CLI/scripts). An unset master key never opens the admin plane. |
| 6 | `-db off` (legacy mode) | Admin auth is **unavailable**: panel falls back to today's master-key mode. Rollback restores pre-switch behaviour exactly. |
| 7 | Inference plane | Panel token/cookie is **never** accepted on `/v1/chat/completions`, `/v1/messages`, `/v1/responses`, `/v1/models`. |

## Non-Goals

- Multi-admin user management UI (the schema allows it; the UI ships one
  admin).
- Refresh-token rotation or sliding expiry (one 24 h session is the MVP).
- Email or self-service password reset; recovery is the local CLI.
- Remember-me beyond the fixed 24 h cookie.

## Auth Planes

Unified mode (`-db <path>`):

| Route group | Accepted credentials |
| --- | --- |
| `POST /v1/chat/completions`, `POST /v1/messages`, `POST /v1/responses`, `GET /v1/models` | Master Bearer key **or** tenant Bearer key. Panel cookie: **rejected** (`401`). |
| Admin API: `/v1/admin/*`, `/v1/keys`, `/v1/usage`, `/v1/logging*`, `/v1/quota`, `/v1/compression` | Valid panel session (cookie) **or** master Bearer key when `-api-key` is set. Tenant keys: `403 admin_key_required`. With no master key configured, only a session is accepted. |
| `POST /v1/admin/setup` | Only while `admin_users` is empty, plus the setup token. |
| `POST /v1/admin/login` | Password (rate-limited). |
| `POST /v1/admin/logout` | Panel session cookie (idempotent). |
| `GET /v1/admin/me` | Public; reports `admin_auth` / `setup_required`. |
| `GET /healthz`, `GET /admin/` SPA shell | Public, as today. |

Legacy mode (`-db off`): admin routes keep today's wiring
(`s.auth(s.requireMaster(...))`), and the auth endpoints below return
`501`. See Legacy Mode.

Admin routes do not run the inference `auth` middleware: `adminAuth`
resolves the credential itself, so a cookie-only browser request is not
rejected by the Bearer check first.

## Password Hashing

PBKDF2-HMAC-SHA256 from the standard library (`crypto/pbkdf2`, available
in Go 1.27 — no new dependency), 600,000 iterations, 16-byte random
salt, 32-byte derived key, stored as:

```
pbkdf2-sha256$<iterations>$<salt-base64>$<hash-base64>
```

Verification is constant-time (`subtle.ConstantTimeCompare`). Passwords
are never stored or logged in plaintext.

Policy: at least 12 characters, at most 1024 bytes (bounding the PBKDF2
input). Usernames are trimmed and lowercased on write and lookup,
validated against `[a-z0-9._-]{3,64}`; the setup wizard defaults to
`admin`.

Every login attempt runs exactly one PBKDF2 verification, including when
no admin exists or the supplied username does not match, using a
precomputed dummy hash with the same parameters. Response timing must
not reveal whether an admin row exists or which username matched.

## First-Run Setup

1. While `admin_users` is empty, `GET /v1/admin/me` returns
   `200 {"admin_auth":"session","setup_required":true,"setup_token_required":true}`.
   The SPA renders the wizard instead of the lock screen.
2. The setup token is 32 random bytes (base64url, 43 chars), stored in
   `app_secrets.setup_token`, and **printed to the server log on every
   boot while `admin_users` is empty** with a distinct banner. If the
   row is missing, it is regenerated. Printing only on the very first
   boot would leave an operator who missed the line with no way in.
3. `POST /v1/admin/setup {"username","password","setup_token"}`:
   - `username` is optional and defaults to `admin`.
   - The token is compared in constant time. Missing/wrong token →
     `403 invalid_setup_token`.
   - The emptiness check and the insert run in one write transaction
     with `INSERT … SELECT … WHERE NOT EXISTS (SELECT 1 FROM
     admin_users)`, so two concurrent setups cannot both succeed. A
     second call afterwards → `409 admin_already_initialized`.
   - It creates the admin row, deletes the setup token, writes audit
     `admin.setup` (actor `system:setup`), and immediately issues a
     session (see Login) so the operator lands in the panel without
     re-entering the password.
   - Rate-limited per IP (see Rate Limiting) as cheap hygiene.
4. Recovery: `seavxrouter admin set-password` (hidden terminal prompt)
   **creates the admin row when none exists** and rewrites the hash
   otherwise, then revokes every session and deletes any leftover setup
   token. This is the escape hatch when the setup token is lost; it
   requires local access to the DB file.

## Login (password only)

```
POST /v1/admin/login {"password"}            # username optional
  → 0 admins        → 409 {"code":"setup_required"}
  → 1 admin, no username → verify against that row
  → >1 admins, no username → 400 {"code":"username_required"}
  → >1 admins + username → verify that row
```

Steps:

1. Reject while an unexpired per-IP rate-limit window is active
   (`429 login_rate_limited` + `Retry-After`); the rejected attempt is
   **not** recorded, so an attacker cannot keep extending the window.
2. Acquire the global verification semaphore. Capacity is 2 concurrent
   PBKDF2 verifications; when full, respond `429 login_busy` with
   `Retry-After: 1` instead of queueing unbounded CPU. (600k iterations
   is deliberately expensive; an unauthenticated endpoint must not be
   a CPU amplifier.)
3. Load the target admin row (or use the dummy hash), verify, and
   record the attempt in `login_attempts` (`ts`, `ip`, matched
   `username` or `''`, `success`). On success, clear the IP's failure
   window.
4. On failure → `401 invalid_credentials` (generic message).
5. On success: create the session, set the cookie (see Cookie), audit
   `admin.login` (actor = the admin username), and return
   `200 {"expires_at":"…","username":"…"}`.

Rate limiting: count **failed** verifications in the last 15 minutes by
client IP. `>= 5` → `429 login_rate_limited` with `Retry-After: 900`.
`X-Forwarded-For` is honored only from a loopback peer or a
`-trusted-proxies` CIDR; otherwise it is ignored and cannot be spoofed.
Behind an untrusted proxy every client shares the proxy's IP, so
operators exposing the panel that way must configure `-trusted-proxies`;
this is logged at startup.

## Session Model

```
POST /v1/admin/logout   → revoke the cookie's session; clear cookie;
                          audit admin.logout; 204 (idempotent)
POST /v1/admin/password → {"current_password","new_password"}; verify
                          current; store new hash; revoke every other
                          session; audit admin.password_change
GET  /v1/admin/me       → 200 for a session: {admin_auth:"session",
                          setup_required:false, username, expires_at}
                        → 200 while unconfigured: {admin_auth:"session",
                          setup_required:true, setup_token_required:true}
                        → 401 admin_session_required (no/invalid cookie;
                          a stale cookie is cleared)
```

- Token: 32 random bytes, base64url (43 chars). The cookie carries the
  raw token; the DB stores `hex(SHA-256(token))` as
  `admin_sessions.token_hash`. The raw token is never stored or logged.
- Lookup hashes the cookie value and loads the row. The row must exist,
  have no `revoked_at`, and have `expires_at > now` (fixed-width UTC
  text from `usageTimestampLayout`, so text comparison is valid).
- `expires_at = created_at + 24h`. `last_seen_at` is updated at most
  once per minute per session, on the write handle, best-effort.
- At most 10 active sessions per user. A new login revokes the oldest
  active sessions beyond the cap.
- Maintenance deletes sessions expired for more than 7 days.
- There is no signing key and no `SEAVX_JWT_SECRET`. `app_secrets` only
  holds `setup_token` and the import marker.

## Cookie

```
Set-Cookie: seavx_session=<token>; HttpOnly; Path=/; Max-Age=86400;
            SameSite=Lax
            (+ Secure when r.TLS != nil, or when X-Forwarded-Proto: https
             comes from a trusted proxy)
```

- The cookie is never `Secure` over plaintext. Serving the panel over
  plaintext on a non-loopback bind logs a warning: the password and the
  cookie travel in clear.
- Name is `seavx_session`, not `__Host-`: the server supports plaintext
  loopback, where browsers reject `__Host-`/`Secure` cookies. It still
  uses `Path=/` and no `Domain`, which is the part that matters.
- Every auth response sends `Cache-Control: no-store`.
- When a request carries an invalid, expired, or revoked cookie, the
  response clears it (`Max-Age=0`, same attributes) so the SPA stops
  resending a dead token.
- SameSite=Lax is safe only while every state-changing endpoint is
  POST/PATCH/DELETE. This is a rule: **no admin GET may mutate state.**

## CSRF and CORS

- Cookie-authenticated `POST`/`PATCH`/`DELETE` additionally require
  `X-Seavx-Requested: 1`, which the same-origin SPA always sends and
  cross-site forms cannot. Login/setup are exempt (no session yet), and
  master-Bearer calls are exempt (not an ambient browser credential).
- No CORS headers are emitted for `/v1/admin/*` or the inference API by
  default. A permissive `Access-Control-Allow-Origin` — especially with
  `Allow-Credentials` — would silently disable the header defence.
  Cross-origin access stays an explicit opt-in setting, documented as
  weakening CSRF protection; wildcard origin plus credentials is never
  allowed.

## `adminAuth` Middleware

`adminAuth` replaces the `auth` + `requireMaster` pair on admin routes
and resolves exactly one credential:

1. **Session cookie** — valid token + active row → admin user in
   context. Mutating cookie requests require `X-Seavx-Requested: 1`
   (`403 csrf_header_required` otherwise).
2. **Master Bearer key**, only when `-api-key` is configured —
   constant-time compare, same semantics as today's `requireMaster`.
3. **Tenant Bearer key** — looked up by hash and rejected with `403
   admin_key_required`.
4. **Unknown Bearer** → `401 invalid_api_key`; no credentials → `401
   admin_auth_required`.

Additional rules:

- With no master key configured, a Bearer header grants nothing; only a
  session is accepted. An open-for-inference server still has a closed
  admin plane.
- `request` logging (`slog.Info("request", …)`) currently lives in
  `auth`; `adminAuth` must keep an equivalent access log so admin
  traffic does not disappear from logs.
- Key management (`/v1/keys`) follows the same rule. `requireKeysAdmin`
  currently demands `-api-key`; under `adminAuth` a valid session may
  manage keys even when no master key is configured. The original
  rationale ("an open server must never mint keys") still holds: an open
  server has no session and no master key, so `adminAuth` rejects the
  request before the handler runs.
- `admin_audit.actor` comes from the context: the admin username for a
  session, `"master"` for master Bearer.

## Legacy Mode (`-db off`)

This is the rollback path and must restore pre-switch behaviour exactly:

- Admin routes keep today's `s.auth(s.requireMaster(...))` wiring and
  `/v1/keys` keeps `requireKeysAdmin` (requires `-api-key`).
- `GET /v1/admin/me` returns
  `200 {"admin_auth":"unavailable","setup_required":false}` so the SPA
  can branch without treating it as an error.
- `POST /v1/admin/login|setup|logout|password` return
  `501 {"code":"admin_auth_unavailable"}`.
- The SPA then runs in **legacy master-key mode**: it shows the
  master-key lock screen and stores the key in `localStorage` exactly as
  today. No cookie is issued or consulted.
- Provider disable still works in legacy mode through its file-backed
  store (see the provider-controls spec).

## Endpoint Summary

| Endpoint | Unified | Legacy |
| --- | --- | --- |
| `GET /v1/admin/me` | `200` session/setup, `401` when unlocked | `200` `admin_auth:"unavailable"` |
| `POST /v1/admin/setup` | `200` + cookie, `403` token, `409` initialized, `429` | `501` |
| `POST /v1/admin/login` | `200` + cookie, `401`, `429`, `409` setup | `501` |
| `POST /v1/admin/logout` | `204` | `501` |
| `POST /v1/admin/password` | `204`, `401`, `403` current password | `501` |

## Frontend Changes

Follow `.agents/rules/web-naming.md` (`PascalCase.tsx`, `useX.ts` hooks,
single-export files use `export default function`).

- `web/src/pages/setup/SetupWizard.tsx` (new): shown when `/v1/admin/me`
  reports `setup_required`. Fields: username (default `admin`,
  editable), password, confirm, setup token (shown because
  `setup_token_required` is true). Posts `/v1/admin/setup`; on success
  the cookie is already set and the panel proceeds.
- `web/src/contexts/AuthProvider.tsx`: becomes mode-aware.
  ```ts
  interface AuthContextValue {
    mode: "session" | "legacy-master-key"
    username: string | null
    apiKey: string | null          // legacy mode only
    isAuthenticated: boolean
    isAdmin: boolean
    login: (password: string) => Promise<void>
    logout: () => Promise<void>
  }
  ```
  Boot state comes from `GET /v1/admin/me`. In session mode `login` posts
  the password and does not store it; in legacy mode it keeps today's
  `setStoredApiKey` behaviour. `useAuth`/`useAdmin` consumers stay
  stable; `AuthProvider.test.tsx` is updated.
- **Boot order** (`web/src/Router.tsx`, `web/src/lib/queries.ts`): the
  `/v1/admin/me` query runs before the existing `probe` (`api.quota`)
  query. Order: `/me` → `admin_auth:"unavailable"` → legacy master-key
  lock screen; `setup_required` → wizard; `401` → login; otherwise run
  the probe and render the app. Without this ordering a fresh server
  shows the lock screen before the wizard.
- `web/src/components/LockScreen.tsx`: one password field in session
  mode (label "Kata sandi admin"); the master-key field only in legacy
  mode. Surface `401`, `429` (including `Retry-After`), and network
  errors from the login call; disable the button while busy.
- `web/src/lib/apiClient.ts`: panel calls always use
  `credentials: 'same-origin'` and send `X-Seavx-Requested: 1` on
  mutations. Keep sending `Authorization` only when a legacy key is
  stored, so dual mode needs no request-time branching. On a `401`, do
  not redirect from the client; emit an auth-lost event and let the
  Router show the lock screen.
- **Purge the old secret**: when session mode is detected, call
  `setApiKey(null)` once to remove `seavx-master-key:v1` from
  `localStorage`. Merely stopping new writes leaves the old master key
  sitting in the browser, which is the risk this change removes.
- `web/src/hooks/useSSE.ts` / `streamSSE`: rely on the same-origin
  cookie, no header injection; a `401` stops the stream and emits the
  auth-lost event instead of reconnecting forever.
- Tests: `AuthProvider.test.tsx`, Router boot-gate test (wizard vs lock
  vs legacy), LockScreen rate-limit message.

## Backend Change Map

- `internal/auth_admin.go` (new, package `httpapi`): PBKDF2 hash/verify,
  dummy hash, session store (`Create`, `Lookup`, `Revoke`,
  `RevokeOthers`, `Touch`, `Prune`), setup/login/logout/me/password
  handlers, per-IP rate limiter, global verification semaphore, cookie
  helpers.
- `internal/httpapi/db.go`: the `admin_users` / `admin_sessions` /
  `app_secrets` / `login_attempts` tables and their statements (see the
  DB spec).
- `internal/httpapi/server.go`: route registration for
  setup/login/logout/me/password; admin routes switch from
  `auth(requireMaster(h))` to `adminAuth(h)`; `requireMaster` stays for
  the master-only checks inside `adminAuth`; legacy wiring preserved;
  `-trusted-proxies` plumbed in.
- `internal/httpapi/admin.go`: status `auth_enabled` unchanged; audit
  actor from the authenticated admin.
- `main.go`: `-trusted-proxies` (comma-separated CIDRs, empty default),
  `admin set-password` subcommand, plaintext-panel warning.
- `internal/httpapi/audit.go`: no schema change; actor is now real.

## Testing

- Setup: token printed on **every** boot while unconfigured; missing or
  wrong token → `403`; exactly one of two concurrent setups succeeds;
  token row deleted afterwards; response sets a usable cookie; a second
  setup → `409`; `admin set-password` creates the first admin when none
  exists.
- Login: one admin + password → cookie + session row; wrong password →
  `401` + attempt row; 6th failure in 15 min → `429` with `Retry-After`;
  a rejected attempt does not extend the window; success clears the
  window; unknown username with multiple admins → dummy verify + `401`;
  no username with multiple admins → `400 username_required`.
- Timing: no-admin and unknown-username paths take the same PBKDF2 cost
  as a real verification.
- DoS: concurrent logins beyond the semaphore get `429 login_busy`, not
  unbounded CPU.
- Sessions: forged/tampered/unknown token → `401`; revoked → `401`;
  expired → `401`; a session survives a server restart (hash persists);
  logout is idempotent; password change revokes other sessions but
  keeps the current one; the 11th login revokes the oldest.
- Cookie: `Secure` only over TLS or trusted `X-Forwarded-Proto`; an
  invalid cookie is cleared; auth responses are `no-store`; no
  `Access-Control-Allow-Origin`.
- CSRF: cookie `POST /v1/keys` without `X-Seavx-Requested` → `403`; with
  header → succeeds; master Bearer is exempt.
- Planes: tenant key → `403` on admin routes; panel cookie → `401` on
  `/v1/chat/completions`; master Bearer works on both when `-api-key` is
  set; with no master key an arbitrary Bearer gets `401` on admin routes
  while a session works and can manage `/v1/keys`.
- Legacy mode: `/me` reports `admin_auth:"unavailable"`, auth endpoints
  return `501`, admin routes accept only the master Bearer, and the SPA
  uses the master-key lock screen.
- Frontend: boot gate chooses wizard/lock/legacy correctly; the stored
  `seavx-master-key:v1` is removed when session mode is detected; SSE
  stops on `401`.
- Logging: admin requests still produce the access log line.

## Open Question

Whether the setup wizard should also generate a master API key once at
setup time. Not decided here; inference stays open when `-api-key` is
empty, exactly as today.

## Rollout

Phase 2: auth tables, wizard/setup, login/logout/me/password, cookie
middleware `adminAuth` alongside master Bearer, frontend cutover (cookie
session, remove master key from storage, purge the old value). Provider
disable/`hide_except` ship separately.
