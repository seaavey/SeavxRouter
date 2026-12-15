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
  2. Add `-api-key <key>` (or `-api-key-file <path>`) to the systemd user
     unit `ExecStart`.
  3. `systemctl --user restart seavxrouter`, then log in to the panel with
     the admin password (the master key stays an API credential).
  4. Verify `GET /v1/keys` with the master key returns 200 and creating a
     tenant key works end to end.
- **Do not** relax `requireKeysAdmin` to allow key management without a
  master key — except through the explicit opt-in below.
- **`require_keys` setting (implemented).** `app_secrets.require_keys` in
  `seavx.db` holds the opt-out, default `true`:
  - Turning `require_keys` off in the panel's Settings (or
    `POST /v1/admin/settings`) → `/v1/keys` works without `-api-key`.
  - Guardrail: the opt-out is honored only when `-listen` is loopback
    (`IsLoopbackAddr`). A public listener logs an error and stays locked,
    and the request gate re-checks, so a stale setting cannot open the
    management plane over the network.
  - A configured `-api-key` always wins: `require_keys` is forced back to
    `true` at startup.
  - Startup logs a warning while the mode is active; `/v1/admin/status`
    reports `require_keys` and `key_management_open`, and `/admin/keys`
    shows a warning banner.
  - Scope is deliberately keys-only. Operator routes (`/v1/usage`,
    `/v1/logging`, `/v1/admin/*`, `/v1/quota`) keep `requireMaster`, which
    is already open when no master key is configured.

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
  - `server.url` — ephemeral runtime discovery file left over from the
    removed TUI; probably stays a file (it is not durable state).
- **Decisions to make before implementing:**
  - One shared state DB vs one DB per domain (credentials, config,
    pricing), and where it lives relative to `~/.seavx/`.
  - Startup migration from existing files: idempotent, backs up (or keeps)
    the originals, and never loses credentials on failure.
  - Panel/API parity: provider, combo, and key management in the admin
    panel and the `/v1/admin/*` + `/v1/keys` endpoints must read/write the
    same store as the running server (there is no CLI anymore).
  - Rollback story for users downgrading to a file-based build.
  - Suggested order: combos + hidden models + custom models first (no
    secrets), then pricing overrides, then credentials last.
