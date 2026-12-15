# WorkBuddy Stage 1 Spike — Capture Runbook

Status: **harness ready, waiting on Adrian.** No live capture has run.
Nothing in this folder is upstream evidence yet: `fixtures-dry-run/`
contains fabricated synthetic responses (business codes `999xx`) that
only prove the redaction. Every upstream claim in the spec stays
"reported, unconfirmed" until a live run replaces it.

Companion documents (parent folder):

- `2026-12-15-workbuddy-provider-design.md` — the spec
- `2026-12-15-workbuddy-implementation-plan.md` — Stage 1 is the
  capture list this runbook implements, in the plan's order

## Files

| File | What it is |
|---|---|
| `capture.py` | Capture harness, Python 3 stdlib only, no dependencies |
| `test_capture_redaction.py` | Redaction unit tests (synthetic data, no network) |
| `fixtures-dry-run/` | Synthetic dry-run output; harness evidence only |
| `fixtures/` | Live sanitized fixtures land here (created by a live run) |

## Who does what

Needs **Adrian** (cannot be delegated):

- Own the WorkBuddy International account and do the browser sign-in
  (Google or GitHub) when the harness prints the auth URL.
  Credentials are never shared with Aksa and never pasted into chat;
  only the sanitized fixtures and `summary.json` are shared.
- Confirm the account's plan (Free or paid) so entitlement results
  are interpretable.
- Approve the live run itself: it sends roughly eleven small chat
  requests against the account (text, tool round trip, entitlement,
  strict-history a–e), so it spends whatever credits those cost.
- Decide whether to create a profile API key for capture 8
  (phase-2 light touch; skipping it does not block v1).
- Decide, from the results, the operator questions under
  "Decisions taken from results" below.

**Aksa** does alone:

- Maintain this harness, run the dry-run and redaction tests.
- Analyze the sanitized fixtures, update the spec with findings,
  and write the go / no-go verdict (profile-expressible vs
  copied-package fallback).
- Re-check the `origin/main` base and registration points before
  Stage 2 starts.

Preferred live arrangement: **Adrian runs the all-in-one command in
his own terminal** (below), signs in in his browser while it polls,
and hands Aksa the `fixtures/` folder. The token then exists only in
that process's memory. The token-via-environment route exists for
re-running individual captures, but it means handling a raw token in
a shell, so it is the second choice, not the default.

## Captures, in plan order

The harness always runs selected captures in this order, regardless
of the order they are listed on the command line.

| # | Capture (`--capture`) | Requests | Who | Fixture | Question it answers |
|---|---|---|---|---|---|
| 1 | `signin` | `POST /v2/plugin/auth/state?platform=CLI&nonce=…`, then poll `GET /v2/plugin/auth/token?state=…` every 5 s, up to 5 min (first pending + final poll recorded) | Adrian signs in via printed auth URL; harness polls | `01-signin.json` | State/poll shapes, token/refresh/expiry/domain field names, which sign-in headers are required (compare `--header-profile minimal`) |
| 2 | `catalog` | `GET /v3/config`, plus one-time `GET /v1/models` and `GET /v2/models` probes | Aksa (token in memory) | `02-catalog.json` | Agent name carrying chat models, `data.models[]` metadata (disabled / non-chat / paywall / promotion markers), exact model IDs incl. `-sg`, chat-model count (~22 reported), models-endpoint behavior — probed once, never again |
| 3 | `chat-text` | `POST /v2/chat/completions`, `"stream": true`, system + one user message | Aksa | `03-chat-text.json` | SSE frame shapes, finish reason, usage tail (cached/reasoning tokens), reasoning delta shape (separate field vs inlined), required headers, working User-Agent |
| 4 | `chat-tool-call` | Tool-calling request, then a second request replaying assistant `tool_calls` + `role: "tool"` result | Aksa | `04-chat-tool-call.json` | Tool-call fragment shapes, reused-index-0 quirk, tool-result acceptance on the following turn |
| 5 | `entitlement-error` | One streamed chat against a model the plan should not include | Adrian/Aksa pick the model from capture 2 (harness prompts if unset); Adrian confirms plan | `05-entitlement-error.json` | Exact status, business code, body shape for plan entitlement |
| 6 | `quota-auth-error` | `GET /v3/config` with a garbage token (never Adrian's) | Aksa | `06-quota-auth-error.json` | Auth-error shape. Real quota exhaustion is captured only if it happens naturally — never burn credits to force one |
| 7a | `strict-history` | Two-turn plain-text history replay | Aksa | `07a-strict-history-text.json` | Is plain multi-turn replay accepted? |
| 7b | ″ | History containing a tool round trip, then a new user turn | Aksa | `07b-strict-history-tool-round-trip.json` | `11148` tool_call_sequence_broken? |
| 7c | ″ | History with prior-turn reasoning omitted | Aksa | `07c-strict-history-reasoning-omitted.json` | `11155` reasoning must be passed back? (baseline for 7d) |
| 7d | ″ | Same history as 7c plus prior reasoning in each candidate field, one request each: `reasoning_content`, `reasoning`, `thinking` | Aksa | `07d1-…`, `07d2-…`, `07d3-…` | Which field, if any, upstream accepts |
| 7e | ″ | Single-turn request with `"stream": false` | Aksa | `07e-strict-history-non-stream.json` | `11101` non-stream rejected? |
| 8 | `api-key` | `GET /v3/config` with profile key as `X-API-Key` + `Authorization: Bearer` + `X-User-Id: anonymous_<last 8>` | Adrian creates/supplies the key, or skips | `08-api-key-config.json` | Key prefix class (`ck_`/`pt_`), whether a key can read the catalog. Light touch only; nothing is built on it |

Strict-history variants change **one variable at a time**; 7c vs 7d
is the controlled pair for the reasoning field. If `11128`
(unapproved channel) appears anywhere, stop and record it — the
channel fingerprint (headers/User-Agent) becomes the variable, and
spoofing a different client identity is Adrian's decision, not a
harness tweak.

## Running it

### 0. Prove the harness first (no network, no account)

```sh
cd docs/specs/workbuddy-spike
python3 -m unittest test_capture_redaction -v
python3 capture.py --dry-run --capture all --force
```

Expected: 5 tests OK; 14 fixtures + `summary.json` in
`fixtures-dry-run/`; final line
`dry-run secret scan: PASS (0 of 14 synthetic secret values found in output)`.

### 1. Live all-in-one (preferred; Adrian's terminal)

```sh
cd docs/specs/workbuddy-spike
python3 capture.py --capture all
```

What happens, in order: the harness requests a sign-in state and
prints the auth URL **in that terminal only** — Adrian opens it,
signs in with Google/GitHub, and the harness polls until the token
arrives (5 s interval, 5 min cap). The token stays in process
memory; catalog, chat, entitlement, auth-error, and strict-history
captures follow automatically. At capture 5 it prompts for the
entitlement model (read it off the catalog result / plan knowledge;
blank skips and records why). At capture 8 it prompts for a profile
API key with hidden input (blank skips). Output lands in
`fixtures/` (mode `0700`, files `0600`) plus `summary.json`.

Rules for the printed auth URL: it carries the single-use state.
Open it, never paste it into chat, logs, or screenshots. If the
terminal scrollback is shared later, treat the URL as spent (it is
single-use and short-lived) but still do not share it.

The harness refuses to overwrite existing fixtures; use `--out` for
a fresh directory per run (e.g. `--out fixtures-2026-12-16`) or
`--force` only when the old run is worthless.

### 2. Re-running individual captures (token via environment)

Credentials are accepted **only** through environment variables —
never CLI arguments, so they stay out of shell history and `ps`.
Set them with hidden input, unset them afterwards:

```sh
read -rsp 'WorkBuddy token: ' WORKBUDDY_TOKEN; echo
export WORKBUDDY_TOKEN
python3 capture.py --capture catalog,chat-text --out fixtures-rerun
unset WORKBUDDY_TOKEN
```

Environment variables:

| Variable | Meaning | Default |
|---|---|---|
| `WORKBUDDY_BASE_URL` | Gateway base URL (https; non-`www.workbuddy.ai` hosts refused unless `WORKBUDDY_ALLOW_NONDEFAULT_BASE=1`) | `https://www.workbuddy.ai` |
| `WORKBUDDY_TOKEN` | OAuth access token for captures 2–5, 7 | unset (sign-in flow supplies it in memory) |
| `WORKBUDDY_API_KEY` | Profile API key for capture 8 | unset (hidden prompt, or skip) |
| `WORKBUDDY_USER_ID` | Account ID sent as `X-User-Id` | derived from JWT claims / sign-in response when possible, else omitted |
| `WORKBUDDY_MODEL` | Chat model for captures 3, 4, 7 | `deepseek-v4.1-flash` |
| `WORKBUDDY_ENTITLEMENT_MODEL` | Paid-plan model for capture 5 | unset (interactive prompt, or skip) |
| `WORKBUDDY_USER_AGENT` | User-Agent header | `seavxrouter-workbuddy-spike/1.0` |
| `WORKBUDDY_IDE_VERSION` | `X-IDE-Version` header (full profile) | `spike` |

Non-secret options are CLI flags: `--capture`, `--out`, `--dry-run`,
`--header-profile full|minimal`, `--model`, `--entitlement-model`,
`--poll-interval`, `--poll-timeout`, `--timeout`, `--force`.

### 3. Minimal-header comparison

After a successful full-profile run, repeat the smallest subset
with `--header-profile minimal` (sign-in, catalog, chat-text) into
a separate `--out` directory; fixtures get a `-minimal-headers`
suffix. Full sends the spec's header set (`X-No-*`, `X-Domain`,
`X-Product`, B3 tracing on poll, conversation/request/message IDs,
`X-Agent-Intent: craft`, `X-IDE-*` on chat); minimal sends only
auth, content type, accept, `X-Domain` (catalog/chat), and
User-Agent. Whatever minimal still accepts is the set the engine
should send — minimal that works, not maximal that might.

Harness assumptions to treat as variables if a capture fails:
`X-No-*` values are `"true"` (names come from the spec, values are
unconfirmed), the default User-Agent and `X-IDE-Version: spike`
are placeholders, `X-User-Id` may be omitted if no claim supplies
it, chat requests include a synthesized leading system message
(matching the planned engine), `temperature: 0`, `max_tokens: 512`
(16 for entitlement). A failure that one of these explains is a
finding, not a reason to silently change several at once.

The harness never retries a request automatically: a duplicate chat
request spends credits and muddies which variable mattered. Re-runs
are deliberate, one capture at a time.

## Sanitization rules

Redaction happens **at capture time**, before anything is written.
Raw responses exist only in process memory; there is no raw-capture
file to delete afterwards. Three layers, in order:

1. **Known-secret registry.** The env token, API key, user ID,
   sign-in state, nonce, generated conversation/request/message/
   trace IDs, and every secret-shaped value harvested from raw
   request/response payloads (token fields, emails, JWTs,
   `anonymous_…` values, `ck_`/`pt_` keys, state in URLs) are
   scrubbed from every string, including free-text fields and
   headers where no key name gives them away.
2. **Key-based placeholders.** Sensitive field/header names are
   replaced with fixed placeholders (table below), recursively,
   including inside SSE frames. Usage counts (`prompt_tokens`,
   `max_tokens`, …) and expiry fields are *not* redacted — they are
   part of the evidence. `X-No-*` boolean flags pass through.
3. **Pattern-based scrubbing + self-check.** Emails, JWTs, bearer
   values, `anonymous_…` suffixes, profile keys, chat/tool-call
   IDs, UUIDs, and secret URL query parameters are pattern-redacted
   in any remaining string. Before a fixture is written, the
   serialized JSON is scanned for every registered secret and for
   those patterns; a hit aborts that fixture with an error instead
   of writing a leaking file.

| Data | Placeholder |
|---|---|
| Access / ID token, `Authorization` value | `<redacted-token>` (`Bearer <redacted-token>` in the header) |
| Refresh token | `<redacted-refresh-token>` |
| Profile API key, `X-API-Key` | `<redacted-api-key>` |
| Auth state (field and URL query) | `<redacted-state>` |
| Nonce, auth code | `<redacted-nonce>`, `<redacted-auth-code>` |
| Email | `<redacted-email>` |
| Account / user / enterprise ID, `X-User-Id` | `<redacted-account-id>` |
| Conversation / request / message IDs | `<redacted-conversation-id>`, `<redacted-request-id>`, `<redacted-message-id>` |
| `anonymous_<suffix>` | `anonymous_<redacted-suffix>` |
| Tool-call ID, chat completion ID | `<redacted-tool-call-id>`, `<redacted-chat-id>` |
| Session / trace / span IDs, cookies | `<redacted-session-id>`, `<redacted-trace-id>`, `<redacted-cookie>` |
| Other UUIDs | `<redacted-uuid>` |

Deliberate trade-offs: all IDs of one kind share one placeholder,
so cross-request correlation is lost (statuses, business codes, and
shapes are the evidence, not correlation). The auth URL keeps its
host/path/non-secret query parameters with the state placeholdered,
so its shape stays reviewable. The API-key capture records only the
prefix class (`ck_` / `pt_` / unknown), never key length or suffix.

## Fixture acceptance criteria

A live run is acceptable evidence when **all** of these hold:

- Every capture 1–8 either has a fixture in `fixtures/` or a
  `skipped`/`failed` entry in `summary.json` with the reason
  (plan acceptance: no silent gaps). Capture 8 skipped and real
  quota uncaptured are acceptable with reasons recorded.
- Each fixture shows `"capture_mode": "live"`, the header profile,
  model, per-request method/path/redacted headers/body, response
  status, elapsed ms, parsed body (JSON or SSE frames), and the
  extracted business code where present.
- The secret scan below returns **no matches** over `fixtures/`:

  ```sh
  rg --pcre2 -n '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|eyJ[A-Za-z0-9_-]{8,}\.|Bearer\s+(?!<)[A-Za-z0-9._~+/=-]{8,}|anonymous_[A-Za-z0-9]{4,}|\b(ck|pt)_[A-Za-z0-9_-]{8,}' fixtures/
  # expected: no output, exit 1
  ```

- A human (Aksa, then `security-reviewer` before any fixture is
  committed as Stage 4 test data) has eyeballed each fixture for
  anything credential-shaped the patterns do not know about —
  unknown field names are exactly what a spike can surface.
- Adrian's plan (Free/paid) is recorded with the run, and the
  entitlement model choice is in `summary.json`.
- Nothing credential-shaped was pasted into chat, the spec, or
  this runbook at any point (spec acceptance 8).

Dry-run fixtures never satisfy these criteria; they are labeled
`dry-run-synthetic` and their `999xx` codes are fabricated.

## Decisions taken from results

| Evidence | Decision | Owner |
|---|---|---|
| Captures 1–4 shapes vs CodeBuddy protocol | Go / no-go: profile-expressible differences (proceed to Stage 2) vs wire-level differences (copied-package fallback, re-sized Stage 2, needs Adrian's approval) | Aksa proposes, Adrian approves fallback |
| Capture 2 catalog | `/v3/config` agent name, metadata filtering fields, `-sg` route vs alias, final fallback catalog list, chat-model count | Aksa records in spec |
| Captures 2–3 | Default model: `auto-chat` (spec recommendation) vs `deepseek-v4.1-flash` | **Adrian** |
| Captures 1, 3 + minimal rerun | Minimal header set and User-Agent the engine sends | Aksa records in spec |
| Capture 3 | Reasoning delta shape (separate field name vs inlined) | Aksa records in spec |
| Captures 5–6 | Business codes for entitlement and auth; quota classification stays CodeBuddy's if uncaptured | Aksa records in spec |
| Capture 7a–e | Strict-history verdict per code (`11148`/`11155`/`11128`/`11101`): transform design, or single-turn-only as documented v1 limit, or delay the provider | **Adrian** decides the limit question; Aksa designs the transform |
| Capture 1 expiry fields | Refresh endpoint worth probing as follow-up, or re-login cadence acceptable | Aksa proposes; follow-up, not a v1 blocker unless lifetime is very short |
| Capture 8 | Whether profile keys stay a phase-2 option or are dropped | Adrian, after v1 OAuth path works |

After the run: Aksa updates the spec text with findings (each open
question the spike can settle), writes the short spike report, and
records Adrian's decisions in the spec — not just in chat. Stage 1
is VERIFIED only with the sanitized fixture set, the report, and
the reviewed spec diff as evidence.

## Hard limits

- Adrian's account only; never substitute someone else's account or
  community captures as evidence. If sign-in fails upstream, the
  stage is BLOCKED and waits.
- No credit burning to force quota exhaustion; no repeated
  `/v1/models` or `/v2/models` probes beyond capture 2's one-time
  check; no automatic retries.
- Credentials never enter chat, fixtures, logs, the spec, or CLI
  arguments. The auth URL is terminal-only and single-use.
- This harness lives outside product code and changes nothing in
  the router; Stage 2+ work starts only after the Stage 1 verdict.
