# Rules: Files in `web/` Must Be `PascalCase.tsx`

Applies to all changes in `web/` — especially `web/src/**`.

## Core rule (mandatory, no alternatives)

- Every React component / page file in `web/` **must** be named
  `PascalCase.tsx`.
- The file basename must match the main exported component name.
- The extension must be `.tsx` — do not use any other naming style.
- **Exception — `web/src/components/ui/` only:** every file inside this
  folder **must be all-lowercase** (kebab-case where a separator is
  needed), never `PascalCase.tsx`. This folder-specific exception applies
  nowhere else in `web/` — outside `components/ui/`, the `PascalCase.tsx`
  rule above is mandatory with no alternatives.

Correct inside `components/ui/` only:

```text
dialog.tsx
search-input.tsx
skeleton.tsx
checkbox.tsx
```

Correct:

```text
ProviderTable.tsx
StatusCard.tsx
LogsTable.tsx
RecentRequestsCard.tsx
ProviderAvatar.test.tsx      # tests follow the component basename
```

Forbidden:

```text
provider-table.tsx           # kebab-case
providerTable.tsx            # camelCase
provider_table.tsx           # snake_case
providertable.tsx            # lowercase
index.tsx                    # as a component/page name
ProviderTable.ts             # .ts extension for a component file
ProviderTable.jsx            # .jsx extension
```

## Example mapping

| Old name (do not imitate)  | Required name            |
| -------------------------- | ------------------------ |
| `logs-table.tsx`           | `LogsTable.tsx`          |
| `recent-requests-card.tsx` | `RecentRequestsCard.tsx` |
| `status-card.tsx`          | `RequestStatusCard.tsx`  |
| `add-provider-dialog.tsx`  | `AddProviderDialog.tsx`  |
| `logs-table.test.tsx`      | `LogsTable.test.tsx`     |

## Hooks: `useX.ts` (mandatory)

Hooks are the one deliberate exception to `PascalCase.tsx`: a hook file
contains no JSX, so it uses `.ts` with a `use`-prefixed name.

- Every React hook file in `web/` **must** be named `useX.ts` — the
  literal prefix `use` followed by a PascalCase remainder, with the
  `.ts` extension.
- The file basename must match the exported hook function name exactly,
  including acronym casing.

Correct:

```text
useSSE.ts
useDelayedBusy.ts
useDelayedFlag.ts
useProviderStats.ts
useSSE.test.ts               # tests follow the hook basename
```

Forbidden:

```text
UseSSE.ts                    # PascalCase — hooks are not components
use-sse.ts                   # kebab-case
use_sse.ts                   # snake_case
sse.ts                       # missing the `use` prefix
useSSE.tsx                   # hooks contain no JSX — use .ts
```

## Single export: `export default function` (mandatory)

- If a file has exactly **one** export in total, that export **must** be
  declared as `export default function <Name>(...)`. Do not use a named
  export for a sole export.
- The file basename already matches that name, so importers use a default
  import with the same name.

Correct:

```tsx
// web/src/components/dialogs/AddModelDialog.tsx
export default function AddModelDialog({ ... }: { ... }) { ... }

// importer
import AddModelDialog from "../../components/dialogs/AddModelDialog";
```

Forbidden in a single-export file:

```tsx
export function AddModelDialog({ ... }: { ... }) { ... }   // named, not default
import { AddModelDialog } from "../../components/dialogs/AddModelDialog";
```

- This applies to single-export components, pages, dialogs (e.g.
  `AddModelDialog.tsx` → `export default function AddModelDialog`),
  single-export hooks (e.g. `useDelayedFlag.ts` →
  `export default function useDelayedFlag`), and single-export functions
  in `lib/` (e.g. `moveMember` in `lib/combos.ts`).
- Files with **more than one** export keep named exports — do not add a
  default export on top, and do not convert any of their exports. A
  barrel that re-exports a single-export file bridges the styles with
  `export { default as <Name> } from "./<Name>";` (see
  `components/dialogs/index.ts` and `components/ui/index.ts`), so
  importing `<Name>` from the barrel stays a named import.
- Declaration form: declare a sole exported component/function with the
  `function` keyword so the `export default function` form applies
  directly, instead of a named `const` arrow export.

## Placement: where files go (mandatory)

`web/src/` has fixed locations. Before creating a file, decide its kind
and put it in its folder — do not drop components wherever convenient.
These directory names are fixed exactly as written; do not create
look-alike folders (`Dialogs/`, `Dialog/`, `Shared/`, … — the only
sanctioned extra sub-folders are the skeleton folders in the table below)
and do not put components in `web/src/` root, `lib/`, or `hooks/`.

| Kind of file                                                | Must live in                              | File name                                                                                          | Example                                                   |
| ----------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Feature dialog / modal                                      | `web/src/components/dialogs/`             | `PascalCase.tsx`                                                                                   | `web/src/components/dialogs/AddProviderDialog.tsx`        |
| Generic UI primitive (no domain knowledge)                  | `web/src/components/ui/`                  | all-lowercase (the `components/ui/` exception — never PascalCase there)                             | `web/src/components/ui/dialog.tsx`                        |
| Shared component (used by 2+ pages/features)                | `web/src/components/`                     | `PascalCase.tsx`                                                                                   | `web/src/components/ModelPicker.tsx`                      |
| Shared skeleton (identical skeleton reused across features) | `web/src/components/skeletons/shared/`    | `PascalCase.tsx` (component name, e.g. `CardSkeleton.tsx`)                                         | `web/src/components/skeletons/shared/CardSkeleton.tsx`    |
| Feature-specific skeleton (layout genuinely differs)        | `web/src/components/skeletons/<feature>/` | `PascalCase.tsx` (component name, e.g. `CardSkeleton.tsx`)                                         | `web/src/components/skeletons/dashboard/CardSkeleton.tsx` |
| Page-local component (used by one page/feature)             | `web/src/pages/<feature>/`                | `PascalCase.tsx`                                                                                   | `web/src/pages/logs/LogsTable.tsx`                        |
| Page / route component                                      | `web/src/pages/<feature>/`                | `PascalCase.tsx` (matches the exported page component, e.g. `DashboardPage.tsx` — not `index.tsx`) | `web/src/pages/dashboard/DashboardPage.tsx`               |
| React hook                                                  | `web/src/hooks/`                          | `useX.ts`                                                                                          | `web/src/hooks/useSSE.ts`                                 |
| Context provider (shared state via React context)           | `web/src/contexts/`                       | `PascalCase.tsx` (provider component name; the context object and its value type live in the same file) | `web/src/contexts/ThemeProvider.tsx`                |
| Shared non-visual logic (API, queries, storage, formatting) | `web/src/lib/`                            | plain `.ts`                                                                                        | `web/src/lib/api.ts`                                      |
| Page-local logic/helpers/constants                          | `web/src/pages/<feature>/`                | plain `.ts`                                                                                        | `web/src/pages/settings/errors.ts`                        |
| Test                                                        | Same folder as the file under test        | Same basename + `.test`                                                                            | `web/src/pages/logs/LogsTable.test.tsx`                   |

Decision order when it is not obvious — check in this sequence:

1. Is it a feature dialog/modal? → `web/src/components/dialogs/<PascalCase>.tsx`.
   Never inside a page folder, and never in `components/ui/` — `ui/`
   holds only the generic dialog primitive (`dialog.tsx`) that feature
   dialogs are built on.
2. Is it a hook? → `web/src/hooks/useX.ts` (see "Hooks" above).
3. Is it a context provider? → `web/src/contexts/<PascalCase>.tsx`
   (the provider component; export the context object and value type
   from the same file, and read it from a `useX.ts` hook in `hooks/`).
4. Is it pure non-visual logic? → `web/src/lib/` when shared, otherwise
   the owning `web/src/pages/<feature>/` folder.
5. Is it a generic primitive with no domain/feature knowledge (usable on
   any page as-is)? → `web/src/components/ui/<lowercase-name>.tsx`
   (all-lowercase in this folder only — see the exception in "Core rule").
6. Is it used by exactly one page/feature? → `web/src/pages/<feature>/<PascalCase>.tsx`.
   Start page-local; promote to `web/src/components/` only when a second
   page/feature actually reuses it.
7. Is it a domain-aware component shared by 2+ pages/features, but not a
   generic primitive? → `web/src/components/<PascalCase>.tsx`.

Folder barrels are not components: `components/dialogs/index.ts` and
`components/ui/index.ts` are the only sanctioned `index.ts` barrels —
register a new dialog/UI primitive there instead of exporting it ad hoc.
App entry wiring (`web/src/Main.tsx`, `web/src/Router.tsx`) stays at the
`web/src/` root; that is not a placement for new components.

### Skeletons: reuse shared when identical (mandatory)

Before creating a feature-specific skeleton — for example a dashboard
card skeleton at `web/src/components/skeletons/dashboard/CardSkeleton.tsx`
— check whether an identical skeleton already exists:

- Search `web/src/components/skeletons/shared/` and the generic
  skeletons in `web/src/components/ui/` (`Skeleton`, `StatSkeleton`,
  `ChartSkeleton`, `KeyValueSkeleton`, `TableSkeleton`, `ListSkeleton`).
- If the shape is the same — same structure/layout, differing only in
  values that can be props (`rows`, `cols`, widths, heights, `className`)
  — **reuse the shared skeleton**. Parameterize the shared component
  instead of copying it. Never duplicate a shared skeleton into a
  feature folder (e.g. `skeletons/dashboard/…`) with a minor tweak: one
  shared implementation means one place to edit, so every feature using
  it stays consistent and modular.
- A feature-specific skeleton under `web/src/components/skeletons/<feature>/`
  is allowed **only** when the layout genuinely differs — a different
  structure or heights/composition that cannot be expressed through props
  on the shared skeleton.
- When a second feature needs the same skeleton (or an existing
  feature-specific one turns out identical to another), move it to
  `web/src/components/skeletons/shared/<PascalCase>.tsx` as the single
  implementation and have every feature import it from there; delete the
  duplicate. The file and exported component follow the naming rule:
  e.g. `CardSkeleton.tsx` exports `CardSkeleton`, not `card.tsx`.
- The low-level `Skeleton` primitive itself stays in `components/ui/`;
  `skeletons/shared/` is for composite skeletons built from it.

## Class names: compose with `cn()` (mandatory)

- Merge or compose class names with `cn` from `@/lib/cn`:
  `cn(baseCls, className)`, `cn('base', cond && 'extra')`. Conditional
  parts use `&&` (clsx drops falsy values); conflicting utilities
  resolve to the last one via tailwind-merge.
- Forbidden — template-literal merges and string concatenation for
  class names, in every form. Never write:

  ```tsx
  <input className={`${checkboxCls} ${className}`.trim()} />
  <div className={`min-w-0 ${className}`} />
  <button className={active ? 'a' : '' + ' b'} />
  ```

  Write instead: `<input className={cn("...", className)} />`.
  A single static class string, or a plain either/or choice between
  two variants (`size === 'sm' ? compactCls : baseCls` as one argument
  to `cn()`), is not a merge and stays allowed.
- Inline single-use class strings at the call site. Do not extract a
  `const` for a string used exactly once — never `const checkboxCls =
  "..."` feeding one `cn(checkboxCls, className)`; write
  `cn("...", className)` directly where it is used. A named constant
  is only for a string reused in 2+ places (the shared input classes
  in `components/ui/classes.ts`, lookup maps such as
  `BUTTON_VARIANTS`/`BADGE_TONES`, the dialog `FOCUSABLE` selector).
  When a constant's last extra use goes away, inline it too.
- No class-string exports leave `components/ui/`: shared constants
  (`classes.ts`, select variants, error-input classes) stay internal
  to the ui folder and are not re-exported by the ui barrel. Code
  outside ui uses the ui components (`Button`, `Input`, `Select`,
  `Checkbox`, ...) and their `className` prop instead of importing
  raw class strings like `btnPrimary` or `inputCls`.
- Cross-folder imports use the `@/` alias (`@/lib/cn`,
  `@/components/ui`, `@/hooks/useTheme`); same-folder imports stay
  relative (`./errors`, `./ranges`). Do not add new `../`
  parent-relative imports.

## Conventions

- One main component per `PascalCase.tsx` file; the file name is the name
  of the main component exported from that file (in `components/ui/`, the
  file name is instead all-lowercase — see the exception in "Core rule").
- When creating a new file in `web/`, use `PascalCase.tsx` from the start
  (all-lowercase inside `components/ui/` only).
- When touching an existing component file, do not create new files in
  the old style (`kebab-case.tsx`, `camelCase.tsx`, lowercase,
  `index.tsx`). Migrating/renaming an old file to `PascalCase.tsx` must
  update every import pointing at that file, and must be done as a
  deliberate change — not as a silent mass rename inside an unrelated fix.
- Before finishing a change to `web/`, check the new/changed files: no
  new component/page file may be named anything other than
  `PascalCase.tsx` (apart from the exceptions below and the all-lowercase
  `components/ui/` folder), and every new file
  must sit in the folder its kind requires (see "Placement" above) —
  e.g. a new dialog belongs in `web/src/components/dialogs/`, never in a
  page folder.

## The only exceptions: tooling-mandated names

These exceptions exist because tooling requires the exact name; they are
not a styling choice. Outside this list (and the all-lowercase
`components/ui/` folder exception in "Core rule"), there are no exceptions.

- `web/src/components/ui/*` — every file in this folder is mandated
  all-lowercase (e.g. `dialog.tsx`, `search-input.tsx`); this exception is
  specific to this folder and applies nowhere else in `web/`.
- `web/index.html` — Vite HTML entry.
- `web/vite.config.ts` — Vite config name is mandated exactly.
- `web/tsconfig.json` / `web/tsconfig.*.json`, `web/package.json` —
  tooling config.
- `*.d.ts` declaration files, when genuinely needed.

Pure non-component logic files that contain no JSX may still use `.ts`.
Hooks in particular **must** follow `useX.ts` (see "Hooks" above — e.g.
`useSSE.ts`); other lib/util files keep their plain `.ts` names (e.g.
`api.ts`). These exceptions do **not** apply to component/page files:
components/pages are always `PascalCase.tsx` — except inside
`web/src/components/ui/`, where files are always all-lowercase.
