# Rules: Never Run Builds or Dev Servers Locally

Applies to every agent working in this repo on Seaavey's machine.

## Banned commands (no exceptions)

Never run any of these, in any form, with or without flags:

- `bun dev`, `bun run dev`, `vite`, `vite dev`, `vite preview`
- `bun run build`, `vite build`, `bunx vite build`, `tsc -b` (a build,
  not a typecheck)
- `go build`, `go install`, `go run`
- `make build`, `make web`, `make check` (its `web` step runs the
  frontend build), and any other target that compiles the binary or
  bundles the frontend

## Why

A build saturates every CPU core: the laptop hits 100% and becomes
unusable for the person working on it. A dev server keeps running and
holds a port until it is killed. Neither is worth it when the same
questions are answered by cheaper checks.

## Use these instead

- Go: `go vet ./...`, `go test ./...`, `gofmt -l .` (or `make vet`,
  `make test`, `make fmt`).
- Web: `cd web && bun run typecheck` and `cd web && bun run test`.
- Race detector only when asked: `go test -race ./...` is allowed but is
  itself CPU-heavy; prefer a single package over `./...`.

Report what these checks returned. Never claim a build passed.

## If a build is genuinely required

Stop and ask Seaavey first. Only run it if they explicitly say so in
this conversation, and then still bound it:
`timeout 300 nice -n 19 make build`.
