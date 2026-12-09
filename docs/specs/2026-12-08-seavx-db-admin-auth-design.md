# Design Index: Unified DB, Admin Auth, Provider Controls

Status: Implemented (unified DB, admin auth, provider controls);
provider credentials now move into `providers.accounts` too
Date: 2026-12-08

This document used to contain one combined design for a unified
`seavx.db` and admin password/JWT auth. It was split into three specs so
each can be reviewed, rolled out, and rolled back independently:

| Spec | Scope |
| --- | --- |
| [`2026-12-08-seavx-db-unified-design.md`](2026-12-08-seavx-db-unified-design.md) | `-db` flag and mode matrix, unified schema, legacy import, request metadata, byte counting, maintenance, rollback caveat |
| [`2026-12-08-admin-auth-design.md`](2026-12-08-admin-auth-design.md) | First-run setup, password login, opaque session tokens, cookie/CSRF/CORS, `adminAuth`, legacy-mode fallback, frontend cutover |
| [`2026-12-08-provider-controls-design.md`](2026-12-08-provider-controls-design.md) | Provider disable/enable (DB + file store, enforcement in `internal/multi`), provider credential storage in `providers.accounts`, per-provider delete, and the global `hide_except` model action |

## Decisions carried across the set

1. **No JWT.** The session credential is a 256-bit opaque token in an
   `HttpOnly` cookie; the DB stores only its SHA-256. Revocation is
   immediate because every request loads the session row anyway. There
   is no signing key and no `SEAVX_JWT_SECRET`.
2. **Login is password-only** for the MVP (one admin). The body accepts
   an optional `username`, which becomes required only if more than one
   admin row ever exists.
3. **`-db off` is a real rollback.** Legacy mode restores today's split
   files and today's master-Bearer-only panel; the auth endpoints return
   `501` and the SPA falls back to the master-key lock screen.
4. **Two auth planes.** Panel sessions are never accepted on inference
   endpoints, and tenant keys never reach admin routes.
5. **No request/response bodies are ever stored**, in either mode.
   `requests` replaces `request_logs` + `request_stats`; `ip` and
   `user_agent` are cleared after 30 days.
6. **Provider disable is enforced in `internal/multi`**, below the
   `hiddenBackend` wrapper, with an in-memory snapshot (no DB query on
   the routing hot path).
7. **All schemas keep the idempotent `CREATE TABLE IF NOT EXISTS` +
   `ensureColumn` discipline.** No new Go dependencies: `crypto/pbkdf2`
   is in Go 1.27, and `modernc.org/sqlite` is already used.

## Suggested implementation order

1. Unified DB + legacy import (no behaviour change for auth).
2. Admin auth backend, then frontend cutover.
3. Provider disable.
4. `hide_except`.

Each step is independently shippable and revertible. Steps 3 and 4 need
step 2's `adminAuth` only because their endpoints live on the admin
plane; the routing/store work can be built and tested earlier.
