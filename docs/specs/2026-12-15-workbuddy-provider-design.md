# Design: WorkBuddy AI Provider

Status: Draft, self-reviewed 2026-12-15; upstream validation spike ran
live the same evening (see "Live spike findings"). Remaining
unconfirmed items are listed there and in Open questions.
Account onboarding decided 2026-12-15 by Adrian: panel OAuth device flow
is the primary v1 path; profile API keys are a secondary / phase-2 option.
Date: 2026-12-15
Base: `origin/main` at `e20d034`

## Summary

Add Tencent **WorkBuddy AI** (the international build at
`www.workbuddy.ai`) as a first-class built-in provider named
`workbuddy`, separate from the existing `codebuddy` provider.

The immediate motivation is model access that is account- and
promotion-scoped: as of 2026-12-15, DeepSeek-V4.1-Flash-1214 is reported
free in WorkBuddy International through 2026-12-31, while the existing
CodeBuddy provider was disabled in production because its catalog
request could burn roughly 20 seconds in admin endpoints. WorkBuddy
must therefore land with bounded discovery, a usable fallback catalog,
and no regression to admin latency.

This is not a custom OpenAI-compatible provider entry. WorkBuddy's
account gateway is the same family as CodeBuddy's: browser sign-in,
`GET /v3/config` for the account catalog, and streamed
`POST /v2/chat/completions` for chat. The implementation should reuse
that protocol code instead of copying it.

## Context and evidence

Verified from the current codebase:

- `internal/providers/codebuddy` already implements the Tencent buddy
  gateway protocol against `https://www.codebuddy.ai`:
  - browser/device sign-in via `POST /v2/plugin/auth/state` and polling
    `GET /v2/plugin/auth/token`;
  - model discovery via `GET /v3/config`, selecting the `cli` agent's
    model list and dropping disabled entries;
  - chat via streamed `POST /v2/chat/completions`, including tool
    calls, usage, cached/reasoning token details, account rotation on
    quota/auth errors, and a synthesized leading system message;
  - a built-in fallback catalog that already contains
    `deepseek-v4.1-flash` and `deepseek-v4.1-flash-sg`.
- Provider registration is explicit and spread across `main.go`,
  `internal/multi/multi.go`, `internal/httpapi/admin.go`,
  `internal/httpapi/providers.go`, `internal/httpapi/pricing.go`, and
  `web/src/lib/providers.ts` / `web/src/lib/providerIcons.ts`.
- Built-in providers are always listed in the admin panel, even with no
  accounts. Custom providers may not shadow a built-in name.
- Catalog fetches are bounded by `backend.DefaultFetchTimeout`
  (20 seconds) and cached stale-while-revalidate for 5 minutes in the
  CodeBuddy engine. A cold or failing catalog can still make the first
  admin/providers request slow; production already hit this with
  CodeBuddy.

Reported by external sources on 2026-12-15; the live spike the same
evening confirmed or refuted most of these (see "Live spike
findings" below). Items the spike did not settle stay marked:

- WorkBuddy International's gateway base is
  `https://www.workbuddy.ai`, with chat at `/v2/chat/completions`
  (streamed only) and the account catalog at `GET /v3/config`.
- Sign-in follows the same browser-URL plus
  `/v2/plugin/auth/token` polling shape as CodeBuddy.
- WorkBuddy also issues profile API keys
  (`https://www.workbuddy.ai/profile/keys`). Community clients send
  such a key as both `X-API-Key` and `Authorization: Bearer`, with
  `X-User-Id: anonymous_<last 8 characters of the key>`.
- The international Free plan includes selected models (Auto, Hy4,
  Hy3, DeepSeek-V4.1-Flash, GLM-5.3, Kimi-K3 at the time of writing);
  GPT/Gemini/Grok series models are paid-plan only. Catalog presence
  does not prove a given account can call a model.
- `/v3/config` mixes chat models with non-chat entries (completion-only,
  small, image, audio backends). The China build serves some Claude
  models over Anthropic Messages; WorkBuddy AI reportedly has no
  `/v1/messages` route, so every model stays on chat completions.
- Comparable routers confirm the OAuth path (9router-X changelog and
  OmniRoute provider reference / release notes, checked 2026-12-15):
  both onboard WorkBuddy with an OAuth device flow — the router requests
  a state / sign-in link, the operator signs in with Google or GitHub in
  the browser, and the router polls for the token. Neither treats a
  pasted profile API key as the primary path. This is the evidence
  behind Adrian's 2026-12-15 onboarding decision below.
- OmniRoute reports the authenticated `GET /v3/config` catalog carries
  roughly 22 chat models and that there is no OpenAI-shaped `/models`
  endpoint (`/v1/models` and `/v2/models` both 404 upstream). Discovery
  therefore has exactly one source, which strengthens the design below:
  bounded `/v3/config` fetch plus a fallback catalog, never a `/models`
  probe.
- OmniRoute also reports the gateway accepts only single-turn requests:
  replayed conversation history from the second turn on is rejected with
  generic business codes (`11148` tool_call_sequence_broken, `11155`
  reasoning content from the previous turn must be passed back, `11128`
  illegal API invocation from an unapproved channel, `11101` non-stream
  rejected). See "Strict chat history" below; every detail there is a
  spike-verification target.
- WorkBuddy (international) and CodeBuddy CN are separate products —
  different host, account system, and catalog, and a credential from one
  is not valid on the other. The OAuth module must therefore never be
  aliased in a way that points the state request at the wrong host and
  mints the wrong credential; host and identity come from the profile,
  and a test proves it (see Testing).
- OmniRoute once shipped the WorkBuddy device-flow backend without a
  login tab in its dashboard modal, leaving the provider impossible to
  sign in from the UI. Lesson adopted here: the panel login flow is part
  of the acceptance criteria, not an accessory — backend endpoints
  without a reachable panel path do not count as done.

### Live spike findings (2026-12-15 evening, operator account)

Sanitized fixtures live in `docs/specs/workbuddy-spike/fixtures/`.
Confirmed live:

- **Sign-in:** `POST /v2/plugin/auth/state?platform=CLI&nonce=...`
  returns `{state, authUrl}`; the operator signed in in the browser
  and polling `GET /v2/plugin/auth/token?state=...` returned
  `accessToken`, `refreshToken`, `expiresIn`, `refreshExpiresIn`,
  `domain`, `scope`, `sessionState`, `tokenType`. Device flow works
  exactly as designed.
- **Catalog identity gate:** `GET /v3/config` with a generic
  User-Agent is rejected `400` / business code `12403`
  ("check ua, get coding copilot version error"). With the
  app-shaped User-Agent
  `WorkBuddy/5.5.4 WorkBuddy AI/5.5.4 CLI/2.137.1` plus
  `X-IDE-Type: CLI`, `X-IDE-Name: CLI`, `X-IDE-Version: 2.137.1`,
  `X-Domain: www.workbuddy.ai`, `X-Product: SaaS`, it returns 200.
  `data.agents[]` carries a `cli` agent whose `models[]` includes
  `auto`, `deepseek-v4.1-flash`, `deepseek-v4.1-flash-sg`,
  `hy4flash-free`, and paid-plan GPT/Grok entries. There is no
  `auto-chat` ID in the WorkBuddy catalog.
- **Chat:** streamed `POST /v2/chat/completions` for
  `deepseek-v4.1-flash` returns 200. Conversation headers are
  mandatory: without `X-Conversation-ID` /
  `X-Conversation-Request-ID` / `X-Conversation-Message-ID` /
  `X-Request-ID` the gateway rejects with `400` / code `11128`
  (channel verification). The full header set in fixture
  `03-chat-text.json` (app UA, IDE headers, `X-Agent-Intent: craft`,
  domain/product, account user ID) passes.
- **Tool calls:** full round trip works. Fragments arrive split
  (name in the first fragment, argument JSON in following fragments,
  same index), and replaying assistant `tool_calls` + `role: "tool"`
  is accepted; the final answer used the tool result. One replay
  shape was rejected `400` / code `11133`: fixture `04` replayed the
  first fragment verbatim (empty `arguments`, plus an `index`
  field), while fixture `07b` — complete argument JSON, no `index`
  — passed. The engine's wire conversion already emits the `07b`
  shape (accumulated arguments, empty becomes `{}`, no index).
- **Strict history refuted for the tested account/model:**
  multi-turn text replay, replayed tool round trip, and prior-turn
  reasoning omitted or passed back as `reasoning_content` /
  `reasoning` / `thinking` all returned 200. Codes `11148` and
  `11155` were not reproduced. Non-streaming is rejected as
  reported: `400` / code `11101`. The engine always streams
  upstream, so that rejection is unreachable in normal operation.
- **No models endpoint:** `/v1/models` and `/v2/models` both 404.
  A garbage token against `/v3/config` returns 401.

Still unconfirmed after the spike: the exact entitlement-error
shape (no paid-model call was captured), real quota-exhaustion
shape, refresh-token behavior/expiry handling, profile API keys
(phase 2, not exercised), `data.models[]` metadata fields
(non-chat/disabled markers), non-empty reasoning deltas (fixtures
carry an empty `reasoning_content` field), and chat against `auto`,
`deepseek-v4.1-flash-sg`, or `hy4flash-free` (catalog presence
only).

## Goals

1. `workbuddy/<model>` routes to WorkBuddy AI accounts, with the same
   OpenAI Chat, Anthropic Messages, and Responses surfaces every other
   provider gets through `internal/multi` and `internal/completions`.
2. Multiple WorkBuddy accounts rotate like CodeBuddy accounts do:
   quota/auth failure before any output moves to the next account;
   failure after output started never retries silently.
3. The admin panel lists `workbuddy` as a built-in OAuth provider even
   before the first account exists, and a custom provider cannot claim
   the name.
4. Model discovery is account-scoped and promotion-aware enough to
   surface `deepseek-v4.1-flash` (and its `-sg` variant if the account
   catalog advertises it) without hard-coding a promise that it is
   free for every account.
5. A slow or dead WorkBuddy upstream cannot stall admin endpoints the
   way CodeBuddy did: discovery is time-bounded well below 20 seconds,
   failures serve the fallback catalog, and stale catalogs keep
   serving while refresh runs in the background.
6. Existing `codebuddy` behavior, stored accounts, model IDs, and
   usage attribution are unchanged.
7. An operator can sign in a WorkBuddy account entirely from the admin
   panel via the OAuth device flow, with no CLI, no hand-edited account
   store, and no pasted key. The login framework is generic so the other
   built-in OAuth providers (`codebuddy`, `antigravity`, `codex`,
   `qoder`, `kiro`, `verboo`) can adopt it later; WorkBuddy is the first
   implementation.

## Non-goals

- The China build (`workbuddy.cn` / `copilot.tencent.com`) and
  enterprise SSO hosts. One provider, one edition: international.
  A second edition, if ever wanted, is a separate provider ID
  (`workbuddy-cn`) with its own spec, because accounts, credits,
  catalogs, and the Claude Messages route differ.
- Reading or decrypting the WorkBuddy desktop app's credential files.
  Sign-in goes through the browser flow or a profile API key the user
  pastes deliberately.
- WorkBuddy office-agent features: tasks, connectors, skills market,
  document generation, TTS/ASR (`/agenttool/v1/*`), image/video models.
  Chat completions only.
- Guaranteeing any promotion. "Free through 2026-12-31" is upstream
  marketing state, not a router invariant; the router reports what
  the account catalog says and lets upstream accept or reject calls.
- Wiring every built-in OAuth provider into the panel login flow in
  this change. The framework (endpoints, state handling, panel dialog)
  is designed generically in v1, but WorkBuddy is the only provider
  implemented and verified; `codebuddy`, `antigravity`, `codex`,
  `qoder`, `kiro`, and `verboo` adopt it in follow-ups, one verified
  provider at a time. Today `CodeBuddyEngine.Login` exists with no
  caller — there is no login CLI and the panel cannot sign in built-in
  OAuth providers — so this framework is new surface, scoped as above.
- Profile API-key onboarding as a v1 requirement. It remains a
  documented secondary / phase-2 option (see "API-key accounts");
  v1 neither blocks on it nor ships a paste-a-key form.

## Design decision: one shared buddy engine, two profiles

Extract the protocol implementation from
`internal/providers/codebuddy` into a shared package,
`internal/providers/buddy`, parameterized by a profile:

```go
type Profile struct {
    ProviderID   string   // "codebuddy" | "workbuddy"
    DisplayName  string   // "CodeBuddy" | "WorkBuddy"
    BaseURL      string   // https://www.codebuddy.ai | https://www.workbuddy.ai
    UserAgent    string
    DefaultModel string
    Fallback     []string // fallback catalog model IDs
    Aliases      map[string]string
    AgentName    string   // /v3/config agent whose models are chat models
    IDEVersion   string   // X-IDE-Version app identity; empty = CodeBuddy legacy headers
}
```

`internal/providers/codebuddy` becomes a thin wrapper exposing
`NewCodeBuddyEngine` with the CodeBuddy profile, preserving its public
surface (`ModelID`, engine type alias if needed) so `main.go`,
`internal/multi`, and existing tests keep working.
`internal/providers/workbuddy` is the same wrapper shape with the
WorkBuddy profile.

Rationale: the two gateways share sign-in, catalog, chat, SSE parsing,
tool-call accumulation (including the reused-index-0 parallel-call
quirk), message conversion, quota tracking, and account rotation.
Copying roughly 800 lines would double every future protocol fix.
The profile keeps the genuinely different parts — host, identity
strings, default model, fallback catalog, agent selection — explicit
and testable.

If the validation spike finds a wire-level difference that a profile
cannot express (different auth payload, different chat envelope), the
fallback is a copied package with the difference documented in this
spec's revision history. That is the exception, not the plan.

## Account onboarding (decided 2026-12-15)

Review finding: the engine's browser sign-in is dead code today.
Nothing calls `Login` — no CLI subcommand, no admin endpoint, no panel
flow — and engines are only constructed at boot for providers that
already have stored accounts. A WorkBuddy provider that ships without
an onboarding path can only be used by hand-editing the account store
and restarting, which fails the acceptance criteria below.

**Decision (Adrian, 2026-12-15): the primary v1 path is the OAuth
device flow from the admin panel**, matching how 9router and OmniRoute
onboard WorkBuddy. Profile API keys are demoted to a secondary /
phase-2 option. The options considered were:

- **(a) Panel OAuth device flow (chosen, v1).** Admin endpoints start
  the state/poll flow and return the auth URL to the panel; the
  operator signs in with Google or GitHub in the browser; the server
  polls upstream for the token and stores the account. Designed once
  as a generic framework for built-in OAuth providers, implemented and
  verified first for WorkBuddy.
- **(b) Panel API-key onboarding (secondary / phase 2).** The operator
  creates a profile key at `workbuddy.ai/profile/keys` and pastes it
  into the panel. Smaller, but it is not how comparable routers onboard
  this provider, it asks the operator to handle a long-lived secret,
  and it would still leave every OAuth built-in without a login path.
  Kept as a documented fallback if the spike shows the device flow is
  unusable from a server deployment.
- **(c) Documented manual import (rejected).** Operator inserts the
  account into `seavx.db`/`auth.jsonc` by hand and restarts. Zero code,
  poor product; not acceptable even as a stopgap now that (a) is
  chosen.

### Panel OAuth framework

Generic shape, provider-parameterized; WorkBuddy is the first provider
wired into it:

- `POST /v1/admin/providers/{name}/login` starts a login attempt for a
  built-in OAuth provider. The server asks the provider engine for a
  sign-in state and auth URL, records a pending attempt, and returns
  `{attempt_id, auth_url, expires_at}`. The panel opens `auth_url` for
  the operator and shows a waiting state.
- `GET /v1/admin/providers/{name}/login/{attempt_id}` reports attempt
  status: `pending`, `complete` (with the stored account's label, never
  the credential), `expired`, or `failed` (with a sanitized reason).
  The panel polls this; the server-side poller talks to upstream, so
  closing the panel tab does not strand a half-finished login — the
  attempt either completes and stores the account or expires.
- `DELETE /v1/admin/providers/{name}/login/{attempt_id}` cancels a
  pending attempt; the server stops polling upstream and discards the
  state.
- Endpoint names carry no hyphens beyond the existing admin convention
  and sit behind the same auth as every other admin route: master key
  or admin session only. Tenant keys can never start, poll, or cancel a
  login. Starting a login is an audited admin action.
- State security: the upstream `state` value and the router's
  `attempt_id` are single-use and short-lived (attempt lifetime matches
  the upstream poll window, at most 5 minutes). An attempt is bound to
  the provider it was started for — a WorkBuddy attempt can only ever
  store a `workbuddy` account, never a CodeBuddy one, which is the
  concrete guard against the wrong-host aliasing failure. Auth URLs
  and states are never logged, never returned after the start response,
  and a completed or expired attempt cannot be replayed. Concurrent
  attempts for the same provider are allowed but independent; completing
  one does not complete another.
- Panel UX is part of the deliverable, per the OmniRoute lesson above:
  the Providers page offers "Sign in" on the WorkBuddy card (including
  at zero accounts), opens the auth URL, shows pending / complete /
  expired / failed states, and refreshes the account list on completion
  without a manual reload. A backend that works with no reachable
  panel path is not done.
- Restart semantics, stated honestly: accounts added while the server
  runs are picked up live only if the login completion registers /
  reconciles the engine (custom providers already do this via
  `ProviderSync`; built-ins currently do not). V1 should reconcile the
  WorkBuddy engine on login completion so the first sign-in works
  without a restart; if the spike or implementation shows that is not
  feasible in scope, the panel and docs must say "restart required"
  explicitly instead of implying live activation, and the acceptance
  criteria record which behavior shipped.

## Upstream contract

All paths are relative to `https://www.workbuddy.ai`. The live spike
of 2026-12-15 confirmed the items marked as such; sanitized fixtures
are in `docs/specs/workbuddy-spike/fixtures/`.

### Sign-in (OAuth-style browser flow)

- `POST /v2/plugin/auth/state?platform=CLI&nonce=<nonce>` returns
  `{code, msg, data: {state, authUrl}}`.
- The operator opens `authUrl`, signs in, and the engine polls
  `GET /v2/plugin/auth/token?state=<state>` every 5 seconds for up to
  5 minutes until `data.accessToken` is present.
- Stored account: `Provider: "workbuddy"`, access token, refresh
  token, email/account ID/expiry decoded from JWT claims when present,
  falling back to `expiresIn` and the token response's `domain`.
- Re-login with the same email replaces that account in place; other
  providers' accounts in the store are untouched.
- No auto-refresh in v1, matching CodeBuddy: an expired token surfaces
  as an auth error, rotates to the next account, and the operator
  signs in again. If the spike proves a refresh endpoint, it is a
  follow-up, not a launch blocker.
- Auth headers mirror CodeBuddy's (`X-No-Authorization`,
  `X-No-User-Id`, `X-No-Enterprise-Id`, `X-No-Department-Info`,
  `X-Domain: www.workbuddy.ai`, `X-Product: SaaS`, profile
  User-Agent), with B3 tracing headers on the poll request. The live
  sign-in succeeded with this family of headers; which individual
  headers are strictly required was not isolated, and no smaller set
  is claimed.

### API-key accounts (secondary / phase 2, same spec)

Profile API keys are a second credential kind for the same provider,
kept as a fallback behind the panel OAuth flow decided above:

- Detected by prefix (`ck_` / `pt_` as issued by the profile page;
  exact prefixes confirmed in the spike). Stored in the existing
  `AccessToken` field; no schema change.
- Sent as `X-API-Key: <key>` and `Authorization: Bearer <key>`, with
  `X-User-Id: anonymous_<last 8 chars>` unless the account carries an
  explicit account ID.
- Catalog for API-key accounts still comes from `GET /v3/config`
  when the key kind supports it; otherwise the fallback catalog
  serves and chat errors are authoritative.
- API-key support ships only if the spike verifies it end to end, and
  only after the OAuth panel flow. OAuth sign-in is the v1 path; the
  spec does not block v1 on keys, and no paste-a-key form ships in v1.

### Model discovery

- `GET /v3/config` with the account credential — the only catalog
  source; `/v1/models` and `/v2/models` 404 live. The request must
  carry the app identity (User-Agent
  `WorkBuddy/5.5.4 WorkBuddy AI/5.5.4 CLI/2.137.1`, `X-IDE-Type/Name:
  CLI`, `X-IDE-Version: 2.137.1`, `X-Domain`, `X-Product: SaaS`) or
  upstream rejects it `400` / code `12403`. Parse
  `data.agents[].models` for the profile's agent (`cli`, confirmed)
  and `data.models[]` metadata (`id`, `name`, `disabled`); which
  capability/promotion fields exist remains unconfirmed.
- Filter, in order: drop disabled entries; drop entries the metadata
  marks as non-chat (no tool support, image/audio/completion-only,
  custom endpoint/protocol/key entries); de-duplicate; keep upstream
  order. A model the account cannot actually call may still list —
  that matches every other provider — but a model that cannot serve
  chat at all must not list.
- Preserve exact upstream IDs, including suffixes such as `-sg`.
  Aliases only where upstream naming is unstable, recorded in the
  profile with a test.
- Cache per engine for 5 minutes, stale-while-revalidate, exactly like
  CodeBuddy. Discovery tries accounts in rotation until one succeeds.
- **Timeout:** discovery has a **total** budget of 5 seconds across
  all account attempts (configurable in tests), not 5 seconds per
  account and not the 20-second `backend.DefaultFetchTimeout`. The
  shared `backend.Catalog` currently wraps fetches in that 20-second
  default, so the profile timeout must be enforced inside the fetch
  function or `Catalog` must grow a timeout option — either way, a
  test proves the bound with multiple hanging accounts. On timeout
  or error with no cached catalog, serve the fallback catalog and
  log one warning per refresh, not per request.
- Fallback catalog (spike-adjusted): `auto`,
  `deepseek-v4.1-flash`, `deepseek-v4.1-flash-sg`, `hy4flash-free` —
  only IDs the live catalog advertised. The pre-spike guesses
  (`auto-chat`, `hy4-preview`, `hy3`, `glm-5.3`, `kimi-k3`) were
  removed as unproven, and paid-plan GPT/Grok catalog entries stay
  out. Fallback entries are a routing convenience, never a claim of
  account entitlement.
- Default model: `auto`, the exact upstream-picked catalog ID.
  `deepseek-v4.1-flash` stays one explicit `workbuddy/` prefix away,
  so promotion expiry cannot silently change the default's cost.
  Chat against `auto` itself was not exercised in the spike.

### Chat

- `POST /v2/chat/completions`, always `"stream": true` upstream
  regardless of the client surface; the engine aggregates for
  non-streaming clients and forwards deltas for streaming ones.
- Request mapping matches CodeBuddy: OpenAI wire messages with a
  synthesized leading system message when the conversation does not
  start with one, OpenAI tool definitions, `tool_choice`,
  `temperature`, `max_tokens`, `reasoning_effort` passed through when
  set. Tool history is assistant `tool_calls` plus `role: "tool"`
  results; Anthropic-style `tool_use` blocks are converted, never
  forwarded raw.
- Headers (live-confirmed set): bearer, `X-Conversation-ID`,
  `X-Conversation-Request-ID`, `X-Conversation-Message-ID`,
  `X-Request-ID` (mandatory — missing them is `400` / code `11128`),
  `X-Agent-Intent: craft`, `X-IDE-Type/Name: CLI`,
  `X-IDE-Version: 2.137.1`, `X-Domain: www.workbuddy.ai`,
  `X-Product: SaaS`, `X-User-Id`, and the app-shaped profile
  User-Agent.
- Response parsing matches CodeBuddy: SSE `data:` frames, content
  deltas, tool-call fragments with reused index 0 disambiguated by
  call ID, finish-reason mapping (`stop` / `length` / `tool_calls`),
  usage with cached and reasoning token details.
- Reasoning/thinking deltas: spike fixtures carry an empty
  `reasoning_content` field on deltas and no non-empty reasoning was
  observed, so the engine maps `reasoning_content`/`reasoning` to
  the thinking delta when present and passes content through
  untouched otherwise.
- Images: forward image parts in the same OpenAI shape CodeBuddy
  accepts today; a model without vision rejecting them is an upstream
  error, not a router conversion problem.
- Cancellation: client disconnect cancels the upstream request via
  context; a cancelled request never rotates accounts.

### Strict chat history (spike-verified 2026-12-15)

OmniRoute reported the WorkBuddy gateway accepts only single-turn
requests. The live spike refuted that for the tested account and
`deepseek-v4.1-flash`: multi-turn text, a replayed tool round trip,
and reasoning omitted or passed back all completed. Of the reported
codes, `11128` reproduced only as missing conversation headers and
`11101` as the non-stream rejection; `11148`/`11155` did not
reproduce. The transform below therefore ships as normalization and
defensive terminal mapping, not as a single-turn workaround:

- `11148` tool_call_sequence_broken — tool-call / tool-result sequence
  in replayed history rejected.
- `11155` reasoning content from the previous turn must be passed back
  — prior-turn reasoning omitted (or present in a shape upstream does
  not accept).
- `11128` illegal API invocation from an unapproved channel — request
  shape or channel fingerprint not recognized as an approved client.
- `11101` non-stream rejected — `"stream": true` missing upstream;
  already guaranteed by the Chat section, listed here so the mapping
  is explicit.

Design, as shipped after the spike:

- The engine owns a history transform for the WorkBuddy profile (a
  profile flag on the shared buddy engine, inert for CodeBuddy unless
  its gateway proves to need it): normalize replayed history into the
  shape upstream accepts — strict tool-call sequencing (every assistant
  `tool_calls` entry answered by its `role: "tool"` results before the
  next assistant turn, orphaned results dropped or folded), prior-turn
  reasoning passed back in the exact field upstream expects when the
  client supplied it, and no history element forwarded in a shape the
  spike showed being rejected.
- Where a history cannot be made acceptable, the router states the
  limit honestly: a clear, provider-prefixed error naming the
  constraint, never a silent history truncation that changes the
  conversation's meaning, and never a retry loop against a
  deterministic rejection. Single-turn-only is not a v1 limit: the
  spike proved multi-turn replay completes.
- These codes classify as malformed-request / terminal in the error
  mapping below: no account rotation (every account would reject the
  same history), no combo failover masking, and the surfaced message
  keeps the upstream code so operators can recognize the class.
- Tests: fixture-driven transform cases (multi-turn text, tool round
  trip replayed, reasoning present / absent, orphaned tool result),
  plus error-mapping cases for each code above. Live multi-turn
  verification is an acceptance criterion, not a hope.

### Errors, quota, rotation

- Classification reuses `backend.IsQuotaError` / `IsAuthError`, plus
  WorkBuddy business codes found in the spike (for example channel
  validation or promotion-ineligibility codes) mapped explicitly:
  quota/credit exhaustion → quota; expired/invalid credential →
  auth; model not entitled on this plan → terminal for that account
  but rotatable to the next account, since plans differ per account;
  malformed request → terminal, no rotation. The strict-history codes
  (`11148`, `11155`, `11128`, `11101`) map explicitly to that terminal
  class with the upstream code preserved in the surfaced message; they
  are never treated as quota/auth, so they cannot trigger rotation or
  mark a healthy account limited.
- Rotation rule is CodeBuddy's: try each account at most once;
  rotate only on quota/auth/entitlement failure before any output;
  never rotate after the first content or tool-call delta.
- Quota reporting uses `backend.QuotaTracker` like CodeBuddy
  (ready/limited per account from observed errors). A live credits
  endpoint, if the spike finds one, is a follow-up; v1 does not
  invent credit numbers.
- Upstream error bodies are surfaced in the router's standard error
  shape with the provider name prefixed; credentials, tokens, and
  full request headers never appear in errors or logs.

## Router integration

Registration points, mirroring `codebuddy` exactly:

- `main.go`: account bucket `workbuddy`, engine construction when
  accounts exist, `multi.WorkBuddy` assignment, providers-ready log
  line. Default model handling matches CodeBuddy (operator
  `-default-model` wins, else profile default).
- `internal/multi/multi.go`: `WorkBuddy` field; named resolution
  (`workbuddy/<model>`), bare-ID fallback chain position immediately
  after CodeBuddy, model-ID normalization, provider listing, quota
  listing, default-model resolution, usage attribution, and the
  builtin-name set used for bare-ID attribution. Bare IDs that both
  buddy providers serve resolve to CodeBuddy first (existing behavior
  must not change for current users); `workbuddy/` prefix is the
  unambiguous path and the documented one.
- `internal/httpapi/admin.go`: `{"workbuddy", "oauth"}` in
  `builtinProviders`, so a fresh router lists it with zero accounts.
  Plus the generic panel login endpoints from "Panel OAuth framework"
  (`POST`/`GET`/`DELETE` under
  `/v1/admin/providers/{name}/login`), master/session-only and audited,
  with WorkBuddy as the first provider wired in.
- `internal/httpapi/providers.go`: `workbuddy` in
  `builtinProviderNames`, so a custom provider cannot shadow it.
- `internal/httpapi/pricing.go`: add `workbuddy/` to
  `priceProviderPrefixes`. That list is not zero-pricing: it strips
  the provider prefix so usage costing can price the bare model ID
  from the price table, exactly as `codebuddy/` does today.
- `web/src/lib/providers.ts`: add `workbuddy` to `OAUTH_PROVIDERS`.
  `web/src/lib/providerIcons.ts`: map `workbuddy` to an icon asset;
  reuse the CodeBuddy international icon only if no WorkBuddy asset
  exists, and note the reuse in the PR.
- `internal/auth/auth.go`: add `workbuddy` to the bearer-token
  providers in `sameAccount`, so account identity is keyed by access
  token/API key like CodeBuddy instead of falling through to
  refresh-token comparison (which would merge distinct API-key
  accounts whose refresh tokens are both empty).
- Docs: `skills/seavxrouter/references/providers.md` gains a
  `workbuddy` row and adapter note;
  `skills/seavxrouter/references/configuration.md` gains the
  `workbuddy/` prefix wherever `codebuddy/` is listed; `README.md`
  provider list if it enumerates providers; `DISCLAIMER.md`
  trademark list gains WorkBuddy alongside CodeBuddy.
- Embedded panel: any `web/` change requires rebuilding the embedded
  dist that CI checks. Repo resource rules forbid agent builds
  without asking, so the rollout plan must name who rebuilds dist
  and when; a PR with stale dist is not done.
- Provider disable/enable, hidden models, combos, tenant keys, and
  usage accounting work through existing mechanisms with no
  WorkBuddy-specific code. A disabled WorkBuddy provider's catalog is
  not fetched.
- Named resolution (`workbuddy/<model>`) calls `HasModel`, which
  consults the catalog. With discovery down, only fallback-catalog
  models resolve; a real upstream model outside the fallback list
  404s until discovery recovers. That matches CodeBuddy today, but
  the fallback list is therefore part of the routing contract; the
  spike trimmed it to IDs the live catalog actually advertised.

## Security and terms

- This is an unofficial client of an account gateway, same posture as
  CodeBuddy: the operator's own account, their own credits, no
  credential sharing, no multi-tenant resale of a single account.
  The README/disclaimer wording for CodeBuddy applies unchanged.
- Tokens and API keys live only in the existing account store
  (`seavx.db` / legacy `auth.jsonc`) with its current protections.
  Nothing credential-shaped goes into logs, fixtures, this spec, or
  test data; spike captures are sanitized before they become
  fixtures.
- Sign-in URLs and states are single-use and short-lived; the engine
  never logs the auth URL with its state parameter. Panel login
  attempts are master/session-only, provider-bound, audited, and
  expire with the upstream poll window; a tenant key can never start,
  observe, or cancel a login.
- The router binds no new ports and exposes no new unauthenticated
  surface. Admin listing of a zero-account WorkBuddy provider reveals
  only the provider name and auth type, like every other built-in.

## Observability

- Structured logs follow CodeBuddy's: discovery failure with fallback
  (once per refresh), account rotation with account label (email or
  masked key suffix, never the credential), login completion with
  account count.
- Usage rows attribute provider `workbuddy` and the exact upstream
  model ID, so promotion-period DeepSeek traffic is separable from
  CodeBuddy's in the usage page.
- `Check` verifies each account against `GET /v3/config` and reports
  per-account latency and error, isolating dead accounts.

## Testing

Unit tests live with the shared engine and both wrappers; CodeBuddy's
existing suite must pass unchanged against the extracted engine.

New coverage, minimum:

1. Profile wiring: WorkBuddy engine hits `www.workbuddy.ai` paths,
   sends `X-Domain: www.workbuddy.ai`, stores accounts under provider
   `workbuddy`, and never touches CodeBuddy accounts in the same
   store.
2. Sign-in: state → poll → token happy path; poll timeout; upstream
   error code; re-login replaces same-email account; JWT claim
   extraction and `expiresIn` fallback. Panel framework: start returns
   auth URL once, status transitions pending → complete / expired /
   failed, cancel stops upstream polling, attempt is provider-bound and
   single-use, tenant keys are refused on every login endpoint, and a
   WorkBuddy attempt can never store a CodeBuddy account (wrong-host
   aliasing guard).
3. Discovery: agent model selection, disabled/non-chat filtering,
   `-sg` ID preservation, de-duplication, fallback catalog on error,
   5-second timeout bound (fake clock or short test timeout), stale
   catalog served during refresh failure.
4. Chat: streamed content aggregation and delta forwarding, tool
   calls including parallel reused-index fragments, usage/cached/
   reasoning tokens, finish reasons, synthesized system message,
   image parts, upstream SSE error frame, client cancellation.
   Strict history: multi-turn replay transform fixtures (text history,
   replayed tool round trip, reasoning present / absent, orphaned tool
   result) and terminal error mapping for `11148` / `11155` / `11128` /
   `11101` with no rotation.
5. Rotation: quota/auth/entitlement failure rotates before output;
   no rotation after first delta; malformed-request failure does not
   rotate; all-accounts-exhausted returns the last error.
6. API-key accounts (if phase 2 ships): prefix detection, header
   pair, `anonymous_<suffix>` user ID, catalog fallback.
7. Router integration: `workbuddy/<model>` resolution, bare-ID
   precedence unchanged (CodeBuddy before WorkBuddy), disabled
   provider excluded everywhere, admin listing with zero accounts,
   custom-provider name shadowing rejected, usage attribution.
8. Web: provider auth-type classification and icon mapping tests
   touched-file only, per repo resource rules; plus the panel login
   dialog states (start, pending, complete, expired, failed, cancel)
   in the touched test file.

Verification commands follow repo rules: `gofmt -l .`, `go vet ./...`,
targeted `go test` for touched packages, and the touched web test
file only. No builds or full suites without asking.

## Acceptance criteria

1. From a fresh router with zero WorkBuddy accounts, the operator
   signs in entirely from the admin panel (Sign in on the WorkBuddy
   card → browser Google/GitHub login → account appears), with no CLI,
   no hand-edited store, and no pasted key; whether activation is live
   or needs a restart matches what the panel states.
2. With a signed-in WorkBuddy account, `GET /v1/models` lists
   `workbuddy/deepseek-v4.1-flash` (or the account's exact advertised
   ID) and a chat completion against it streams and completes with
   usage recorded under provider `workbuddy`.
3. The same request through Anthropic Messages and Responses surfaces
   works, including a tool-calling round trip.
4. With WorkBuddy upstream unreachable, admin providers endpoint
   responds in under 6 seconds and the fallback catalog serves;
   CodeBuddy behavior is byte-identical to before the refactor
   (existing tests green, no stored-account migration).
5. A fresh router with no accounts lists WorkBuddy as a built-in
   OAuth provider in the panel; `POST /v1/admin/providers` with name
   `workbuddy` is rejected as a built-in shadow.
6. Quota exhaustion on one WorkBuddy account rotates to the next
   account; exhaustion on all accounts returns a quota-classified
   error that combo routing can fail over from.
7. A multi-turn conversation (second turn replaying history, including
   a tool round trip) completes — proven live in the spike — and any
   request-shape rejection surfaces as the documented,
   provider-prefixed terminal error, never a generic
   transport-looking failure, silent history truncation, or rotation
   across accounts.
8. No credential, token, or auth-state value appears in logs, errors,
   fixtures, or the PR diff.

## Rollout

1. **Spike (done 2026-12-15 evening):** sign-in, catalog identity
   gate (`12403`), streamed chat, tool round trip, strict-history
   variants, non-stream rejection (`11101`), missing-header
   rejection (`11128`), and garbage-token 401 captured as sanitized
   fixtures; findings recorded above and folded into the profile.
   Entitlement error, quota exhaustion, refresh behavior, and
   API-key captures remain open follow-ups, none blocking v1.
2. Extract shared `buddy` engine; CodeBuddy wrapper; existing tests
   green. This step is behavior-preserving and reviewable alone.
3. Generic panel OAuth login framework (admin endpoints + panel
   dialog), wired first for WorkBuddy; live-activation vs restart
   semantics implemented and stated in the panel.
4. WorkBuddy profile + registration points + web classification,
   including the strict-history transform the spike justified.
5. Live verification on the operator's deployment: panel sign-in from
   zero accounts, catalog, chat on all three surfaces, multi-turn
   replay, disable/enable, admin latency with upstream blocked.
6. Docs and disclaimer updates in the same PR as registration.

Each step is its own commit; the PR is squash-merged with the repo's
`<type>: <description> #<PR_NUMBER>` subject rule. Nothing here
authorizes push, Ready, or merge without the operator's explicit
approval for that step.

## Open questions

- Which `data.models[]` metadata fields mark non-chat, disabled,
  paywalled, or promotion-free entries (agent name `cli` confirmed).
- Whether `deepseek-v4.1-flash` and `deepseek-v4.1-flash-sg` are
  distinct routes (region variants) or aliases; neither `-sg` nor
  `auto`/`hy4flash-free` chat was exercised in the spike.
- Exact entitlement-error and quota-exhaustion shapes; rotation
  classification for them is inferred, not captured.
- Refresh-token endpoint and lifetime; whether sign-in survives the
  reported one-year cap without re-login.
- Whether a usage/credits read endpoint exists that is safe to poll
  for quota reporting.
- Whether other models/plans enforce stricter history rules than
  `deepseek-v4.1-flash` did in the spike (`11148`/`11155` remain
  mapped defensively).
- Panel login framework adoption order for the remaining OAuth
  built-ins (`codebuddy`, `antigravity`, `codex`, `qoder`, `kiro`,
  `verboo`) after WorkBuddy proves the framework; each needs its own
  spike-verified sign-in shape.
- Whether `POST /v2/report` (client telemetry some community clients
  send after a chat) is required for credit accounting correctness.
  Default: do not send telemetry the router does not need; revisit
  only if credits misreport without it.
