# Combo 403 Failover Design

## Intent

When a provider in an explicitly configured model combo rejects a request with
HTTP 403, continue to the next combo member instead of returning that failure
immediately. This lets another provider serve the request when the rejection is
specific to the first provider or its account.

## Goals and non-goals

- Recognize typed upstream HTTP 403 errors as eligible for cross-provider
  failover in combos.
- Preserve existing retry behavior for standalone model requests.
- Keep other non-retryable errors, such as invalid requests, from advancing the
  combo.
- Do not infer retryability from provider-specific message text.
- Do not change the combo configuration or its member order.

## Approaches

1. **Combo-only typed-status fallback (selected):** use the preserved HTTP
   status when deciding whether a combo can advance. This confines the change
   to the behavior the user requested and avoids extra retries on standalone
   model requests.
2. **Global retry classification:** mark every 403 as retryable. This is
   smaller but changes standalone model behavior and may retry a denied request
   against the same provider.
3. **Match provider error text:** detect phrases such as “account restricted”.
   This is fragile across providers and response formats.

## Design

Add a backend-level predicate for errors that permit combo failover: it accepts
the existing retryable errors and typed HTTP 403 responses. Use it in combo
chat, completion, and streaming paths, while leaving standalone chat retries
unchanged. Add regression tests proving that a typed 403 advances to a working
next member and that a non-403 permanent failure still stops.

## Constraints and verification

The combo is already configured with multiple ordered providers; no config
change is required. A full `go test ./...` baseline currently fails at
`TestGroupAuthsCustom` in `main_test.go:342`, before implementation. Re-run the
affected package tests and full suite after the change, reporting that existing
failure separately if it remains.
