# SeavxRouter

**A self-hosted AI gateway that puts multiple providers behind one OpenAI-, Anthropic-, and Responses-compatible API.**

SeavxRouter is a single Go binary that authenticates against the providers you
already use, exposes their models through standard API shapes, rotates across
accounts, tracks token usage and cost, and ships with a live terminal dashboard.

[![CI](https://github.com/seaavey/SeavxRouter/actions/workflows/ci.yml/badge.svg)](https://github.com/seaavey/SeavxRouter/actions/workflows/ci.yml)
![Go](https://img.shields.io/badge/Go-1.27%2B-00ADD8?logo=go&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)
![Status](https://img.shields.io/badge/status-experimental-orange)

---

> [!WARNING]
> **For educational and research use only.** SeavxRouter is an independent,
> unofficial project and is not affiliated with any provider. Using unofficial
> clients or tokens obtained from official CLIs may violate a provider's Terms
> of Service and can lead to rate limiting or account termination. You are
> solely responsible for how you use this software. Read
> [DISCLAIMER.md](DISCLAIMER.md) before using it.

---

## Features

- **Three wire formats** — OpenAI Chat Completions, Anthropic Messages, and
  OpenAI Responses, including SSE streaming, tool calls, and reasoning deltas.
- **Eleven provider adapters** — browser OAuth, device-code, bearer-token, and
  API-key logins behind one interface.
- **Custom OpenAI-compatible providers** — register any `/v1` endpoint and key
  from the terminal with `seavxrouter provider add` or the admin panel; the key
  is validated against `/models` before it is stored, and models appear as
  `<name>/<model>`. A running server picks the provider up without a restart.
- **Multi-account rotation** — several accounts per provider, round-robin
  balancing, and quota-aware account rotation. A request stays on the provider
  its model names; failures never hop to another provider.
- **Model combos** — name an ordered fallback list across providers with
  `seavxrouter combo add fast -models groq/llama-3.3-70b,codex/gpt-5` and
  request `combo/fast`. Each member is tried in order; a quota, auth, or
  transient failure before any output moves to the next provider.
- **Usage and cost** — optional SQLite ledger with token counts, estimated USD
  cost from the models.dev catalog, and optional price overrides.
- **Live TUI dashboard** — grouped usage, recent requests, request detail, and
  an SSE feed of finished calls.
- **Request logs** — the newest 1,000 requests with response bodies, token
  counts, and the serving account; never request bodies.
- **Multi-tenant API keys** — SQLite-backed customer keys with revocation,
  usage attribution per customer, and monthly USD budgets or token caps.
  Manage through `/v1/keys` or `seavxrouter key`.
- **Operational controls** — tool-output compression, a hot-reloaded model
  blocklist, and optional bearer auth on `/v1/*`.
- **Background service** — `seavxrouter service install` turns the current
  binary and flags into a systemd user unit, enabled at login and restarted on
  failure; `service status`, `logs`, and `uninstall` manage it.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/seaavey/SeavxRouter/main/install.sh | sh
```

Pin a release or choose a directory:

```bash
curl -fsSL https://raw.githubusercontent.com/seaavey/SeavxRouter/main/install.sh \
  | sh -s -- --version v0.1.1 --dir "$HOME/bin"
```

On Windows, the PowerShell installer verifies the release checksum and adds
`%LOCALAPPDATA%\Programs\SeavxRouter` to your user PATH:

```powershell
irm https://raw.githubusercontent.com/seaavey/SeavxRouter/main/install.ps1 | iex
```

To pin a release or choose a directory, download the script and pass flags:

```powershell
irm https://raw.githubusercontent.com/seaavey/SeavxRouter/main/install.ps1 -OutFile install.ps1
.\install.ps1 -Version v0.1.1 -Dir "$HOME\bin"
```

Prebuilt static binaries cover Linux/Termux, macOS, Windows, and FreeBSD; see
[Releases](https://github.com/seaavey/SeavxRouter/releases/latest). Linux, macOS
and FreeBSD ship as `seavxrouter-<os>-<arch>.tar.gz`, Windows as
`seavxrouter-windows-<arch>.zip`, each containing the `seavxrouter` binary and
listed in `checksums.txt`. Go 1.27 or newer is required to build from source:

```bash
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o seavxrouter .
```

`-trimpath` and `-ldflags="-s -w"` drop local paths and debug symbols; they cut
the binary roughly in half and match the release build.

## Quick start

```bash
# 1. Log in to at least one provider (browser or API key).
./seavxrouter login opencode      # free models via the local opencode CLI
./seavxrouter login antigravity   # opens a browser
./seavxrouter login groq          # prompts for an API key
./seavxrouter login ccode         # CCode's free-tier gateway

# 2. Verify credentials and list each account's models.
./seavxrouter check

# 3. Run the router.
./seavxrouter -listen 127.0.0.1:20128

# 4. Send a request.
curl -s http://127.0.0.1:20128/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "antigravity/gemini-3.8-flash",
    "messages": [{"role": "user", "content": "Say hello in one sentence."}]
  }' | jq -r '.choices[0].message.content'

# 5. Watch usage (optional).
./seavxrouter tui
```

Credentials are written to `~/.seavx/auth.jsonc` with mode `0600`. Protect the
endpoint with `-api-key` whenever it is reachable by anything other than your
own user account.

## Admin panel password

The admin panel at `/admin/` logs in with a password instead of the master
API key. Only the argon2id hash of that password is stored, in `seavx.db`; the
password itself is never written to disk, and a successful login returns an
in-memory session token (12 h, gone after a restart).

```bash
./seavxrouter admin set-password        # prompt (no echo)
./seavxrouter admin set-password -password 'correct horse'   # scripted
./seavxrouter admin status
```

On first run with no password set, the panel shows a setup form instead of a
login form. That form is only offered when the server listens on a loopback
address and the browser connects from loopback; anywhere else, run the CLI
command above. The master API key keeps working as a fallback login, and the
password can be rotated later from Settings or `POST /v1/admin/settings`.

## Multi-tenant (SaaS)

Run with `-api-key` to make it the admin key, then mint revocable customer keys
with monthly USD budgets and/or token caps:

```bash
./seavxrouter -api-key "$ADMIN_KEY" -listen 127.0.0.1:20128
./seavxrouter key create acme -budget 50 -limit-token 2000000
```

Customers use the printed `sk-svr-...` key. Usage and cost are attributed to
`key:acme`, an exhausted budget or token cap returns `429 insufficient_quota`,
and operator routes stay master-only. Keys can also be managed over HTTP at
`/v1/keys`, which needs the master key unless the deployment opts out with
`seavxrouter key require-keys off` (stored in `seavx.db`, honored on loopback
listeners only) and restarts.

## Documentation

| Topic                                                                                          | Where                                                                        |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Full operator and developer reference — providers, CLI, HTTP API, configuration, state, quirks | [`skills/seavxrouter/SKILL.md`](skills/seavxrouter/SKILL.md)                 |
| Design notes and implementation specs                                                          | [`docs/`](docs/)                                                             |
| Security policy and vulnerability reporting                                                    | [SECURITY.md](SECURITY.md)                                                   |
| Contributing and code of conduct                                                               | [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |
| Legal disclaimer                                                                               | [DISCLAIMER.md](DISCLAIMER.md)                                               |

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 Seaavey.
