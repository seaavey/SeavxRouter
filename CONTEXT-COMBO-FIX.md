# Combo fallback incident — Milestone 1 checkpoint

## Scope and status
- Repository: `/root/SeavxRouter`; branch: `fix/combo-provider-fallback`; base checkpoint: `b5c4c7d29276fbe2876ba5c0c34cd7e0c5ed3cc0`.
- Milestone 1 includes provider-specific error classification, wrapped status preservation, ambiguous 422 handling, Chat/Complete/Stream fallback, deterministic `ComboFailure` aggregation, correct HTTP/SSE metadata, and compatibility tests.
- Milestone 2 is deferred and is not a delivery blocker absent a demonstrated Milestone 1 safety/correctness dependency.
- Existing user work preserved; no reset/stash. No commit, push, PR, merge, or production change has been performed.

## Proven root cause
- `internal/multi/multi.go` retries combo members only when `backend.IsFailoverError` classifies the upstream error retryable. Typed 422 errors describing remaining trial balance OR model context were not failover-eligible in the base classifier.
- The phrase is ambiguous and cannot establish quota exhaustion. Exact incident regression coverage was observed failing before the classifier change. No production logs were available to establish the specific production trigger.

## Implementation present
- `internal/backend/errors.go`: typed/wrapped status classification, context/client/auth/access/temporary/ambiguous/capacity/rate-limit classes, safe upstream message sanitization.
- `internal/multi/multi.go`: ComboFailure tracks attempts and aggregate outcome; Chat/Complete/Stream use fallback before stream output and do not retry after output commitment.
- `internal/completions/server.go`, `openai.go`, `anthropic.go`: normalized OpenAI-compatible response and SSE metadata, with combo exhaustion metadata only for ComboFailure. Streaming log status retains upstream status except legacy quota→429 mapping.
- Existing changes in `internal/providers/upstream/custom.go` and tests remain part of the tree.

## Acceptance and verification evidence
- Real-combo handler test: `internal/completions/combo_handler_agent_test.go::TestComboHandlerFallbackOutcomeUsesHTTPErrorBody`; quota-only error returns JSON 429, OpenAI type/code asserted, attempts asserted (one quota provider; second member uncalled). PASS.
- Non-combo metadata: `internal/completions/combo_handler_agent_test.go::TestStandaloneHandlerErrorHasNoComboMetadata`. PASS.
- SSE post-commit error event: `internal/completions/combo_handler_agent_test.go::TestStreamingHandlerWritesErrorEventAfterProviderFailure`. PASS; only one provider and no fallback output duplication is not asserted through a real combo.
- Aggregate classification: `internal/multi/aggregation_agent_test.go::TestAggregateComboFailureKinds` includes quota+unclassified outage => mixed, preventing quota-only. `TestAggregateComboFailureOrderIndependent` covers quota/context reversed. PASS.
- Provider outage resolution classification: `internal/multi/aggregation_agent_test.go::TestAggregateComboFailureKinds` covers provider-not-configured => unavailable. `upstreamError` maps this to 502 `combo_providers_unavailable`. Focused multi/completions tests PASS.
- Final quality gate on the current source after all implemented changes: `git diff --check`, `go test ./... -count=1`, `go test -race ./... -count=1`, `go vet ./...`, `go build ./...`: PASS (exit 0 for the combined command).
- No repository CI workflow/Makefile/Taskfile was found. No PR exists yet.


## Reviewer findings and resolution
- Independent reviewer found: quota + unclassified/outage member could incorrectly aggregate as quota-only, yielding false HTTP 429. Patched `aggregateComboFailure` to classify any quota+terminal mixture as mixed; added regression in `internal/multi/aggregation_agent_test.go`. Focused multi/completions tests pass after this change.
- Reviewer also noted custom `HTTPError.Is` ignores added metadata fields. It currently matches typed HTTP errors by status/message, consistent with the pre-existing identity semantics; no distinct sentinel-identity requirement was evidenced and the fields are transport metadata, not identity keys. Reassess if callers depend on metadata-sensitive `errors.Is`.
- No Critical/High findings were reported; the false-429 P2 finding was corrected.

## Deferred Milestone 2 requirements
- Unified provider cooldown interface.
- Generic Retry-After infrastructure.
- Capability-aware provider eligibility architecture.
- Request ID propagation infrastructure.
- Expanded structured observability.

## Remaining gaps and risks
- Handler-level acceptance matrix remains incomplete: no verified HTTP cases yet for fallback success after ambiguous 422 or confirmed quota exhaustion, all-provider rate-limits, quota+ambiguous response mapping, all-context failure response, terminal client error, wrapped ambiguous handler path, resolution+quota/outage HTTP response, or equivalent reversed order at the handler seam.
- Streaming: no verified real-combo SSE tests for pre-commit fallback success, pre-commit all-quota actual HTTP 429, mixed failures, or no duplicate partial tokens/tool calls after commitment. Existing stream unit coverage verifies error event, not full required output assertions.
- Provider resolution classification is currently detected from error text (`provider not configured`) and classified as unavailable; errors from provider-specific configuration/resolution paths should be exercised at the HTTP handler seam before release.
- Final quality gate has passed on current source, but no commit/push/PR/review-after-full-acceptance has occurred.

## Task 02.1 — Regression recovery and verification
- `internal/multi` initial failure: `TestCustomProviderRouting`; assertion at `multi_test.go:125`, expected bare model fallback to resolve the sole custom provider, actual `unknown provider "deepseek-ai"`.
- Root cause: unknown slash-prefix resolution returned immediately, preventing legacy fallback for bare model IDs containing `/` (e.g. `deepseek-ai/deepseek-v3`). Restored the existing single-custom-provider fallback; targeted test and full multi package pass.
- Existing fixed-prefix resolution now validates model availability for providers exposing model catalogs; unavailable member failures are recorded and aggregated without upstream requests. Resolution-only and mixed cases use 502 (`backend_error`, `combo_providers_unavailable` or `combo_provider_failures`); mixed quota/outage is not mislabeled 429 or client-side 4xx. Temporary upstream errors participate in mixed classification; quota-only remains 429.
- Integration tests: `TestComboHandlerAllResolutionFailuresAreUnavailable` PASS; `TestComboHandlerResolutionFailureFallsBackToSuccess` PASS; `TestComboHandlerResolutionAndQuotaIsMixed` PASS (both member orders); `TestComboHandlerResolutionAndOutageIsGatewayError` PASS (both member orders). The unknown arbitrary-prefix case is not asserted as unknown because it is ambiguous with legacy bare-model fallback.
- Task 01 `TestComboHandlerFallsBackAfterAmbiguous422`: PASS on final state.
- Final verification logs: `/tmp/seavxrouter-task02/{backend,multi,completions,task01,task02,race,diff}.log`; `results.txt` records exit 0 for all seven commands: backend, multi, completions, Task 01 regression, Task 02 matrix, race suite, and diff check.
- Remaining risks: custom bare model IDs with slash are inherently ambiguous with unknown provider prefixes; provider-specific model catalog validation behavior depends on each backend's `HasModel` implementation. No broad full-repository tests run.
- Next Task 03 action: inspect the Task 03 scope/checkpoint and create its own isolated implementation/test plan; do not begin it as part of this commit.
## Task 04 — Context limits and invalid request handling
- Added handler integration tests in `internal/completions/combo_handler_agent_test.go`: `TestComboHandlerContextLimitFallsBackAndPreservesPayload`, `TestComboHandlerAllProvidersContextLimited`, `TestComboHandlerContextQuotaMixedBothOrders`, `TestComboHandlerContextOutageMixedBothOrders`, `TestComboHandlerInvalidClientRequestStopsFallback`, `TestComboHandlerInvalidRequestQuotaWordsNotQuota`, `TestComboHandlerInvalidRequestBodyRejectedBeforeProvider`, `TestComboHandlerUnknown422RemainsClientError`, `TestComboHandlerWrappedContextAndInvalidErrors`, and `TestComboHandlerAllProvidersAmbiguous422RemainsMixed`.
- HTTP contract: context-only → 422 `invalid_request_error` / `context_length_exceeded`; upstream 400 or unknown 422 → 400 `invalid_request_error` / `invalid_request`; malformed local JSON → 400 `invalid_request_error` / `invalid_json`; context+quota/outage → 502 `backend_error` / `combo_provider_failures`; all ambiguous incident failures → 502 `backend_error` / `combo_provider_failures`; context fallback → 200; direct provider errors retain 422/400 mappings without Combo metadata.
- Initial malformed-body assertion expected `invalid_request`; observed API contract is `invalid_json`; updated test to actual documented behavior. No production change.
- Logs: `/tmp/seavxrouter-task04/`; results.txt records exit 0 for Task 04, backend, multi, completions, race, custom route, Task 01, Task 02, Task 03 and diff.
- Remaining risk: free-form non-typed provider errors still depend on message heuristics. No truncation or capability-routing work was added.
- Next Task 05 action: inspect its acceptance criteria before changes.

## Task 03 — Mixed failure HTTP handler integration
- Added `internal/completions/combo_handler_agent_test.go` coverage for quota-only, all rate limits, quota+ambiguous 422, quota+503, rate limit+temporary outage in both orders, ambiguous-only, temporary-only, wrapped quota/ambiguous, and quota+outage followed by success.
- Verified contract: quota-only → HTTP 429 `rate_limit_error` / `combo_providers_exhausted`; mixed/outage/ambiguous → HTTP 502 `backend_error` / `combo_provider_failures`; successful fallback → HTTP 200 with Provider C response. Calls and attempts are checked. Task 03 focused matrix exit 0.
- Verification logs: `/tmp/seavxrouter-task03/`. `results.txt` records exit 0 for backend, multi, completions, race, legacy custom routing, Task 01, Task 02, Task 03 matrix, and diff check.
- No Task 03 production defect demonstrated. Existing aggregation and handler mapping passed. Wrapped errors preserve classification. Risks: arbitrary unknown slash-prefix remains ambiguous with legacy slash-containing bare model IDs; mixed streaming handler coverage is not included.
- Next Task 04 action: inspect its scope and acceptance criteria; do not combine its work with Task 03.

- Test: `internal/completions/combo_handler_agent_test.go::TestComboHandlerFallsBackAfterAmbiguous422`.
- Setup: real `multi.MultiBackend` Combo with deterministic custom backends; provider A returns HTTP 422 with the exact ambiguous trial-balance/context message; provider B returns `response from Provider B`.
- Assertions: HTTP 200; body content comes from provider B; A called once; B called once (combo config establishes A→B attempt order).
- Targeted test command: `go test ./internal/completions -run '^TestComboHandlerFallsBackAfterAmbiguous422$' -count=1 -v` — PASS.
- Package tests: `go test ./internal/completions -count=1` — PASS.
- `git diff --check` — PASS.
- No production code change required; existing error classification/fallback path passed this HTTP integration test.
- Not yet committed; Task 01 file changes are staged for an isolated checkpoint commit after checking that no unrelated changes enter it.
