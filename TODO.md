# TODO

## Enable tenant API keys on the installed service (-api-key)

- **Status:** deferred (decided 2026-12-07). The admin panel is complete;
  this is a deployment decision, not unfinished code.
- **Context:** the installed systemd user service runs
  `~/.local/bin/seavxrouter -listen 127.0.0.1:20128` without `-api-key`.
  `GET /v1/keys` therefore returns `403 key_management_disabled` from
  `requireKeysAdmin` — intentional: key management must not work on an
  open server. The `/admin/keys` page now explains this instead of showing
  a generic load error.
- **When picking this up:**
  1. Generate a master key and store it at `~/.seavx/master-key` (mode
     `0600`, never commit it).
  2. Add `-api-key <key>` to the systemd user unit `ExecStart` (or reinstall
     the service with `seavxrouter service install` using the flag).
  3. `systemctl --user restart seavxrouter`, then enter the same key on the
     panel lock screen.
  4. Verify `GET /v1/keys` with the master key returns 200 and creating a
     tenant key works end to end.
- **Do not** relax `requireKeysAdmin` to allow key management without a
  master key — except through the explicit opt-in below.
- **Planned feature: `require_key = false` mode.** Add an explicit,
  opt-in `require_key` setting (default `true`, preserving today's
  behavior) so a trusted local deployment can set `require_key = false`
  and manage tenant keys without a master key. Open questions for the
  design:
  - Scope: keys endpoints only, or every master-only route
    (`/v1/usage`, `/v1/logging`, `/v1/admin/*`, `/v1/quota`)?
  - Form factor: a `-require-key=false` CLI flag, or a row in the future
    SQLite config table (see the migration item below)?
  - Guardrails: startup warning when `require_key = false`, and refuse
    (or loudly warn) when the listen address is not loopback-only.
  - Panel: a visible warning while `require_key = false`, and audit
    entries attributed to local/anonymous instead of `master`.

## Migrate file-based state to SQLite globally

- **Status:** planned by the owner (2026-12-07): "migrate jsonl to sqlite
  secara global". No design yet — this entry is the starting inventory.
- **Already on SQLite:** `usage.db` (usage ledger, request logs/stats,
  compression events, admin audit) and `keys.db` (tenant API keys).
- **Still file-based:**
  - `auth.jsonc` — provider credentials (`auth.AuthStore`). Contains
    secrets; preserve `0600`, atomic writes, `Save()` merge semantics, and
    `RemoveProvider` behavior. Highest risk, migrate last.
  - `combos.jsonc` — model combo table (`multi.Combos`). Currently
    hot-reloaded by file mtime; a DB-backed version needs an explicit
    reload/invalidation story for a running server.
  - `hidden-models.txt` — model blocklist (`HiddenModels`), same
    mtime-reload model as combos.
  - `custom-models.txt` — custom model registry (`multi.CustomModels`).
  - Pricing override file (`-pricing` JSON) — panel overrides persist
    here via `persistPricingOverride`.
  - models.dev cache (`~/.seavx/cache/models.json`) — a cache, could stay
    a file or move with the rest.
  - `server.url` — ephemeral runtime discovery file for the TUI; probably
    stays a file (it is not durable state).
- **Decisions to make before implementing:**
  - One shared state DB vs one DB per domain (credentials, config,
    pricing), and where it lives relative to `~/.seavx/`.
  - Startup migration from existing files: idempotent, backs up (or keeps)
    the originals, and never loses credentials on failure.
  - CLI parity: `login`, `provider add/remove`, `combo add`, and `check`
    must read/write the same store as the running server.
  - Rollback story for users downgrading to a file-based build.
  - Suggested order: combos + hidden models + custom models first (no
    secrets), then pricing overrides, then credentials last.
