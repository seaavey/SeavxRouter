# Design: Log Detail Page (`/admin/logs/:id`)

Status: Implemented
Date: 2026-12-10
Scope: frontend only (`web/`). No backend change.

## Context

Today `/admin/logs/:id` is not a page of its own: `logDetailRoute`
renders the same `LogsPage`, which reads `params.id` and opens
`LogDetailDialog` as a modal on top of the logs table
(`web/src/pages/logs/LogsPage.tsx:291`). Deep links from the dashboard
(`RecentRequestsCard`) land on the full table with a modal over it.

The decision made in the design discussion: `/admin/logs/:id` becomes
its own page. The table disappears, the page focuses on one request,
and a breadcrumb leads back to `/logs`.

The data already exists:

- `GET /v1/logging/:id` → `LogEntry` (`internal/httpapi/logging.go:1402`)
  with metadata (endpoint, provider, model, account, user, status,
  latency, stream, token usage, request/response byte counts, IP, user
  agent, timestamp).
- Request/response bodies only on legacy servers. Unified `seavx.db`
  storage never keeps them; it records the counted byte sizes instead.
- `404 log_not_found` = unknown ID; `410 log_body_unavailable` = the
  history row exists but its body fell out of the 1000-request retention
  window (legacy only).

## Goals

- One focused page per request, addressable by URL, shareable.
- Metadata is always readable; payload sections appear only when the
  server kept a body, with an honest note when it did not.
- Back navigation returns to `/logs` with the previous filters intact.

## Non-goals

- No new backend endpoint or field.
- No editing, deleting or replaying a request.
- No prev/next navigation between logs (the list is filtered and
  paginated server-side; keeping it in sync on a detail page is not
  worth the state).

## Information architecture

```
/admin/logs/:id
┌──────────────────────────────────────────────────────────────┐
│ ← Logs   /   req_8f3c2d1a…                         [Salin ID] │
│                                                              │
│ req_8f3c2d1a91  [200]   10 Des 2026, 09:14:02                │
│ /v1/chat/completions · openai/gpt-5 · 812 ms                  │
├──────────────────────────────────────────────────────────────┤
│ Request                                                      │
│  Provider  openai      Account  acct-…      User  seaavey     │
│  Stream    Tidak       IP       127.0.0.1   UA    curl/8.5     │
├──────────────────────────────────────────────────────────────┤
│ Performance                                                  │
│  Status 200   Latency 812 ms   Token total 1.2k               │
│  prompt 900 · completion 300 · cached 0 · thinking 0          │
│  Request bytes 4.1 KB · Response bytes 12.3 KB               │
└──────────────────────────────────────────────────────────────┘
```

- **Breadcrumb** (`Logs / <short id>`): `Logs` is a link back to
  `/logs` carrying the current search params (filters survive).
- **Header**: full request ID in mono with a copy button, `StatusPill`,
  human timestamp, and one meta line (endpoint · model · latency).
- **Two definition sections**, not equal cards: `Request` (identity and
  transport) and `Performance` (status, latency, token breakdown, byte
  counts). Each is a labelled `dl` grid, 2 columns on phone, 3 on
  tablet and up.
- **No response body section.** The response payload is never rendered,
  even on a legacy server that still stores it. `response_bytes` in
  Performance says how big it was. A request body section is shown only
  when the server kept one.

## States

| State                      | UI                                                                                                                                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| pending                    | `KeyValueSkeleton` (shared, generic) with a header placeholder                                                                                 |
| 404                        | `EmptyState` "Log tidak ditemukan" + hint + link back to Logs                                                                                  |
| 410                        | Note block: body outside the retention window, metadata still in history                                                                       |
| other error                | `ErrorBox` with retry (`refetch`)                                                                                                              |
| body absent (unified mode) | Payload sections hidden; one quiet line under Performance: "Body request/response tidak disimpan di mode ini; hanya ukuran byte yang tercatat" |
| body present               | Request body section only, with redaction of sensitive keys; the response body is never shown |

Redaction stays as today: `authorization`, `api-key`, `token`, `secret`,
`password` style keys render as `[redacted]` (moved out of the dialog
into a page-local helper).

## Responsive modes

- Phone (`< 640`): one column; meta grids stack to 2 columns; copy
  buttons stay icon-sized with an accessible label.
- Tablet (`640`): 3-column meta grid.
- Laptop/desktop (`1024`+): content capped at the shell width, payload
  blocks read as full-width panels.

## File change map

- `web/src/Router.tsx`: `logDetailRoute` keeps `validateSearch`
  (`parseLogsSearch`) but lazy-loads the new page:
  `const LogDetailPage = lazy(() => import('./pages/logs/LogDetailPage'))`.
- `web/src/pages/logs/LogDetailPage.tsx` (new): the page.
- `web/src/pages/logs/logPayload.ts` (new, page-local logic): `redact`
  and `prettyPayload` moved from the dialog.
- `web/src/pages/logs/LogsPage.tsx`: drop `useParams`, `routeId`,
  `openDetail`/`closeDetail` navigation to `/logs/$id`, and the
  `LogDetailDialog` render. Row click keeps navigating to `/logs/$id`.
- `web/src/components/dialogs/LogDetailDialog.tsx` + `.test.tsx`:
  delete; remove the export from `components/dialogs/index.ts`.
- `web/src/pages/logs/LogDetailPage.test.tsx` (new): metadata render,
  byte counts without payload sections, 404 and 410 messages.
- `web/src/lib/queries.ts`: unchanged (`logDetailQueryOptions` already
  exists).

## Skills used

- `unslop` (mandatory for any UI work in this repo): layout, spacing,
  type and states follow its rules; no equal stat cards, no decorative
  chrome.
- `brainstorming`: this discussion and the spec itself.
- `frontend-engineer` / `react-patterns`: implementation in the
  existing React + TanStack Router/Query/Table stack.
- `web-design-guidelines` or `code-review`: review pass before hand-off.

## Testing

- `bun run test` (vitest) with `LogDetailPage.test.tsx` covering the
  states above.
- `bun run typecheck` must pass. Do not run `bun run build` (see
  `.agents/rules/resources.md`).
- Manual: open `/admin/logs/<id>` directly, from a logs row, and from
  the dashboard card; back returns to the filtered list.

## Open questions

1. What do you actually open a log detail for most often: a failed
   request, one request's tokens/cost, or one user/account's activity?
   That decides which section goes first.
2. Should a large request body be collapsed by default, or always
   expanded?
3. Delete `LogDetailDialog` entirely, or keep it for a quick peek from
   the dashboard without leaving the page?
