# Combo 403 Failover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Implement every task in order, test-first.

**Goal:** Let an explicitly configured combo advance to its next provider on a typed HTTP 403.

**Architecture:** Add a backend predicate for provider failover eligibility that includes existing retryable errors and typed HTTP 403 responses. Use it only in combo completion, streaming, and chat paths so standalone model retry behavior stays unchanged.

**Tech Stack:** Go 1.27; standard library only; no new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-30-combo-403-failover-design.md`

## Global Constraints

- Fail over on typed HTTP 403 only within configured combos.
- Preserve existing retry behavior for standalone model requests.
- Keep other non-retryable errors from advancing a combo.
- Do not parse provider-specific message text or change combo configuration.
- Do not add dependencies.

## Review Focus

- A typed 403 advances Chat, Complete, and Stream combos: cover each in `TestComboFailsOverOnForbiddenError`.
- A permanent typed 400 still stops a combo: retain `TestComboStopsOnNonRetryableError` and include a typed HTTP error case.
- A standalone model does not switch providers on typed 403: add `TestChatDoesNotFallbackOnForbiddenError`.
- Existing transient errors still advance combos: retain `TestComboFailsOverAcrossProviders` and `TestComboCompleteAndStreamFallback`.
- A stream that has emitted output never switches providers, even on typed 403: extend `TestComboStopsAfterOutput` with that case.

---

### Task 1: Add typed-403 combo failover

**Files:**
- Modify: `internal/backend/errors.go`
- Modify: `internal/multi/multi.go`
- Test: `internal/multi/combo_test.go`

**Interfaces:**
- Produce `backend.IsFailoverError(err error) bool`, true for existing retryable errors and errors carrying HTTP status 403; false for nil and other permanent errors.
- Use `IsFailoverError` only in the combo Complete, Stream, and Chat paths.

- [x] **Step 1: Write failing tests**

  Add combo tests proving typed 403 advances to the next member in Chat, Complete, and Stream. Add a standalone Chat test proving typed 403 does not switch providers. Include a typed 400 case in `TestComboStopsOnNonRetryableError` and a typed 403 case in `TestComboStopsAfterOutput`. These integration-level behavior tests exercise the backend predicate without making the RED run fail on an undefined helper.

- [x] **Step 2: Run the focused tests and verify the expected failure**

  Run: `go test ./internal/backend ./internal/multi`

  Expected: FAIL because typed 403 does not yet advance through combo members.

- [x] **Step 3: Implement the backend predicate and wire combo paths**

  Define `IsFailoverError(err error) bool` in `internal/backend/errors.go` using the preserved status from `StatusCode` plus `IsRetryableError`. Replace the retryability checks in `MultiBackend.Complete`, `MultiBackend.Stream`, and `chatCombo`; leave standalone `MultiBackend.Chat` unchanged.

- [x] **Step 4: Re-run focused tests**

  Run: `go test ./internal/backend ./internal/multi`

  Expected: PASS, including the new 403 failover tests and the transient-fallback and post-output safeguards.

- [x] **Step 5: Run the full suite**

  Run: `go test ./...`

  Expected: New behavior passes; compare any remaining failure against the known baseline `TestGroupAuthsCustom` failure in `main_test.go:342`.
