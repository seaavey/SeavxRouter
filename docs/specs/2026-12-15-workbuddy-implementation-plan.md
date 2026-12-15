# Implementation Plan: WorkBuddy AI Provider

Status: Draft, 2026-12-15; not started. Companion to
`2026-12-15-workbuddy-provider-design.md` (the spec). This plan turns
the spec's rollout into executable stages; where the two disagree, the
spec wins and this plan gets corrected.
Base: `origin/main` at `e20d034` (re-check before Stage 1 starts; the
spec and this plan were written against that commit).

## How to use this plan

- Stages run in order. Each stage is one reviewable unit and, once
  approved, one commit. A stage does not start until the previous
  stage is VERIFIED (Stage 2 is the only partial exception; see
  Dependencies).
- Every stage follows the OhMySeaavx lifecycle:
  **BACKLOG → READY → IN_PROGRESS → REVIEW → VERIFIED → DONE**, with
  BLOCKED / CANCELLED as exits. No stage jumps IN_PROGRESS → DONE.
  DONE requires its acceptance criteria met; VERIFIED requires the
  evidence listed under "Evidence" to actually exist (command output,
  captured fixture, screenshot, measured latency), not a claim that it
  would pass.
- Roles, from OhMySeaavx: `seaavey-orchestrator` owns stage framing
  and verification; `backend-engineer` Stages 2–4 backend parts;
  `frontend-engineer` Stage 3 panel dialog and Stage 4 web parts;
  `code-reviewer` every stage's REVIEW step; `qa-engineer` Stage 5;
  `security-reviewer` Stage 1 fixture handling, Stage 3 login-state
  security, and Stage 6 diff scan.
- Approval gates are hard stops, not formalities. Nothing in this
  plan authorizes push, marking a PR Ready, merge, or deploy. Each of
  those needs Adrian's explicit approval for that exact step, asked
  at the moment it is needed. Silence is not approval.
- Repo resource rules apply throughout: no builds, dev servers, or
  whole web suites on Adrian's machine without asking first. Go
  verification is `gofmt -l .`, `go vet ./...`, and targeted
  `go test` for touched packages. Web verification is the touched
  test file only. The one planned exception is the embedded panel
  dist rebuild in Stage 6, which names who runs it and needs its own
  go-ahead.
- Sizes are qualitative (small / medium / large) relative to this
  codebase. No hour estimates; the promotion deadline in Risks is
  the only clock that matters.

## Stage map

| # | Stage | Size | Depends on | Spec acceptance |
|---|-------|------|------------|-----------------|
| 1 | Upstream validation spike (blocking) | Medium | Adrian's account | Gates all |
| 2 | Extract shared `buddy` engine | Large | Stage 1 verdict | 4 (CodeBuddy unchanged) |
| 3 | Generic panel OAuth login framework | Large | Stage 2 | 1, 8 |
| 4 | WorkBuddy profile + registration | Medium | Stages 2, 3 | 2, 3, 5, 6, 7 |
| 5 | Live verification | Medium | Stage 4 | 1–8 |
| 6 | Docs, dist rebuild, PR, squash merge | Small | Stage 5 | 8 |

---

## Stage 1 — Upstream validation spike (blocking)

Size: medium. Lifecycle entry: BACKLOG until Adrian confirms he has
a WorkBuddy International account he is willing to sign in with;
then READY.

Purpose: replace every "reported" claim in the spec with observed
evidence from Adrian's own account, before any engine code is
written. The spike produces sanitized fixtures that become test data
in Stages 2–4, and a written verdict on each open question it can
settle.

### Who does what

Needs Adrian (cannot be delegated):

- Own the WorkBuddy International account and perform the browser
  sign-in (Google or GitHub) when the spike reaches the auth URL.
  Credentials are never shared with Aksa; only the resulting
  sanitized captures are.
- Confirm the account's plan (Free or paid) so entitlement results
  are interpretable.
- Decide, from spike evidence, the operator questions listed under
  "Decisions" below — in particular whether single-turn-only history
  is an acceptable v1 limit if the transform cannot fix it.

Aksa does alone:

- Prepare the capture harness (throwaway script outside the repo, or
  manual requests) that records request/response pairs with
  credentials redacted at capture time, not afterwards.
- Run every capture except the browser sign-in itself, sanitize,
  analyze, and update the spec with findings.
- Verify the current `origin/main` base and re-check that the
  registration points named in the spec still exist as described.

### Captures, in order

1. **Sign-in state/poll.** `POST /v2/plugin/auth/state` response
   shape; Adrian signs in via the returned `authUrl`;
   `GET /v2/plugin/auth/token` poll responses (pending shape, final
   shape, field names for access/refresh token, expiry fields,
   domain). Record which request headers were actually required by
   retrying with the minimal set.
2. **Catalog.** Authenticated `GET /v3/config` full payload: agent
   names, which agent carries chat models, `data.models[]` metadata
   fields (disabled, capability, promotion, paywall markers), exact
   model IDs including any `-sg` variants, and the chat-model count
   (spec expects roughly 22). Confirm `/v1/models` and `/v2/models`
   upstream behavior once, then never probe them again.
3. **Streamed chat, text.** One `POST /v2/chat/completions` with
   `"stream": true`: SSE frame shapes, finish reason, usage tail
   (prompt/completion/cached/reasoning tokens), reasoning delta shape
   (separate field vs inlined in content), required header set,
   User-Agent that works.
4. **Streamed chat, tool call.** One tool-calling round trip:
   tool-call fragment shapes, whether the reused-index-0 quirk from
   CodeBuddy appears, tool-result acceptance on the following turn.
5. **Entitlement error.** Call a model the account's plan should not
   include (e.g. a GPT/Gemini/Grok-series model on Free): exact
   status, business code, body shape.
6. **Quota/auth error.** One invalid-credential request (garbage
   token, never Adrian's real one) for the auth-error shape. A real
   quota-exhaustion capture only if it happens naturally; do not
   burn credits to force one — if uncaptured, the spec keeps the
   CodeBuddy classification and Stage 4 tests it with fixtures.
7. **Strict chat history reproduction.** Replay multi-turn history
   exactly as an agent client sends it, one variable at a time:
   (a) two-turn plain text history; (b) history containing a tool
   round trip; (c) history with prior-turn reasoning omitted;
   (d) history with prior-turn reasoning passed back in each
   candidate field; (e) a non-stream request (expect `11101`).
   Record which of `11148` / `11155` / `11128` / `11101` actually
   occur, and — the important part — which replayed shape, if any,
   upstream accepts. This determines whether the Stage 4 transform
   is a normalization or an honest documented limit.
8. **API-key surface (light touch).** Confirm profile-key prefixes
   and whether a key can read `/v3/config`, only because the spec
   keeps keys as a phase-2 fallback. Do not build anything on it.

### Fixture sanitization

- Redact at capture: access/refresh tokens, auth state values,
  account email/ID, conversation/request IDs, any `anonymous_…`
  suffix. Replace with fixed placeholders (`<redacted-token>` etc.)
  so fixture diffs stay readable.
- Sanitized fixtures land in the repo only in Stage 4 as test data;
  during the spike they live outside the repo. `security-reviewer`
  scans them before they are committed anywhere (spec acceptance 8).
- Raw captures are deleted once sanitized versions exist. Nothing
  credential-shaped is pasted into chat, the spec, or this plan.

### Acceptance criteria

- Every capture above either exists as a sanitized fixture or is
  explicitly recorded as not obtainable, with why.
- Each spec open question the spike can settle is answered in the
  spec text: `/v3/config` agent name and metadata fields; `-sg`
  route vs alias; minimal header set and User-Agent; reasoning
  delta shape; strict-history verdict per code; business error
  codes for entitlement and auth.
- A go / no-go verdict is written down: profile-expressible
  differences (proceed as planned) vs wire-level differences a
  profile cannot express (spec's copied-package fallback, which
  re-sizes Stage 2 and needs Adrian's approval before proceeding).

### Decisions taken from spike results

- Default model: `auto-chat` (spec recommendation) vs
  `deepseek-v4.1-flash` — Adrian decides with the catalog in hand.
- Fallback catalog final list, confirmed to cover what a Free
  account actually gets (it is part of the routing contract).
- Strict history: transform design finalized, or single-turn-only
  accepted as a documented v1 limit, or provider delayed — Adrian's
  call, recorded in the spec.
- Whether a refresh endpoint exists; if yes, it is a follow-up, not
  a v1 blocker (spec), unless token lifetime is so short that
  re-login would be constant.

### Evidence for VERIFIED

- Sanitized fixture set + a short spike report (what was observed,
  per capture) attached to the stage record.
- Spec updated with findings, diff reviewed.
- Adrian's decisions above recorded in the spec, not just in chat.

Exit: BLOCKED if Adrian has no account or sign-in fails upstream;
the stage waits rather than substituting someone else's account or
community captures as evidence.

---

## Stage 2 — Extract shared `buddy` engine

Size: large (touches the whole CodeBuddy protocol implementation),
but behavior-preserving by construction. Depends on: Stage 1 verdict
that differences are profile-expressible. If Stage 1 finds otherwise,
this stage is re-planned before it starts.

Work:

- Move the protocol implementation from `internal/providers/codebuddy`
  to `internal/providers/buddy`, parameterized by the spec's
  `Profile` struct (provider ID, display name, base URL, User-Agent,
  default model, fallback catalog, aliases, agent name).
- `internal/providers/codebuddy` becomes a thin wrapper exposing
  `NewCodeBuddyEngine` with the CodeBuddy profile, preserving its
  public surface (`ModelID`, engine type alias if needed) so
  `main.go`, `internal/multi`, and existing tests keep working
  untouched wherever possible.
- No WorkBuddy code in this stage. No behavior change: same hosts,
  headers, catalog, fallback list, rotation, error classification.
- Existing CodeBuddy tests move with the engine or stay against the
  wrapper; they must pass unchanged in substance. Test edits are
  limited to import paths and construction, never to expectations.

Acceptance criteria:

- CodeBuddy behavior byte-identical: existing test suite green
  against the extracted engine, no stored-account migration, model
  IDs and usage attribution unchanged (spec acceptance 4, first
  half).
- The diff is reviewable alone: a reviewer can confirm "moved and
  parameterized, nothing else" without reading Stage 3/4 code.
- `gofmt -l .` clean, `go vet ./...` clean, targeted `go test` for
  touched packages green.

Evidence for VERIFIED: test command output, and `code-reviewer`
sign-off that the diff contains no behavioral change. Any
expectation change in a moved test is a stage failure, not a fix.

Risk inside the stage: the extraction is the largest diff in the
plan and the easiest place to smuggle in a subtle change. Mitigation
is the acceptance criteria above plus keeping this stage's commit
separate from everything else, so it can be reverted alone.

---

## Stage 3 — Generic panel OAuth login framework

Size: large (new admin surface + panel UX + security-sensitive state
handling). Depends on: Stage 2 (the engine's sign-in must be callable
through a profile), and Stage 1's confirmed sign-in shape.

Work, backend:

- Admin endpoints, provider-parameterized, no hyphens beyond the
  existing admin convention:
  - `POST /v1/admin/providers/{name}/login` — start an attempt,
    return `{attempt_id, auth_url, expires_at}` once.
  - `GET /v1/admin/providers/{name}/login/{attempt_id}` — status:
    `pending`, `complete` (account label only, never the
    credential), `expired`, `failed` (sanitized reason).
  - `DELETE /v1/admin/providers/{name}/login/{attempt_id}` — cancel;
    server stops polling upstream and discards the state.
- Server-side poller talks to upstream (5-second interval, at most
  5 minutes), so closing the panel tab does not strand a login: the
  attempt completes and stores the account, or expires.
- State security, exactly as the spec requires: upstream `state`
  and router `attempt_id` single-use and short-lived; attempt bound
  to the provider it was started for (a WorkBuddy attempt can only
  store a `workbuddy` account — the wrong-host aliasing guard);
  auth URL/state never logged and never returned after the start
  response; completed/expired attempts cannot be replayed;
  concurrent attempts independent.
- Auth: master key or admin session only, same as every admin
  route. Tenant keys are refused on all three endpoints. Starting a
  login is an audited admin action.
- Only providers wired into the framework accept login starts;
  WorkBuddy is the first and, in v1, the only one. Other OAuth
  built-ins (`codebuddy`, `antigravity`, `codex`, `qoder`, `kiro`,
  `verboo`) return a clear "not supported yet" rather than a
  half-working flow. The framework shape is generic; adoption is
  per-provider follow-up work with its own spike.
- Activation semantics: on login completion, reconcile/register the
  provider engine live (the way custom providers already do via
  `ProviderSync`) so first sign-in works without a restart. If that
  proves infeasible in scope, stop and record it: panel and docs
  must then say "restart required" explicitly, and spec acceptance 1
  records which behavior shipped. Implying live activation that does
  not happen is a stage failure.

Work, panel:

- Providers page: "Sign in" on the WorkBuddy card, including at
  zero accounts. Dialog (feature dialog placement and naming per
  repo web rules, `ResponsiveDialog`, four responsive modes) opens
  the auth URL, shows pending / complete / expired / failed states,
  offers cancel, and refreshes the account list on completion
  without a manual reload.
- The dialog states the activation semantics honestly (live, or
  restart required) in the operator's language.
- This UX is part of the deliverable, per the OmniRoute lesson in
  the spec: backend endpoints with no reachable panel path do not
  count as done.

Tests (spec Testing #2, panel-framework half):

- Start returns auth URL exactly once; status transitions
  pending → complete / expired / failed; cancel stops upstream
  polling; attempt is provider-bound and single-use; tenant keys
  refused on every login endpoint; a WorkBuddy attempt can never
  store a CodeBuddy account (wrong-host guard); unwired providers
  refuse cleanly.
- Panel dialog states in the touched web test file only.

Acceptance criteria:

- With a stubbed upstream, the full attempt lifecycle works through
  the real endpoints and the real panel dialog.
- `security-reviewer` sign-off on state handling: single-use,
  expiry, provider binding, no logging of URL/state, tenant-key
  refusal, audit entry.
- Spec acceptance 1's panel half is demonstrable; the live half is
  proven in Stage 5.

Evidence for VERIFIED: targeted Go test output, touched web test
output, dialog screenshots in pending and complete states, and the
security review note.

---

## Stage 4 — WorkBuddy profile + registration

Size: medium (many small, well-mapped touch points; the strict-
history transform is the only genuinely new logic). Depends on:
Stage 2 (shared engine) and Stage 3 (login framework to wire into).
Registration points can be prepared while Stage 3 is in REVIEW, but
the stage is not IN_PROGRESS until Stage 3 is VERIFIED, so the
login wiring is built on a settled framework.

Work:

- `internal/providers/workbuddy`: thin wrapper with the WorkBuddy
  profile — host `https://www.workbuddy.ai`, `X-Domain:
  www.workbuddy.ai`, spike-confirmed User-Agent, agent name,
  default model (Stage 1 decision), fallback catalog (Stage 1
  final list), aliases only where spike showed unstable naming.
- Registration, mirroring `codebuddy` exactly (spec, Router
  integration):
  - `main.go`: account bucket, engine construction, `multi.WorkBuddy`
    assignment, providers-ready log line, default-model handling.
  - `internal/multi/multi.go`: `WorkBuddy` field, `workbuddy/<model>`
    named resolution, bare-ID fallback immediately after CodeBuddy
    (bare IDs both providers serve still resolve to CodeBuddy first),
    normalization, provider/quota listing, default-model resolution,
    usage attribution, builtin-name set.
  - `internal/httpapi/admin.go`: `{"workbuddy", "oauth"}` in
    `builtinProviders` (listed at zero accounts); wire WorkBuddy
    into the Stage 3 login framework.
  - `internal/httpapi/providers.go`: `workbuddy` in
    `builtinProviderNames` (custom providers cannot shadow it).
  - `internal/httpapi/pricing.go`: `workbuddy/` in
    `priceProviderPrefixes` (prefix strip for usage costing, not
    zero-pricing).
  - `web/src/lib/providers.ts`: `workbuddy` in `OAUTH_PROVIDERS`.
    `web/src/lib/providerIcons.ts`: icon mapping; reuse the
    CodeBuddy international icon only if no WorkBuddy asset exists,
    and note the reuse in the PR.
  - `internal/auth/auth.go`: `workbuddy` in `sameAccount`'s
    bearer-token providers, so distinct accounts never merge on
    empty refresh tokens.
- Discovery: `GET /v3/config` only; spike-confirmed agent and
  metadata filtering (disabled and non-chat dropped, de-duplicated,
  upstream order kept, exact IDs including `-sg` preserved);
  5-minute stale-while-revalidate cache; **total** 5-second budget
  across all account attempts, enforced inside the fetch or via a
  `backend.Catalog` timeout option — a test with multiple hanging
  accounts proves the bound. Timeout/error with no cache serves the
  fallback catalog and logs one warning per refresh.
- Chat: streamed `POST /v2/chat/completions` always upstream;
  CodeBuddy request mapping, header set as spike-confirmed minimal;
  SSE parsing, tool-call accumulation, finish-reason mapping, usage
  with cached/reasoning details; reasoning deltas per spike shape;
  cancellation via context, never rotating on cancel.
- Strict chat history: implement exactly what Stage 1 justified —
  the history transform (tool-call sequencing, prior-turn reasoning
  pass-back, no rejected shapes forwarded) as a profile flag inert
  for CodeBuddy, or, if Adrian accepted single-turn-only, the
  documented provider-prefixed terminal error. Either way: no
  silent history truncation, no retry loop, codes `11148` / `11155`
  / `11128` / `11101` mapped terminal with the upstream code
  preserved, never classified quota/auth, never rotating accounts.
- Errors and rotation: spike-confirmed business codes mapped
  explicitly (quota → quota; invalid credential → auth; plan
  entitlement → terminal for that account, rotatable to the next;
  malformed → terminal, no rotation). Rotation only on
  quota/auth/entitlement before any output; never after the first
  delta. `backend.QuotaTracker` reporting; no invented credit
  numbers. Error bodies in the standard shape, provider-prefixed,
  credential-free.
- Observability: discovery-fallback warning once per refresh,
  rotation logs with account label only, login completion with
  account count, usage rows under provider `workbuddy` with exact
  upstream model ID, `Check` per account against `/v3/config`.
- Disable/enable, hidden models, combos, tenant keys, and usage
  accounting come from existing mechanisms; verify, don't rebuild.
  A disabled WorkBuddy provider's catalog is not fetched.

Tests (spec Testing #1, #3, #4, #5, #7, #8):

- Profile wiring: correct host/paths/`X-Domain`, accounts stored
  under `workbuddy`, CodeBuddy accounts in the same store untouched.
- Sign-in through the framework with spike fixtures; re-login
  replaces same-email account; JWT claims and `expiresIn` fallback.
- Discovery filtering, `-sg` preservation, de-duplication, fallback
  on error, 5-second total bound, stale serving during refresh
  failure.
- Chat aggregation/forwarding, tool calls including parallel
  reused-index fragments, usage tokens, finish reasons, synthesized
  system message, image parts, SSE error frame, cancellation.
  Strict-history transform fixtures and terminal mapping per code.
- Rotation rules, all-accounts-exhausted error.
- Router integration: named resolution, bare-ID precedence
  unchanged, disabled provider excluded, zero-account admin
  listing, shadow-name rejection, usage attribution.
- Web classification and icon mapping, touched file only.

Acceptance criteria:

- Spec acceptance 2, 3, 5, 6, 7 demonstrable against fixtures and
  stubbed upstream (live proof is Stage 5).
- Admin providers endpoint stays fast with a hanging WorkBuddy
  upstream in tests (the 5-second bound, spec acceptance 4 second
  half).
- `gofmt -l .`, `go vet ./...`, targeted `go test`, touched web
  test — all green, output recorded.

Evidence for VERIFIED: test outputs, plus a registration checklist
diff review confirming every spec registration point is present
exactly once (a missed point is the classic failure of this stage).

---

## Stage 5 — Live verification

Size: medium (mostly waiting on real upstream behavior and Adrian's
sign-in). Depends on: Stage 4 VERIFIED. Runs against Adrian's own
deployment/account; nothing here is deployed to production without
his explicit approval for that step.

Work, in order, each with recorded evidence:

1. **Panel sign-in from zero accounts.** Fresh router state (no
   WorkBuddy accounts): WorkBuddy card listed as built-in OAuth,
   Sign in → browser Google/GitHub login by Adrian → account
   appears in the panel, activation behavior matches what the panel
   stated (live, or restart performed and noted). Spec acceptance
   1 and 5.
2. **Catalog.** `GET /v1/models` lists `workbuddy/deepseek-v4.1-flash`
   (or the exact advertised ID) and the rest of the account roster;
   non-chat entries absent. Spec acceptance 2, first half.
3. **Chat, three surfaces.** OpenAI Chat, Anthropic Messages, and
   Responses each complete a streamed request against the DeepSeek
   model, including one tool-calling round trip; usage rows record
   provider `workbuddy` with the exact model ID. Spec acceptance 2
   and 3.
4. **Multi-turn replay.** Second turn replaying history, including
   the tool round trip from step 3: completes through the
   transform, or fails with the documented provider-prefixed
   terminal error — whichever Stage 1/4 shipped, observed live and
   recorded. Spec acceptance 7.
5. **Disable/enable.** Disable WorkBuddy: catalog not fetched,
   models gone, other providers unaffected. Re-enable: catalog
   returns. Custom provider named `workbuddy` rejected.
6. **Admin latency with upstream blocked.** Point the profile at an
   unreachable upstream (or block egress to it) and measure the
   admin providers endpoint: under 6 seconds, fallback catalog
   serving. Spec acceptance 4.
7. **Rotation spot-check.** If a second account is available, force
   an auth failure on the first (revoked/garbage credential in a
   throwaway store, never Adrian's real account) and observe
   rotation before output; all-accounts-exhausted returns a
   quota/auth-classified error combos can fail over from. If no
   second account exists, this stays fixture-proven from Stage 4
   and is recorded as such — not claimed as live-verified. Spec
   acceptance 6.
8. **Secret scan.** Logs, errors, fixtures, and the full diff
   scanned for credential/state-shaped values. Spec acceptance 8.

Acceptance criteria: spec acceptance 1–8 each marked proven-live,
proven-by-fixture, or failed, with the evidence attached. A failure
sends the owning stage back to IN_PROGRESS; Stage 5 does not paper
over it.

Evidence for VERIFIED: request/response captures (sanitized),
panel screenshots, latency measurements, usage-page rows, scan
output. `qa-engineer` owns this stage's record.

---

## Stage 6 — Docs, dist rebuild, PR, squash merge

Size: small. Depends on: Stage 5 VERIFIED.

Work:

- Docs in the same PR as registration (spec): `workbuddy` row and
  adapter note in `skills/seavxrouter/references/providers.md`;
  `workbuddy/` prefix in
  `skills/seavxrouter/references/configuration.md` wherever
  `codebuddy/` is listed; `README.md` provider list if it
  enumerates providers; `DISCLAIMER.md` trademark list gains
  WorkBuddy. Panel/docs state the activation semantics and any
  strict-history limit honestly, in the operator's language where
  the panel is concerned.
- Embedded panel dist: `web/` changed in Stages 3–4, so the dist
  CI checks must be rebuilt. Repo resource rules forbid agent
  builds without asking, so: Adrian explicitly approves the rebuild
  and who runs it (Aksa on an approved machine, or Adrian locally)
  before it happens. A PR with stale dist is not done.
- Commits: one per stage, English messages, reviewed diffs. Local
  commits happen as stages verify; **push needs Adrian's explicit
  approval** for that step.
- PR: opened only on Adrian's approval; **marking Ready needs its
  own approval**; CI green, reviewed, no blockers before merge.
- Merge: **squash only**, subject exactly
  `<type>: <description> #<PR_NUMBER>` (type from
  feat/fix/refactor/perf/docs/test/build/ci/chore). No merge
  commit, no rebase, no GitHub default title. If squash fails,
  report and ask — never fall back. After merge, verify the PR is
  MERGED, the subject matches, and no `Merge pull request` commit
  exists on `main`.
- Deploy to production is a separate step after merge and needs
  its own explicit approval; it is not implied by merge approval.

Acceptance criteria:

- Docs and disclaimer updated in the same PR; dist fresh; CI green.
- Merge verified as above, or the stage sits in REVIEW awaiting
  Adrian's approval — which is a valid resting state, not a delay
  to route around.

Evidence for VERIFIED: PR link, CI result, merge verification
output, dist rebuild provenance (who ran it, under what approval).

---

## Dependencies

- Stage 1 gates everything: no engine code before the spike
  verdict, because the profile-vs-copied-package decision, the
  fallback catalog, and the strict-history design all come from it.
- Stage 2 depends on Stage 1's go verdict only; it does not need
  Adrian's account again. It is the one stage that could start
  while Stage 1's report is in REVIEW, but only if the verdict is
  already recorded — otherwise a no-go would waste the largest
  diff in the plan.
- Stage 3 depends on Stage 2 (sign-in callable through a profile)
  and Stage 1's confirmed sign-in shape.
- Stage 4 depends on Stages 2 and 3. Its registration checklist is
  mechanical, but wiring WorkBuddy into an unsettled login
  framework would redo work; preparation during Stage 3 REVIEW is
  fine, IN_PROGRESS is not.
- Stage 5 depends on Stage 4 and on Adrian's availability for the
  browser sign-in.
- Stage 6 depends on Stage 5; push, Ready, merge, and deploy each
  additionally depend on Adrian's explicit approval at that moment.
- External dependency throughout: WorkBuddy upstream behavior and
  the Free-plan promotion window. Neither is under our control;
  see Risks.

## Risks and mitigations

- **Promotion window closes 2026-12-31.** The DeepSeek-V4.1-Flash
  free period that motivates this provider ends about two weeks
  after this plan's date. Mitigation: Stage 1 starts as soon as
  Adrian's account is ready and is timeboxed by its capture list,
  not by curiosity; stages are sequenced so the provider is usable
  (Stages 1–4) before polish (Stage 6 docs can trail a working
  local build, though not the PR). If the window closes first, the
  provider still has value — the catalog carries other models —
  but the default-model decision from Stage 1 must not silently
  turn into a paid default; that is why `auto-chat` is the spec's
  recommendation. Schedule slip is reported to Adrian as it
  happens, not discovered at the deadline.
- **Strict chat history may limit agent use.** If upstream truly
  rejects replayed history and no transform makes it acceptable,
  WorkBuddy models are single-turn-only, which breaks the main way
  this router is consumed. Mitigation: Stage 1 reproduces or
  refutes each code with one-variable-at-a-time captures before
  design commitment; Stage 4 implements the transform the evidence
  justifies; the fallback is an honest, documented, provider-
  prefixed terminal error — never silent truncation or rotation.
  Adrian decides from evidence whether single-turn-only ships,
  waits, or kills the provider.
- **Token expiry without refresh.** V1 has no auto-refresh
  (matching CodeBuddy); an expired token surfaces as an auth error
  and the operator signs in again. If token lifetime is short, that
  is constant friction, and a reported one-year cap may force
  periodic re-login regardless. Mitigation: Stage 1 records expiry
  fields and probes for a refresh endpoint; rotation across
  accounts softens single-account expiry; the panel sign-in flow
  (Stage 3) makes re-login a one-click operator action instead of
  a store edit. A proven refresh endpoint becomes a follow-up
  before it becomes a complaint.
- **Public panel + login-state security.** The admin panel is
  reachable through the public tunnel, and Stage 3 adds a login
  flow to it: a leaked or replayable auth URL/state, or a tenant
  key reaching the endpoints, would let someone attach their
  account — or worse, bind an attempt to the wrong provider.
  Mitigation: the spec's state rules are acceptance criteria, not
  aspirations — single-use, ≤5-minute expiry, provider-bound,
  master/session-only, tenant keys refused, audited, never logged,
  auth URL returned exactly once. `security-reviewer` signs off in
  Stage 3, and Stage 5's secret scan re-checks the shipped diff.
  This stage also inherits the standing rule that the admin
  password must actually be set before the panel is trusted.
- **Admin latency regression.** CodeBuddy's catalog fetch once
  burned ~20 seconds in admin endpoints and was disabled in
  production for it. Mitigation: 5-second total discovery budget
  across all accounts, fallback catalog, stale-while-revalidate,
  one warning per refresh — each with a test (Stage 4) and a live
  blocked-upstream measurement under 6 seconds (Stage 5).
- **Wrong-host credential minting.** WorkBuddy and CodeBuddy CN
  are separate products; aliasing the OAuth module to the wrong
  host mints a credential for the wrong system. Mitigation: host
  and identity come only from the profile, attempts are
  provider-bound, and both properties have explicit tests
  (Stages 3–4).
- **Extraction regression (Stage 2).** The shared-engine refactor
  touches a working provider. Mitigation: behavior-preserving
  acceptance criteria, unchanged test expectations, separate
  commit, revertible alone.
- **Upstream terms / unofficial client.** Same posture as
  CodeBuddy: operator's own account and credits, no credential
  sharing, no multi-tenant resale of one account; disclaimer
  updated in Stage 6. If upstream blocks the channel fingerprint
  (`11128`), Stage 1 finds out before code depends on it.

## Definition of done (whole plan)

The plan is DONE when every stage is DONE under the lifecycle above
and the spec's acceptance criteria are each proven, with evidence:

1. Panel sign-in from zero accounts works end to end, activation
   semantics as stated in the panel. (Stages 3, 5)
2. `workbuddy/deepseek-v4.1-flash` (or exact advertised ID) listed
   and chat streams to completion, usage under `workbuddy`.
   (Stages 4, 5)
3. Anthropic Messages and Responses surfaces work, including a
   tool-calling round trip. (Stages 4, 5)
4. Upstream unreachable: admin providers under 6 seconds, fallback
   catalog serving; CodeBuddy byte-identical, tests green, no
   account migration. (Stages 2, 4, 5)
5. Zero-account fresh router lists WorkBuddy as built-in OAuth;
   shadow-name custom provider rejected. (Stages 4, 5)
6. Quota exhaustion rotates; all-accounts-exhausted returns a
   quota-classified, combo-failover-friendly error. (Stages 4, 5)
7. Multi-turn replay completes via the transform or fails with the
   documented provider-prefixed terminal error; outcome recorded
   from spike evidence. (Stages 1, 4, 5)
8. No credential, token, or auth-state value in logs, errors,
   fixtures, or the PR diff. (Stages 1, 3, 5, 6)

Plus the process conditions: docs/disclaimer in the same PR, dist
rebuilt under explicit approval, squash merge with the exact
subject format verified on `main`, and push / Ready / merge /
deploy each explicitly approved by Adrian at the time. Anything
less is a stage resting in REVIEW or BLOCKED with the reason
recorded — not done.
