# AGENTS.md

Rules for agents working in the SeavxRouter repo live in the
[`.agents/`](.agents/README.md) folder. Read the relevant rules before
changing code — especially before touching `web/`.

## Language (mandatory)

- Chat with the user in Bahasa Indonesia.
- Write all code and repo artifacts in English: identifiers, comments,
  docs, rules under `.agents/`, test names, and commit messages.
- Full details: [`.agents/rules/language.md`](.agents/rules/language.md).

## Machine resources (mandatory)

- Never run builds or dev servers on this machine: no `bun dev`,
  `bun run build`, `go build`, `make build`, `make web`, or `make check`.
  They saturate every CPU core and make the laptop unusable.
- Never run the whole web suite either: no `bun run test` or
  `bun run typecheck`. Run the touched file instead, e.g.
  `cd web && bunx vitest run src/pages/combo/ComboRow.test.tsx` and
  `cd web && bunx tsc --noEmit ... src/pages/combo/ComboRow.tsx`.
- Verify Go with `go vet`, `go test`, `gofmt -l .`. Ask before any build
  or whole-suite run.
- Full details: [`.agents/rules/resources.md`](.agents/rules/resources.md).

## Mandatory for `web/`

- Every React component / page file in `web/` **must** be named
  `PascalCase.tsx` (basename = main component name). Do not use
  kebab-case, camelCase, snake_case, lowercase, `index.tsx`, or any
  extension other than `.tsx` for component/page files. The one
  folder-specific exception: files inside `web/src/components/ui/` must
  be **all-lowercase** instead (e.g. `dialog.tsx`, `search-input.tsx`) —
  never PascalCase in that folder, and nowhere else is lowercase allowed.
- Hook files are the exception: they contain no JSX, so they **must** be
  named `useX.ts` (e.g. `useSSE.ts`, basename = exported hook name) and
  live in `web/src/hooks/`.
- Placement is mandatory too (e.g. feature dialogs must live in
  `web/src/components/dialogs/<PascalCase>.tsx`, generic UI primitives in
  `web/src/components/ui/`, page-local components in
  `web/src/pages/<feature>/`) — see the Placement table in the naming
  rule.
- Skeletons: if a skeleton is identical to an existing one, reuse the
  shared skeleton (`web/src/components/skeletons/shared/`, or the generic
  ones in `components/ui/`) instead of duplicating it per feature (e.g.
  do not create `skeletons/dashboard/…` for a card skeleton that already
  exists shared); create a feature-specific skeleton only when the layout
  genuinely differs.
- If a file has exactly one export, it **must** use
  `export default function <Name>(...)` (e.g.
  `export default function AddModelDialog(...)` in
  `AddModelDialog.tsx`); multi-export files keep named exports, and
  barrels bridge with `export { default as <Name> } from ...`.
- Every screen **must** work in four modes: phone (`< 640`), tablet
  (`sm:` 640), laptop (`lg:` 1024), desktop (`xl:` 1280). No fixed
  widths that never adapt, no desktop-only layout, no bare
  `grid-cols-3`, no `flex-row` that never stacks; wide tables scroll
  inside `overflow-x-auto` and hidden columns stay reachable in the row
  detail or detail page; toolbars wrap; dialogs use `ResponsiveDialog`.
- Full details, correct/forbidden examples, and tooling exceptions:
  [`.agents/rules/web-naming.md`](.agents/rules/web-naming.md) and
  [`.agents/rules/web-responsive.md`](.agents/rules/web-responsive.md).
