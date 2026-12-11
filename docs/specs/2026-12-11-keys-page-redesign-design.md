# /admin/keys Redesign — Design

- Date: 2026-12-11
- Status: Draft (awaiting approval)

## Intent

`/admin/keys` (`web/src/pages/keys/KeysPage.tsx`) currently renders tenant keys
as a stacked list of cards. Each row mixes identity, limits and month-to-date
usage into a dense block, so scanning and comparing keys is hard. Redesign the
page as a data table consistent with `ProvidersPage` and `ModelsPage`, keeping
every existing behavior (create/edit dialog, revoke confirmation, 404/403
management-disabled states).

## Goals

- One row per key in a `@tanstack/react-table` table with sorting, pagination
  and search.
- Reuse the repo's own `components/ui` primitives and color tokens as-is
  (no shadcn/ui, no new dependency); highlights use the built-in
  `warning-soft` / `danger-soft` tokens.
- Compact stats strip above the table: total keys, month-to-date spend,
  keys near budget/limit.
- Usage detail per key in a popover instead of inline text.
- Visually flag keys at or near their budget/token limit.

## Non-goals

- No backend/API changes. Data stays from `GET /v1/keys` and
  `GET /v1/usage?group_by=user` (`usageByUserMonthQueryOptions`).
- No change to `TenantKeyDialog` or the revoke confirmation flow.
- No per-key detail page.

## Constraints

- Follow `web-naming` rules: PascalCase component files in
  `web/src/pages/keys/`, lowercase primitives in `web/src/components/ui/`.
- No new dependencies (no Radix): the popover is hand-built and reuses the
  existing `resolvePopoverRect` helper from `web/src/components/ui/popover.ts`.
- No shadcn/ui: the repo's own primitives and semantic tokens stay the single
  design system; colors are the built-in defaults, nothing custom.
- Usage data is month-to-date keyed by `key:<name>`; when the usage DB is off
  the query 404s and usage-dependent UI must degrade silently (as today).

## Approaches considered

1. **Data table (chosen).** Reuses `DataTable` helpers, `useReactTable` and the
   Providers page patterns. Consistent with the rest of the admin area.
2. Grid of key cards. More "dashboard"-like but wastes vertical space and still
   doesn't scan well for many keys.
3. Dashboard summary + condensed list. Most work, duplicates the table's job,
   and the stats strip already covers the summary need.

## Design

### Page layout

```
PageHeader: "API Keys" + description        [Buat key]
Stats strip (only when management enabled and keys exist):
  [Total key] [Spend bulan ini] [Key ≥75% limit]
Card (title "Tenant keys", subtitle kept as today)
  toolbar: [SearchInput]                [Semua n] [Aktif n] [Revoked n]
  table
    Nama | Prefix | Budget | Limit | Bulan ini | Dibuat | Aksi
    ...
  TablePagination (10/25/50 per page, unit "key")
```

### Stats strip

Exactly **three** compact `Stat` cards (reuse `Stat` from
`components/ui/primitives.tsx`):

- **Total key** — `active` of `total` ("9 dari 12").
- **Spend bulan ini** — sum of `cost_usd` over every usage row attributed to
  any key in the full `keys` list, with the summed token count as hint.
- **Key ≥75% limit** — count of keys whose
  `max(budgetPct, tokenPct) ≥ 75`, hint naming how many are ≥90%.

All three are computed from the **unfiltered** `keys` list and the full usage
map: they are independent of search, status filter and pagination. "Spend
bulan ini" **includes revoked keys** (it is total tenant spend for the month,
not active-key spend). The strip is **not rendered** when `managementDisabled`
(403/404) or when there are no keys; it never shows "0 dari 0". While
`usageQ.isPending` the two usage-dependent cards render the shared
`StatSkeleton`; when the usage query is unavailable (usage DB off) they show
`—`.

### Table columns

| Column   | Content                                                        | Sortable | Hidden below |
| -------- | -------------------------------------------------------------- | -------- | ------------ |
| Nama     | name + status badge (aktif / revoked)                           | yes (default asc) | always shown |
| Prefix   | `prefix…` in mono                                             | yes      | `md`         |
| Budget   | `fmtUsd(budget_usd)` or "tanpa batas"                           | no       | `md`         |
| Limit    | `fmtNum(limit_token)` token or "tanpa batas"                    | no       | `lg`         |
| Bulan ini| keys with a limit: `fmtUsd(cost)` + mini `Progress` + percent badge; keys without any limit: `fmtUsd(cost)` only, no Progress and no badge. Button opens the usage popover | no | always shown |
| Dibuat   | `fmtTime(created_at)`                                          | yes      | `lg`         |
| Aksi     | Edit / Revoke buttons; revoked keys render `—`                  | no       | always shown |

Budget, Limit and "Bulan ini" have no natural order (`0` means unlimited, and
usage is looked up from a map), so they are not sortable rather than getting a
sentinel comparator. Default sort: Nama ascending. `Status` filter chips stay
in the toolbar with the same live counts as today.

Search matches **name or prefix** (case-insensitive). Any change to search or
status filter resets pagination to page 0, mirroring `ProvidersPage.tsx`.

### Percent value

One rounded value drives everything per key, and it is **undefined** when the
key has no limit at all (`budget_usd = 0` and `limit_token = 0`):

```ts
const maxPct = Math.max(
  budgetPct ?? Number.NEGATIVE_INFINITY,
  tokenPct ?? Number.NEGATIVE_INFINITY,
)
const pct = Number.isFinite(maxPct) ? Math.round(maxPct) : undefined
```

The badge text, the tint threshold and the progress indicator all read this
same `pct`, so a key at 74.6% shows "75%" **and** gets the warning tint.
Keys with `pct === undefined` get no badge, no Progress and no tint; they never
render as "0%".

### Usage popover

- New component `web/src/components/ui/popover-panel.tsx` (lowercase per
  naming rule). It **reuses `resolvePopoverRect`** from
  `web/src/components/ui/popover.ts` for positioning (viewport clamping,
  top/bottom flip, min/max width) instead of duplicating the math. It is
  exported from the `web/src/components/ui/index.ts` barrel.
- Rendered through a portal, `position: fixed`, following `select.tsx`:
  a `useLayoutEffect` measures the trigger and re-resolves on
  `scroll` (capture) and `resize`, so the panel stays attached to its row when
  the table scrolls horizontally or the page scrolls vertically.
- Closes on outside click and Escape; Escape returns focus to the trigger.
  Panel is `role="dialog"` with `aria-label={"Pemakaian " + key.name}` and the
  trigger has `aria-expanded` / `aria-haspopup`.
- Panel content: cost, tokens, requests, `% budget`, `% limit token`, and
  remaining budget (`budget − cost`, floored at 0). Each percent line whose
  limit is `0` reads "tanpa batas" (never "0%" and never hidden), and the
  remaining budget line reads "tanpa batas" when `budget_usd = 0`.
- Only rendered for keys that have usage rows; keys without usage show `—`.

### Limit highlight

Uses only the repo's existing tokens, the same pairing already used across the
app (`bg-warning-soft text-warning`, `bg-danger-soft text-danger`):

- `pct ≥ 90` → `bg-danger-soft` row tint, `text-danger` percent badge, danger
  progress indicator.
- `75 ≤ pct < 90` → `bg-warning-soft` row tint, `text-warning` percent badge,
  warning progress indicator.
- Revoked keys keep the neutral style; their badge already says revoked.

`DataTableRow`'s `className` prop fully replaces its default row classes, so
tinted rows pass `cn("border-b border-border last:border-0", tint)` where
`tint` is `bg-warning-soft hover:bg-warning-soft/70` (or the danger variant);
neutral rows keep the default `hover:bg-surface-2/40`.

### Preserved states

- `keysQ.isPending` → the shared `TableSkeleton`
  (`components/skeletons/shared/TableSkeleton.tsx`), replacing today's
  `ListSkeleton`; no new skeleton is created.
- 404 (`-keys-db` off) and 403 (no master key) → the existing explanatory
  paragraphs, with the Card subtitle "Manajemen key tidak tersedia di server
  ini" preserved (the current test asserts on it); toolbar and create button
  disabled as today; stats strip not rendered.
- Generic error → `ErrorBox` with retry.
- Empty keys → `EmptyState` with a create action.
- No rows after filters → table empty row + "Tampilkan semua key" reset.

## Files

- `web/src/pages/keys/KeysPage.tsx` — page: queries, filters, dialogs, layout.
- `web/src/pages/keys/keyUsage.ts` — page-local pure helper (plain `.ts`):
  usage lookup by `key:<name>` and the `pct` computation with its
  warning/danger bands, shared by the stats strip, the "Bulan ini" cell and the
  row tint so the logic exists once.
- `web/src/pages/keys/KeysStats.tsx` — the three-card stats strip.
- `web/src/pages/keys/Columns.tsx` — named export `keyColumns` (same precedent
  as `providers/Columns.tsx`), with handlers passed in as arguments; no
  `useKeyColumns` hook. Hidden-column map lives here too.
- `web/src/pages/keys/KeysTable.tsx` — table render, tinted rows, empty row,
  pagination.
- `web/src/components/ui/popover-panel.tsx` — popover panel reusing
  `resolvePopoverRect`.
- `web/src/components/ui/index.ts` — barrel export for the new panel.
- `web/src/pages/keys/KeysPage.test.tsx` — updated for the table layout.

## Testing

Keep the existing behavioral coverage (DELETE not PATCH, no actions on revoked
keys, 403 explanation, plaintext key shown once) and add at least one test that
mocks usage rows for two keys, e.g.

```ts
{ data: [
  { key: "key:tim-backend", cost_usd: 8, total_tokens: 4000, requests: 12 },   // budget 10 → 80% (warning)
  { key: "key:tim-frontend", cost_usd: 9.5, total_tokens: 4500, requests: 9 },  // budget 10 → 95% (danger)
] }
```

to verify the warning and danger row tints and the popover content for one of
them. A key with `budget_usd = 0` and `limit_token = 0` plus usage verifies the
no-badge/no-Progress cell and the "tanpa batas" popover lines.

Run only the touched files, per `.agents/rules/resources.md`:

- `cd web && bunx vitest run src/pages/keys/KeysPage.test.tsx`
- `cd web && bunx tsc --noEmit --jsx react-jsx --strict --module esnext --moduleResolution bundler --target es2022 --skipLibCheck src/pages/keys/KeysPage.tsx`
  (single-file runs do not apply `tsconfig.json` `paths`; ignore unresolved
  `@/` imports and fix only real errors)
