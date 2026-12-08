# .agents/

Rules folder for agents (AI coding assistants) working in this repo.
Its contents are the shared source of truth — deliberately committed,
not per-machine local config, so it is not listed in `.gitignore`.

| File | Contents |
| --- | --- |
| [`rules/web-naming.md`](rules/web-naming.md) | File naming and placement in `web/`: components are `PascalCase.tsx` (except files in `components/ui/`, which must be all-lowercase), hooks are `useX.ts`, dialogs live in `components/dialogs/`, identical skeletons must be reused from `skeletons/shared/` instead of duplicated per feature, single-export files must use `export default function`, context providers live in `contexts/`, class names must be composed with `cn()` (no template-literal merges, single-use class strings inlined instead of extracted consts, no class strings exported from `components/ui/`), and cross-folder imports use the `@/` alias. |
| [`rules/language.md`](rules/language.md) | Chat with the user in Indonesian; all code and repo artifacts in English. |

The repo-root `AGENTS.md` is the entry point: agents read that file
automatically, then are directed to the rules in this folder. Add a new
rule as a new file in `rules/` and list it in this table.
