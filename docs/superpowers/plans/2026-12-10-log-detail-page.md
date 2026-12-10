# Log Detail Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `/admin/logs/:id` a dedicated page that shows one request's metadata (never its response body), with a breadcrumb back to the filtered logs list.

**Architecture:** A new page-local `LogDetailPage.tsx` under `web/src/pages/logs/` renders from the existing `logDetailQueryOptions(id)` query. `Router.tsx` lazy-loads it for `logDetailRoute`; `LogsPage` loses its modal logic and the old `LogDetailDialog` is deleted. Payload redaction moves to a page-local `logPayload.ts`.

**Tech Stack:** React 19, TanStack Router, TanStack Query, Tailwind, Vitest + Testing Library.

**Spec:** `docs/specs/2026-12-10-log-detail-page-design.md`

## Global Constraints

- Never run builds or dev servers: no `bun dev`, `bun run build`, `go build`, `make build`, `make web`, `make check` (`.agents/rules/resources.md`). Verify with `cd web && bun run typecheck` and `cd web && bun run test`.
- Component/page files are `PascalCase.tsx`; page-local logic is plain `.ts`; single-export files use `export default function` (`.agents/rules/web-naming.md`).
- Cross-folder imports use the `@/` alias; class names are composed with `cn()`.
- The response body is never rendered. Only a request body the server kept may appear.
- All code, comments and tests in English; chat with the user in Indonesian.

## Review Focus

- A log ID that is unknown (404) versus one whose body was pruned (410): show distinct copy, never a generic error box.
- A payload that is not JSON, or is JSON with a top-level string/number: `prettyPayload` must not throw.
- Sensitive keys nested deep in the payload (arrays of objects) still get redacted.
- Navigating between two log IDs while the page stays mounted (clicking another row) must refetch, not keep stale data on screen.
- Back from the detail page must return to `/logs` with the filters the user had.

---

### Task 1: Extract payload helpers

**Files:**
- Create: `web/src/pages/logs/logPayload.ts`
- Create: `web/src/pages/logs/logPayload.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `redact(value: unknown): unknown`, `prettyPayload(value: unknown): string`, `hasPayload(value: unknown): boolean` (named exports, multi-export file).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { hasPayload, prettyPayload, redact } from "./logPayload";

describe("redact", () => {
  it("redacts sensitive keys at any depth, including inside arrays", () => {
    const input = {
      messages: [{ role: "user", content: "hi" }],
      headers: { Authorization: "Bearer x", "x-api-key": "k" },
      nested: [{ apiKey: "secret" }],
    };
    const out = redact(input) as Record<string, unknown>;
    const headers = out.headers as Record<string, unknown>;
    expect(headers.Authorization).toBe("[redacted]");
    expect(headers["x-api-key"]).toBe("[redacted]");
    expect((out.nested as [{ apiKey: string }])[0].apiKey).toBe("[redacted]");
    expect((out.messages as [{ content: string }])[0].content).toBe("hi");
  });
});

describe("prettyPayload", () => {
  it("pretty-prints JSON strings and redacts them", () => {
    const out = prettyPayload('{"authorization":"Bearer x","model":"gpt"}');
    expect(out).toContain('"model": "gpt"');
    expect(out).toContain('"authorization": "[redacted]"');
  });

  it("returns non-JSON strings untouched and null/undefined as a placeholder", () => {
    expect(prettyPayload("not json")).toBe("not json");
    expect(prettyPayload(undefined)).toBe("(tidak tersedia)");
    expect(prettyPayload(null)).toBe("(tidak tersedia)");
  });

  it("does not throw on a JSON string holding a bare number", () => {
    expect(prettyPayload("42")).toBe("42");
  });
});

describe("hasPayload", () => {
  it("is false for undefined, null and the empty string", () => {
    expect(hasPayload(undefined)).toBe(false);
    expect(hasPayload(null)).toBe(false);
    expect(hasPayload("")).toBe(false);
    expect(hasPayload("{}")).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && bun run test -- src/pages/logs/logPayload.test.ts`
Expected: FAIL with "Failed to resolve import './logPayload'".

- [ ] **Step 3: Implement `logPayload.ts`**

Move `SENSITIVE_KEY`, `redact`, `prettyPayload` and `hasPayload` from `web/src/components/dialogs/LogDetailDialog.tsx` (lines 20-51) verbatim into this file as named exports. Doc comments stay in English:

```ts
/** Do not show credentials if the backend ever recorded them in a body. */
const SENSITIVE_KEY =
  /^(authorization|proxy-authorization|api[-_]?key|apikey|x-api-key|access[-_]?token|refresh[-_]?token|secret|password)$/i;

export function redact(value: unknown): unknown { /* as in the dialog */ }
export function prettyPayload(value: unknown): string { /* as in the dialog */ }
/** Unified servers return empty body fields; legacy servers still send them. */
export function hasPayload(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && bun run test -- src/pages/logs/logPayload.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add web/src/pages/logs/logPayload.ts web/src/pages/logs/logPayload.test.ts
git commit -m "refactor(web): extract log payload helpers into the logs page folder"
```

---

### Task 2: Build `LogDetailPage`

**Files:**
- Create: `web/src/pages/logs/LogDetailPage.tsx`
- Create: `web/src/pages/logs/LogDetailPage.test.tsx`
- Modify: `web/src/Router.tsx:20` (add lazy import) and `:135-143` (`logDetailRoute.component`)

**Interfaces:**
- Consumes: `logDetailQueryOptions(id)` from `@/lib/queries`; `prettyPayload`, `hasPayload` from `./logPayload` (Task 1); `fmtTime`, `fmtDuration`, `fmtNum`, `fmtBytes`, `statusTone` from `@/components/ui`; `KeyValueSkeleton` from `@/components/skeletons/shared/KeyValueSkeleton`.
- Produces: `export default function LogDetailPage()`; `Router.tsx` exports `logDetailRoute` unchanged in shape (same path, same `validateSearch`), only its component changes.

- [ ] **Step 1: Write the failing tests**

Create `web/src/pages/logs/LogDetailPage.test.tsx` following the harness in `LogDetailDialog.test.tsx` (`QueryClientProvider` with `retry: false`, `vi.spyOn(globalThis, "fetch")`, `cleanup` in `afterEach`). The page reads route params itself, so mock the router hooks with mutable state (so a test can rerender with another ID or filter):

```tsx
const route = vi.hoisted(() => ({
  id: "req_metadata_only",
  search: {} as Record<string, string>,
}));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ id: route.id }),
  useSearch: () => route.search,
  Link: (props: { children: React.ReactNode; search?: unknown }) => (
    <a data-search={JSON.stringify(props.search ?? null)}>{props.children}</a>
  ),
}));
```

Assertions:
1. Metadata case (fetch returns the `metadataOnlyEntry` used by the dialog test, with `request: ""`, `response: ""`): the page shows the ID, `Request bytes` / `Response bytes` with `12 B` / `34 B`, provider, model, status, and NO `Response` section; it shows the note that bodies are not stored.
2. 404 case (fetch returns `{ error: { message: "log not found", code: "log_not_found" } }` with status 404): shows "Log tidak ditemukan" and a link back to Logs, not a generic error.
3. 410 case (status 410, `log_body_unavailable`): shows the retention-window explanation.
4. Response-body case: fetch returns an entry with `response: '{"choices":[]}'`; assert the rendered text does not contain `choices` anywhere.
5. Filter preservation: set `route.search = { range: "24h" }` before render and assert the back link carries it (`data-search` contains `24h`), so back returns to the filtered list.
6. ID change while mounted: render with `route.id = "req_a"`, then set `route.id = "req_b"` and rerender; assert `fetch` was called again for the second ID and the second entry's ID is shown (no stale data).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd web && bun run test -- src/pages/logs/LogDetailPage.test.tsx`
Expected: FAIL with "Failed to resolve import './LogDetailPage'".

- [ ] **Step 3: Implement `LogDetailPage.tsx`**

`export default function LogDetailPage()`:

```tsx
const { id } = useParams({ from: "/logs/$id" }) as { id: string };
const search = useSearch({ strict: false }) as LogsSearch;
const detailQ = useQuery(logDetailQueryOptions(id));
const errorStatus = (detailQ.error as ApiError | undefined)?.status;
```

Layout (unslop rules: 4px grid, one accent, no equal stat cards):
- Breadcrumb row: `<Link to="/logs" search={search}>Logs</Link>` then `/` then the short ID in mono.
- Header block: full ID in mono (`text-[15px] font-semibold`) with a "Salin" button (`navigator.clipboard?.writeText(id)`), `StatusPill status={detail.status}`, `fmtTime(timestamp)`, and a meta line `endpoint · model · fmtDuration(duration_ms)`.
- Section `Request` as a `dl` grid (`grid-cols-2 sm:grid-cols-3`): Provider, Account, User, Stream (Ya/Tidak), IP, User agent. Each cell is a local `Meta` component (label in `text-muted`, value in `text-ink`, `truncate` with `title`).
- Section `Performance`: Status, Latency, Token total, then a line with prompt/completion/cached/thinking, then Request bytes / Response bytes.
- If `hasPayload(detail.request)`: a `Payload` section titled `Request` with `prettyPayload(detail.request)` in a `<pre className="max-h-64 overflow-auto rounded-lg border border-border bg-bg p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted">`.
- Never render `detail.response`; instead, when `!hasPayload(detail.request)`, one quiet line: "Body request/response tidak disimpan di mode ini; hanya ukuran byte yang tercatat".
- States, in this order: `detailQ.isPending` → `KeyValueSkeleton rows={8} cols={3}`; `errorStatus === 404` → `EmptyState title="Log tidak ditemukan"` with a `Link` back to `/logs`; `errorStatus === 410` → a note block (same copy as the dialog: body outside the 1000-request retention window, metadata still in history); any other error → `ErrorBox onRetry={() => void detailQ.refetch()}`; else the content.

- [ ] **Step 4: Wire the route**

In `web/src/Router.tsx`: add `const LogDetailPage = lazy(() => import('./pages/logs/LogDetailPage'))` next to the other lazy pages and set `component: LogDetailPage` on `logDetailRoute`. Keep `validateSearch: parseLogsSearch`.

- [ ] **Step 5: Run tests and typecheck**

Run: `cd web && bun run test -- src/pages/logs/LogDetailPage.test.tsx && bun run typecheck`
Expected: PASS, typecheck clean.

- [ ] **Step 6: Commit**

```bash
git add web/src/pages/logs/LogDetailPage.tsx web/src/pages/logs/LogDetailPage.test.tsx web/src/Router.tsx
git commit -m "feat(web): add a dedicated log detail page for /logs/:id"
```

---

### Task 3: Remove the modal path

**Files:**
- Modify: `web/src/pages/logs/LogsPage.tsx:9` (drop `useParams`), `:43-47`, `:64-78` (`updateFilters` loses the `routeId` branch), `:178-188` (`openDetail`/`closeDetail`), `:291`
- Delete: `web/src/components/dialogs/LogDetailDialog.tsx`, `web/src/components/dialogs/LogDetailDialog.test.tsx`
- Modify: `web/src/components/dialogs/index.ts:7`

**Interfaces:**
- Consumes: `/logs/$id` from Task 2 (row click keeps navigating there).
- Produces: `LogsPage` renders only the list.

- [ ] **Step 1: Update `LogsPage`**

Remove the `useParams` import and `routeId`; `updateFilters` always navigates `{ to: "/logs", search: next, replace: true }`; keep `openDetail` but it only does `void navigate({ to: "/logs/$id", params: { id: entry.id }, search })`; delete `closeDetail` and the `{routeId && <LogDetailDialog …/>}` line.

- [ ] **Step 2: Delete the dialog**

```bash
rm web/src/components/dialogs/LogDetailDialog.tsx web/src/components/dialogs/LogDetailDialog.test.tsx
```

Remove `export { default as LogDetailDialog } from "./LogDetailDialog";` from `web/src/components/dialogs/index.ts`.

- [ ] **Step 3: Verify nothing references it**

Run: `rg "LogDetailDialog" web/src`
Expected: no matches.

- [ ] **Step 4: Run the full web gates**

Run: `cd web && bun run typecheck && bun run test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A web/src/pages/logs/LogsPage.tsx web/src/components/dialogs
git commit -m "refactor(web): drop the log detail modal now that /logs/:id is a page"
```

---

### Task 4: Spec sync and manual check

**Files:**
- Modify: `docs/specs/2026-12-10-log-detail-page-design.md` (Status → Implemented)

- [ ] **Step 1: Manual check**

Start nothing; open the already-running panel (or ask Seaavey to) and visit `/admin/logs/<id>` directly, from a logs row, and from the dashboard card. Back must return to the filtered list. If no server is running, ask Seaavey to check.

- [ ] **Step 2: Update the spec status and commit**

```bash
git add docs/specs/2026-12-10-log-detail-page-design.md
git commit -m "docs: mark the log detail page spec implemented"
```
