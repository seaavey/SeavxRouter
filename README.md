# SeavxRouter

**A self-hosted AI gateway that puts multiple providers behind one OpenAI-, Anthropic-, and Responses-compatible API.**

SeavxRouter is a single Go binary that authenticates against the providers you
already use, exposes their models through standard API shapes, rotates across
accounts, tracks token usage and cost, and ships with an embedded admin panel.
There is no separate CLI to install or learn: run the binary, open the panel,
and configure everything there.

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
  API-key credentials behind one interface.
- **Custom OpenAI-compatible providers** — register any `/v1` endpoint and key
  from the admin panel; the key is validated against `/models` before it is
  stored, and models appear as `<name>/<model>`. A running server picks the
  provider up without a restart.
- **Multi-account rotation** — several accounts per provider, round-robin
  balancing, and quota-aware account rotation. A request stays on the provider
  its model names; failures never hop to another provider.
- **Model combos** — name an ordered fallback list across providers in the
  admin panel (for example `fast` over `groq/llama-3.3-70b,codex/gpt-5`) and
  request `combo/fast`. Each member is tried in order; a quota, auth, or
  transient failure before any output moves to the next provider.
- **Usage and cost** — optional SQLite ledger with token counts, estimated USD
  cost from the models.dev catalog, and optional price overrides.
- **Embedded admin panel** — providers, combos, tenant keys, grouped usage,
  recent requests, and settings at `/admin/`, served by the binary itself; no
  separate web server or static files to deploy.
- **Request logs** — the newest 1,000 requests with response bodies, token
  counts, and the serving account; never request bodies.
- **Multi-tenant API keys** — SQLite-backed customer keys with revocation,
  usage attribution per customer, and monthly USD budgets or token caps.
  Manage them in the admin panel or through `/v1/keys`.
- **Operational controls** — tool-output compression, a hot-reloaded model
  blocklist, and optional bearer auth on `/v1/*`.
- **Starts empty** — the router runs fine with no provider account configured
  yet, so you can install it, set the admin password, and add providers
  afterwards.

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
# 1. Run the router. It starts even with no provider account configured yet.
seavxrouter
```

```text
# 2. Open the embedded admin panel in your browser:
http://127.0.0.1:20128/admin/

# 3. On first run, create the admin password when the panel asks for one.
#    Setup is only offered from loopback (see below). After that, log in
#    to the panel with that password and add your provider accounts there.
```

```bash
# 4. Send a request once a provider account is configured.
curl -s http://127.0.0.1:20128/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "antigravity/gemini-3.8-flash",
    "messages": [{"role": "user", "content": "Say hello in one sentence."}]
  }' | jq -r '.choices[0].message.content'
```

The default listen address is `127.0.0.1:20128`; pass `-listen` to change it
(run `seavxrouter -h` for all flags). Protect the endpoint with `-api-key`
(the master key) whenever it is reachable by anything other than your own
user account.

## Admin panel password

The admin panel is embedded in the binary and served at `/admin/`; there are
no static files to deploy and no CLI subcommands to run. You log in to the
panel with an admin password. Only the argon2id hash of that password is
stored, in `seavx.db`; the password itself is never written to disk, and a
successful login returns an in-memory session token (12 h, gone after a
restart). The password can be rotated later from Settings or
`POST /v1/admin/settings`.

On first run, when no password is set yet, the panel shows a setup form
instead of a login form and asks you to create the admin password. That setup
is only allowed from loopback: the server must listen on a loopback address
(the default) and the browser must connect from loopback. Once the password
is saved, setup is permanently disabled; later visits get the normal login
form.

The master key (`-api-key`, or `-api-key-file` to keep it out of argv) is a
separate credential for the API itself: it protects `/v1/*` and operator
routes. It is not the panel password, and setting one does not replace the
other.

### Forgot the admin password?

Recovery needs filesystem access to the machine running the router:

1. Create an empty file named `reset-admin-password` in the same folder as
   `seavx.db` (by default `~/.seavx/`):

   ```bash
   touch ~/.seavx/reset-admin-password
   ```

   On Windows, from PowerShell:

   ```powershell
   New-Item -ItemType File "$HOME\.seavx\reset-admin-password"
   ```

2. Restart `seavxrouter`. On startup it sees the file, clears the stored
   password hash, and deletes the file.
3. Open `http://127.0.0.1:20128/admin/` from loopback; the panel is back in
   first-run setup mode, so create a new admin password.

## State

Everything durable lives in one SQLite file, `seavx.db` (default
`~/.seavx/seavx.db`, `-db` to relocate): provider credentials, usage,
request metadata, tenant API keys, combos, hidden and custom models, and
panel pricing overrides. Legacy side files (`auth.jsonc`,
`combos.jsonc`, `hidden-models.txt`, `custom-models.txt`, a `-pricing`
file) are imported once at boot and left in place as stale backups;
after that the database is the source of truth and editing an old file
has no effect. `-db off` keeps the legacy file layout. The only other
file is the disposable models.dev pricing cache
(`~/.seavx/cache/models.json`).

## Multi-tenant (SaaS)

Run with `-api-key` to set the master key, then mint revocable customer keys
with monthly USD budgets and/or token caps from the panel's API Keys page, or
over HTTP:

```bash
seavxrouter -api-key "$MASTER_KEY" -listen 127.0.0.1:20128

curl -s -X POST http://127.0.0.1:20128/v1/keys \
  -H "Authorization: Bearer $MASTER_KEY" \
  -d '{"name":"acme","budget_usd":50,"limit_token":2000000}'
```

Customers use the returned `sk-svr-...` key (shown once). Usage and cost are
attributed to `key:acme`, an exhausted budget or token cap returns
`429 insufficient_quota`, and operator routes stay master-only. Key
management at `/v1/keys` needs the master key unless the deployment opts out
with the `require_keys` toggle in the panel's Settings (stored in
`seavx.db`, honored on loopback listeners only).

## Documentation

| Topic                                                                                          | Where                                                                        |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Full operator and developer reference — providers, flags, admin panel, HTTP API, configuration, state, quirks | [`skills/seavxrouter/SKILL.md`](skills/seavxrouter/SKILL.md) |
| Design notes and implementation specs                                                          | [`docs/`](docs/)                                                             |
| Security policy and vulnerability reporting                                                    | [SECURITY.md](SECURITY.md)                                                   |
| Contributing and code of conduct                                                               | [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |
| Legal disclaimer                                                                               | [DISCLAIMER.md](DISCLAIMER.md)                                               |

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 Seaavey.
