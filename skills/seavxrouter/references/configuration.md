# Configuration

Server configuration is entirely flags; run `seavxrouter -h` for the full
list. There are no CLI subcommands: run `seavxrouter`, open the embedded
admin panel at `http://127.0.0.1:20128/admin/`, create the admin password on
first run (setup is loopback-only), and manage provider accounts, combos, and
tenant keys there. The router starts even with no provider account
configured yet. No `.env` file is loaded automatically.

## Credentials

Provider accounts live in `~/.seavx/seavx.db` and are managed from the admin
panel. Older installs kept them in `~/.seavx/auth.jsonc`, which is imported
into `seavx.db` on first boot (and remains the store in legacy `-db off`
mode). The legacy file is JSON with `//` comments allowed, mode `0600`.
Never commit it, `seavx.db`, or paste their contents into an issue — both
hold provider credentials.

```jsonc
// ~/.seavx/auth.jsonc — legacy credential store; keep private.
[
  {
    "provider": "antigravity",
    "access_token": "REDACTED",
    "refresh_token": "REDACTED",
    "expiry": "2026-11-14T10:03:42+07:00",
    "project_id": "REDACTED",
    "tier": "g1-pro-tier",
    "email": "you@example.com"
  },
  {
    "provider": "groq",
    "access_token": "gsk_REDACTED",
    "refresh_token": "",
    "expiry": "0001-01-01T00:00:00Z"
  },
  {
    "provider": "cloudflare",
    "access_token": "REDACTED",
    "refresh_token": "",
    "expiry": "0001-01-01T00:00:00Z",
    "account_id": "REDACTED"
  },
  {
    "provider": "runcrate",
    "access_token": "rc_live_REDACTED",
    "refresh_token": "",
    "expiry": "0001-01-01T00:00:00Z",
    "base_url": "https://api.runcrate.ai/v1"
  }
]
```

Multiple entries for the same provider become accounts in that provider's
rotation pool. Adding a provider or account in the panel takes effect without
a restart. Entries whose credentials are unchanged keep their in-memory
identity so per-account quota state survives the reload.

Entries carrying `base_url` are custom OpenAI-compatible providers, added and
removed from the panel's Providers page. The bearer `access_token` is sent to
that endpoint, and models use the `<provider>/<model>` prefix. Multiple keys
for one custom provider rotate, but they must all use the same base URL.
Adding or removing a custom provider is picked up by the running server: its
engines are reconciled with the account store on the next request.

## Environment variables

The OpenCode variables control how the running router reaches its local
server; provider API keys are entered in the admin panel, not read from the
environment:

| Variable | Purpose |
| --- | --- |
| `CCODE_BASE_URL` | Overrides CCode's API URL (default `https://api.ccode.si/v1`). |
| `OPENCODE_SERVER_URL` | Use an existing OpenCode v2 server instead of auto-starting one. |
| `OPENCODE_SERVER_USERNAME` | Basic-auth username for that server (default `opencode`). |
| `OPENCODE_SERVER_PASSWORD` | Basic-auth password for that server. |
| `OPENCODE_BIN` | OpenCode binary to auto-start (default `opencode` on `PATH`). |

## Local state

| Path | Purpose |
| --- | --- |
| `~/.seavx/auth.jsonc` | Provider credentials, mode `0600`. |
| `~/.seavx/combos.jsonc` | Cross-provider model combos, mode `0600`. |
| `~/.seavx/seavx.db` | Unified SQLite state: provider accounts, usage, request metadata, tenant keys, settings (incl. admin password hash), compression stats, admin audit. |
| `~/.seavx/reset-admin-password` | Empty file you create next to `seavx.db` to reset a forgotten admin password; consumed and deleted on the next startup, returning the panel to first-run setup. |
| `~/.seavx/usage.db` | Legacy SQLite usage ledger and recent request logs; imported into `seavx.db` once on first boot. |
| `~/.seavx/keys.db` | Legacy SQLite tenant API keys, monthly budgets, and token caps; imported into `seavx.db` once. |
| `~/.seavx/hidden-models.txt` | Optional model blocklist. |
| `~/.seavx/cache/models.json` | Cached models.dev pricing catalog. |
| `~/.config/systemd/user/seavxrouter.service` | Optional systemd user unit you write yourself to run the router in the background (see `references/cli.md`), mode `0600` if it holds a secret. |

Set `-auth-file` to move `auth.jsonc`; `hidden-models.txt` and `combos.jsonc`
always sit next to it. `-db` selects the unified database (default
`~/.seavx/seavx.db`); `off`, `none`, or an empty value falls back to the legacy
split files. In unified mode `-usage-db` and `-keys-db` are import sources only
(a non-default path logs a warning), though `off` still disables that subsystem.
Keys stay usable with usage tracking off, but budgets and token caps are not
enforced in that case. Rolling back with `-db off` shows only the pre-switch
legacy data; rows written while unified are never written back.

## Model combos

`combos.jsonc` defines ordered fallback lists requested as `combo/<name>`:

```jsonc
// ~/.seavx/combos.jsonc — managed from the admin panel's Combo page.
{
  "fast": ["groq/openai/gpt-oss-120b", "antigravity/gemini-3.8-flash"],
  "deep": ["codex/gpt-5", "antigravity/claude-sonnet-4-6"]
}
```

Members are full model IDs, tried left to right; bare IDs resolve like any
other request. A quota, auth, or transient failure before the first streamed
delta moves to the next member. A non-retryable error (for example a malformed
request) or a partially streamed answer ends the request, because the client
already saw output. Members pointing at unconfigured providers are skipped.
Nested `combo/` members are not allowed. Usage, cost, and request logs attribute
the member that actually answered; the response echoes `combo/<name>`. The file
is re-read on mtime change; another path can be set with `-combos`.

## Hidden models

`hidden-models.txt` removes model IDs from discovery and makes them
unrequestable (`404 model_not_found`). One entry per line:

```text
# literal IDs and provider-wide prefixes
nvidia/broken-model
codebuddy/
```

Blank lines and `#` comments are ignored. The file is re-read when its mtime
changes; no restart is needed.

## Usage and pricing

Every completed `/v1/*` request can be recorded in SQLite with token counts and
an estimated USD cost. Prices come from the models.dev catalog (cached locally)
with a built-in fallback. Override or extend with a JSON file:

```json
{
  "my-model": {"input": 0.5, "output": 1.5, "cached": 0.1}
}
```

```bash
./seavxrouter -pricing ./prices.json
```

Prices are USD per one million tokens. Disable tracking with `-usage-db off`.
Set `-db off` only to roll back to the legacy split files (pre-switch data
only); in unified mode the legacy databases are imported once and then left
untouched.

## Request logs and compression

The newest 1,000 requests are retained with response bodies (up to 10 MB each),
status, latency, provider, model, serving account, user, and token usage. In
unified mode only the metadata row is kept: bodies are never stored. Request
bodies are read for routing hints but never persisted. The `account` field names
the credential that answered: the account email when known, else the upstream
account ID, else a short fingerprint of the API key. Read logs in the admin
panel or through `/v1/logging`; live entries arrive over
`/v1/logging/stream`.

Large tool results in incoming requests are compressed before forwarding to
reduce prompt tokens. Tune with `-compress` and `-compress-min-bytes`; inspect
cumulative savings at `/v1/compression`.

## Quotas

Providers that expose quota report it at `/v1/quota`, aggregated per account.
Quota errors rotate accounts within the provider; a `combo/<name>` request is
the explicit way to fail over across providers, as described in
`references/providers.md`.

## Multi-tenant API keys (SaaS)

`-api-key` is the master key for the API (the admin panel logs in with its
own password). Once it is set, customer keys minted through `/v1/keys` or the
panel's API Keys page can call the inference endpoints and `/v1/models`.
Operator routes (`/v1/usage`, `/v1/logging*`, `/v1/quota`, `/v1/compression`)
and key management stay master-only, unless the `require_keys` setting is
turned off in the panel's Settings on a loopback listener.

- Keys are stored in `~/.seavx/keys.db`; only a SHA-256 hash is kept and the
  plaintext is shown once. Set `-keys-db off` to disable the feature.
- Usage and logs attribute a tenant request to `key:<name>`; filter with
  `GET /v1/usage?user=key:acme`.
- `budget_usd` is a monthly cap reset at 00:00 UTC on the 1st; `0` means
  unlimited. Exceeding it returns `429 insufficient_quota` on inference
  requests. Enforcement needs usage tracking; models without a price entry
  record cost 0 and do not consume budget.
- `limit_token` is a monthly cap on total tokens with the same reset; `0`
  means unlimited. Exceeding it also returns `429 insufficient_quota`. Priced
  and unpriced models both count their tokens.
- Revoking (`DELETE /v1/keys/{id}`) keeps the row and history; the key stops
  authenticating immediately.
- Running without `-api-key` leaves the server open and makes tenant keys inert.

## Security

- The server binds to `127.0.0.1` by default and has no authentication until
  `-api-key` is set. Never expose an unauthenticated instance to a network.
- Credentials are stored in plaintext (`0600`) so tokens can be refreshed.
  Protect the host and the file.
- `usage.db` contains response bodies and can contain sensitive data.
- For remote access, terminate TLS at a reverse proxy and require the API key.
- The admin panel password is separate from the master key: only its
  argon2id hash is stored in `seavx.db`, first-run setup is loopback-only,
  and a forgotten password is reset by creating an empty
  `reset-admin-password` file next to `seavx.db` and restarting.
- If a credential leaks, revoke it with the provider and add the replacement
  in the panel. Report vulnerabilities per `SECURITY.md`.
