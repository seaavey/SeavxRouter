package backend

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
)

type HTTPError struct {
	Status            int
	Message           string
	ErrorCode         string
	ErrorType         string
	RetryAfterSeconds int
}

func (e *HTTPError) Error() string { return e.Message }

// StreamError is a failure a provider reports inside an already accepted
// response: an SSE error event, or an error field in a 200 JSON body. The HTTP
// exchange itself succeeded, so there is no status to classify. Unless the
// message names a known quota, rate-limit, context or auth problem, the abort
// is upstream-side and must allow fallback to the next combo member or retry.
type StreamError struct {
	Provider string
	Message  string
}

func (e *StreamError) Error() string {
	if e.Provider == "" {
		return e.Message
	}
	return e.Provider + ": " + e.Message
}

func (e *HTTPError) Is(target error) bool {
	var other *HTTPError
	return e == other || errors.As(target, &other) && e.Status == other.Status && e.Message == other.Message
}

func StatusCode(err error) int {
	var he *HTTPError
	if errors.As(err, &he) && he.Status >= 400 {
		return he.Status
	}
	return http.StatusBadGateway
}

type ErrorClass string

const (
	ErrorClassRateLimited       ErrorClass = "rate_limited"
	ErrorClassCapacityExhausted ErrorClass = "provider_capacity_exhausted"
	ErrorClassContextLimit      ErrorClass = "context_limit"
	ErrorClassClient            ErrorClass = "client_error"
	// ErrorClassUnsupportedCapability is a provider rejecting a request
	// feature it does not implement (tool calling, multimodal content). The
	// request may be valid for another provider, so combos fall over.
	ErrorClassUnsupportedCapability ErrorClass = "unsupported_provider_capability"
	ErrorClassProviderAuth          ErrorClass = "provider_authentication_failure"
	ErrorClassProviderAccess        ErrorClass = "provider_access_failure"
	ErrorClassTemporary             ErrorClass = "temporary_upstream_failure"
	ErrorClassAmbiguous             ErrorClass = "ambiguous_provider_rejection"
	ErrorClassUnknown               ErrorClass = "unclassified"
)

// ClassifyError preserves typed upstream status through wrapping. Status takes
// precedence over generic message heuristics; messages refine relevant statuses.
func ClassifyError(err error) ErrorClass {
	if err == nil {
		return ErrorClassUnknown
	}
	msg := strings.ToLower(err.Error())
	var streamErr *StreamError
	hasStreamErr := errors.As(err, &streamErr)
	var he *HTTPError
	wrappedHTTPError := errors.As(err, &he)
	if wrappedHTTPError {
		switch he.Status {
		case http.StatusTooManyRequests:
			return ErrorClassRateLimited
		case http.StatusPaymentRequired:
			return ErrorClassCapacityExhausted
		case http.StatusUnprocessableEntity:
			if isUnsupportedCapabilityMessage(msg) {
				return ErrorClassUnsupportedCapability
			}
			if isAmbiguousTrialBalance422(msg) {
				return ErrorClassAmbiguous
			}
			if isContextLimitMessage(msg) {
				return ErrorClassContextLimit
			}
			return ErrorClassClient
		case http.StatusBadRequest:
			if isUnsupportedCapabilityMessage(msg) {
				return ErrorClassUnsupportedCapability
			}
			return ErrorClassClient
		case http.StatusRequestEntityTooLarge:
			// A body one provider rejects may fit another with a higher
			// gateway limit, so this must never stop a combo.
			return ErrorClassContextLimit
		case http.StatusConflict:
			// A conflict is provider-specific (trial/plan eligibility, request
			// shape a different provider may accept), never a reason to stop a
			// combo: fall over to the next member. Context overflow is the one
			// exception and keeps its own class.
			if isContextLimitMessage(msg) {
				return ErrorClassContextLimit
			}
			return ErrorClassProviderAccess
		case http.StatusUnauthorized:
			return ErrorClassProviderAuth
		case http.StatusForbidden:
			if containsAny(msg, "billing daily count exceeded", "insufficient credits", "insufficient_credit", "pricingurl") {
				return ErrorClassCapacityExhausted
			}
			if strings.Contains(msg, "forbidden") {
				return ErrorClassProviderAuth
			}
			return ErrorClassProviderAccess
		case 492:
			if containsAny(msg, "quota exceeded", "usage_limit", "usage limit") {
				return ErrorClassCapacityExhausted
			}
		}
		if he.Status == http.StatusServiceUnavailable && containsAny(msg, "free inference is paused", "free_tokens_accounting_pending") {
			return ErrorClassCapacityExhausted
		}
		if he.Status >= 500 && he.Status <= 599 {
			return ErrorClassTemporary
		}
		return ErrorClassUnknown
	}
	if containsAny(msg, "quota exhausted", "quota: 402", "quota exceeded", "insufficient balance", "billing daily count exceeded", "pricingurl", "usage_limit", "resource_exhausted") {
		return ErrorClassCapacityExhausted
	}
	if containsAny(msg, "rate limit", "rate_limit", "too many requests") || regexp.MustCompile(`(^|\D)429(\D|$)`).MatchString(msg) {
		return ErrorClassRateLimited
	}
	if isContextLimitMessage(msg) {
		return ErrorClassContextLimit
	}
	if containsAny(msg, "unauthorized", "invalid_token", "invalid token", "invalid api key", "invalid_api_key") {
		return ErrorClassProviderAuth
	}
	if containsAny(msg, "internal server error", "bad gateway", "service unavailable", "gateway timeout", "timeout", "timed out", "deadline exceeded", "connection reset", "connection refused", "connection aborted", "broken pipe", "unexpected eof", "temporarily unavailable", "overloaded", "transport is closing", "network is unreachable", "no route to host", "tls:", "bad record mac", "http2: ") || msg == "eof" {
		return ErrorClassTemporary
	}
	if hasStreamErr {
		// The provider aborted an accepted stream without a status or a
		// recognizable cause. Treat it as transient so a combo can fall over
		// instead of dead-ending on the first member's hiccup.
		return ErrorClassTemporary
	}
	return ErrorClassUnknown
}

// isUnsupportedCapabilityMessage recognizes a provider saying it cannot
// implement a feature the request uses. That is provider-specific rather than
// a malformed request, so a combo may try a member that supports it.
func isUnsupportedCapabilityMessage(msg string) bool {
	if !containsAny(msg, "not supported", "unsupported", "not implemented", "does not support", "doesn't support") {
		return false
	}
	return containsAny(msg, "tool calling", "tool call", "tool_calls", "tools", "function calling", "multimodal", "image input", "content must be a string")
}

func isAmbiguousTrialBalance422(msg string) bool {
	// Any 422 that mentions a trial balance is ambiguous by construction:
	// the upstream message ("too large for the remaining trial balance or
	// model context") cannot establish whether the request failed on
	// balance/quota or on context length. Treating a shorter paraphrase
	// such as "trial balance or context" as a plain client error would
	// stop combo fallback at the first member and report a spurious 400
	// instead of the mixed 502 the aggregate requires. A 422 that does
	// not mention a trial balance at all is unaffected: it still falls
	// through to the context-limit / client classification below.
	return strings.Contains(msg, "trial balance") || strings.Contains(msg, "trial-balance")
}

func isContextLimitMessage(msg string) bool {
	return containsAny(msg, "context length", "context_length_exceeded", "maximum context", "max context", "too many tokens", "prompt is too long", "request entity too large", "request body too large", "payload too large")
}

func containsAny(msg string, needles ...string) bool {
	for _, needle := range needles {
		if strings.Contains(msg, needle) {
			return true
		}
	}
	return false
}

func IsQuotaError(err error) bool {
	class := ClassifyError(err)
	if class == ErrorClassRateLimited || class == ErrorClassCapacityExhausted {
		return true
	}
	if class == ErrorClassProviderAccess && containsAny(strings.ToLower(err.Error()), "billing", "pricingurl") {
		return true
	}
	return false
}

func IsRetryableError(err error) bool {
	switch ClassifyError(err) {
	case ErrorClassRateLimited, ErrorClassCapacityExhausted, ErrorClassProviderAuth, ErrorClassProviderAccess, ErrorClassTemporary, ErrorClassAmbiguous, ErrorClassContextLimit:
		return true
	default:
		return false
	}
}

// IsFailoverError reports whether a combo may try another member. Capability
// rejections are provider-specific, so they fail over even though retrying the
// same provider would be pointless.
func IsFailoverError(err error) bool {
	if ClassifyError(err) == ErrorClassUnsupportedCapability {
		return true
	}
	return IsRetryableError(err)
}

func IsAuthError(err error) bool { return ClassifyError(err) == ErrorClassProviderAuth }

func APIHTTPError(resp *http.Response) error {
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))
	return &HTTPError{Status: resp.StatusCode, Message: fmt.Sprintf("%s: %s", resp.Status, sanitizeUpstreamMessage(data))}
}

func sanitizeUpstreamMessage(data []byte) string {
	raw := strings.TrimSpace(string(data))
	var envelope struct {
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
		Title  string `json:"title"`
		Detail string `json:"detail"`
	}
	if json.Unmarshal(data, &envelope) == nil {
		switch {
		case envelope.Error != nil && envelope.Error.Message != "":
			return redactInternals(envelope.Error.Message)
		case envelope.Detail != "":
			if detail := redactInternals(envelope.Detail); detail != "" {
				return detail
			}
			return redactInternals(envelope.Title)
		case envelope.Title != "":
			return redactInternals(envelope.Title)
		}
	}
	if len(raw) > 200 {
		raw = raw[:200] + "..."
	}
	return redactInternals(raw)
}

var internalDetail = regexp.MustCompile(`(?i)\s*for account '[^']*'|Function '[^']*':?`)

func redactInternals(msg string) string {
	msg = internalDetail.ReplaceAllString(msg, "")
	msg = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(msg), ":"))
	msg = strings.Join(strings.Fields(msg), " ")
	return strings.TrimSuffix(msg, ":")
}
