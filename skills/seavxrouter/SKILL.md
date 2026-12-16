---
name: seavxrouter
description: Operate, debug, and extend SeavxRouter, a single-binary Go AI gateway exposing upstream providers behind OpenAI Chat Completions, Anthropic Messages, and OpenAI Responses APIs. Use when running the server, using the embedded admin panel, adding provider accounts, changing routing or retries, adding a provider adapter, or working with seavx.db, auth.jsonc, hidden-models.txt, pricing, compression, and the /v1 HTTP endpoints.
---

# SeavxRouter

## Overview

SeavxRouter is a Go 1.27 module (`seavxrouter`). There are no CLI
subcommands: `main.go` parses flags, wires providers, and runs the router;
the admin panel is embedded in the binary and served at `/admin/`. Everything
else is under `internal/`:

- `backend/` — shared chat types (`BackendAPI`, `ChatRequest`, `ChatDelta`,
  `Usage`), error classification, prompts.
- `completions/` — OpenAI, Anthropic, and Responses wire formats;
  `resolveModel` rejects explicitly named unknown IDs while omitted or stale
  defaults fall through to backend resolution.
- `multi/` — prefix routing, combos, and provider selection; one provider per
  request unless the model is `combo/<name>`.
- `auth/` — JSONC credential store, per-provider `AccountCache`, quotas.
- `httpapi/` — handlers, usage SQLite ledger, request logs, pricing,
  hidden-model wrapper.
- `providers/<name>/` — one adapter per upstream.
- `webui/` — embedded admin panel; `compress/` — tool-output compression.

Single upstream request path: HTTP handler → `completions` translation →
`multi.Chat` → provider engine → upstream; streaming deltas travel back through
the same chain.

## Key invariants

- Model IDs are `<provider>/<model>`; the first segment selects the backend and
  the rest passes through unchanged, so slashes inside model IDs work. Bare IDs
  resolve to codex when it lists the model, otherwise antigravity; when only
  custom providers exist, the first custom name (sorted) serves bare IDs.
- `ChatDelta.Thinking` carries reasoning deltas and is emitted as
  `reasoning_content` in Responses/Chat streams. Forward reasoning before
  content and treat it as stream start, or clients see silence until the first
  visible token.
- Quota state is keyed by `*auth.Auth`. `AccountCache.Refresh` preserves
  pointers for unchanged credentials; never rebuild entries that did not change.
- Classify per-account allowance failures as quota (`backend.IsQuotaError`) so
  `multi` skips the 300ms same-provider retry and rotates or falls back at once.
- `hiddenBackend` (httpapi) wraps `BackendAPI`. Optional interfaces it must keep
  working (`Provider`, `Quota()`) need explicit forwarding methods.
- Provider engines implement `backend.BackendAPI`, including
  `Check(ctx) []backend.AccountCheck` for account health. Every engine's successful `Chat`
  must set `ChatResult.Account = a.Label()` (`auth.Auth.Label()` returns the
  email, else account ID, else `key:<hash>`), or request logs lose account
  attribution for that provider.
- `combo/<name>` IDs resolve through the combo table (`combos` in
  `seavx.db` in unified mode; legacy `-db off` keeps `~/.seavx/combos.jsonc`,
  hot-reloaded by mtime), not through a provider. Chat tries members in order
  and only fails over before any delta was emitted; non-retryable errors end the
  list. `ChatResult.Model/Provider` carry the concrete member that answered, so
  usage and logs bill the real model while the response echoes `combo/<name>`.
  Combo members cannot be other combos.
- Catalog caches should serve the last known list and refresh in the background
  (stale-while-revalidate). A synchronous `/models` fetch adds its full latency
  to the first chat after the TTL expires.

## Common workflows

### Build, test, run

```bash
go build -trimpath -ldflags="-s -w" -o seavxrouter .
go vet ./...
go test ./...
```

Rebuild a binary that is currently running with an atomic rename (avoids
`text file busy`), then restart the supervisor:

```bash
go build -trimpath -ldflags="-s -w" -o seavxrouter.new . && mv seavxrouter.new seavxrouter
systemctl --user restart seavxrouter   # or your own supervisor
curl -s http://127.0.0.1:20128/healthz
```

`./seavxrouter` runs the router (default `127.0.0.1:20128`) and starts even
with no provider account configured. Open `http://127.0.0.1:20128/admin/`:
on first run the panel asks you to create the admin password (setup is
loopback-only), after that you log in with that password and manage
providers, combos, and tenant keys there. The master key (`-api-key` /
`-api-key-file`) remains the API credential, separate from the panel
password. Forgot the password: create an empty `reset-admin-password` file
next to `seavx.db` (default `~/.seavx/`) and restart; the panel returns to
first-run setup.

### Run as a background service

There is no service subcommand; use your own supervisor. On Linux, write a
systemd user unit at `~/.config/systemd/user/seavxrouter.service` whose
`ExecStart` runs the binary with its flags (prefer `-api-key-file` so the
master key stays out of argv and the unit; mode `0600` if the unit holds a
secret), with `Restart=on-failure`, `RestartSec=2`, and
`WantedBy=default.target`, then `systemctl --user daemon-reload` and
`enable --now`. `loginctl enable-linger $USER` keeps a user service alive
after logout. Stop a manually started server on the same port first. See
`references/cli.md` for a unit template.

### Add or change a provider adapter

1. Implement `NewXEngine(store, auths)` with `Default`, `Models`, `HasModel`,
   `Chat`, `Complete`, `Stream`, and `Check`.
2. Wire the provider in `main.go` and the server startup block.
3. Use `auth.NewAccountCache(store, "<provider>")` so accounts added while the
   server runs are picked up without a restart.
4. Map upstream statuses to `quota:` / `unauthorized:` wrapped errors so account
   rotation classifies them correctly.
5. Add `httptest`-based tests in the adapter package covering stream
   aggregation, tool calls, rotation, and error classification.

### Add a custom OpenAI-compatible provider

The admin panel's Providers page (Add Custom Provider), or
`POST /v1/admin/providers`, registers any OpenAI-compatible `/v1` endpoint
without code changes. Validation is mandatory: the name must be lowercase
`a-z0-9_-`, the base URL must be `http(s)`, and the key must pass both a
non-empty `/models` catalog and a tiny `chat/completions` smoke test before
anything is stored — a public catalog alone proves nothing. A 401/403 aborts;
a quota rejection (402/429) still stores the key with a warning. Entries are
stored with `base_url` (in `seavx.db`, or `auth.jsonc` in legacy mode);
models are exposed as `<name>/<model>`. Remove them from the same panel
page.

A running server reconciles custom providers with the account store, so adding
or removing one applies without a restart (unified `seavx.db` mode and legacy
`auth.jsonc` alike). Adding another key to an existing custom provider reuses
the same base URL and is picked up live by `AccountCache`.

### Add a model combo

A combo is an ordered cross-provider fallback list exposed as `combo/<name>`,
managed on the admin panel's Combo page. Combos live in `seavx.db`
(legacy `-db off`: `combos.jsonc` next to `auth.jsonc`, re-read on
change); for example `fast` over
`groq/openai/gpt-oss-120b,antigravity/gemini-3.8-flash`.

Request `"model": "combo/fast"`. Members are full IDs (bare IDs also resolve);
nested `combo/` members are rejected. Quota, auth, and transient failures before
the first delta move to the next member; a non-retryable error or a partially
streamed answer ends the request. Usage and request logs attribute the member
and provider account that answered. `-combos path` names a combos file imported into `seavx.db` once at boot
(legacy mode: the live file).

### Debug a failing or slow request

- `404 model_not_found` — the hidden-model blocklist (`hidden_models` in
  `seavx.db`; legacy `hidden-models.txt`) blocks `HasModel`, or the adapter
  catalog does not list the ID.
- 502 after an extra ~300ms — the error was retryable but not quota, so `multi`
  retried the same provider once before giving up. Check the adapter's status
  mapping.
- Combo 429/502 — every member failed; the server log names each
  `combo member failed` / `combo member unavailable` line in order.
- Slow first call after idle — adapter catalog fetch on the request path;
  prefer stale-while-revalidate.
- Wrong provider/account — inspect `/v1/quota`, `/v1/logging`, and the server
  logs for rotation lines.

## Resources

- `references/providers.md` — provider table, credential types,
  adapter-specific behavior.
- `references/cli.md` — running the router, admin panel setup/reset, server
  flags, background service, install. (Filename kept from the removed CLI.)
- `references/http-api.md` — endpoints, request examples, routing, attribution.
- `references/configuration.md` — `auth.jsonc`, environment variables, local
  state files, hidden models, usage, pricing, compression, security.
