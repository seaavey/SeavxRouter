# Design: Provider Disable/Enable and `hide_except`

Status: Implemented (Part 1 provider disable/enable and Part 2
`hide_except`)
Date: 2026-12-08
Part of a three-spec split; see
[`2026-12-08-seavx-db-admin-auth-design.md`](2026-12-08-seavx-db-admin-auth-design.md)
for the index. Both features require admin auth (see
[`2026-12-08-admin-auth-design.md`](2026-12-08-admin-auth-design.md)) and
use the `providers` table from
[`2026-12-08-seavx-db-unified-design.md`](2026-12-08-seavx-db-unified-design.md).
They are deliberately in one spec because both are operator controls over
what the router exposes; they are otherwise independent and can ship in
either order.

## Context

Today there is no way to take a provider out of rotation from the panel:

- deleting a provider removes its credentials
  (`DELETE /v1/admin/providers/{name}`) and used to require a restart;
- models can only be hidden one by one or by provider prefix
  (`POST /v1/admin/models` with `hide`/`unhide`), and there is no
  "hide everything except these".

## Part 1 — Provider Disable/Enable

### Semantics

- **Scope:** every configured provider, built-in and custom alike.
  Disabling is not deleting: credentials and accounts stay in
  `auth.jsonc`, quota/account reporting keeps working, and re-enabling
  restores the provider exactly as before (including `hidden-models.txt`
  entries, which are untouched).
- **Effect, from the next routed request** (in-flight requests are not
  interrupted):
  - The provider's models disappear from `GET /v1/models`,
    `GET /v1/models/{id}` (via `HasModel`), and `GET /v1/admin/models`,
    and default-model resolution never picks them.
  - A chat/messages/responses request naming one of its models —
    prefixed (`codex/gpt-…`) or bare (antigravity/codex IDs served only
    by that provider) — fails as an unknown model (`404
    model_not_found` via `HasModel`), never silently routed to a
    different provider.
  - Combo members belonging to a disabled provider are skipped exactly
    like other unavailable members (outcome recorded, next member
    tried); a combo whose members are all disabled/unavailable keeps
    today's aggregated failure.
  - Registered custom models (`custom-models.txt`) of a disabled
    provider are excluded too.
- **Enforcement lives in `internal/multi`**, not in the `hiddenBackend`
  HTTP wrapper: combo routing resolves members inside `MultiBackend`,
  below the wrapper, so only the router itself can exclude a provider
  everywhere (explicit prefix, bare fallback chain, `Provider()`
  attribution for bare IDs, custom-model registry, default resolution).
  The bare-ID fallback chain and `Default()` skip disabled providers
  instead of stopping at them.

### Store Interface

`multi.MultiBackend` gains a `DisabledProviders` field backed by:

```go
type DisabledProviderStore interface {
    // Disabled reports the cached state for a canonical provider name.
    // It must never query on the hot path.
    Disabled(name string) bool
    // SetDisabled persists the toggle and refreshes the cache.
    // providerType ("builtin"/"custom", may be "") is snapshotted by the
    // DB implementation into providers.type; the file-backed
    // implementation ignores it.
    SetDisabled(name, providerType string, disabled bool) error
    // Delete is called when a custom provider is deleted, so a later
    // re-add starts enabled.
    Delete(name string) error
}
```

- Both implementations keep an in-memory snapshot (`atomic.Value` or a
  mutex-guarded set) loaded once at construction and updated after every
  successful write. `Disabled` is called from `resolveNamed`, `HasModel`,
  `providerLists`, `Providers`, and `Provider` — a DB query per call
  would mean 5–10 queries per inference request, so it is forbidden.
- Only one serving process is supported (see the DB spec). The TUI is
  read-only and does not toggle providers.
- Failure policy: a failed `SetDisabled` returns the error and leaves the
  snapshot unchanged. If the initial load fails, log a warning and treat
  every provider as enabled (routing must not go down because a side
  table is unreadable). A transient read error on the write path never
  flips a provider on or off implicitly.
- **`disabled_at` records the first disable time and is not refreshed**
  by a repeated `disabled:true`; it is cleared on enable.
  `updated_at`/`updated_by` are refreshed on every change, including an
  idempotent one.

### DB-Backed Store (unified mode)

Uses the `providers` table from the DB spec:

```sql
CREATE TABLE IF NOT EXISTS providers (
    name        TEXT PRIMARY KEY,         -- canonical provider name
    type        TEXT NOT NULL DEFAULT '', -- builtin | custom (last known)
    disabled    INTEGER NOT NULL DEFAULT 0,
    disabled_at TEXT,
    updated_at  TEXT NOT NULL,
    updated_by  TEXT NOT NULL DEFAULT '',
    accounts    TEXT NOT NULL DEFAULT '[]' -- stored credentials (unified mode)
);
```

`accounts` holds the same JSON array `auth.jsonc` used to hold; see
[Credentials in `seavx.db`](#credentials-in-seavxdb). The column is added
to older databases by a `pragma_table_info` check, because `CREATE TABLE
IF NOT EXISTS` leaves an existing table untouched.

- The table is an operator-state overlay, not the provider registry:
  which providers exist still comes from the configured engines
  (built-ins wired in `main.go`, customs from stored accounts). A
  provider with no row is enabled with unknown last-toggle metadata.
- In unified mode the same row also stores the provider's credentials
  (`accounts` JSON), replacing `auth.jsonc`; see
  [Credentials in `seavx.db`](#credentials-in-seavxdb).
- `name` is canonical: trimmed/lowercased, `cf` folds to `cloudflare`.
- Upsert on first toggle; keep the row after re-enable (`disabled`
  flips to 0, `disabled_at` clears). Deleting a provider (built-in or
  custom) deletes its row, so a later re-add starts enabled and empty.
- `type` is an informational snapshot (`builtin`/`custom`) taken at the
  last toggle, never used for routing.
- Disabling never touches stored credentials, in `auth.jsonc` (legacy
  mode) or in the row's `accounts` column (unified mode).

### Credentials in `seavx.db`

Unified mode moves provider accounts out of `auth.jsonc` into
`providers.accounts`, so one file owns every piece of server state:

- **Storage:** `accounts` is the exact JSON array `auth.jsonc` held
  (`provider`, tokens, `email`, `base_url`, …), one column per provider
  row. New accounts merge by the same identity rules `AuthStore` uses
  (email, kiro subject, or the bearer token) and replace in place.
- **Selection:** `auth.AuthStore` gains `DB`/`ReadDB` handles; with them
  set it reads and writes `providers.accounts` instead of the file.
  `Path` stays set to the `seavx.db` path so the engine account cache
  can detect changes and the login message names the real file.
- **One-time import, then the file is deleted:** `ImportAuthFile` copies
  `auth.jsonc` into the table, guarded by the `app_secrets` row
  `auth_import_v1`. Once every account is saved, the file is removed so
  the database is the single credential store; a stale `auth.jsonc` would
  silently ignore later edits. A file that cannot be read or parsed is
  kept (nothing was imported, so it is still the only copy) and the next
  boot retries.
- **The marker records a content fingerprint** (`sha256` of the file),
  not just "done". A missing marker, an unparsable one, or one without a
  fingerprint (an older build, or a boot with no file) re-opens the
  import, so a stale "done" row can never lock out accounts that appear
  later. A boot without `auth.jsonc` records nothing, because a file
  created afterwards is still a first import. Because the file is then
  deleted, a provider removed from the panel does not come back on the
  next boot.
- **Hot reload:** `auth.AccountCache` treats a changed `seavx.db`
  (including its `-wal` sibling) as the reload signal, so a refreshed
  token still reaches the running engines without a restart.
- **Rollback:** `-db off` reads `auth.jsonc` again. After a unified run
  that file is gone, so rolling back means logging in again (or
  exporting `providers.accounts` into a JSONC array by hand); accounts
  written while unified mode was active live only in `seavx.db`.
- **Every writer uses it:** `login`, `seavxrouter provider
  add|list|remove`, `seavxrouter check`, `POST /v1/admin/providers` and
  `DELETE /v1/admin/providers/{name}` all select the same store, so the
  CLI and the panel cannot disagree about where an account lives.

Deleting a provider drops the whole row (accounts and toggle) and works
for built-in providers too: their credentials are restorable with
`seavxrouter login`, a custom provider is added again.

**Deleting applies immediately — no restart.** Engines keep working after
their credentials disappear (the hot-reload cache keeps the in-memory
accounts, and some engines fall back to a built-in model catalog when
upstream discovery fails), so `MultiBackend` carries a
`StoredAccounts multi.StoredAccountsStore` guard: `providerConfigured`
requires a provider to be enabled *and* to still have at least one stored
account. Routing (`resolveNamed`, the bare-ID fallback chain, `Default`),
the model catalog (`providerLists`, registered custom models), `HasModel`,
`Provider` attribution, `Providers` and `Quota` all go through it, so a
deleted provider leaves routing and the catalog on the very next request.
The store reads `providers.accounts` from a snapshot refreshed when
`seavx.db` (or its `-wal`) changes, invalidated explicitly on an
in-process delete or import, so a login from another process revives the
provider on the next request. The response reports
`restart_required: false`.

Legacy mode (`-db off`) uses `FileDisabledProviders`, whose
`HasAccounts` always reports present: there the engines only exist
because `auth.jsonc` had entries, and guessing "deleted" would stop
routing. Legacy delete keeps the previous restart caveat.

### File-Backed Store (legacy mode, `-db off`)

`disabled-providers.txt` next to the auth file (one canonical name per
line), mirroring `hidden-models.txt` and `custom-models.txt`. Atomic
write (`0600`), mtime-based reload, plus an explicit reload after a
write so a same-mtime-tick save is not missed. The file carries only the
disabled set; no type or timestamps.

### API

```
PATCH /v1/admin/providers/{name}   {"disabled": true|false}
  → 200 {"object":"admin_provider","name":<canonical>,"disabled":<bool>}
  → 400 invalid_request       (missing/non-boolean "disabled")
  → 404 provider_not_found    (name not a configured provider)
  → 500 internal_error        (store write failed)
```

- Admin plane only: panel session or master Bearer; tenant keys get
  `403`; cookie calls need `X-Seavx-Requested: 1`.
- The handler runs under `adminMu`, writes one upsert, and refreshes the
  store cache; in legacy mode it adds/removes the file line instead.
- Idempotent: setting the current state returns `200` and still
  refreshes `updated_at`/`updated_by`.
- Canonicalize before lookup: trim/lowercase, `cf` → `cloudflare`.
- Audit: `provider.disable` / `provider.enable`, actor = admin username
  or `"master"`, detail = canonical name.
- Deleting any provider (`DELETE /v1/admin/providers/{name}`, built-in
  or custom) also calls `Delete(name)` on the store, dropping the row.

### `GET /v1/admin/providers`

- Every entry gains a `disabled` boolean (always present).
- A disabled entry reports `models: 0` and no `models_error` (its catalog
  is not fetched), while `accounts` and `default_model` are still
  reported so the panel keeps showing the provider's health while it is
  off.
- `default_model` here is the provider's own default (quota metadata or
  `Backend.Default()`), not the router's global default resolution.
- Disabled providers stay in the enumeration; the panel must still list
  them to re-enable them.

### Frontend

- `web/src/lib/apiTypes.ts` / `providers.ts`: `AdminProvider.disabled`
  and `ProviderRow.disabled` (a separate dimension from `health`, so
  `HEALTH_LABEL` consumers are unaffected); `buildProviderRows` maps it
  through.
- `web/src/lib/apiEndpoints.ts`: `setProviderDisabled(name, disabled)`
  (`PATCH /v1/admin/providers/{name}`).
- `web/src/hooks/useProviderEnabled.ts` (new, `useX.ts`): a mutation
  hook that invalidates `['admin-providers']`, `['admin-models']`, and
  `['models']` and toasts success/failure via `useSonner`.
- `web/src/pages/provider-detail/ProviderToolbar.tsx`: a
  **Nonaktifkan provider** button next to Muat ulang / Lihat logs while
  enabled. Disabling asks for confirmation first (`ResponsiveDialog`,
  same pattern as the custom-model delete): models leave the public
  catalog and requests to them are rejected, reversible at any time, no
  restart, credentials kept. While disabled the button becomes
  **Aktifkan provider** and acts immediately.
- `web/src/pages/provider-detail/ProviderToolbar.tsx` also carries a
  **Hapus provider** button (`Trash2`) for both built-in and custom
  providers. Confirming calls `DELETE /v1/admin/providers/{name}`,
  explains that a built-in returns via `seavxrouter login` while a custom
  provider must be added again, and that the provider leaves routing and
  the catalog immediately (no restart). The page keeps the
  button visible on the refresh skeleton so the control never disappears
  mid-refetch.
- `web/src/hooks/useDeleteProvider.ts` (new, `useX.ts`): the mutation
  hook behind that button; it invalidates the provider/model/quota
  queries and toasts success or failure.
- `ProviderDetailPage.tsx` navigates back to `/providers` after a
  successful delete, since the detail data no longer exists.
- `web/src/pages/provider-detail/Overview.tsx`: a `Disabled` badge next
  to the provider name while disabled.
- `web/src/pages/providers/Columns.tsx`: the same `Disabled` badge in
  the Status column, so state is visible before opening the detail page.
  `ProviderDetailPage.tsx` needs no other changes: a disabled provider's
  models simply stop arriving from the catalog queries and the existing
  empty states cover it.

## Part 2 — Model Visibility: Hide All Except (`hide_except`)

Hiding is currently one-by-one (`{"action":"hide","id":…}`) or by
provider prefix (`"respan/"` hides a whole provider). The inverse — hide
everything except a short keep-list — is a common operator intent
("only expose `respan/aion-2.0`") and currently costs N hide calls.

A string-negation spelling (`{"action":"hidden","this":"!respan/aion-2.0"}`)
was considered and rejected: `this` breaks the existing `id` field
convention (and is a reserved word in the JS client), `hidden` breaks
the verb convention (`hide`/`unhide`/`add`/`remove`), and a `!`-string
only expresses a single keeper — keeping several models or a whole
provider becomes ambiguous (`"!a,!b"`, `"!respan/"`).

### API

```
POST /v1/admin/models
{ "action": "hide_except", "ids": ["respan/aion-2.0"] }

→ 200 {"object":"admin_model","action":"hide_except",
       "hidden_count":<int>,"kept":["respan/aion-2.0"]}
→ 400 invalid_request    ("ids" field missing entirely)
→ 400 invalid_model_id   (a keeper is neither a known model ID nor a
                          configured provider prefix; nothing written)
```

- **`ids` is the keep-list**: full model IDs that stay visible. An
  entry may also be a provider prefix (`"respan/"`), keeping every model
  of that provider. Prefix keepers match on the model's attributed owner
  (`adminOwnedBy`), not on the raw ID string — bare antigravity/codex
  IDs carry no prefix to match. Combo IDs (`combo/<name>`) are ordinary
  catalog entries here and can be kept the same way.
- **Canonicalization:** trim whitespace and dedupe exact strings; model
  IDs keep their case (IDs are not case-folded). Provider prefixes are
  lowercased and `cf/` folds to `cloudflare/`. Empty strings after
  trimming are rejected as `invalid_model_id`.
- **Snapshot semantics.** The blocklist is *replaced* by every model ID
  in the current admin catalog (`adminModelList` union: visible +
  already-hidden + custom-registry entries) minus the keepers. It is
  deliberately not a stored dynamic rule: the resulting
  `hidden-models.txt` shows exactly what is hidden, per-model `unhide`
  keeps working afterwards (it removes one snapshot line), and models a
  provider adds later simply appear — re-run `hide_except` to lock down
  again. Existing `"prefix/"` entries are superseded by the snapshot
  (already enumerated), and the default model is **not** auto-kept:
  keepers are explicit, so hiding the default model is the operator's
  stated intent.
- **Keepers are unhidden implicitly:** a keeper that was hidden before
  the call ends up visible. Response `kept` echoes the canonicalized
  keep-list; `hidden_count` is the number of entries written to the
  blocklist (the snapshot size, including models that were already
  hidden).
- **Disabled providers are not in the snapshot.** Their catalogs are not
  fetched (see Part 1), so their models are absent from the union and
  will reappear when the provider is re-enabled. This is consistent
  with "models a provider adds later appear", but it is a real
  interaction: re-running `hide_except` after a re-enable is required to
  keep the lockdown. The test plan covers it.
- **Empty keep-list is explicit:** `"ids": []` hides every known model
  (inference then has no default model until something is unhidden).
  Omitting the field is a `400`, so a client bug cannot nuke the catalog
  by accident.
- The handler runs on the admin plane (`adminMu`, master-or-session
  auth, CSRF header for cookies) and writes through the existing
  `saveHiddenModels` (atomic `0600` write + forced reload). No schema
  change — the blocklist stays file-backed in both DB modes.
- **Audit:** `model.hide_except`, detail = comma-joined keepers (or
  `"(none)"` for the empty list).

### Frontend

- `apiEndpoints.hideExceptModels(ids)` (`POST /v1/admin/models` with
  `action: "hide_except"`).
- A bulk action on the Models page (`web/src/pages/models/`): select the
  keepers, then **Sembunyikan sisanya** behind a confirm dialog naming
  what stays visible and how many models will be hidden.
- The provider-detail page keeps its per-provider bulk dock unchanged;
  `hide_except` is global, so its UI home is the Models page, not a
  single provider.

## Backend Change Map

- `internal/multi/disabled.go` (new): `DisabledProviderStore` interface,
  the file-backed implementation (`disabled-providers.txt`, atomic
  write, mtime reload), and the shared in-memory snapshot helper.
- `internal/multi/multi.go`: enforcement — `resolveNamed` rejects
  disabled providers (explicit prefix, custom-model branch, and
  `customServingModel`), the bare-ID fallback chain and `Default()`
  skip them, `providerLists()` excludes them from the catalog,
  `HasModel`'s custom-model branch checks them, `Providers()` flags them
  with `Disabled`, and `Quota()` still reports them.
- `internal/httpapi/providerstore.go` (new): the `providers` schema
  (toggle columns plus the `accounts` JSON column), `ProviderStore`
  (DB-backed `DisabledProviderStore` + credential store), and the
  one-time `auth.jsonc` import. `internal/httpapi/db.go` registers the
  table and runs the `accounts` column migration.
- `internal/auth/dbstore.go` (new): the database half of `AuthStore`
  (`Load`/`Save`/`RemoveProvider` over `providers.accounts`), selected
  when `AuthStore.DB` is set, so engine logins and refresh writes reach
  the same rows the panel reads.
- `internal/httpapi/admin.go` / `providers.go`: `disabled` field on
  `adminProvider` (disabled ⇒ `models: 0`, catalog not fetched) and
  `handleAdminSetProviderDisabled` for
  `PATCH /v1/admin/providers/{name}` (validation, `adminMu`, audit,
  canonicalization); route registered in `server.go` next to the
  existing provider routes.
- `internal/httpapi/admin.go`: `hide_except` action in
  `handleAdminModelAction` — request gains an `ids` field (distinguish
  missing from empty), keeper validation against `adminModelList`
  (full ID or `owned_by` prefix), blocklist replacement via the existing
  `saveHiddenModels` under `adminMu`, `model.hide_except` audit, and the
  `hidden_count`/`kept` response; the unknown-action message is updated.
- `main.go`: open `seavx.db` and import `auth.jsonc` before building the
  engines, use the DB-backed provider store in unified mode (or the
  next-to-auth-file `disabled-providers.txt` in legacy mode), and route
  `login`, `check` and `provider add|list|remove` through the same
  credential store. The 11 built-in engines read accounts through it, so
  a `login` writes `providers.accounts` rather than `auth.jsonc`.

## Testing

Provider disable:

- `PATCH … {"disabled":true}` → the provider's models vanish from
  `GET /v1/models`, `GET /v1/models/{id}`, and `/v1/admin/models`; a chat
  request to a prefixed model and to a bare model only that provider
  serves both return `404 model_not_found`; a combo skips its disabled
  member and succeeds on the next one, and errors when all members are
  disabled; default resolution picks another provider.
- Re-enabling restores the models exactly (hidden models stay hidden),
  with no restart, and the state survives a server restart (DB row /
  legacy file).
- Row lifecycle: first disable creates the row (`type` snapshot +
  `disabled_at` set); a repeated disable keeps the original
  `disabled_at` and refreshes `updated_at`/`updated_by`; re-enable flips
  `disabled` to 0, clears `disabled_at`, keeps the row; a provider with
  no row reads as enabled; deleting a custom provider removes its row so
  a re-added provider starts enabled.
- API: unknown provider → `404 provider_not_found`; missing `disabled`
  field → `400`; `cf` disables `cloudflare`; tenant key → `403`; cookie
  `PATCH` without `X-Seavx-Requested` → `403`; `GET
  /v1/admin/providers` reports `disabled:true` with `models:0` and
  intact accounts while off; audit rows `provider.disable`/
  `provider.enable` carry the real actor.
- Store: `Disabled()` performs no DB query per call (assert the cached
  path); a failed initial load treats providers as enabled; a failed
  write leaves the cache unchanged.

`hide_except`:

- One keeper hides every other catalog model (visible through
  `/v1/models`, and per-model `unhide` still works afterwards).
- A provider-prefix keeper (`"respan/"`) keeps that provider's bare and
  prefixed IDs alike; `cf/` folds to `cloudflare/`.
- `"ids":[]` hides all known models; missing `ids` → `400` with the
  blocklist untouched; an unknown keeper → `400` with nothing written;
  duplicate/whitespace keepers are normalized.
- Already-hidden models and custom-registry models participate in the
  snapshot; running twice produces the same blocklist.
- A disabled provider's models are absent from the snapshot and
  reappear when the provider is re-enabled (documented behaviour).
- Audit row `model.hide_except` records the keepers (or `"(none)"`).
