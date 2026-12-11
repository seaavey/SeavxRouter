# WorkBuddy Provider - Phase 0-2 Dossier

| Field | Value |
| --- | --- |
| Status | Research and design complete; production implementation not started |
| Verdict | **NO-GO** for a native WorkBuddy *model* provider. Consumer WorkBuddy is unauthorized and undocumented; WorkBuddy Enterprise/WMA is official but is an agent-session runtime (ACP), not a chat-completions/model API |
| Date | 2026-12-10 |
| Repository | `/home/seaavey/Projects/SeavxRouter` |
| Baseline branch | `main` |
| Baseline HEAD | `abb2e0d4da27e29fbd0a452a947ee809e05dfa21` |
| Changes made by this phase | This dossier only; no Go, TypeScript, config, or test file was edited |

> This document separates **official Tencent documentation**, **third-party
> claims**, and **our own verification**. No endpoint, model ID, header,
> credential, quota, or test result in this document is invented. Anything not
> verified against an official source is labelled as unverified.

---

## 0. Decision summary

**NO-GO** for a native WorkBuddy *model* provider. The verdict must be read per
product path, because the evidence is different for each:

| Path | Verdict | Reason |
| --- | --- | --- |
| Consumer WorkBuddy (`www.workbuddy.ai`) subscription / desktop | **NO-GO** | No documented outbound inference API. The Service Agreement restricts multi-user, transfer, and circumvention. Community paths use desktop credential extraction, client impersonation, or body rewriting. |
| WorkBuddy Enterprise / WMA (`cloud.tencent.com/product/1831`) | **NO-GO as a SeavxRouter model provider** | The official API exists and is documented, but it is an agent-session runtime (ACP, sandbox, tools), not an OpenAI-style chat-completions or model API. It requires an enterprise account, an Agent, credits/runtime budget, and has lifecycle semantics incompatible with a stateless router. |
| Genie BaaS Cloud SDK LLM (`/.cloud/llm`) | **NO-GO** | OpenAI-compatible shape, but `endpoint` and the `wbpk_` publishable key are issued per generated application. The SDK documentation says applications must not construct `/.cloud/**` requests themselves. This is not a general-purpose provider credential. |

The consumer blocking findings are:

1. **No public WorkBuddy consumer inference API is documented by Tencent.** The
   consumer documentation sitemap contains 36 product pages and no API, SDK, or
   developer page. The `llms.txt` file describes a desktop application, not an
   integration API.
2. **The only known consumer outbound protocol is an undocumented plugin/CLI
   flow.** It comes from third-party implementations, not from a Tencent
   contract. Those implementations disagree on details, and the flow is tied to
   the desktop or CLI client rather than a documented gateway API.
3. **The available community implementations use techniques this project must
   not adopt.** One reads the desktop app's auth file and impersonates the
   desktop client. Another rewrites request bodies to neutralize client names so
   an upstream channel restriction (`11128`) does not fire.
4. **The consumer Service Agreement restricts the required use.** It grants a
   personal, non-transferable licence, requires prior written permission for uses
   not expressly authorized, and prohibits making the Service available to
   someone else. A multi-user router serving WorkBuddy consumer models is
   difficult to reconcile with that unless Tencent authorizes it in writing.
5. **No authorized test path exists.** Live inference would spend the account's
   credits and cannot be run without an approved test account and explicit
   approval. No live inference request was made in this phase.

The enterprise finding does not rescue the model-provider use case:

- WMA is a real, official Tencent Cloud product with a documented control plane
  and a documented ACP data plane. It is not a consumer-subscription workaround.
- Its data plane is an interactive agent session, not a stateless
  `POST /chat/completions` endpoint. One prompt per session, sandbox lifetime,
  no destroy API, no automatic idle reclamation, and model/system-prompt
  configuration bound to an Agent version.
- Its public-access path and enterprise-bound resources are subject to a beta
  compliance restriction: the quick start says an Agent bound to an enterprise
  (to use enterprise-authorized models, Skills, and other Agents, or to push to
  the enterprise client) currently does not support public/VPC access plus chat.
  This must be confirmed with Tencent before any design that assumes both.
- The OpenAI-compatible Cloud SDK path is scoped to WorkBuddy-generated
  applications (Genie BaaS), not to third-party gateways. Using an app's
  publishable key outside that application would not be an authorized integration.

The model-provider verdict flips only if Tencent publishes a documented,
authorized outbound model/completions API with a stable auth flow and contract,
or grants written authorization for a gateway use case. More community
implementations, more reverse engineering, or better body rewriting do **not**
change the consumer verdict. WMA does not flip the model-provider verdict by
itself; it would require a separately scoped "agent adapter" design and approval.

---

## 1. Mandate, constraints, and non-goals

### 1.1 Mandate

Research, design, and validate a native Tencent WorkBuddy provider for
SeavxRouter, including:

- Phase 0 repository audit.
- Phase 1 evidence-backed protocol research.
- Phase 2 technical design.
- Security and authorization assessment.
- Proposed file changes, test plan, acceptance matrix, and GO/NO-GO verdict.

### 1.2 Hard constraints

| Constraint | Meaning in this phase |
| --- | --- |
| Native Go only | No Node.js, Python, sidecar, proxy binary, or runtime bridge |
| Existing architecture | Implement `backend.BackendAPI`; use `auth.AuthStore`, `multi.MultiBackend`, and the existing HTTP/admin layers |
| No unrelated provider changes | Do not modify Antigravity, Codex, CodeBuddy, Qoder, Kiro, Verboo, NVIDIA, Groq, Cloudflare, CCode, OpenCode, or custom-provider behavior |
| Preserve user work | Do not reset, stash, or revert the dirty working tree |
| Preserve combo fixes | Do not regress `docs/CONTEXT-COMBO-FIX.md` behavior |
| No fabrication | Every endpoint, header, model ID, and error code must have a source or be marked unverified |
| No access-control bypass | Do not evade upstream channel, account, region, or quota restrictions |
| No impersonation | Do not present SeavxRouter as the official WorkBuddy client |
| No live spend without approval | No credit-consuming inference request without an approved test account and explicit approval |
| No delivery without approval | No commit, push, merge, deploy, or production change without explicit approval |

### 1.3 Non-goals

- Implementing production code before the research gate passes.
- Supporting the China-mainland WorkBuddy edition without a documented contract.
- Reusing CodeBuddy credentials or aliasing the CodeBuddy engine.
- Extracting credentials from the WorkBuddy desktop application.
- Reproducing OmniRoute's provider-specific request rewriting.
- Changing the combo fallback, error classifier, or provider routing semantics.

---

## 2. Phase 0 repository audit

### 2.1 Baseline

| Item | Value |
| --- | --- |
| Branch | `main` |
| HEAD | `abb2e0d4da27e29fbd0a452a947ee809e05dfa21` |
| Worktree | Dirty before this phase; all changes below predate this dossier |
| WorkBuddy code before this phase | None found (`rg -i workbuddy` over source, docs, skills, and README returned no code) |
| Dossier before this phase | `CONTEXT-WORKBUDDY.md` did not exist |

The working tree contains pre-existing user work. The modified paths observed at
the start of this phase were:

```text
.gitignore
internal/backend/chat.go
internal/completions/openai.go
internal/completions/openai_test.go
internal/httpapi/admin_test.go
internal/httpapi/providers.go
internal/httpapi/providers_test.go
internal/httpapi/providerstore.go
internal/httpapi/server.go
internal/multi/multi.go
internal/providers/codebuddy/codebuddy.go
internal/providers/codebuddy/codebuddy_test.go
internal/providers/codex/codex.go
internal/providers/codex/codex_test.go
internal/providers/upstream/upstream.go
internal/providers/upstream/upstream_test.go
internal/providers/verboo/verboo.go
internal/providers/verboo/verboo_test.go
internal/webui/webui.go
internal/webui/webui_test.go
main.go
web/src/Router.tsx
web/src/components/Layout.tsx
web/src/components/dialogs/AddProviderDialog.tsx
web/vite.config.ts
```

Untracked paths:

```text
dist/
internal/httpapi/providersync.go
internal/httpapi/providersync_test.go
internal/multi/customsync_test.go
```

None of these paths was modified by this phase. The list is recorded because a
future implementation must make surgical changes and must not discard this work.

### 2.2 Baseline checks

| Check | Result | Notes |
| --- | --- | --- |
| `go build ./...` | PASS | Exit 0 |
| `go vet ./...` | PASS | Exit 0 |
| `go test ./...` | PASS | All packages pass; output was cached |
| `cd web && bun run typecheck` | PASS | `tsc -b --noEmit` completed without errors |
| `gofmt -l .` | FAIL (pre-existing) | Reports `internal/webui/webui_test.go` |
| `git diff --check` | FAIL (pre-existing) | Three new blank lines at EOF: `internal/webui/webui_test.go:132`, `web/src/Router.tsx:226`, `web/vite.config.ts:57` |

The formatting failures are pre-existing user work. They were not fixed because
that would modify files outside the scope of this research. A future change must
either preserve them or fix them in a separately approved cleanup.

### 2.3 Architecture map

| Layer | Current contract | Relevance |
| --- | --- | --- |
| `internal/backend/backend.go` | `BackendAPI` = `Models`, `HasModel`, `Complete`, `Stream`, `Chat`, `Default`; optional `Checker` | The WorkBuddy engine must implement this interface |
| `internal/backend/chat.go` | Provider-neutral `ChatRequest`, `ChatMessage`, `ChatDelta`, `ChatResult`, `ToolDefinition`, `ToolCall` | Wire mapping target |
| `internal/backend/errors.go` | `ClassifyError`, `IsQuotaError`, `IsRetryableError`, `IsFailoverError`, `IsAuthError` | Determines account rotation and combo fallback |
| `internal/backend/catalog.go` | `Catalog[T]` with stale-while-revalidate and `DefaultFetchTimeout` | Catalog caching pattern |
| `internal/auth/auth.go` | `Auth` stores provider, access/refresh tokens, expiry, account ID, email, region, base URL; `AuthStore` handles file/DB persistence | Credential storage |
| `internal/auth/quota.go` | `ProviderQuota`, `AccountQuota`, `QuotaWindow` | Per-account status |
| `internal/multi/multi.go` | `MultiBackend` routes `provider/model`, combos, custom providers; `providerBackendFor`, `resolveNamed`, `Quota` | Registration and routing |
| `internal/httpapi/admin.go` | Admin provider list, model counts, accounts, default model, disabled flag | Panel visibility |
| `internal/httpapi/providers.go` | `builtinProviderNames` prevents custom providers from shadowing built-ins | Name registration |
| `internal/httpapi/providerstore.go` | Unified provider persistence, toggles, account management | Enable/disable and stored-account guard |
| `internal/httpapi/providersync.go` | Untracked hot-add reconciler for custom providers | Built-in providers do not need it, but the file must be preserved |
| `internal/webui/webui.go` | Embedded admin panel | Asset embedding |
| `web/src/lib/providers.ts` | `OAUTH_PROVIDERS` controls auth-type display | UI registration |
| `web/src/lib/providerIcons.ts` | Local logo aliases and allowed logo names | UI icon |
| `internal/providers/codebuddy/codebuddy.go` | Closest native provider: OAuth-ish login, model fetch, SSE chat, tools, headers | Structural reference only; must not be aliased |

### 2.4 Integration points

Line numbers are from the current dirty tree and may move.

| Concern | Location | Current behavior | WorkBuddy change if GO |
| --- | --- | --- | --- |
| CLI login command | `main.go:258-283` | Switch over `antigravity`, `codex`, `codebuddy`, `qoder`, `kiro`, `verboo`, upstream providers, `opencode` | Add `case "workbuddy"` |
| CLI provider names | `main.go:686` | Slice of 11 built-ins | Add `"workbuddy"` |
| Account buckets | `main.go:688-720` | One slice per provider | Add `workbuddy []*auth.Auth` and load case |
| Engine factory | `main.go:815` | Builds engines from stored accounts | Add `workbuddy.NewEngine` |
| Boot wiring | `main.go:368-375` | CodeBuddy boot block | Add WorkBuddy boot block and warmup |
| Providers-ready log | `main.go:488` | Logs counts per provider | Add WorkBuddy count |
| Multi struct | `internal/multi/multi.go:22-67` | One field per built-in backend | Add `WorkBuddy backend.BackendAPI` |
| Routing switch | `internal/multi/multi.go:223-249` | Maps provider name to backend | Add `case "workbuddy"` |
| Bare custom model normalization | `internal/multi/multi.go:255+` | Per-provider `ModelID` normalization | Add only if the provider requires a prefixed ID |
| Quota aggregation | `internal/multi/multi.go:1191-1204` | Iterates built-in backends | Add `m.WorkBuddy` |
| Built-in name guard | `internal/httpapi/providers.go:32-36` | Prevents custom shadowing | Add `"workbuddy": true` |
| Refresh-token requirement | `internal/auth/auth.go:120-126` | Only Antigravity, Codex, Kiro require a refresh token | Add WorkBuddy only if its login always returns one |
| OAuth UI list | `web/src/lib/providers.ts:54` | Six providers show `authType: oauth` | Add `'workbuddy'` if its login is OAuth-like |
| Provider icon | `web/src/lib/providerIcons.ts:15-30` | Alias map and local logo allowlist | Add alias and logo |

The combo fallback path must remain untouched. A WorkBuddy policy rejection must
not be classified as retryable, because rotating accounts or combo members after a
policy rejection would amplify the violation.

---

## 3. Official WorkBuddy sources

### 3.1 Documentation surface

Source: `https://www.workbuddy.ai/docs/sitemap-workbuddy-workbuddy.xml`
(retrieved 2026-12-10).

The sitemap contains **36 URLs**. They are consumer-product pages:

- Overview, Quick Start, Create Task, Task Management, Conversation, Results.
- Windows and macOS installation guides.
- Model Configuration, Connector, Skills, Automation, Data Management, Expert
  Center, Right Sidebar, System Settings, Task Bar, Assistant Remote Control.
- Slack, Discord, Telegram integration guides.
- Pricing, credits, usage, subscription, billing, invoice.
- Changelog, FAQ, error codes, contact.

There is **no** API reference, SDK page, developer portal, authentication guide,
or OpenAI-compatible endpoint documentation.

`https://www.workbuddy.ai/llms.txt` (retrieved 2026-12-10) describes WorkBuddy as
"a full-scenario AI agent desktop workstation" for Windows and macOS. It lists
capabilities, task modes, permissions, platform integrations, plans, and related
products. It has no API or developer integration section. It identifies
CodeBuddy as a separate related product for software development.

### 3.2 The CLI and IDE links are not WorkBuddy API docs

The WorkBuddy page navigation contains `IDE` and `CLI` links. The following URLs
all return HTTP 200 but serve a page titled **"Tencent Cloud Code Assistant
CodeBuddy - AI Code Editor"**, not WorkBuddy documentation:

```text
https://www.workbuddy.ai/docs/cli/
https://www.workbuddy.ai/docs/ide/
https://www.workbuddy.ai/docs/
https://www.workbuddy.ai/docs/api/
https://www.workbuddy.ai/docs/developer/
```

The response is a CodeBuddy shell page, not a WorkBuddy API contract. A 200 status
must not be treated as evidence that an API page exists.

### 3.3 Model Configuration is inbound BYOK, not an outbound API

Source:
`https://www.workbuddy.ai/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Model-Configuration`
(retrieved 2026-12-10).

The page describes WorkBuddy's desktop **inbound** model configuration:

- Users can "connect your own model services."
- Custom models are managed at Avatar > System Settings > Models.
- Configuration is stored at `~/.workbuddy-ai/models.json`
  (`%USERPROFILE%\.workbuddy-ai\models.json` on Windows).
- The page tells users not to upload configuration files containing API keys.
- It warns: "Do not treat a regular WorkBuddy AI login status as authorization to
  call the models in that plan."

This is the opposite direction from a SeavxRouter provider. It lets WorkBuddy call
a user's model service. It does **not** document a public endpoint that lets a
third-party gateway call WorkBuddy's hosted models.

### 3.4 Service Agreement restrictions

Source: `https://www.workbuddy.ai/document/term` (retrieved 2026-12-10).
Title: "Tencent WorkBuddy Service Agreement". Last updated: **August 2026**.

Relevant clauses, quoted:

- **6.1 License**: Tencent grants a "limited, non-exclusive, non-transferable,
  non-sublicensable and revocable license to: (a) download a copy of the Service
  onto your device(s), and use the Service for your personal purposes..."
- **6.2 Revocable Rights**: "Any use of the Service other than as specifically
  authorized herein, without prior written permission from us is strictly
  prohibited and will, at our election, terminate the rights granted to you by us
  herein."
- **6.3 No Transfer**: "You may not otherwise transfer or make available the
  Service to someone else, whether for money, for any other forms of
  consideration or for free."
- **6.4(d)**: prohibits "use any data mining, robots or similar data gathering or
  extraction methods."
- **6.4(f)**: prohibits "collect or harvest any information or data from the
  Service or our systems or attempt to decipher any transmissions to or from the
  servers."
- **6.4(g)**: prohibits use "other than for their intended purpose, in any
  unlawful manner, for any unlawful purpose, or in any manner inconsistent with
  this Agreement."
- **6.4(j)**: prohibits disrupting or interfering with the Services, "including by
  circumventing any restrictions or protective measures that we have
  implemented."
- **6.4(l)**: prohibits "other acts not expressly authorized by Tencent."

### 3.5 Consumer official-source conclusion

Tencent documents consumer WorkBuddy as a desktop product with inbound model
configuration. It does not document an outbound inference API, an OAuth client,
a developer key, or a third-party gateway contract. The consumer clauses relevant
to a third-party integration are restrictive: personal use, no transfer, no
making the Service available to others, and no circumvention.

This conclusion applies to **consumer WorkBuddy**. It does not describe the
separate WorkBuddy Enterprise product, which has its own official API and terms.

### 3.6 WorkBuddy Enterprise and WorkBuddy Managed Agents (official)

Sources (retrieved 2026-12-10):

- Product documentation: `https://cloud.tencent.com/document/product/1831`
- WMA product introduction: `https://cloud.tencent.com/document/product/1831/134407`
- API center: `https://cloud.tencent.com/document/api/1831`
- WMA OpenAPI guide: `https://cloud.tencent.com/document/product/1831/140342`
- Existing Agent URL / ACP guide: `https://cloud.tencent.com/document/product/1831/140759`
- `CreateAgentSession`: `https://cloud.tencent.com/document/api/1831/138630`
- `DescribeUserAccessToken`: `https://cloud.tencent.com/document/api/1831/138826`
- `DescribeAgentSession`: `https://cloud.tencent.com/document/api/1831/138629`

#### 3.6.1 Product boundary

WorkBuddy Enterprise is a Tencent Cloud product (product ID 1831). Its product
matrix contains CodeBuddy, WorkBuddy, and **WorkBuddy Managed Agents (WMA)**. WMA
is a cloud-hosted agent runtime built on the WorkBuddy Harness kernel, with an
independent sandbox and an Agent lifecycle. It is in public beta.

This is a different product from the consumer WorkBuddy desktop app:

| Dimension | Consumer WorkBuddy | WorkBuddy Enterprise / WMA |
| --- | --- | --- |
| Host | `www.workbuddy.ai` | `workbuddyenterprise.tencentcloudapi.com` (control plane); Agent-specific `*.ma.workbuddy.cn` / tenant domain (data plane) |
| Account | Consumer WorkBuddy account | Tencent Cloud CAM account + WorkBuddy Enterprise tenant |
| Credential | Undocumented plugin/desktop session | CAM SecretId/SecretKey, or WorkBuddy OpenAPI key (`ck_` / `pt_`), plus a user-level data-plane token |
| API style | Claimed OpenAI-shaped gateway; undocumented | TC3-signed control plane; ACP (JSON-RPC over HTTP/SSE) data plane |
| Billing | Consumer subscription / credits | Enterprise Credits + session runtime fees |
| Documentation | No API docs | Official API center and OpenAPI guide |
| Status | Unauthorized for this use | Official, but not a model-completions API |

WMA is **not** evidence that the consumer subscription path is authorized, and
the consumer Service Agreement does not govern the enterprise product.

#### 3.6.2 Control plane (Tencent Cloud API)

Documented host and version:

```text
Host:    workbuddyenterprise.tencentcloudapi.com
Version: 2026-07-09
Auth:    Tencent Cloud API 3.0 TC3 signature with CAM SecretId/SecretKey
Region:  not required for the control-plane API; the ACP demo uses ap-beijing
Limits:  default 10 s timeout, 8 MB request body, 20 requests/second
```

Documented actions include:

| Area | Actions |
| --- | --- |
| Agent management | `CreateAgent`, `DescribeAgent`, `DescribeAgentList`, `ModifyAgent`, `ModifyAgentRouting`, `ModifyAgentA2AConfig`, `DeleteAgent` |
| Versions | `CreateAgentVersion`, `CreateAgentVersionFromSource`, `DescribeAgentVersion`, `DescribeAgentVersionList`, `ModifyAgentVersion` |
| Sessions | `CreateAgentSession`, `DescribeAgentSession`, `DescribeAgentSessionList`, `MigrateAgentSession`, `DescribeMessageEventList` |
| Catalog | `DescribeBuiltinModelList`, `DescribeSkillList`, `DescribeExpertList`, `DescribeConnectorList` |
| Access | `DescribeUserAccessToken` |
| Automation | `CreateScheduledTask`, `DescribeScheduledTask`, `ModifyScheduledTask`, `DeleteScheduledTask`, `TriggerScheduledTask`, `DescribeScheduledTaskLog` |
| Artifacts | `DescribeSessionArtifactList`, `DescribeSessionArtifactDownloadUrl`, `DeleteSessionArtifactList` |
| External agents | `BindExternalAgent`, `DescribeExternalAgent`, `DescribeExternalAgentList`, `UnbindExternalAgent` |

Important documented semantics:

- `CreateAgentSession` takes an `AgentId` (and optional `VersionId`) and returns
  `SessionId` plus `EndpointSet` (`EndpointType: PUBLIC`, `Url`). It is described
  as returning "会话 ID 和聊天凭证" (session ID and chat credential).
- `CreateAgentSession` is **not idempotent**. Each call starts a real sandbox and
  incurs billing. There is no session-destroy API and no automatic idle
  reclamation; a session survives ACP disconnect and remains `IDLE`.
- `DescribeAgentSession` says the data plane authenticates with the user-level
  access token from `DescribeUserAccessToken`.
- `DescribeUserAccessToken` returns an OneID user-level `AccessToken`
  (`TokenType: Bearer`), with `ExpiresIn` in seconds. The field description says
  28800 while the example says 3600; implementations must treat the returned
  value as authoritative. `SubAccountUin` and `Uin` are required inputs. JIT
  shadow-user creation is enabled by default when `SubAccountUin` does not exist.
- `CreateAgent` accepts `Model` (for example `hunyuan-turbos-latest`), a
  `Manifest` (v2.0), `ConnectorSet`, `AccountId`, and `MemoryEnabled`.
- `DescribeBuiltinModelList` returns enterprise catalog metadata: `ModelId`,
  `Name`, `Vendor`, `MaxInputTokens`, `MaxOutputTokens`, tool/image/thinking
  capabilities, `ServiceEndpoint`, and status. It is metadata; it is not a
  documented model-inference endpoint.
- Relevant error codes include `AuthFailure.IdentityNotFound`,
  `AuthFailure.IdentityResolutionFailed`, `ResourceUnavailable.ChatTokenUnavailable`,
  `ResourceUnavailable.RuntimeAPIUnavailable`, `FailedOperation.WMASessionArrearsSuspended`,
  `FailedOperation.WMASessionPrecheckBlocked`, `UnauthorizedOperation.UnprovisionedTenant`,
  and `MissingParameter.UinRequired`.

#### 3.6.3 Data plane: ACP, not chat completions

The official "已有 Agent 访问地址的接入" guide documents the data plane:

```text
Agent URL:  https://<AgentId>.ma.workbuddy.cn
ACP path:   <Agent URL>/v1/agents/acp
Transport:  HTTP + SSE
Protocol:   ACP JSON-RPC (Agent Client Protocol)
Auth:       Authorization: Bearer <user-level access token>
Session:    X-Agent-Session-Id: <SessionId>
Connection: Acp-Connection-Id (returned by the GET SSE response)
```

Call sequence:

1. `GET` the ACP URL with `Authorization`, `X-Agent-Session-Id`, and
   `Accept: text/event-stream`. The response carries `Acp-Connection-Id`.
2. `POST` JSON-RPC `initialize` (`protocolVersion: 1`, filesystem capabilities
   declared `false`).
3. `POST` JSON-RPC `session/load` (`cwd: "/workspace"`, `mcpServers: []`).
4. `POST` JSON-RPC `session/prompt` for each turn.
5. `DELETE` the connection. The session and sandbox remain.

Documented behavior:

- `initialize`, `session/load`, and `session/prompt` POSTs return `202`; results
  arrive on the SSE stream. The prompt result may arrive on the POST's own SSE
  stream or on the GET stream; both must be demultiplexed by JSON-RPC ID.
- Reply text is not in the result. It is assembled from `session/update`
  notifications with `agent_message_chunk` (text content).
- Usage arrives as a `usage_update` notification (`inputTokens`, `outputTokens`,
  `cachedReadTokens`, `model`, `used`, `size`); the prompt result itself has no
  usage.
- One session permits one in-flight `session/prompt` at a time.
- The client is expected to enforce its own timeout (the demo uses 180 s) and
  send `session/cancel` on timeout.
- Agent-initiated requests such as `session/request_permission` and
  `_codebuddy.ai/question` need application-level handling; the demo cancels or
  skips them.

This is an **agent session protocol**: it carries tool calls, permissions,
questions, sandbox state, and session history. It is not an OpenAI Chat
Completions contract, and it is not a model-level API.

#### 3.6.4 WorkBuddy OpenAPI alternative

The enterprise OpenAPI provides a REST control plane in addition to the Tencent
Cloud API:

```text
Base path (SaaS): https://www.workbuddy.cn/v2/enterprises/{enterpriseId}/managedagent
Auth (app):       Authorization: Bearer pt_<key>
Auth (personal):  X-Api-Key: <keyID>.<secret>, or Authorization: Bearer <keyID>.<secret>
                  where keyID starts with ck_
```

- `pt_` is an application identity; it is long-lived and billed to the
  application's enterprise.
- `ck_` is a personal API key; it is equivalent to the owner's credentials and
  bills data-plane consumption to the owner.
- `POST /agents/{agentId}/sessions`, `POST /user-access-token`, and the other
  control-plane routes mirror the Tencent Cloud API.
- The OpenAPI docs explicitly distinguish the control plane from the data plane:
  the `access_token` from `/user-access-token` is for ACP chat, not for control
  plane calls.

This is an authorized enterprise integration surface, but it still leads to ACP
agent sessions, not to a model-completions endpoint.

#### 3.6.5 Genie BaaS Cloud SDK: OpenAI shape, app-scoped credentials

Source: npm package `@tencent-ai/workbuddy-cloud-sdk@0.1.4` (MIT; maintainers
include `@tencent.com` addresses; package README and `package/lib` retrieved
2026-12-10).

The SDK exposes Auth, Database, Storage, and LLM modules for applications
generated by WorkBuddy / Genie BaaS. Its LLM module is OpenAI-shaped:

```text
Base URL:   {publicConfig.endpoint}/.cloud/llm
Models:     GET  {base}/models
Chat:       POST {base}/chat/completions
Header:     x-wb-webapp-access-key: {publicConfig.publishableKey}
Optional:   Authorization: Bearer {session access token}
```

The SDK's own README documents the critical boundary:

- The client is created from `publicConfig.endpoint`, `publicConfig.publishableKey`
  (a `wbpk_...` key), and `publicConfig.oauthRelayBaseUrl`.
- Applications "do not need to (and should not) construct `/.cloud/auth/**`
  themselves"; the SDK and the BaaS service own PKCE, state, and code exchange.
- The SDK is intended for WorkBuddy-generated apps, including Web and WeChat
  Mini Program targets. The publishable key is issued per application/environment.

This is **not** a public developer API with a stable host and a developer key.
It is an application runtime credential. A third-party gateway cannot obtain or
use it as a general WorkBuddy provider credential, and doing so would be outside
the documented contract.

#### 3.6.6 Official managed-agent SDK

Source: npm package `@tencent-ai/managed-agent-sdk@0.0.9` (MIT; author "Tencent
CodeBuddy"; maintainers include `@tencent.com` addresses; documentation at
`https://cnb.cool/codebuddy/managed-agent-doc`). Tarball `gitHead`:
`0ae93dfc1377b748c2b8cca8298488fa86c35a5f`.

The SDK wraps the control plane (Tencent Cloud API or WorkBuddy OpenAPI) and the
ACP data plane. Documented constraints relevant to a router:

- Control plane uses long-term SecretId/SecretKey; STS temporary credentials are
  explicitly unsupported.
- `sessions.create()` starts a real sandbox; `disconnect()` only closes the ACP
  connection; there is no destroy/archive API and no idle reclamation.
- The model and system prompt are bound to an Agent version. `session.setModel()`
  exists but is marked **experimental**; the underlying protocol is not stable.
- `prompt()` returns only `stopReason`, optional `refusal`, `traceId`, and
  optional `usage`; reply text must be read from streaming notifications or
  `session.messages()`.
- `inputTokens` includes the manifest and system prompt; the docs warn that a
  one-line user input can be around 20k input tokens.
- Concurrency is one in-flight prompt per session; concurrent prompts queue.
- There is no request timeout by default; the caller must enforce one.

The SDK is useful evidence that the enterprise API is real and usable. It is
also evidence that the API is an agent runtime, not a model provider.

#### 3.6.7 Commercial and compliance caveats

- WMA is in public beta. Activation is free, but model calls consume enterprise
  Credits and sessions incur runtime fees. The current promotion grants 500
  Credits and 20 session hours; after that, the enterprise credit pack and the
  Tencent Cloud account balance are charged.
- The quick start states that an Agent bound to an enterprise (to use
  enterprise-authorized models, Skills, and other Agents, or to push to the
  WorkBuddy enterprise client) currently does **not** support public/VPC access
  plus chat due to a compliance restriction. This must be confirmed with Tencent
  before designing a deployment that needs both enterprise resources and public
  access.
- Enterprise use is governed by the Tencent Cloud/WorkBuddy Enterprise agreement,
  not by the consumer Service Agreement. Authorization for a multi-user gateway
  must still come from the applicable enterprise contract and Tencent.
- No enterprise account, CAM credential, Agent, or cost cap was available in this
  phase, so no control-plane or ACP call was made.

---

## 4. Third-party evidence

### 4.1 OmniRoute PR #14212

Source: `https://github.com/cheaper-inference/OmniRoute/pull/14212`

| Item | Value |
| --- | --- |
| Title | `feat(providers): add the WorkBuddy provider` |
| State | Merged |
| Merged at | `2026-10-08T10:29:34Z` |
| Merge commit | `1c849c5d07bbd31b334448034998e1ad37de6fa1` |
| Head commit | `b98afc85e48b57abe9943b0a5f57363f9ad5fedd` |
| Size | 21 files, `+1575 / -11` |
| Live verification claim | Probed against `www.workbuddy.ai` on 2026-09-19 |
| Risk flags | `subscriptionRisk: true`, `riskNoticeVariant: "oauth"` |

The PR makes these claims. They are **third-party claims**, not Tencent
documentation, and we did not reproduce them:

- Device flow: `POST https://www.workbuddy.ai/v2/plugin/auth/state?platform=CLI`
 returns `{ code: 0, data: { state, authUrl } }`.
- Poll: `GET https://www.workbuddy.ai/v2/plugin/auth/token?state=...` returns
 `11217` while pending and `code: 0` with `data.accessToken` when complete. The
 token is one-shot; a second poll reverts to pending.
- Refresh: `POST https://www.workbuddy.ai/v2/plugin/auth/token/refresh` with the
 refresh token in the `X-Refresh-Token` header. An empty body and malformed token
 produce `12153`; a missing header produces `10001`.
- Catalog: authenticated `GET https://www.workbuddy.ai/v3/config` with
 `Authorization: Bearer ...` and `X-Product: SaaS`. Unauthenticated responses have
 `data.models: null`. The PR reports 22 chat models from the authenticated
 payload.
- Chat: `POST https://www.workbuddy.ai/v2/chat/completions` in OpenAI shape.
- Models: `/v1/models` and `/v2/models` are claimed to return 404.
- Streaming: non-stream requests are claimed to be rejected with `11101`; the
 provider sets `forceStream: true`.
- History: replayed agent history is claimed to be rejected with `11148`
 (`tool_call_sequence_broken`) and `11155` (missing reasoning replay); the PR adds
 `strictChatHistory`.
- Channel: a body naming a competing client is claimed to be rejected with
 `11128` ("Illegal API invocation from an unapproved channel"); the PR adds
 `bodyStringReplacements`.

The PR's own registry entry contains:

```ts
baseUrl: "https://www.workbuddy.ai/v2/chat/completions",
headers: { "X-Product": "SaaS" },
forceStream: true,
strictChatHistory: true,
bodyStringReplacements: [
  ["Codex CLI", "the assistant"],
  ["codex_cli_rs", "assistant"],
  ["OpenAI", "the provider"],
  ["Codex", "the assistant"],
],
```

**Assessment:**

- The live claims are not independently reproducible from the repository. The
  tests are local unit tests for parsing and repair logic; they do not prove the
  upstream contract.
- The catalog schema is taken from the desktop app's own logs and the CLI's
  `cli/product.json`, not from public documentation.
- `bodyStringReplacements` is explicitly designed to evade `11128`. Under the
  Service Agreement, that is a circumvention of an upstream restriction
  (6.4(j)), not a compatibility feature.
- `strictChatHistory` is an undocumented workaround for a gateway that does not
  accept normal replayed agent history. It may be technically useful, but it is
  not evidence of authorization or of a stable contract.
- The `subscriptionRisk` flag is the project's own warning that this provider
  carries subscription/account risk.

### 4.2 `workbuddy-connect-api`

Source: `https://github.com/modersetech/workbuddy-connect-api`
Main commit: `232def29b30b3287394fe7820c2702be95cc8dd2` (2026-09-10).

The README states:

- "Depends on the WorkBuddy client interface (not an official open API);
  WorkBuddy updates may require adjustments."
- The server "reads the WorkBuddy desktop app's own auth file (read-only)" at
  `CodeBuddyExtension/Data/Public/auth/workbuddy-desktop-ai.info` (5.4.3+), with
  `workbuddy-desktop.info` as the legacy fallback.
- Every upstream request is rebuilt with the desktop app's identity:
  `X-IDE-Type` / `X-IDE-Name: WorkBuddy`, `X-IDE-Version`,
  `X-Agent-Intent: craft`, per-request conversation IDs, and the merged app
  User-Agent. The README calls this a **"Masquerade"** and says usage is
  "attributed to the 'WorkBuddy' client ... exactly like app-originated traffic."
- The disclaimer says the project is "for personal learning and research only"
  and "do not use it commercially or beyond reasonable personal use."

This is direct evidence that the community path depends on desktop credential
reuse and client impersonation. Both are prohibited by this project's mandate and
conflict with the Service Agreement's no-transfer and no-circumvention clauses.

### 4.3 `Sliverkiss/workbuddy2api`

Source: `https://github.com/Sliverkiss/workbuddy2api`

Status on 2026-12-10: HTTP 404. The repository is unavailable, so its cited
implementation cannot be independently reviewed. Any claim that relies on it is
unverifiable.

### 4.4 9router discussion #4299

Source: `https://github.com/decolua/9router/discussions/4299`

| Item | Value |
| --- | --- |
| Title | "Feature Request: Add WorkBuddy (Tencent CodeBuddy) as a Provider" |
| Opened | 2026-09-24 |
| Comments | 0 |
| Implementation | None found |
| Repository state | Only `public/providers/workbuddy.png` matches WorkBuddy; master `4dc4d3d292479d348b3a5f4730eb7d7523e51be4` |

This is a feature request, not evidence of a protocol or an implementation.

### 4.5 Evidence quality

| Class | Examples | Use in this dossier |
| --- | --- | --- |
| Official documentation | WorkBuddy docs sitemap, `llms.txt`, Model Configuration, Service Agreement | Authoritative for product scope and restrictions |
| Official absence | No API page in the 36-page sitemap; `/docs/api/` and `/docs/developer/` serve CodeBuddy shell | Supports "no public API documentation" |
| Third-party implementation | OmniRoute PR #14212, `workbuddy-connect-api` | Describes claimed protocol; not authoritative |
| Third-party request | 9router #4299 | No protocol evidence |
| Unavailable source | `Sliverkiss/workbuddy2api` (404) | Cannot be used |
| Our own live test | None | No inference request was made |

---

## 5. Protocol contract matrix

**The consumer outbound endpoints below are not confirmed by Tencent
documentation.** They are listed so a future authorized implementation has a
starting point, not because they are approved. The enterprise contracts in
section 5.3 are a separate, officially documented surface; they are not evidence
for the consumer endpoints.

| Surface | Claim | Source | Status | Notes |
| --- | --- | --- | --- | --- |
| Public inference API | No public API documented | Official sitemap, `llms.txt` | **Confirmed absent from docs** | 36 consumer pages; no API/SDK/developer page |
| Auth state | `POST /v2/plugin/auth/state?platform=CLI` | OmniRoute | **Unverified** | Undocumented plugin flow |
| Auth poll | `GET /v2/plugin/auth/token?state=...` | OmniRoute | **Unverified** | Claimed one-shot token; pending code `11217` |
| Token refresh | `POST /v2/plugin/auth/token/refresh`, `X-Refresh-Token` | OmniRoute | **Unverified** | Header carrier claimed |
| Required header | `X-Product: SaaS` on gateway routes | OmniRoute | **Unverified** | Not in official docs |
| Catalog | `GET /v3/config` with bearer token | OmniRoute | **Unverified** | `data.models` null without auth |
| Chat | `POST /v2/chat/completions` | OmniRoute | **Unverified** | OpenAI-shaped, with constraints |
| Model list | `/v1/models`, `/v2/models` return 404 | OmniRoute | **Unverified** | No OpenAI-shaped list |
| Streaming | Non-stream rejected with `11101`; stream required | OmniRoute | **Unverified** | Would force SSE + aggregation |
| History replay | Rejections `11148`, `11155` | OmniRoute | **Unverified** | Workaround `strictChatHistory` |
| Channel restriction | Rejection `11128` for competitor names | OmniRoute | **Unverified** | Workaround rewrites body strings |
| Desktop credentials | `workbuddy-desktop-ai.info` under `CodeBuddyExtension/...` | `workbuddy-connect-api` | **Confirmed by README; prohibited** | Do not read or copy |
| Client identity | WorkBuddy desktop `X-IDE-*`, `X-Agent-Intent: craft`, merged app UA | `workbuddy-connect-api` | **Confirmed by README; prohibited** | Do not impersonate |
| CN gateway | `https://copilot.tencent.com` | `workbuddy-connect-api` | **Unverified** | Also referenced for CodeBuddy CN; do not assume |

### 5.1 WorkBuddy versus CodeBuddy

| Dimension | WorkBuddy | CodeBuddy (current engine) |
| --- | --- | --- |
| Product | Office-work agent desktop app | Coding agent: IDE, editor plugin, CLI |
| Global host | `https://www.workbuddy.ai` (official) | `https://www.codebuddy.ai` (current engine) |
| CN edition | `https://www.workbuddy.cn` per `llms.txt` | Separate product; the current engine targets `www.codebuddy.ai` only |
| Account system | Separate Tencent product | Separate product |
| Credential interchange | Not interchangeable (third-party claim) | Not interchangeable (third-party claim) |
| Catalog | Authenticated `/v3/config` claimed | Current engine has its own catalog |
| Auth | Undocumented plugin flow claimed | Current engine's own login flow |
| Reuse decision | **Do not alias the CodeBuddy engine** | **Do not accept WorkBuddy credentials** |

The shared "plugin-auth protocol shape" claimed by OmniRoute is not a reason to
reuse CodeBuddy code. The hosts, accounts, and headers differ, and the catalogs
are not interchangeable even where model IDs overlap. A future implementation
must be a separate package.

### 5.1a The existing CodeBuddy engine already uses the same path shape

This is an important cross-check that was not obvious from the third-party
material alone. The repository's current CodeBuddy engine
(`internal/providers/codebuddy/codebuddy.go`) already implements:

| Surface | Current CodeBuddy engine |
| --- | --- |
| Base URL | `https://www.codebuddy.ai` |
| Catalog | `GET /v3/config` |
| Chat | `POST /v2/chat/completions` |
| Auth state | `POST /v2/plugin/auth/state?platform=CLI&nonce=...` |
| Auth poll | `GET /v2/plugin/auth/token?state=...` |
| Common headers | `X-Product: SaaS`, `X-Domain`, `X-Requested-With`, `X-Request-ID` |
| Chat identity headers | `X-Agent-Intent: craft`, `X-IDE-Type: CLI`, `X-IDE-Name: CLI`, `X-IDE-Version: 1.0.7` |
| User-Agent | `CLI/1.0.7 CodeBuddy/1.0.7` |
| Fallback catalog | `default-model`, `fast-model`, `balanced-model`, `primary-model`, `hy4-preview`, `hy3`, `deepseek-v4.1-flash`, `deepseek-v4.1-flash-sg`, `gpt-6-astra`, `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`, `gpt-5.5`, `gpt-5.4`, `glm-5.3`, `glm-5.2`, `kimi-k3`, ... |

The overlap with OmniRoute's WorkBuddy claims is substantial:

- The same `/v3/config`, `/v2/chat/completions`, and plugin-auth paths.
- The same `X-Product: SaaS` header.
- A heavily overlapping fallback catalog, including the generic
  `default-model` / `fast-model` / `balanced-model` / `primary-model` IDs.

**Implication:** OmniRoute's WorkBuddy module appears structurally to be a
host-swapped CodeBuddy flow, not an independently documented WorkBuddy contract. It may be that
the two Tencent products share a gateway family; it may also be that the
third-party implementation copied the CodeBuddy shape and assumed it would work
on `www.workbuddy.ai`. We cannot distinguish those cases without official
documentation or an authorized live test.

This does not make the WorkBuddy path safe or authorized. It makes the evidence
weaker, because the WorkBuddy claims are not independent of CodeBuddy. It also
means:

- Do not copy the CodeBuddy engine's CLI identity headers into a WorkBuddy
  provider. That would impersonate the CodeBuddy CLI, not WorkBuddy.
- Do not treat the overlapping catalog as a WorkBuddy catalog. The same IDs may
  come from CodeBuddy or from a shared backend.
- Do not use "it works when I swap the host" as proof of a WorkBuddy contract.

The existing CodeBuddy engine is a pre-existing part of this repository and is
outside the scope of this change. Its headers and catalog are not a precedent for
adding another provider.

### 5.2 Model IDs claimed by OmniRoute

The PR's discovery normalizer reports 22 authenticated chat models. These IDs are
**third-party observations**, are not verified by us, and must never be hardcoded
as a contract:

```text
default-model
fast-model
balanced-model
primary-model
deep-model
kimi-k2.8-preview
deepseek-v4.1-flash
deepseek-v4.1-flash-sg
gpt-6-astra
hy4-preview-f
hy4-preview
hy3
gpt-5.6-sol
gpt-5.6-terra
gpt-5.6-luna
gpt-5.5
gpt-5.4
gemini-3.5-flash
glm-5.3
glm-5.2
kimi-k3
kimi-k2.6
```

If a future authorized implementation fetches a catalog, it must use the live
authenticated payload and treat this list as test fixture material only. The
catalog is volatile and account-dependent.

### 5.3 Official enterprise contract (WMA)

These rows are verified against the official Tencent Cloud documentation and the
official `@tencent-ai/managed-agent-sdk` package. They are a separate product
from consumer WorkBuddy.

| Surface | Contract | Source | Status | Notes |
| --- | --- | --- | --- | --- |
| Control-plane host | `workbuddyenterprise.tencentcloudapi.com` | API center 1831 | **Official** | Version `2026-07-09`; TC3/CAM |
| Control-plane auth | CAM SecretId/SecretKey, or OpenAPI `pt_` / `ck_` key | API center 1831; OpenAPI guide | **Official** | `pt_` only accepted as `Authorization: Bearer`; `ck_` accepts `X-Api-Key` or bearer |
| OpenAPI base path | `/v2/enterprises/{enterpriseId}/managedagent` | OpenAPI guide | **Official** | SaaS host `www.workbuddy.cn`; private edition uses the tenant domain |
| Create session | `POST /agents/{agentId}/sessions` / `CreateAgentSession` | API doc 138630 | **Official** | Returns `SessionId` + `EndpointSet`; non-idempotent; starts a sandbox |
| User token | `POST /user-access-token` / `DescribeUserAccessToken` | API doc 138826 | **Official** | Bearer token for the data plane only; JIT shadow users; `ExpiresIn` returned |
| Agent catalog | `DescribeBuiltinModelList` / `GET /builtin-models` | API doc 138624 | **Official** | Metadata only; no model-completion endpoint |
| Data-plane URL | `https://<AgentId>.ma.workbuddy.cn/v1/agents/acp` | ACP guide 140759 | **Official** | Use `EndpointSet[].Url`; do not hand-build the host |
| Data-plane auth | `Authorization: Bearer <user access token>` | ACP guide; `DescribeAgentSession` | **Official** | User-level token, not the CAM signature |
| Data-plane session | `X-Agent-Session-Id: <SessionId>` | ACP guide | **Official** | Required on ACP requests |
| Data-plane protocol | ACP JSON-RPC over HTTP + SSE | ACP guide | **Official** | `initialize`, `session/load`, `session/prompt`; POST returns 202 |
| Streaming | `session/update` notifications; `agent_message_chunk` | ACP guide; SDK README | **Official** | Text is assembled from chunks; not OpenAI SSE |
| Usage | `usage_update` notification; prompt `usage` in SDK | ACP guide; SDK README | **Official** | `inputTokens` includes manifest/system prompt |
| Concurrency | One in-flight `session/prompt` per session | ACP guide; SDK README | **Official** | Concurrent prompts queue |
| Session cleanup | No destroy/archive API; no idle reclamation | SDK README | **Official** | `disconnect()` leaves the sandbox running |
| Model selection | Bound to Agent version; `setModel` experimental | SDK README | **Official** | Not a per-request stable model switch |
| Public access restriction | Enterprise-bound Agent cannot use public/VPC access + chat (beta compliance) | Quick start 140236 | **Official** | Confirm with Tencent before assuming both |
| Cloud SDK LLM | `{endpoint}/.cloud/llm/models`, `/chat/completions`, `x-wb-webapp-access-key: wbpk_...` | Cloud SDK 0.1.4 README and bundle | **Official, app-scoped** | For WorkBuddy-generated apps / Genie BaaS; not a general provider API |

---

## 6. Security and authorization assessment

### 6.1 Agreement mapping

| Agreement section | Requirement | Effect on a SeavxRouter provider |
| --- | --- | --- |
| 6.1 | Personal, non-transferable, non-sublicensable, revocable licence | A gateway that serves multiple users is difficult to reconcile with personal use |
| 6.2 | Prior written permission for any use not expressly authorized | Needed before building or operating an outbound integration |
| 6.3 | No transfer or making the Service available to someone else | A multi-tenant router makes the Service available to others |
| 6.4(d) | No data mining, robots, or similar extraction | Automated catalog/protocol probing carries risk |
| 6.4(f) | No harvesting data or deciphering transmissions | Reverse-engineered protocol details are sensitive |
| 6.4(g) | Use only for the intended purpose | A general chat gateway is difficult to reconcile with the desktop app's intended purpose |
| 6.4(j) | No circumventing restrictions or protective measures | OmniRoute's `bodyStringReplacements` is a direct conflict |
| 6.4(l) | No acts not expressly authorized | The absence of an API grant is itself a warning |

This is not a legal opinion. It is a risk assessment based on the published
agreement. A lawyer or Tencent representative must resolve the interpretation.

### 6.2 The multi-user problem

SeavxRouter is a gateway. Even a self-hosted deployment can expose one provider
account to multiple API keys, tenants, or downstream users. That is precisely the
kind of "make available the Service to someone else" that §6.3 prohibits unless
Tencent grants permission.

A personal-use argument does not solve this by itself:

- The operator may be one person, but the router can serve other clients.
- The router stores and reuses one account's credentials for many requests.
- The router may rotate accounts to avoid quota limits, which looks like
  circumventing usage limits.

If Tencent authorizes the use, the authorization must explicitly cover a
multi-user gateway, account sharing, and automated access. A generic "you may use
the API" statement is not enough.

### 6.3 Prohibited techniques

The following techniques appeared in the researched implementations and must not
be used:

| Technique | Why it is prohibited |
| --- | --- |
| Reading `workbuddy-desktop-ai.info` or other desktop auth files | Credential reuse outside the client; conflicts with §6.3 and the project mandate |
| Sending the WorkBuddy desktop identity (`X-IDE-Type`/`X-IDE-Name: WorkBuddy`, desktop `X-IDE-Version`, merged app UA, `X-Agent-Intent: craft`) | Impersonating the desktop client; conflicts with §6.4(g)/(j) |
| Rewriting request-body strings to avoid `11128` | Circumventing an upstream channel restriction; §6.4(j) |
| Rotating accounts after a policy rejection | Evades the provider's decision; may amplify abuse |
| Hiding provider identity from the upstream | Deceptive; not a documented integration |
| Treating a desktop login as API authorization | The Model Configuration page explicitly warns against this |

Note: the existing CodeBuddy engine already sends `X-IDE-Type: CLI`,
`X-IDE-Name: CLI`, and `X-Agent-Intent: craft` for CodeBuddy. That is
pre-existing, provider-specific behavior outside this change. It is not evidence
that the same technique is authorized for WorkBuddy, and it must not be copied
into a WorkBuddy provider without a documented contract. The prohibition in this
section is specifically against presenting as the WorkBuddy desktop client or
evading WorkBuddy's channel checks.

### 6.4 Risk register

| Risk | Likelihood | Impact | Control |
| --- | --- | --- | --- |
| Account restriction or termination | High | High | Do not implement without written authorization |
| Terms-of-service violation | High | High | Legal review; explicit permission |
| Credential leakage from desktop files | Medium | High | Never read desktop files; use only an approved auth flow |
| Upstream protocol change | High | Medium | Live catalog; defensive parsing; no hardcoded model list |
| Error-code reliance | High | Medium | Documented mapping only; no retry on policy errors |
| Quota/credit abuse | Medium | High | Per-account budgets; no rotation on policy errors; audit |
| Multi-tenant exposure | High | High | Tenant allowlist; explicit consent; disable by default |
| Combo fallback masking a policy error | Medium | High | Classify policy errors as non-retryable |
| Supply-chain risk from copied code | Medium | Medium | Clean-room Go implementation; no code copying |
| Model catalog drift | High | Low | TTL cache; stale-while-revalidate; surface errors |

### 6.5 Controls required if the project ever proceeds

1. Written Tencent authorization that covers automated, multi-user gateway use.
2. A documented auth flow that does not require desktop credential extraction or
   client impersonation.
3. Explicit user consent and a visible risk notice before enabling the provider.
4. Provider disabled by default; no automatic account creation.
5. Per-account and per-tenant budgets; no unlimited shared pool.
6. Audit logging of provider, model, account label, status, and latency; never
   tokens or full prompts by default.
7. Policy errors classified as non-retryable; no account rotation.
8. Kill switch and immediate credential revocation.
9. No body rewriting, UA spoofing, or hidden headers.
10. Security review and legal sign-off before any live traffic.

### 6.6 Enterprise-specific assessment

The consumer agreement mapping above does **not** apply to WorkBuddy Enterprise.
Enterprise use is governed by the applicable Tencent Cloud/WorkBuddy Enterprise
agreement and the enterprise tenant's contract. That is a better starting point,
but it is not automatic approval for a gateway.

Enterprise-specific risks:

| Risk | Impact | Control |
| --- | --- | --- |
| `ck_` personal key is equivalent to the owner's credentials and bills the owner | High | Prefer a dedicated service identity / `pt_` application key; never share a personal key across tenants |
| `pt_` application key is long-lived and billed to the enterprise | High | Store in the existing secret store; scope to one enterprise; rotate on schedule |
| User-level access token is a bearer credential for ACP | High | Keep in memory only; never log; refresh before expiry; one token per user/session |
| Session sandbox has no destroy API and no idle reclamation | High (cost/resource) | Session pool with explicit reuse, caps, and operator-visible inventory; never create a session per request |
| Prompt content is executed by an agent with tools | High (data/tool side effects) | Disable or restrict connectors/skills; use a dedicated Agent; document tool behavior |
| Enterprise-bound Agent cannot use public/VPC access + chat (beta) | High (product fit) | Confirm with Tencent; do not assume enterprise entitlements and public ACP are compatible |
| Model/system prompt is bound to an Agent version | High (router semantics) | Treat the Agent as the unit of configuration; do not promise per-request model/system-prompt fidelity |
| Control-plane credentials can create/delete Agents and versions | Critical | Separate control-plane and data-plane identities; least privilege; no destructive calls from the router |
| Credits and runtime are metered | Medium | Budget caps, usage export, alerting, and a kill switch |
| Region/data residency | Medium | Choose the tenant region; document where prompts and artifacts live |

Even if these risks are accepted, the enterprise API still does not provide the
stateless model contract that `backend.BackendAPI` expects. That is a product-fit
problem, not only a security problem.

---

## 7. Architecture options

| Option | Description | Viability |
| --- | --- | --- |
| A. Consumer native device-flow engine | New `internal/providers/workbuddy` package using the claimed plugin flow, `X-Product`, `/v3/config`, `/v2/chat/completions` | **Rejected**: undocumented, tied to consumer subscription, prohibited techniques, and restrictive terms |
| B. Desktop credential reuse | Read the desktop auth file and refresh into SeavxRouter | **Rejected**: credential reuse, §6.3, project mandate |
| C. Client impersonation | Send desktop identity headers and UA | **Rejected**: deceptive, §6.4(g)/(j) |
| D. BYOK custom provider | Use SeavxRouter's existing custom OpenAI-compatible provider with the user's own model service | **Supported today**, but it does not serve WorkBuddy-hosted models |
| E. WorkBuddy Enterprise control plane + ACP | Official WMA integration: CAM/OpenAPI control plane, ACP data plane | **Official surface; NO-GO as a model provider**. It is an agent-session runtime with incompatible lifecycle and semantics |
| F. Genie BaaS Cloud SDK LLM | Use `/.cloud/llm/chat/completions` with an app `wbpk_` key | **Rejected**: app-scoped credential and contract; not a general provider API |
| G. Separate agent adapter | A new, explicitly scoped feature that exposes WMA Agents as agents, not as models | **Possible future work**, not this provider request; requires product, security, and enterprise approvals |

### 7.1 Decision

- Do not implement A, B, C, or F under any circumstances for this request.
- Do not implement E as a `backend.BackendAPI` model provider. The official WMA
  API is real, but it does not expose a stateless model-completions contract.
- Do not present D as a WorkBuddy provider; it is a separate, already-supported
  BYOK feature.
- Do not reuse the CodeBuddy engine. WorkBuddy is a separate product with a
  different host, account, and headers, and a catalog that must not be assumed
  identical.
- If the user wants WMA, treat it as a separate "agent adapter" product decision
  (option G), with its own contract, cost model, and approval gate.

### 7.2 Why not reuse CodeBuddy

The current CodeBuddy engine is a useful structural reference for:

- `auth.AuthStore` integration.
- Account snapshots and quota tracking.
- SSE parsing and tool-call assembly.
- Login and model-fetch patterns.

It is not a protocol match:

- The current CodeBuddy engine uses `https://www.codebuddy.ai`.
- WorkBuddy uses `https://www.workbuddy.ai` (and `workbuddy.cn` for the CN
  edition, per `llms.txt`).
- The accounts are not interchangeable (third-party claim).
- The headers differ, and the catalogs may overlap but are not interchangeable.

Copying the CodeBuddy engine and changing the host would be fragile and would blur
two separate products. A future authorized implementation should be a separate
package with its own tests.

### 7.3 Anticipated objection: "CodeBuddy already works this way"

The repository already ships a CodeBuddy engine that uses the same path shape.
That does not lower the bar for WorkBuddy:

- The CodeBuddy engine is pre-existing. Its authorization status is outside this
  research and is not evidence about WorkBuddy.
- CodeBuddy's headers and catalog are provider-specific. They are not a template
  for WorkBuddy.
- The known WorkBuddy community path uses the **desktop** auth file and desktop
  identity, not the CodeBuddy CLI identity. That is more invasive, not less.
- WorkBuddy is claimed to reject competitor client names (`11128`). A host-swapped
  CodeBuddy request may fail unless it impersonates or rewrites, both of which are
  prohibited here.
- A successful host swap would still be an undocumented integration, not an
  authorized one.

In short: "CodeBuddy exists" is an argument for code reuse, not for authorization.
This project should not repeat an unverified pattern just because it already has
one instance of it.

---

## 8. Conditional implementation spec (only if GO)

This section is a design sketch for Phase 3. It is **not** approval to implement.
Sections 8.1-8.9 describe the **consumer** device-flow engine that the evidence
does not authorize. Section 8.10 describes why the official enterprise API does
not fit this shape and what a separately scoped agent adapter would require.

### 8.1 Package layout

```text
internal/providers/workbuddy/
  workbuddy.go      # engine, snapshots, Models, HasModel, Default, Chat, Complete, Stream
  auth.go           # device flow, poll, refresh, token persistence, expiry
  catalog.go        # authenticated catalog fetch + cache + parser
  stream.go         # SSE decoding, tool calls, usage, reasoning
  quota.go          # documented quota/credits only
  errors.go         # upstream code -> backend error class
  workbuddy_test.go
  auth_test.go
  catalog_test.go
  stream_test.go
  quota_test.go
```

### 8.2 Engine contract

Implement `backend.BackendAPI`:

```go
type Engine struct {
    Store        *auth.AuthStore
    HTTP         *http.Client
    BaseURL      string        // documented base URL only
    DefaultModel string        // operator override; empty means catalog default
    // catalog cache, per-account quota state, mutexes
}
```

Required methods:

- `Models(ctx) ([]backend.Model, error)`
- `HasModel(ctx, id) bool`
- `Complete(ctx, model, prompt) (*backend.Result, error)`
- `Stream(ctx, model, prompt, onDelta) (*backend.Result, error)`
- `Chat(ctx, *backend.ChatRequest, onDelta) (*backend.ChatResult, error)`
- `Default() string`
- Optional `Check(ctx) []backend.AccountCheck`
- Optional `Quota() auth.ProviderQuota`

### 8.3 Authentication

Only implement a flow that Tencent documents or authorizes. If the plugin flow is
authorized:

1. `POST` the state endpoint with the documented platform parameter.
2. Open the returned `authUrl` in the browser.
3. Poll the token endpoint at the documented interval.
4. Treat pending as pending; do not spin.
5. Consume the token once and persist it through `auth.AuthStore`.
6. Refresh with the documented carrier; rotate the refresh token if the response
   provides a new one.
7. Parse expiry from the documented field or JWT claim; if neither exists, use the
   documented `expiresIn`.
8. Merge duplicate accounts by email/account ID, following the CodeBuddy pattern.

Do not:

- Read desktop files.
- Copy tokens from another client.
- Add undocumented identity headers.
- Fall back to a hardcoded token.

### 8.4 Catalog

- Fetch only the documented catalog endpoint with the documented auth header.
- Parse only documented fields; ignore unknown fields.
- Drop entries without an ID.
- Do not invent model names.
- Cache with `backend.NewCatalog` and a documented TTL.
- Serve stale data while refreshing.
- If the fetch fails and no cache exists, return an error; do not fall back to a
  hardcoded list unless Tencent publishes one.
- Do not allow passthrough of arbitrary model IDs unless Tencent documents it.

### 8.5 Chat and streaming

- Build an OpenAI-shaped request only if that is the documented contract.
- If the upstream requires streaming, always request SSE and aggregate for
  `Complete` callers.
- Map SSE content, reasoning, tool calls, finish reason, and usage into
  `backend.ChatDelta` / `backend.ChatResult`.
- Preserve tool-call IDs and argument strings.
- Handle `[DONE]`, blank frames, comments, malformed JSON, and context
  cancellation.
- Do not rewrite message content or client names.
- If the upstream rejects normal history, surface a clear
  `ErrorClassUnsupportedCapability`; do not silently repair it unless Tencent
  documents the required shape.

### 8.6 Errors and rotation

Map only documented codes:

| Upstream condition | Backend class | Rotation |
| --- | --- | --- |
| 401/403 auth failure | `ErrorClassProviderAuth` | Next account allowed |
| 429 rate limit | `ErrorClassRateLimited` | Next account allowed |
| 5xx / timeout | `ErrorClassTemporary` | Next account allowed |
| Context length | `ErrorClassContextLimit` | No account rotation; follow the existing combo classifier |
| Unsupported capability | `ErrorClassUnsupportedCapability` | No account rotation |
| Policy/channel rejection | `ErrorClassClient` or `ErrorClassProviderAccess` | **No rotation** |
| Unknown code | `ErrorClassUnknown` | No blind retry |

Never treat `11128`, `11148`, or `11155` as retryable until Tencent documents
them. A policy rejection must not be hidden by combo fallback or account rotation.

### 8.7 Multi-provider wiring

- Add `WorkBuddy backend.BackendAPI` to `MultiBackend`.
- Add `case "workbuddy"` in `providerBackendFor`.
- Add the backend to `Quota()`.
- Add `"workbuddy"` to `providerNames`.
- Add account loading and engine construction in `main.go`.
- Add `"workbuddy": true` to `builtinProviderNames`.
- Add the refresh-token requirement only if login always returns a refresh token.
- Add `'workbuddy'` to `OAUTH_PROVIDERS` only if the login is OAuth-like.
- Add a local logo and alias in `providerIcons.ts` and
  `web/public/providers/workbuddy.png`.

### 8.8 UI and operations

- Show provider name, auth type, account count, default model, and health.
- Show a risk notice before login; require explicit confirmation.
- Keep the provider disabled until at least one account is configured.
- Provide a clear error when the provider is unauthorized or unconfigured.
- Do not show token values, desktop paths, or internal error bodies to the panel.

### 8.9 Security invariants

A future implementation must pass these review invariants:

- No read of `~/.workbuddy-ai`, `CodeBuddyExtension`, or desktop app files.
- No WorkBuddy desktop identity headers (`X-IDE-Type`/`X-IDE-Name: WorkBuddy`,
  desktop version/UA, `X-Agent-Intent: craft`).
- No body string replacement to avoid an upstream restriction.
- No hidden retries after policy errors.
- No token in logs, errors, metrics, or audit records.
- No cross-tenant account sharing without authorization.
- No default-on behavior.

### 8.10 Why the official WMA API does not fit `backend.BackendAPI`

WMA is officially documented and could be called from Go without a sidecar. It
still fails the model-provider design for these concrete reasons:

| `backend.BackendAPI` expectation | WMA reality |
| --- | --- |
| `Models()` returns selectable model IDs | `DescribeBuiltinModelList` returns metadata, but a session runs an Agent version whose model is fixed at version creation; `setModel` is experimental |
| A request carries its own system prompt and messages | The system prompt and tools live in the Agent `Manifest`/version; per-request system prompts are not preserved |
| Stateless or cheap request-scoped state | Every session starts a sandbox; there is no destroy API and no idle reclamation |
| Parallel independent requests | One in-flight `session/prompt` per session; concurrency needs a pool of sandboxes |
| OpenAI-style SSE / JSON response | ACP JSON-RPC over HTTP+SSE, with `agent_message_chunk`, `usage_update`, permissions, and questions |
| Tool calls are optional and client-controlled | The Agent can execute sandbox tools and connectors; tool/permission events need an application policy |
| Bounded latency and cost per call | No default prompt timeout; caller enforces 180 s; input tokens include the manifest and can be ~20k for a one-line prompt |
| No control-plane writes | Creating/migrating sessions and versions is a control-plane operation with billing and lifecycle effects |

A future option G ("agent adapter") would need a different contract, for example:

- one configured WMA Agent per provider account, with a declared model/version;
- a session pool with explicit reuse, maximum size, and orphan inventory;
- a policy that disables connectors/skills unless the operator opts in;
- a mapping from ACP notifications to a documented agent-event stream, not to
  OpenAI chat deltas;
- explicit cost accounting (credits + runtime) and a kill switch;
- approval from the enterprise tenant and Tencent for multi-user access.

That is a separate feature, not a native WorkBuddy model provider.

---

## 9. Proposed file changes

**None of these changes is approved or proposed for implementation under the
current verdict.** The list is a contingency record for the consumer path only.
The enterprise/WMA path, if separately scoped, would need a different package and
a different contract; it would not reuse this layout.

### 9.1 New files

| Path | Purpose |
| --- | --- |
| `internal/providers/workbuddy/workbuddy.go` | Engine and `BackendAPI` implementation |
| `internal/providers/workbuddy/auth.go` | Device flow, refresh, persistence |
| `internal/providers/workbuddy/catalog.go` | Authenticated catalog + cache |
| `internal/providers/workbuddy/stream.go` | SSE and tool-call assembly |
| `internal/providers/workbuddy/quota.go` | Documented quota/credits only |
| `internal/providers/workbuddy/errors.go` | Error-code mapping |
| `internal/providers/workbuddy/workbuddy_test.go` | Engine tests |
| `internal/providers/workbuddy/auth_test.go` | Login/refresh tests |
| `internal/providers/workbuddy/catalog_test.go` | Catalog tests |
| `internal/providers/workbuddy/stream_test.go` | SSE tests |
| `internal/providers/workbuddy/quota_test.go` | Quota tests |
| `web/public/providers/workbuddy.png` | Panel logo |

### 9.2 Modified files

| Path | Change | Risk |
| --- | --- | --- |
| `main.go` | Import, login case, provider name, account bucket, loader, factory, boot, log | Dirty with user work; surgical edits only |
| `internal/multi/multi.go` | Struct field, routing case, quota list | Dirty with combo/routing work; must not regress |
| `internal/httpapi/providers.go` | Built-in name guard | Dirty with provider work |
| `internal/auth/auth.go` | Refresh-token requirement (only if needed) | Touches shared credential normalization |
| `web/src/lib/providers.ts` | OAuth provider set | UI-only |
| `web/src/lib/providerIcons.ts` | Logo alias/allowlist | UI-only |
| `README.md` | Provider list and disclaimer | Documentation |
| `skills/seavxrouter/SKILL.md` | Provider list, if the skill is kept in sync | Documentation; optional |

### 9.3 Explicit non-changes

- `docs/CONTEXT-COMBO-FIX.md`: keep the combo fixes intact.
- `internal/multi/combo*`, `internal/backend/errors.go`: no changes without a
  separate demonstrated need.
- Unrelated providers: do not edit.
- The pre-existing dirty files: do not revert or reformat wholesale.
- `internal/httpapi/providersync.go`: preserve; do not delete as "unused".

If implementation is ever approved, the WorkBuddy changes should be isolated in
their own commit(s) after the user's dirty work is committed or otherwise
separated. No such commit is authorized now.

---

## 10. Test and acceptance plan

### 10.1 Offline unit tests

Use `httptest.Server` for every upstream interaction. Never call a real provider
from a test.

| Area | Cases |
| --- | --- |
| Auth state | Success, malformed JSON, non-zero code, missing state/authUrl, HTTP error |
| Auth poll | Pending `11217`, success, one-shot reuse, expiry, cancellation, malformed response |
| Refresh | Header carrier, missing header, malformed token, rotation, expiry, network error |
| Persistence | Save/load, duplicate merge, missing refresh token, DB and file modes |
| Catalog | Authenticated payload, null models, object map, missing IDs, media tags, malformed entries |
| Cache | First fetch, stale-while-revalidate, failed refresh keeps stale, timeout |
| Chat | Non-stream aggregation, SSE assembly, tool calls, reasoning, usage, `[DONE]`, blank frames |
| Errors | 401, 403, 429, 5xx, context limit, policy codes, unknown codes |
| Rotation | Auth/quota/temporary rotate; policy/client do not |
| Security | No WorkBuddy desktop identity headers, no desktop file reads, no body replacement, tokens redacted |

### 10.2 Contract tests

- Assert the exact request path, method, and documented headers.
- Assert that no undocumented impersonation header is present.
- Assert that the request body preserves user content verbatim.
- Assert that non-stream callers receive a valid aggregated response.
- Assert that a policy rejection is not retried or rotated.
- Assert that the provider is disabled without an account.

### 10.3 Integration tests

- Boot a `MultiBackend` with a fake WorkBuddy engine and a fake second provider.
- Verify `provider/model` routing.
- Verify combo fallback still works for auth/quota errors and does not run for
  policy errors.
- Verify `Quota()` includes the provider and respects the disabled flag.
- Verify the admin provider list shows the correct auth type, account count, and
  model count.

### 10.4 Live gated tests

Only after written approval:

- Use a dedicated test account, not a production account.
- Cap requests (for example, one tiny completion) and record the cost.
- Run a single-turn request and a two-turn tool/reasoning request.
- Verify the catalog and quota response shapes.
- Record request IDs, status codes, and error codes.
- Stop immediately on any policy or account warning.
- Do not run in CI and do not commit credentials.

For a hypothetical enterprise/WMA test, the gate is stricter:

- A dedicated enterprise tenant and a dedicated Agent, not a production Agent.
- A dedicated `ck_` service identity or `pt_` application key, least privilege,
  with control-plane destructive actions disabled.
- A hard budget cap for Credits and session hours.
- One session, reused across at least two turns; verify `EndpointSet`, ACP
  `initialize`/`session/load`/`session/prompt`, `agent_message_chunk`,
  `usage_update`, and `stopReason`.
- Verify whether the Agent is enterprise-bound and whether public access plus
  enterprise resources is allowed; stop if the console or API reports a
  compliance restriction.
- Delete the Agent at the end (the only documented way to release its sessions).

### 10.5 Acceptance matrix

| ID | Criterion | Status |
| --- | --- | --- |
| A1 | Consumer WorkBuddy inference API documentation exists | **FAIL** - no API page in the 36-page consumer sitemap |
| A2 | Written Tencent authorization for consumer gateway use exists | **FAIL** - not provided |
| A3 | Consumer auth flow is documented and does not require desktop credential reuse | **FAIL** - only undocumented plugin flow known |
| A4 | No client impersonation required | **FAIL** - community path uses WorkBuddy desktop `X-IDE-*` / UA |
| A5 | No upstream restriction circumvention | **FAIL** - OmniRoute rewrites body strings for `11128` |
| A6 | Consumer protocol independently reproducible | **FAIL** - third-party claims only; no live test by us |
| A7 | Consumer test account and cost approval | **BLOCKED** - not provided |
| A8 | Consumer multi-user use complies with the agreement | **FAIL** - §6.1/6.3 restrict transfer and non-personal use |
| A9 | Offline implementation complete | **NOT STARTED** - intentionally |
| A10 | `go build ./...` | **PASS** (baseline) |
| A11 | `go vet ./...` | **PASS** (baseline) |
| A12 | `go test ./...` | **PASS** (baseline, cached) |
| A13 | `web` typecheck | **PASS** (baseline) |
| A14 | `gofmt -l .` | **FAIL** (pre-existing `internal/webui/webui_test.go`) |
| A15 | `git diff --check` | **FAIL** (pre-existing EOF blank lines) |
| A16 | Combo fallback regression | **PASS** (baseline tests; no code changed) |
| E1 | Official enterprise API documentation exists | **PASS** - Tencent Cloud product 1831 / API 1831 |
| E2 | Official enterprise model-completions endpoint exists | **FAIL** - the data plane is ACP agent sessions; only model metadata is exposed |
| E3 | Enterprise auth is documented and does not require desktop credential reuse | **PASS** - CAM SecretId/SecretKey, `pt_`/`ck_`, user access token |
| E4 | Enterprise contract maps to `backend.BackendAPI` without semantic loss | **FAIL** - model/system prompt bound to Agent version, one prompt per session, tools/permissions |
| E5 | Session lifecycle and cost are acceptable for a gateway | **FAIL** - no destroy API, no idle reclamation, sandbox per session, credits + runtime |
| E6 | Public access and enterprise-bound resources are compatible | **BLOCKED** - beta compliance note says they are not currently combined |
| E7 | Enterprise account, Agent, and cost approval | **BLOCKED** - not provided |
| E8 | Cloud SDK LLM is a general provider API | **FAIL** - app-scoped `publicConfig` and `wbpk_` key |
| E9 | Enterprise multi-user gateway authorization | **BLOCKED** - not provided |
| E10 | Enterprise live verification | **NOT RUN** - no credentials or approved spend |

### 10.6 Regression commands

```sh
go build ./...
go vet ./...
go test ./...
cd web && bun run typecheck && bun run test
gofmt -l .
git diff --check
```

`gofmt -l .` and `git diff --check` currently fail for pre-existing reasons. A
future implementation must not make them worse and must not "fix" unrelated files
without approval.

---

## 11. Blockers and required approvals

| ID | Blocker | Owner | Exit criterion |
| --- | --- | --- | --- |
| B1 | No official consumer inference API documentation | Tencent / user | Published docs or written authorization |
| B2 | Consumer protocol is third-party only | Research | Independent verification against a documented contract |
| B3 | No approved consumer test account or spend | User | Test account, cost cap, explicit approval |
| B4 | Consumer multi-user gateway may violate §6.3 | Legal / Tencent | Written permission covering multi-user automation |
| B5 | Consumer streaming/history/error semantics are unverified | Research | Documented behavior or controlled test evidence |
| B6 | Consumer catalog is volatile and account-dependent | Engineering | Live fetch with defensive parsing; no hardcoded list |
| B7 | Dirty working tree contains user work | User | Commit/separate user work before any WorkBuddy commit |
| B8 | No impersonation or evasion allowed | Engineering | Design review confirms no prohibited techniques |
| B9 | WMA has no model-completions data plane | Product / Tencent | A documented model API, or a separate agent-adapter scope |
| B10 | WMA session lifecycle is incompatible with a stateless router | Product / Engineering | Session pool design, orphan inventory, and cost cap accepted |
| B11 | WMA public access + enterprise-bound resources are restricted in beta | Tencent | Written confirmation that the intended deployment is supported |
| B12 | No enterprise tenant, Agent, or CAM/OpenAPI credential | User | Dedicated enterprise test account and Agent |
| B13 | No enterprise cost cap or multi-user authorization | User / Legal | Credits/runtime cap and written enterprise permission |

---

## 12. GO/NO-GO verdict

### 12.1 Verdict

**NO-GO.**

The research gate is not satisfied. There is no documented, authorized native
WorkBuddy inference path. The available community paths rely on undocumented
plugin auth, desktop credential reuse, client impersonation, or request-body
evasion. Implementing any of them would conflict with the project's mandate and
the published Service Agreement.

### 12.2 Conditions that would flip the verdict

All of the following must be true:

1. Tencent publishes official WorkBuddy inference API documentation, **or**
   provides written authorization for this exact use case.
2. The authorization explicitly covers automated access and a multi-user gateway,
   or the design is changed to a single-user, non-shared deployment that Tencent
   approves.
3. The auth flow is documented and does not require reading desktop credentials
   or impersonating the official client.
4. The protocol can be independently verified, including catalog, chat, streaming,
   tool calls, and error codes.
5. An approved test account and cost cap are available for live verification.
6. Security and legal reviews sign off on the design.

### 12.3 What does not flip the verdict

- More community implementations.
- A working reverse-engineered client.
- A better `strictChatHistory` repair.
- A more complete body-string replacement list.
- A successful single-turn smoke test.
- The fact that OmniRoute merged its provider.

These reduce implementation uncertainty, but they do not create authorization.

### 12.4 Recommended alternative

If the goal is to use the user's own models, use SeavxRouter's existing custom
OpenAI-compatible provider (`seavxrouter provider add`) or WorkBuddy's inbound
Model Configuration. That is a supported BYOK path and does not require a
WorkBuddy outbound adapter.

If the goal is specifically to serve WorkBuddy-hosted models, wait for an official
API or written permission. Do not build on the undocumented flow.

---

## 13. Remaining tasks

### If the user accepts NO-GO

1. Keep this dossier as the research record.
2. Close the WorkBuddy provider request as "blocked on authorization".
3. Optionally add a short FAQ note that WorkBuddy is a separate product from
   CodeBuddy and is not supported.
4. Do not modify the dirty tree.

### If the user wants to pursue authorization

1. Contact Tencent/WorkBuddy for API access and written permission.
2. Ask specifically about automated gateway use, multi-user access, account
   sharing, and rate/quota limits.
3. Request the official auth flow, catalog endpoint, chat contract, error codes,
   and streaming requirements.
4. Obtain a test account and a cost cap.
5. Re-run Phase 1 with those documents before writing code.

### If authorization is granted

1. Re-audit the dirty tree and isolate user work.
2. Implement the package from section 8.
3. Add offline tests first.
4. Run the gated live tests.
5. Update the acceptance matrix with evidence.
6. Request approval before any commit, push, or deployment.

---

## 14. Evidence log

### 14.1 Repository

| Item | Value |
| --- | --- |
| Branch / HEAD | `main` / `abb2e0d4da27e29fbd0a452a947ee809e05dfa21` |
| WorkBuddy code search | No matches in source, docs, skills, or README before this dossier |
| Build / vet / test | Pass on 2026-12-10 |
| Web typecheck | Pass on 2026-12-10 |
| `gofmt -l .` | `internal/webui/webui_test.go` (pre-existing) |
| `git diff --check` | 3 EOF blank lines (pre-existing) |

### 14.2 Official URLs

| URL | Result |
| --- | --- |
| `https://www.workbuddy.ai/docs/sitemap-workbuddy-workbuddy.xml` | 36 consumer pages; no API/CLI/developer page |
| `https://www.workbuddy.ai/llms.txt` | Desktop product description; no API section |
| `https://www.workbuddy.ai/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Model-Configuration` | Inbound BYOK; `~/.workbuddy-ai/models.json` |
| `https://www.workbuddy.ai/document/term` | Service Agreement, last updated August 2026 |
| `https://www.workbuddy.ai/docs/cli/` | 200; CodeBuddy shell page |
| `https://www.workbuddy.ai/docs/ide/` | 200; CodeBuddy shell page |
| `https://www.workbuddy.ai/docs/` | 200; CodeBuddy shell page |
| `https://www.workbuddy.ai/docs/api/` | 200; CodeBuddy shell page |
| `https://www.workbuddy.ai/docs/developer/` | 200; CodeBuddy shell page |
| `https://www.workbuddy.ai/docs/workbuddy/From-Beginner-to-Expert-Guide/Error-Code` | Consumer error page; no `11128`/`11148`/`11155`/`11101` |

### 14.3 Third-party URLs and SHAs

| Item | Value |
| --- | --- |
| OmniRoute PR | `https://github.com/cheaper-inference/OmniRoute/pull/14212` |
| OmniRoute merge commit | `1c849c5d07bbd31b334448034998e1ad37de6fa1` |
| OmniRoute head commit | `b98afc85e48b57abe9943b0a5f57363f9ad5fedd` |
| `workbuddy-connect-api` main | `232def29b30b3287394fe7820c2702be95cc8dd2` |
| `Sliverkiss/workbuddy2api` | 404 on 2026-12-10 |
| 9router discussion | `https://github.com/decolua/9router/discussions/4299` |
| 9router master | `4dc4d3d292479d348b3a5f4730eb7d7523e51be4` |

### 14.4 What was not done

- No WorkBuddy inference request.
- No device-flow authorization attempt.
- No credential extraction.
- No commit, push, merge, or deployment.
- No edit to Go, TypeScript, config, or test files.
- No change to any provider, combo, auth, or UI file.

---

## Appendix A - Third-party response shapes (unverified)

These shapes are recorded only to guide a future authorized implementation. They
are not a contract.

```text
POST /v2/plugin/auth/state?platform=CLI

{
  "code": 0,
  "data": {
    "state": "...",
    "authUrl": "https://www.workbuddy.ai/login?platform=CLI&state=..."
  }
}
```

```text
GET /v2/plugin/auth/token?state=...

pending:
{ "code": 11217, "msg": "..." }

complete:
{ "code": 0, "data": { "accessToken": "...", "refreshToken": "...", "expiresIn": 0 } }
```

```text
POST /v2/plugin/auth/token/refresh
header: X-Refresh-Token: ...

{ "code": 0, "data": { "accessToken": "...", "refreshToken": "...", "expiresIn": 0 } }
```

```json
// GET /v3/config
{
  "code": 0,
  "msg": "...",
  "requestId": "...",
  "data": {
    "models": [
      {
        "id": "...",
        "name": "...",
        "maxInputTokens": 0,
        "maxOutputTokens": 0,
        "supportsToolCall": true,
        "supportsImages": true,
        "supportsReasoning": true,
        "tags": []
      }
    ]
  }
}
```

If Tencent publishes a contract, replace these examples with the official schema
and delete this appendix.

## Appendix B - Dirty-tree inventory

The full `git status --short` at the start of this phase is recorded in section
2.1. The important operational rule is:

> Do not reset, stash, checkout, or reformat the working tree. Any future
> WorkBuddy change must be additive and must preserve every pre-existing diff,
> including the untracked `internal/httpapi/providersync.go` and its tests.

## Appendix C - Glossary

| Term | Meaning |
| --- | --- |
| WorkBuddy | Tencent's office-work agent desktop application |
| CodeBuddy | Tencent's coding agent (IDE, plugin, CLI); a separate product |
| Plugin auth | The undocumented device-style flow used by the WorkBuddy/CodeBuddy client family |
| BYOK | Bring your own key/model; WorkBuddy's inbound custom-model configuration |
| Combo | SeavxRouter's named fallback list (`combo/<name>`) |
| Policy error | An upstream rejection based on channel, client, or usage restrictions; must not be retried or rotated |
| `X-Product` | Header claimed by third parties as required by the WorkBuddy gateway; unverified |
| `11128` | Upstream error claimed for an unapproved channel; OmniRoute evades it by rewriting body strings |
| `11148` / `11155` | Upstream errors claimed for broken tool-call history / missing reasoning replay |
| `11101` | Upstream error claimed for non-stream requests |
