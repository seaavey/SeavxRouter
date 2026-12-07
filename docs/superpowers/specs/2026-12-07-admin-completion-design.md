# Admin Completion Design

## Intent

The `/admin/` panel already covers dashboard, providers, provider detail,
combos, logs, tenant keys, and a lean settings page. Operators still had to
drop to the CLI or curl to answer basic questions: which tenant is about to
exhaust its budget, what a model costs, whether a provider/combo actually
works, what the server was started with, and who changed what.

## Goals

1. Health at a glance: an alert strip on the dashboard derived from quota,
   admin status, and log stats.
2. Money visible: usage per tenant key (month-to-date against budget/token
   cap, mirroring server enforcement in `limits()`), a dedicated Usage page
   (`group_by` provider/model/user/endpoint/day), CSV export.
3. Verifiable models: a Playground that sends a real chat request (streaming
   included), and a global Models page with effective pricing and overrides.
4. Operable providers: test a provider from its detail page, remove a custom
   provider (credentials only; restart required, like add).
5. Transparent runtime: settings sections for effective configuration,
   storage/retention, compression controls, quickstart snippets, and a setup
   checklist.
6. Accountability: an audit log of admin mutations; combo attempt/success
   counters per member since process start.
7. Logs gain user/model filters and CSV export of the filtered history.

## Non-goals

- Browser OAuth login flows (still CLI `login`); the UI shows the exact CLI
  command for expired accounts instead.
- Restoring/uploading backups into a running server (unsafe against live
  SQLite); exports/backups are downloads only.
- Editing built-in provider credentials from the panel.

## Approaches considered

1. **Frontend-only on existing endpoints.** Fast, but pricing, compression
   toggles, audit, combo stats, config paths, and provider removal have no
   endpoints today — the core asks would stay unimplemented.
2. **Small backend additions + full UI (chosen).** Add narrow, master-only
   endpoints reusing existing stores and flags; keep every existing contract
   additive. Costs: a few new handlers and one audit table.
3. **New storage/config layer.** Rejected: it would fight the single-binary,
   flag-driven design for no operator benefit.

## Backend additions (all master-only, additive)

- `GET /v1/admin/status` gains `config{...}` (listen, default model, auth /
  combos / hidden-models / custom-models / pricing file paths, pricing
  source) and `storage{...}` (db paths, sizes, log retention). Wired from
  `main.go` via server options; missing values stay empty.
- Compression engine options become mutable (`SetEnabled`, `SetMinBytes`,
  `SetMinSavings`); `POST /v1/admin/compression` updates them live.
- `GET /v1/admin/pricing` lists effective prices; `POST /v1/admin/pricing`
  sets one override live and persists it to the pricing file when one is
  configured (otherwise live-only, reported in the response).
- `DELETE /v1/admin/providers/{name}` removes a *custom* provider's stored
  accounts via `AuthStore.RemoveProvider`; built-ins are refused.
- `admin_audit` table in the usage DB + `GET /v1/admin/audit?limit=`; admin
  mutations (keys, combos, models, providers, compression, pricing) record
  actor `master`, action, target, detail.
- `GET /v1/admin/combos` gains per-member attempt/success/failure counters
  since process start from `MultiBackend.ComboStats()`, delegated through
  the hidden-models wrapper.
- Log history filter gains exact `user` and `model` params (model exists;
  user is new) — `model` already supported, `user` added end-to-end.

## Frontend additions

Routes: `/models`, `/playground`, `/usage`, `/audit`. Dashboard gains an
alert strip. Keys page shows month-to-date usage per key. Combo rows show
member stats. Logs gain user/model filters + CSV export. Settings gains
Konfigurasi, Penyimpanan, Kompresi, Quickstart, and Setup checklist
sections. Provider detail gains a test-connection action and custom-provider
removal. Sidebar regroups into Overview / Management / Observability /
System as proposed.

## Constraints

- `web/` naming/placement rules in `.agents/rules/web-naming.md` are
  mandatory: PascalCase page files, page-local components, `cn()` merges,
  shared skeletons reused.
- Chat is Indonesian; code, comments, docs, and test names are English.
- Existing API shapes stay backward compatible; new fields are additive.
