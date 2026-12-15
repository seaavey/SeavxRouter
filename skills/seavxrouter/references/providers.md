# Providers

All provider names below are prefixes for model IDs in `internal/multi`.
There is no login CLI: the router starts with no provider account configured,
you create the admin password in the embedded panel at
`http://127.0.0.1:20128/admin/` (first-run setup is loopback-only), and
provider accounts are managed from the panel. Existing credentials from older
installs (`~/.seavx/auth.jsonc`) are imported into `seavx.db` on first boot.

| Provider | Credential | Auto-refresh |
| --- | --- | --- |
| `antigravity` | Google OAuth access + refresh token | Yes |
| `codex` | OpenAI OAuth access + refresh token | Yes |
| `codebuddy` | Bearer token | No |
| `qoder` | Bearer token | No |
| `kiro` | AWS device-code tokens | Yes |
| `verboo` | API key (`vbk_...`) | No |
| `nvidia` | API key (`nvapi-...`) | No |
| `groq` | API key (`gsk_...`) | No |
| `cloudflare` | API token + account ID | No |
| `ccode` | API key (`sk-...`) | No |
| `opencode` | None (local server) | No |

Storing several entries for one provider adds them to that provider's
round-robin rotation.

## Custom providers

Any OpenAI-compatible endpoint can be registered without code changes from
the admin panel's Providers page (Add Custom Provider: name, base URL, API
key), or with `POST /v1/admin/providers`.

Adding validates the name, requires an `http(s)` base URL, and probes the key
with both `GET /models` (non-empty catalog required) and a tiny
`chat/completions` request against up to three chat-capable models — some
providers serve `/models` publicly, so the catalog alone cannot prove the key.
An empty catalog or a 401/403 aborts; a 402/429 quota response still stores
the key, with a warning. The entry is stored with its `base_url` (in
`seavx.db`, or `auth.jsonc` in legacy mode), and models are exposed as
`<name>/<model>`. Remove providers from the same panel page.

Several keys for one custom provider rotate like any other provider, but all
keys must share the same base URL. A running server reconciles custom engines
with the account store, so adding or removing a provider applies without a
restart; additional keys for an existing custom provider are picked up live.

## Adapter behavior worth knowing

- **Antigravity** — base URL overridable with `-api-base` (default is the
  built-in Antigravity endpoint). Bare model IDs fall back here.
- **Qoder** — the adapter exchanges the PAT for a machine-bound job token at the
  Center (`jobToken/exchange`), refreshes it in place (`jobToken/refresh`), and
  falls back to a fresh exchange if the refresh token is rejected. Chat and the
  model list use the COSY-signed endpoints on `api2.qoder.sh` (global) or
  `gateway.qoder.com.cn` (cn). `GET /v1/quota` reports live plan and add-on
  credit usage. A quota 403 (for example a `pricingUrl` body) does not trigger a
  session refresh. Quota-limited accounts move behind healthy accounts for
  `qoderQuotaCooldown` (10 minutes) but are still tried last, so a request can
  recover once the cooldown expires.
- **Verboo** — free-tier inference can pause with HTTP 503
  `free_tokens_accounting_pending` ("awaiting usage confirmation"). The adapter
  classifies that as quota, so the router rotates accounts or fails over instead
  of retrying the same key. The model catalog is cached for 5 minutes and
  refreshed in the background while stale entries keep serving.
- **NVIDIA, Groq, Cloudflare** — share `providers/upstream`; Cloudflare uses its
  account-scoped paths for model search and chat.
- **CCode** — uses `providers/upstream` and sends `User-Agent: ccode/1.12.2`,
  which its free tier requires.
- **OpenCode** — serves only its free tier to requests made inside its own
  runtime, so the adapter proxies through a local `opencode serve` process
  instead of a public endpoint. It starts a private server on demand at
  `127.0.0.1` on a random port with a generated Basic-auth password, keeps state
  in `~/.seavx/opencode`, restarts it if it exits, and stops it on shutdown.
  Conversations are flattened into a single prompt: tool definitions and images
  are not forwarded, and streaming arrives as one delta when generation
  completes. Free usage is rate-limited by OpenCode and subject to its terms.

## Error classification

`backend/errors.go` decides how `multi` reacts:

- `IsQuotaError` matches quota, 429, `resource_exhausted`, `usage_limit`,
  `rate_limit`, billing, `pricingUrl`, and adapter-specific quota wraps.
  Quota skips the same-provider retry.
- `IsAuthError` matches 401/unauthorized/invalid token.
- `IsRetryableError` is quota, auth, or transient transport/5xx wording.

On a quota or auth error inside one provider, `multi` rotates to the next
account of the same provider and never switches providers implicitly. To span
providers, request a `combo/<name>` (see `references/configuration.md`):
members run in order and a quota, auth, or transient failure before any output
moves to the next one.
