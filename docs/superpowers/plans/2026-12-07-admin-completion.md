# Admin Completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the admin panel (health alerts, usage per tenant, models+pricing, playground, provider lifecycle, runtime config, audit, combo analytics, log filters/export) on small additive backend endpoints.

**Architecture:** Backend tasks add master-only handlers in `internal/httpapi` (plus mutable compression options, combo stats in `internal/multi`, audit table in the usage store) and additive fields on `/v1/admin/status`. Frontend tasks add four routes (`/models`, `/playground`, `/usage`, `/audit`), extend Dashboard/Keys/Combo/Logs/Settings/ProviderDetail, and regroup the sidebar. Execution is native in one session (user approved "build everything"); plan/spec travel with the work.

**Tech Stack:** Go 1.27 stdlib `ServeMux`, SQLite via modernc.org/sqlite, React 19 + TanStack Router/Query/Table, Tailwind 4, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-07-admin-completion-design.md`

## Global Constraints

- Web naming/placement per `.agents/rules/web-naming.md`: `PascalCase.tsx`, page-local components in `web/src/pages/<feature>/`, dialogs in `components/dialogs/`, hooks `useX.ts`, class merges only via `cn()`, cross-folder imports via `@/`.
- Code/comments/docs/tests in English; UI copy matches the existing Indonesian panel copy.
- New backend fields/endpoints are additive; existing endpoints keep their shapes.
- Every new admin endpoint is wrapped in `s.auth(s.requireMaster(...))`.

## Review Focus

- Tenant usage on the Keys page must use month-start (same rule as `limits()`), not a rolling 30d window, or the UI will disagree with enforcement.
- Pricing override with no pricing file configured must be reported as live-only, never silently claimed persisted.
- Removing a provider must refuse built-in providers even though their accounts exist in `auth.jsonc`.
- Audit writes must never fail the admin mutation that triggered them.
- Playground streaming must surface HTTP errors instead of rendering an empty answer.

---

### Task 1: Backend foundation — status config/storage, mutable compression, pricing endpoints

**Files:**
- Modify: `internal/compress/engine.go` (mutex-guarded options + setters), `internal/compress/engine_test.go`
- Modify: `internal/httpapi/pricing.go` (`Entries`, `Set`, `Source`), `internal/httpapi/pricing_test.go`
- Modify: `internal/httpapi/admin.go` (status fields, pricing handlers), `internal/httpapi/server.go` (options + routes), `internal/httpapi/compression.go` (POST handler)
- Modify: `main.go` (pass new options)
- Test: `internal/httpapi/admin_completion_test.go`

**Interfaces:**
- Consumes: existing `Pricing.lookup`, `Server.pricing`, `compress.Engine.Snapshot`.
- Produces: `GET|POST /v1/admin/pricing`, `POST /v1/admin/compression`, status `config`/`storage` objects, options `WithDefaultModel(string)`, `WithAuthFile(string)`, `WithUsageDBPath(string)`, `WithKeysDBPath(string)`, `WithPricingFile(string)`.

- [ ] Compression setters + test (toggle/min-bytes reflected in Snapshot).
- [ ] Pricing `Entries() []PricingEntry{Key, Input, Output, Cached}`, `Set(key, Price)`, `Source() string` + tests.
- [ ] Handlers + routes + status wiring + main.go options; audit hooks deferred to Task 2 (`s.audit(...)` may be introduced there).
- [ ] `go test ./internal/httpapi/ ./internal/compress/`.

### Task 2: Audit log + combo stats + provider removal + log user filter

**Files:**
- Create: `internal/httpapi/audit.go`, `internal/httpapi/audit_test.go` (table in usage store; handler)
- Modify: `internal/httpapi/usage.go` (schema), `internal/httpapi/keys.go`, `admin.go`, `providers.go` (call `s.audit` after successful mutations; `DELETE /v1/admin/providers/{name}`)
- Create: `internal/multi/combostats.go`, test in `internal/multi/combo_test.go`-style file
- Modify: `internal/multi/multi.go` (record attempts in Chat/Complete/Stream combo paths), `internal/httpapi/hidden.go` (`ComboStats` delegation), `internal/httpapi/admin.go` (combo stats in response), `internal/httpapi/logging.go` (`user` filter)

**Interfaces:**
- Consumes: Task 1 server options/routes pattern.
- Produces: `GET /v1/admin/audit`, `DELETE /v1/admin/providers/{name}`, `MultiBackend.ComboStats() []ComboMemberStats`, log history `user` query param.

- [ ] Failing tests first: audit recorded on key create; built-in provider delete refused; custom delete removes; combo stats count attempts; log history filters by user.
- [ ] Implement; `go test ./...`.

### Task 3: Frontend API + queries + Types

**Files:**
- Modify: `web/src/lib/api.ts`, `web/src/lib/queries.ts`
- Modify: `web/src/lib/api.test.ts` (extend), `web/src/lib/queries.test.ts` if pattern fits

**Interfaces:**
- Produces: `api.adminPricing`, `api.setPrice`, `api.updateCompression`, `api.audit`, `api.deleteProvider`, `api.usageByUser` helpers via existing `api.usage({group_by:'user'})`; query options `adminPricingQueryOptions`, `auditQueryOptions`, `usageGroupedQueryOptions(groupBy, range)`.

- [ ] Add types/clients, run web tests for api.

### Task 4: Dashboard alerts + Keys usage + Combo stats + Logs filters/export

**Files:**
- Create: `web/src/pages/dashboard/HealthAlerts.tsx` (+ `.test.tsx`)
- Modify: `web/src/pages/dashboard/DashboardPage.tsx`, `web/src/pages/keys/KeysPage.tsx`, `web/src/pages/combo/ComboPage.tsx` + `ComboRow.tsx`, `web/src/pages/logs/*` (filters `user`/`model`, export button)
- Create: `web/src/lib/csv.ts` (+ test) for export helpers

**Interfaces:**
- Consumes: Task 3 clients; existing quota/admin-status/log-stats queries.
- Health alerts derive from quota (limited/expired accounts), admin status (auth off, dbs off), log stats (error spike).

- [ ] Component tests for alerts derivation and CSV escaping; implement; run targeted web tests.

### Task 5: New pages — Models, Playground, Usage, Audit

**Files:**
- Create: `web/src/pages/models/ModelsPage.tsx`, `web/src/pages/models/PricingCard.tsx`
- Create: `web/src/pages/playground/PlaygroundPage.tsx`
- Create: `web/src/pages/usage/UsagePage.tsx`
- Create: `web/src/pages/audit/AuditPage.tsx`
- Modify: `web/src/Router.tsx`, `web/src/components/Layout.tsx` (nav groups + titles)
- Tests: page-level tests following existing patterns (mock fetch/query client).

**Interfaces:**
- Consumes: Task 3 clients; `streamSSE` for playground streaming.

- [ ] Implement pages + routes + nav; run web tests.

### Task 6: Settings sections + Provider lifecycle UI

**Files:**
- Create: `web/src/pages/settings/ConfigCard.tsx`, `StorageCard.tsx`, `CompressionCard.tsx`, `QuickstartCard.tsx`, `SetupChecklistCard.tsx`
- Modify: `web/src/pages/settings/SettingsPage.tsx`, `web/src/pages/provider-detail/ProviderDetailPage.tsx` (+ test-connection uses Playground logic via `api.chat`), `web/src/lib/providers.ts` helpers if needed

- [ ] Implement sections wired to status/pricing/compression endpoints; provider test + custom remove actions with confirm dialog.
- [ ] Run web tests + typecheck.

### Task 7: Verification

- [ ] `cd web && bun run test && bun run build` (or npm equivalents present in env).
- [ ] `go test ./...` and `go vet ./...`.
- [ ] `git status` review; summarize per-area what landed and what intentionally stayed CLI-only (OAuth login, restore).

## Self-Review

- Spec coverage: alerts (T4), usage/keys (T3/T4/T5), playground (T5), models+pricing (T1/T5), provider lifecycle (T2/T6), settings config/storage/compression/quickstart/checklist (T1/T6), audit (T2/T5), combo stats (T2/T4), log user/model+export (T2/T4). Non-goals respected (no browser OAuth, no restore upload).
- Step scan: each task pins exact files/interfaces and a test command.
- Type consistency: endpoint names and payload fields are defined in Task 1/2 Interfaces and consumed verbatim in Tasks 3-6.
