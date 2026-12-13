# Rules: `web/` Must Work in Four Modes

Applies to every UI change in `web/` (components, pages, dialogs, skeletons).

## Core rule (mandatory)

Every screen must be usable in all four modes, not just desktop:

| Mode    | Width    | Tailwind |
| ------- | -------- | -------- |
| Phone   | `< 640`  | base     |
| Tablet  | `640`    | `sm:`    |
| Laptop  | `1024`   | `lg:`    |
| Desktop | `1280`   | `xl:`    |

`md:` (768) is allowed when a layout genuinely changes there (e.g. a table
column that only fits at 768), but every screen must still be checked at the
four widths above.

There is no "desktop only" screen: a layout that only works at `lg:` or wider
is a bug. If a section cannot fit on a phone, it must reflow (stack, wrap,
scroll inside its own box, or move above the content it governs) instead of
overflowing the viewport.

## What is forbidden

- Fixed widths/heights that never adapt:
  `w-[560px]`, `min-w-[460px]`, `h-[190px]`, `grid-cols-3` with no smaller
  fallback, `flex-row` that never stacks, `w-64` on a toolbar input.
- Relying on a single breakpoint for the whole page. Check the intermediate
  widths too (641-1023 is the most common broken range).
- Hiding information on phone without an alternative: if a column is
  `hidden md:table-cell`, the same value must still be reachable (row detail
  panel, expanded row, or detail page).
- Horizontal page scroll. A wide table scrolls inside its own
  `overflow-x-auto` wrapper, never the page body.
- Text truncation without a `title` or detail route to read the full value.

## What to do instead

- Mobile first: start with one column and the essential fields, then add
  columns/panels at `sm:`, `lg:`, `xl:`.
- Wide tables: keep identity, status and actions always visible; hide the
  rest per breakpoint (`hidden md:table-cell`) and expose the same data in a
  row detail panel or on the detail page. Wrap every `<table>` in
  `overflow-x-auto` and give it a `min-w-*` only as a scroll floor, not as
  the layout.
- Toolbars: `flex flex-wrap` plus `min-w-0` / `max-w-full` on inputs; never a
  fixed `w-64` that overflows a 360px phone.
- Side-by-side panels (main + rail): one column below `lg`, the split at
  `lg:` or `xl:`; a sticky rail only exists at `lg:` and up.
- Dialogs use `ResponsiveDialog` (desktop modal, mobile bottom drawer) - do
  not build a desktop-only modal for a form.
- Stat strips and filter grids: `grid-cols-1` -> `sm:grid-cols-2` ->
  `lg:grid-cols-3/4` instead of a bare `grid-cols-3`.
- Skeletons mirror the real markup at every breakpoint (same hidden/wrapped
  lines), so the page does not jump when data arrives.
- Touch targets stay at least 36px on phone; hover-only actions must stay
  visible where hover does not exist.

## Verification

Builds and the whole suite are banned on this machine; verify scoped:

- `cd web && bunx vitest run <touched test file>`
- Scoped `tsc` for the touched files (see `resources.md`)
- When a browser is available, check the page at 375, 768, 1024 and 1280 px
  wide before claiming it is responsive.
