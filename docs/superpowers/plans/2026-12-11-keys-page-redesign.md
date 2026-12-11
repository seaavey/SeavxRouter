# /admin/keys Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Rebuild `/admin/keys` as a sortable, paginated data table with a stats strip, per-key usage popover and limit highlights, without changing backend behavior or the existing dialogs.

**Architecture:** A page-local pure helper (`keyUsage.ts`) owns usage lookup and percent bands; a small portal popover primitive (`popover-panel.tsx`) reuses `resolvePopoverRect`; column defs, table and stats strip are page-local components; `KeysPage.tsx` wires everything to the existing queries and dialogs.

**Tech Stack:** React 19, TypeScript, TanStack Table v8, TanStack Query v5, Vitest + Testing Library, Tailwind semantic tokens.

**Spec:** `docs/specs/2026-12-11-keys-page-redesign-design.md`

## Global Constraints

- No new dependencies. No shadcn/ui, no Radix. Reuse `web/src/components/ui` primitives and semantic tokens (`warning-soft`, `danger-soft`, `accent`, `surface`).
- Popover positioning must reuse `resolvePopoverRect` from `web/src/components/ui/popover.ts`; do not duplicate the math.
- Naming: PascalCase component files under `web/src/pages/keys/`; lowercase files under `web/src/components/ui/`; single-export files use `export default function <Name>`; helper is plain `keyUsage.ts`.
- All code, comments, tests and commit messages in English. UI copy stays Indonesian as written in this plan.
- Never run builds or whole suites. Run only touched files:
  - `cd web && bunx vitest run src/pages/keys/KeysPage.test.tsx`
  - `cd web && bunx tsc --noEmit --jsx react-jsx --strict --module esnext --moduleResolution bundler --target es2022 --skipLibCheck src/pages/keys/KeysPage.tsx`
  - Single-file tsc runs do not apply `tsconfig.json` `paths`; ignore unresolved `@/` imports and fix only real errors.

## Review Focus

1. Key with usage but no limits at all (`budget_usd = 0`, `limit_token = 0`) → no badge, no Progress, no tint; popover percent lines read "tanpa batas".
2. Usage DB off (`/v1/usage` 404) → usage cards show `—`, the page and keys table still work.
3. Popover while the table scrolls horizontally or the page scrolls → panel stays anchored to its row.
4. Percent at band boundaries (74.6 → 75, 89.5 → 90) → badge, tint and Progress all agree because they read one rounded value.
5. Search/filter change while on page > 1 → pagination resets to page 0 instead of showing a false empty table.

---

### Task 1: Usage helper

**Files:**
- Create: `web/src/pages/keys/keyUsage.ts`
- Test: `web/src/pages/keys/keyUsage.test.ts`

**Interfaces:**
- Consumes: `TenantKey`, `UsageGroup` from `@/lib/apiTypes`.
- Produces:
  ```ts
  export type KeyUsage = { cost_usd: number; total_tokens: number; requests: number };
  export type KeyUsageMap = Map<string, KeyUsage>;
  export type UsageBand = "none" | "ok" | "warning" | "danger";
  export function buildUsageMap(
    rows: Pick<UsageGroup, "key" | "cost_usd" | "total_tokens" | "requests">[],
  ): KeyUsageMap;
  export function usageForKey(map: KeyUsageMap, name: string): KeyUsage | undefined;
  export function keyLimit(
    key: Pick<TenantKey, "budget_usd" | "limit_token">,
    usage?: KeyUsage,
  ): { budgetPct?: number; tokenPct?: number; pct?: number; band: UsageBand };
  ```

- [x] **Step 1: Write the failing tests** in `keyUsage.test.ts`

```ts
import { describe, expect, it } from "vitest";
import { buildUsageMap, keyLimit, usageForKey } from "./keyUsage";

const usage = (cost_usd: number, total_tokens = 0) => ({ cost_usd, total_tokens, requests: 1 });
const key = (budget_usd = 0, limit_token = 0) => ({ budget_usd, limit_token });

describe("keyUsage", () => {
  it("looks usage up by key:<name>", () => {
    const map = buildUsageMap([
      { key: "key:tim-backend", cost_usd: 8, total_tokens: 100, requests: 3 },
    ]);
    expect(usageForKey(map, "tim-backend")).toEqual({
      cost_usd: 8,
      total_tokens: 100,
      requests: 3,
    });
    expect(usageForKey(map, "lain")).toBeUndefined();
  });

  it("has no pct when the key has no limit", () => {
    const r = keyLimit(key(), usage(8));
    expect(r.pct).toBeUndefined();
    expect(r.band).toBe("none");
  });

  it("has no pct when there is no usage yet", () => {
    expect(keyLimit(key(10), undefined).pct).toBeUndefined();
  });

  it("rounds once and bands at 75 and 90", () => {
    expect(keyLimit(key(10), usage(7.46)).pct).toBe(75); // 74.6 → 75
    expect(keyLimit(key(10), usage(7.46)).band).toBe("warning");
    expect(keyLimit(key(10), usage(8)).band).toBe("warning");
    expect(keyLimit(key(10), usage(8.95)).band).toBe("danger"); // 89.5 → 90
    expect(keyLimit(key(10), usage(9.5)).band).toBe("danger");
    expect(keyLimit(key(10), usage(1)).band).toBe("ok");
  });

  it("uses the larger of budget and token percentages", () => {
    const r = keyLimit(key(100, 1000), usage(10, 950));
    expect(r.budgetPct).toBe(10);
    expect(r.tokenPct).toBe(95);
    expect(r.pct).toBe(95);
    expect(r.band).toBe("danger");
  });
});
```

- [x] **Step 2: Run the tests to verify they fail**

Run: `cd web && bunx vitest run src/pages/keys/keyUsage.test.ts`
Expected: FAIL because `./keyUsage` has no exports yet.

- [x] **Step 3: Implement `keyUsage.ts`**

`buildUsageMap` maps `row.key` → `{ cost_usd, total_tokens, requests }`. `usageForKey` reads `key:${name}`. In `keyLimit`: `budgetPct = budget_usd > 0 && usage ? (usage.cost_usd / budget_usd) * 100 : undefined`, `tokenPct = limit_token > 0 && usage ? (usage.total_tokens / limit_token) * 100 : undefined`, `maxPct = Math.max(budgetPct ?? -Infinity, tokenPct ?? -Infinity)`, `pct = Number.isFinite(maxPct) ? Math.round(maxPct) : undefined`, `band = pct === undefined ? "none" : pct >= 90 ? "danger" : pct >= 75 ? "warning" : "ok"`.

- [x] **Step 4: Run the tests to verify they pass**

Run: `cd web && bunx vitest run src/pages/keys/keyUsage.test.ts`
Expected: PASS (5 tests).

- [x] **Step 5: Commit**

```bash
git add web/src/pages/keys/keyUsage.ts web/src/pages/keys/keyUsage.test.ts
git commit -m "feat(keys): add usage and limit helper for the keys page"
```

---

### Task 2: PopoverPanel primitive

**Files:**
- Create: `web/src/components/ui/popover-panel.tsx`
- Create: `web/src/components/ui/popover-panel.test.tsx`
- Modify: `web/src/components/ui/index.ts` (add the barrel export)

**Interfaces:**
- Consumes: `resolvePopoverRect` from `./popover`.
- Produces:
  ```tsx
  export default function PopoverPanel({
    open, anchor, label, onClose, children,
  }: {
    open: boolean;
    anchor: HTMLElement | null;
    label: string;
    onClose: () => void;
    children: ReactNode;
  }): ReactNode;
  ```
  Barrel line: `export { default as PopoverPanel } from "./popover-panel";`

- [x] **Step 1: Write the failing tests** in `popover-panel.test.tsx`

```tsx
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import PopoverPanel from "./popover-panel";

afterEach(cleanup);

function makeAnchor() {
  const trigger = document.createElement("button");
  document.body.appendChild(trigger);
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
    top: 10, bottom: 30, left: 10, right: 110, width: 100, height: 20, x: 10, y: 10,
    toJSON: () => ({}),
  } as DOMRect);
  return trigger;
}

describe("PopoverPanel", () => {
  it("renders in a portal and closes on Escape, returning focus", () => {
    const onClose = vi.fn();
    const trigger = makeAnchor();
    render(
      <PopoverPanel open anchor={trigger} label="Pemakaian tim-backend" onClose={onClose}>
        isi panel
      </PopoverPanel>,
    );
    const dialog = screen.getByRole("dialog", { name: "Pemakaian tim-backend" });
    expect(dialog.textContent).toContain("isi panel");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on outside pointerdown but not inside the panel", () => {
    const onClose = vi.fn();
    const trigger = makeAnchor();
    render(
      <PopoverPanel open anchor={trigger} label="Pemakaian" onClose={onClose}>
        isi panel
      </PopoverPanel>,
    );
    fireEvent.pointerDown(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when closed", () => {
    render(
      <PopoverPanel open={false} anchor={null} label="Pemakaian" onClose={() => {}}>
        isi
      </PopoverPanel>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("repositions when the page scrolls", () => {
    const trigger = makeAnchor();
    render(
      <PopoverPanel open anchor={trigger} label="Pemakaian" onClose={() => {}}>
        isi
      </PopoverPanel>,
    );
    const before = screen.getByRole("dialog").style.left;
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
      top: 10, bottom: 30, left: 60, right: 160, width: 100, height: 20, x: 60, y: 10,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.scroll(window);
    expect(screen.getByRole("dialog").style.left).not.toBe(before);
  });
});
```

- [x] **Step 2: Run the tests to verify they fail**

Run: `cd web && bunx vitest run src/components/ui/popover-panel.test.tsx`
Expected: FAIL because the component does not exist.

- [x] **Step 3: Implement `popover-panel.tsx`**

Portal to `document.body`, `position: fixed`, `z-50`. A `useLayoutEffect` (skipped when closed) measures `anchor.getBoundingClientRect()` and calls `resolvePopoverRect(rect, { width: window.innerWidth, height: window.innerHeight }, { align: "start" })`, then re-resolves on `scroll` (capture) and `resize` exactly like `select.tsx`. Style: `left`, `width`, `maxHeight`, `overflowY: "auto"`, and `top` for `placement === "bottom"` or `bottom` for `"top"`. Render nothing when `!open || !anchor || !rect || !rect.visible`. Panel: `role="dialog"`, `aria-label={label}`, `tabIndex={-1}`, focus it via `requestAnimationFrame` on open. Escape closes and focuses `anchor`; outside `pointerdown` closes without stealing focus.

- [x] **Step 4: Add the barrel export**

In `web/src/components/ui/index.ts`: `export { default as PopoverPanel } from "./popover-panel";`

- [x] **Step 5: Run the tests to verify they pass**

Run: `cd web && bunx vitest run src/components/ui/popover-panel.test.tsx`
Expected: PASS (4 tests).

- [x] **Step 6: Commit**

```bash
git add web/src/components/ui/popover-panel.tsx web/src/components/ui/popover-panel.test.tsx web/src/components/ui/index.ts
git commit -m "feat(ui): add PopoverPanel primitive reusing resolvePopoverRect"
```

---

### Task 3: Table layout for the keys page

**Files:**
- Create: `web/src/pages/keys/Columns.tsx`
- Create: `web/src/pages/keys/KeysTable.tsx`
- Modify: `web/src/pages/keys/KeysPage.tsx`
- Test: `web/src/pages/keys/KeysPage.test.tsx`

**Interfaces:**
- Consumes: `DataTableHead`, `DataTableRow`, `DataTableEmptyRow`, `TablePagination` from `@/components/DataTable`; `TableSkeleton` from `@/components/skeletons/shared/TableSkeleton`.
- Produces:
  ```tsx
  // Columns.tsx
  export const COLUMN_HIDDEN: Record<string, string>;
  export const HEADER_HIDDEN: Record<string, string>;
  export const CELL_HIDDEN: Record<string, string>;
  export function keyColumns(args: {
    onEdit: (key: TenantKey) => void;
    onRevoke: (key: TenantKey) => void;
  }): ColumnDef<TenantKey>[];
  // KeysTable.tsx
  export default function KeysTable({
    table, columnCount,
  }: { table: Table<TenantKey>; columnCount: number }): ReactNode;
  ```

- [x] **Step 1: Rewrite the page as a table (keep all existing states and dialogs)**

`KeysPage.tsx` keeps its queries, 404/403 branches, dialogs and revoke flow. Replace the `<ul>` list with a `useReactTable`:

```tsx
const columns = useMemo(() => keyColumns({ onEdit: (k) => setDialog({ mode: "edit", key: k }), onRevoke: setPendingDelete }), []);
const table = useReactTable({
  data: matching,
  columns,
  state: { sorting, pagination },
  onSortingChange: setSorting,
  onPaginationChange: setPagination,
  getCoreRowModel: getCoreRowModel(),
  getSortedRowModel: getSortedRowModel(),
  getPaginationRowModel: getPaginationRowModel(),
});
```

Defaults: `sorting` `[{ id: "name", desc: false }]`, `pagination` `{ pageIndex: 0, pageSize: 10 }`. Search matches name **or** prefix. Toolbar keeps the existing segmented filter and "Bersihkan". Card keeps title "Tenant keys" and the existing subtitle strings (the 403 test asserts "Manajemen key tidak tersedia di server ini"). Pending → `TableSkeleton rows={5} cols={6}`. Empty keys → existing `EmptyState`. No matching rows → `DataTableEmptyRow` containing the "Tampilkan semua key" reset button. Create button, `TenantKeyDialog` and the revoke `ResponsiveDialog` stay unchanged.

Columns in `Columns.tsx` (`columnHelper = createColumnHelper<TenantKey>()`):

| id | header | cell | sorting |
| --- | --- | --- | --- |
| `name` | Nama | name + `Badge` (success "aktif" / neutral "revoked") | yes |
| `prefix` | Prefix | `<span className="font-mono text-[11.5px] text-muted">{prefix}…</span>` | yes |
| `budget_usd` | Budget | `budget_usd > 0 ? fmtUsd(budget_usd) : "tanpa batas"` | `enableSorting: false` |
| `limit_token` | Limit | `limit_token > 0 ? `${fmtNum(limit_token)} token` : "tanpa batas"` | `enableSorting: false` |
| `created_at` | Dibuat | `fmtTime(created_at)` | yes |
| `actions` (display) | Aksi | Edit (ghost) + Revoke (danger) for active keys; `—` for revoked | no |

`COLUMN_HIDDEN = { prefix: "hidden md:table-cell", budget_usd: "hidden md:table-cell", limit_token: "hidden lg:table-cell", created_at: "hidden lg:table-cell" }` and `HEADER_HIDDEN`/`CELL_HIDDEN` alias it.

- [x] **Step 2: Run the existing tests against the new layout**

Run: `cd web && bunx vitest run src/pages/keys/KeysPage.test.tsx`
Expected: PASS (the three existing tests: revoke/edit, 403 explanation, plaintext key once). Fix selectors only if a label genuinely changed; do not weaken assertions.

- [x] **Step 3: Write the failing pagination-reset test**

Add to `KeysPage.test.tsx`:

```tsx
it("resets to page 1 when the search narrows the list", async () => {
  const keys = Array.from({ length: 12 }, (_, i) => ({
    ...activeRow, id: i + 1, name: `tim-${String(i + 1).padStart(2, "0")}`,
  }));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith("/v1/keys")) return jsonResponse({ keys });
    return jsonResponse({}, 404);
  });
  const queryClient = renderPage();
  await screen.findByText("tim-01");
  fireEvent.click(screen.getByRole("button", { name: "Halaman berikutnya" }));
  fireEvent.change(screen.getByLabelText("Cari nama atau prefix key"), { target: { value: "tim-12" } });
  expect(await screen.findByText("tim-12")).toBeTruthy();
  expect(screen.getByText("1–1 dari 1 key")).toBeTruthy();
  queryClient.clear();
});
```

The SearchInput `ariaLabel` is "Cari nama atau prefix key" in the rewritten page.

Run: `cd web && bunx vitest run src/pages/keys/KeysPage.test.tsx`
Expected: FAIL because the table still shows page 2 (empty) after the search.

- [x] **Step 4: Reset pagination on every filter change**

```tsx
const updateSearch = (value: string) => { setSearch(value); setPagination((p) => ({ ...p, pageIndex: 0 })); };
const updateFilter = (value: KeyFilter) => { setFilter(value); setPagination((p) => ({ ...p, pageIndex: 0 })); };
```

Use them for the search input, the filter chips and "Bersihkan".

- [x] **Step 5: Run the tests to verify they pass**

Run: `cd web && bunx vitest run src/pages/keys/KeysPage.test.tsx`
Expected: PASS (4 tests).

- [x] **Step 6: Commit**

```bash
git add web/src/pages/keys/KeysPage.tsx web/src/pages/keys/Columns.tsx web/src/pages/keys/KeysTable.tsx web/src/pages/keys/KeysPage.test.tsx
git commit -m "refactor(keys): render tenant keys as a data table"
```

---

### Task 4: Usage column, popover, tints and stats strip

**Files:**
- Create: `web/src/pages/keys/KeysStats.tsx`
- Modify: `web/src/pages/keys/Columns.tsx`
- Modify: `web/src/pages/keys/KeysTable.tsx`
- Modify: `web/src/pages/keys/KeysPage.tsx`
- Test: `web/src/pages/keys/KeysPage.test.tsx`

**Interfaces:**
- Consumes: `KeyUsageMap`, `buildUsageMap`, `usageForKey`, `keyLimit` (Task 1); `PopoverPanel` (Task 2); `keyColumns`, `KeysTable` (Task 3).
- Produces:
  ```tsx
  // KeysStats.tsx
  export default function KeysStats({
    keys, usageByKey, usagePending, usageUnavailable,
  }: {
    keys: TenantKey[];
    usageByKey: KeyUsageMap;
    usagePending: boolean;
    usageUnavailable: boolean;
  }): ReactNode;
  // Columns.tsx gains the usage cell
  export function keyColumns(args: {
    onEdit: (key: TenantKey) => void;
    onRevoke: (key: TenantKey) => void;
    usageByKey: KeyUsageMap;
  }): ColumnDef<TenantKey>[];
  // KeysTable.tsx gains the tint map
  export default function KeysTable({
    table, columnCount, usageByKey,
  }: { table: Table<TenantKey>; columnCount: number; usageByKey: KeyUsageMap }): ReactNode;
  ```

- [x] **Step 1: Write the failing tests** in `KeysPage.test.tsx`

```tsx
const usageBody = {
  object: "list",
  generated_at: "2026-12-11T00:00:00Z",
  totals: {},
  data: [
    { key: "key:tim-backend", cost_usd: 8, total_tokens: 4000, requests: 12 },
    { key: "key:tim-frontend", cost_usd: 9.5, total_tokens: 4500, requests: 9 },
    { key: "key:tim-lama", cost_usd: 2, total_tokens: 1000, requests: 4 },
  ],
};

it("tints 75–89% warning and ≥90% danger, and the popover shows usage", async () => {
  // keys: tim-backend (budget 10), tim-frontend (budget 10), tim-lama revoked (budget 10)
  // fetch: /v1/keys -> { keys }, /v1/usage -> usageBody, else 404
  // renderPage()...
  await screen.findByText("tim-backend");
  expect(screen.getByText("tim-backend").closest("tr")?.className).toContain("bg-warning-soft");
  expect(screen.getByText("tim-frontend").closest("tr")?.className).toContain("bg-danger-soft");
  // Spend includes revoked keys: 8 + 9.5 + 2
  expect(screen.getByText("$19.50")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Lihat pemakaian tim-backend" }));
  const dialog = await screen.findByRole("dialog", { name: "Pemakaian tim-backend" });
  expect(dialog.textContent).toContain("$8.00");
  expect(dialog.textContent).toContain("80%");
  expect(dialog.textContent).toContain("$2.00"); // remaining budget
});

it("shows no percent or progress for a key without limits", async () => {
  // key: tanpa-limit (budget 0, limit 0) with usage cost 5
  await screen.findByText("tanpa-limit");
  const row = screen.getByText("tanpa-limit").closest("tr")!;
  expect(row.querySelector('[role="progressbar"]')).toBeNull();
  expect(screen.queryByText("0%")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Lihat pemakaian tanpa-limit" }));
  const dialog = await screen.findByRole("dialog", { name: "Pemakaian tanpa-limit" });
  expect(within(dialog).getAllByText("tanpa batas")).toHaveLength(3); // % budget, % limit, remaining
});

it("hides the stats strip when key management is disabled", async () => {
  // reuse the 403 fetch mock from the existing test
  expect(await screen.findByText(/Manajemen API key tenant membutuhkan master key/)).toBeTruthy();
  expect(screen.queryByText("Total key")).toBeNull();
});

it("shows an em dash when the usage query is unavailable", async () => {
  // fetch: /v1/keys -> { keys: [activeRow] }, /v1/usage -> 404
  await screen.findByText("tim-backend");
  expect(screen.getByText("Usage tidak tersedia")).toBeTruthy();
  expect(screen.getByText("Total key")).toBeTruthy();
});
```

Add `within` to the Testing Library import. Use `fmtUsd` values exactly: `$19.50`, `$8.00`, `$2.00`.

- [x] **Step 2: Run the tests to verify they fail**

Run: `cd web && bunx vitest run src/pages/keys/KeysPage.test.tsx`
Expected: FAIL (no usage column, no stats strip).

- [x] **Step 3: Implement `KeysStats.tsx`**

Three `Stat` cards in `grid grid-cols-1 gap-3 sm:grid-cols-3`:

- "Total key": value `${activeCount} dari ${keys.length}`, hint `keys.length - activeCount + " revoked"`.
- "Spend bulan ini": when `usagePending` render `StatSkeleton`; when `usageUnavailable` render `<Stat label="Spend bulan ini" value="—" hint="Usage tidak tersedia" />`; otherwise value `fmtUsd(totalCost)` over **all** keys including revoked, hint `${fmtNum(totalTokens)} token`.
- "Key ≥75% limit": same pending/unavailable handling, value the count of keys whose `keyLimit(...).pct ?? 0 >= 75`, hint `${dangerCount} di antaranya ≥90%`.

- [x] **Step 4: Add the usage cell, popover and row tint**

In `Columns.tsx`, add a `UsageCell` component used by a display column with `id: "usage"`, `header: "Bulan ini"`, `enableSorting: false`, placed between Limit and Dibuat. Trigger is a `Button variant="ghost"` with `aria-label={`Lihat pemakaian ${name}`}` and `aria-expanded`; it holds `usageByKey` lookup + `PopoverPanel` (`open`, `anchor`, `label={`Pemakaian ${name}`}`, `onClose`).

Cell content when usage exists: `fmtUsd(cost)`; if `pct !== undefined` also a `Badge` with `{pct}%` (tone `danger` ≥90, `warning` ≥75, else `neutral`) and a `Progress value={pct}` with `indicatorClassName` `bg-danger` / `bg-warning` for the two bands. When there is no usage render `—`.

Popover content (`<dl>` rows): "Biaya" `fmtUsd(cost)`, "Token" `fmtNum(tokens)`, "Request" `fmtNum(requests)`, "% budget" `budget_usd > 0 ? `${Math.round(budgetPct)}%` : "tanpa batas"`, "% limit token" `limit_token > 0 ? `${Math.round(tokenPct)}%` : "tanpa batas"`, "Sisa budget" `budget_usd > 0 ? fmtUsd(Math.max(0, budget_usd - cost)) : "tanpa batas"`.

In `KeysTable.tsx`, compute per row:

```tsx
const { band } = keyLimit(row.original, usageForKey(usageByKey, row.original.name));
const tint = row.original.revoked_at
  ? undefined
  : band === "danger" ? "bg-danger-soft hover:bg-danger-soft/70"
  : band === "warning" ? "bg-warning-soft hover:bg-warning-soft/70"
  : undefined;
<DataTableRow
  row={row}
  className={tint ? cn("border-b border-border last:border-0", tint) : undefined}
  cellClassName={(id) => `px-3 py-2 align-middle ${CELL_HIDDEN[id] ?? ""}`}
/>
```

In `KeysPage.tsx`, build the map and wire the strip:

```tsx
const usageByKey = useMemo(() => buildUsageMap(usageQ.data?.data ?? []), [usageQ.data]);
{!managementDisabled && keys.length > 0 && (
  <KeysStats
    keys={keys}
    usageByKey={usageByKey}
    usagePending={usageQ.isPending}
    usageUnavailable={usageQ.isError}
  />
)}
```

Pass `usageByKey` to `keyColumns` and `KeysTable`.

- [x] **Step 5: Run the tests to verify they pass**

Run: `cd web && bunx vitest run src/pages/keys/KeysPage.test.tsx`
Expected: PASS (8 tests).

- [x] **Step 6: Typecheck the touched files**

Run: `cd web && bunx tsc --noEmit --jsx react-jsx --strict --module esnext --moduleResolution bundler --target es2022 --skipLibCheck src/pages/keys/KeysPage.tsx`
Expected: no real errors (unresolved `@/` imports may appear; ignore those only).

- [x] **Step 7: Commit**

```bash
git add web/src/pages/keys/KeysStats.tsx web/src/pages/keys/Columns.tsx web/src/pages/keys/KeysTable.tsx web/src/pages/keys/KeysPage.tsx web/src/pages/keys/KeysPage.test.tsx
git commit -m "feat(keys): show usage popover, limit tints and stats strip"
```