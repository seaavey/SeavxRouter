# Rules: Never Run Builds or Dev Servers Locally

Applies to every agent working in this repo on Seaavey's machine.

## Banned commands (no exceptions)

Never run any of these, in any form, with or without flags:

- `bun dev`, `bun run dev`, `vite`, `vite dev`, `vite preview`
- `bun run build`, `vite build`, `bunx vite build`, `tsc -b` (a build,
  not a typecheck)
- `bun run test`, `bun run typecheck` (whole-suite runs: they check
  every file in `web/` at once and pin every CPU core; run the scoped
  commands below instead)
- `go build`, `go install`, `go run`
- `make build`, `make web`, `make check` (its `web` step runs the
  frontend build and its test step runs the whole web suite), and any
  other target that compiles the binary or bundles the frontend

## Why

A build saturates every CPU core: the laptop hits 100% and becomes
unusable for the person working on it. A dev server keeps running and
holds a port until it is killed. Neither is worth it when the same
questions are answered by cheaper checks.

## Use these instead

Scope every web command to the files you touched:

- Go: `go vet ./...`, `go test ./...`, `gofmt -l .` (or `make vet`,
  `make test`, `make fmt`).
- Web typecheck, one file or folder at a time:
  `cd web && bunx tsc --noEmit -p tsconfig.json` checks the whole project
  at once, so instead run it on the touched files, e.g.
  `cd web && bunx tsc --noEmit --jsx react-jsx --strict --module esnext --moduleResolution bundler --target es2022 --skipLibCheck src/pages/combo/ComboRow.tsx`.
  Caveat: a single-file run does not apply `tsconfig.json` `paths`, so
  `@/` imports may be reported as unresolved — ignore those, fix only
  real errors in the touched file.
- Web tests, one file at a time:
  `cd web && bunx vitest run src/pages/combo/ComboRow.test.tsx` (add
  `-t 'name'` to run a single test case).
- Race detector only when asked: `go test -race ./...` is allowed but is
  itself CPU-heavy; prefer a single package over `./...`.

Report what these checks returned. Never claim a build passed.

## If a whole-suite check or build is genuinely required

Stop and ask Seaavey first. Only run it if they explicitly say so in
this conversation, and then still bound it:
`timeout 300 nice -n 19 make build`.
