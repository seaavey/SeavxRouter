package backend

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestUnrelated429DigitsDoNotClassifyAsRateLimit(t *testing.T) {
	err := errors.New("upstream request id 4291 failed")
	if got := ClassifyError(err); got == ErrorClassRateLimited || IsQuotaError(err) {
		t.Fatalf("classification=%q quota=%v, want non-quota", got, IsQuotaError(err))
	}
}

func TestAPIHTTPErrorKeepsStatus(t *testing.T) {
	resp := &http.Response{
		StatusCode: 492,
		Status:     "492 Too Many Requests",
		Body:       io.NopCloser(strings.NewReader(`{"error":{"message":"quota exceeded"}}`)),
	}
	err := APIHTTPError(resp)
	if got := StatusCode(err); got != 492 {
		t.Fatalf("StatusCode = %d, want 492", got)
	}
	if want := "492 Too Many Requests: quota exceeded"; err.Error() != want {
		t.Fatalf("Error() = %q, want %q", err.Error(), want)
	}
	if !IsQuotaError(err) {
		t.Fatal("typed error must still match quota detection")
	}
	if got := ClassifyError(err); got != ErrorClassCapacityExhausted {
		t.Fatalf("ClassifyError = %q, want %q", got, ErrorClassCapacityExhausted)
	}
	if got := ClassifyError(errors.New("429 quota exceeded")); got != ErrorClassCapacityExhausted {
		t.Fatalf("plain quota classification = %q, want capacity exhausted", got)
	}
	if got := ClassifyError(errors.New("429 rate limit exceeded")); got != ErrorClassRateLimited {
		t.Fatalf("plain rate classification = %q, want rate limited", got)
	}
	if got := StatusCode(errors.New("boom")); got != http.StatusBadGateway {
		t.Fatalf("StatusCode(plain) = %d, want 502", got)
	}
	if got := StatusCode(nil); got != http.StatusBadGateway {
		t.Fatalf("StatusCode(nil) = %d, want 502", got)
	}
}

func Test422TrialBalanceIsAmbiguousFailover(t *testing.T) {
	err := &HTTPError{Status: http.StatusUnprocessableEntity, Message: "422 Unprocessable Entity: This request is too large for the remaining trial balance or model context."}
	if got := ClassifyError(err); got != ErrorClassAmbiguous {
		t.Fatalf("ClassifyError = %q, want %q", got, ErrorClassAmbiguous)
	}
	if IsQuotaError(err) {
		t.Fatal("ambiguous message must not imply quota exhaustion")
	}
	if !IsFailoverError(err) {
		t.Fatal("ambiguous provider-specific 422 must allow combo fallback")
	}
}

func TestWrapped422PreservesAmbiguityAndStatus(t *testing.T) {
	err := fmt.Errorf("provider request failed: %w", &HTTPError{Status: http.StatusUnprocessableEntity, Message: "request rejected: trial balance or model context"})
	if got := StatusCode(err); got != http.StatusUnprocessableEntity {
		t.Fatalf("StatusCode = %d", got)
	}
	if got := ClassifyError(err); got != ErrorClassAmbiguous {
		t.Fatalf("ClassifyError = %q, want %q", got, ErrorClassAmbiguous)
	}
	if IsQuotaError(err) || !IsFailoverError(err) {
		t.Fatalf("quota=%v failover=%v", IsQuotaError(err), IsFailoverError(err))
	}
}

func TestGenericQuotaWordDoesNotImplyCapacity(t *testing.T) {
	for _, err := range []error{errors.New("quota configuration is unavailable"), &HTTPError{Status: http.StatusBadRequest, Message: "quota parameter is invalid"}} {
		if got := ClassifyError(err); got == ErrorClassCapacityExhausted {
			t.Errorf("ClassifyError(%q) = %q; generic quota mention is not exhaustion", err, got)
		}
		if IsQuotaError(err) {
			t.Errorf("IsQuotaError(%q) = true", err)
		}
	}
}

func Test422ContextLimitIsNotQuotaButCanFallback(t *testing.T) {
	err := &HTTPError{Status: http.StatusUnprocessableEntity, Message: "422 Unprocessable Entity: maximum context length exceeded"}
	if got := ClassifyError(err); got != ErrorClassContextLimit {
		t.Fatalf("ClassifyError = %q", got)
	}
	if IsQuotaError(err) || !IsFailoverError(err) {
		t.Fatalf("context limit quota=%v failover=%v", IsQuotaError(err), IsFailoverError(err))
	}
}

func TestUnknown422IsClientErrorAndNotFailover(t *testing.T) {
	err := &HTTPError{Status: http.StatusUnprocessableEntity, Message: "422 Unprocessable Entity: invalid schema"}
	if got := ClassifyError(err); got != ErrorClassClient {
		t.Fatalf("ClassifyError = %q", got)
	}
	if IsFailoverError(err) || IsQuotaError(err) {
		t.Fatal("unknown 422 must not trigger fallback or become quota")
	}
}

func TestUnsupportedCapabilityFallsOverOnlyInCombo(t *testing.T) {
	cases := []string{
		"400 Bad Request: messages[3].role must be one of system, user, assistant (tool calling is not supported)",
		"400 Bad Request: messages[1].content must be a string (multimodal content not supported)",
	}
	for _, msg := range cases {
		err := &HTTPError{Status: http.StatusBadRequest, Message: msg}
		if got := ClassifyError(err); got != ErrorClassUnsupportedCapability {
			t.Errorf("ClassifyError(%q) = %q, want %q", msg, got, ErrorClassUnsupportedCapability)
		}
		if !IsFailoverError(err) {
			t.Errorf("IsFailoverError(%q) = false, want true", msg)
		}
		if IsRetryableError(err) || IsQuotaError(err) {
			t.Errorf("retryable=%v quota=%v for %q, want neither", IsRetryableError(err), IsQuotaError(err), msg)
		}
	}
	plain := &HTTPError{Status: http.StatusBadRequest, Message: "400 Bad Request: messages[2].content must not be empty"}
	if got := ClassifyError(plain); got != ErrorClassClient {
		t.Fatalf("plain 400 ClassifyError = %q, want %q", got, ErrorClassClient)
	}
	if IsFailoverError(plain) {
		t.Fatal("plain 400 must not fail over")
	}
}

func Test409ConflictIsFailoverButNotQuota(t *testing.T) {
	err := &HTTPError{Status: http.StatusConflict, Message: "409 Conflict: This trial requires an eligible model and text-only content. Check the model and request content."}
	if got := ClassifyError(err); got != ErrorClassProviderAccess {
		t.Fatalf("ClassifyError = %q, want %q", got, ErrorClassProviderAccess)
	}
	if !IsFailoverError(err) || IsQuotaError(err) {
		t.Fatalf("failover=%v quota=%v, want failover without quota", IsFailoverError(err), IsQuotaError(err))
	}
	ctxErr := &HTTPError{Status: http.StatusConflict, Message: "409 Conflict: maximum context length exceeded"}
	if got := ClassifyError(ctxErr); got != ErrorClassContextLimit {
		t.Fatalf("context 409 ClassifyError = %q, want %q", got, ErrorClassContextLimit)
	}
}

func Test413RequestTooLargeFallsOver(t *testing.T) {
	err := &HTTPError{Status: http.StatusRequestEntityTooLarge, Message: "413 Request Entity Too Large: Request body too large"}
	if got := ClassifyError(err); got != ErrorClassContextLimit {
		t.Fatalf("ClassifyError = %q, want %q", got, ErrorClassContextLimit)
	}
	if !IsFailoverError(err) || IsQuotaError(err) {
		t.Fatalf("failover=%v quota=%v, want failover without quota", IsFailoverError(err), IsQuotaError(err))
	}
	if got := ClassifyError(errors.New("413 Request Entity Too Large: Request body too large")); got != ErrorClassContextLimit {
		t.Fatalf("plain 413 classification = %q, want %q", got, ErrorClassContextLimit)
	}
}

func TestClassifyQuotaAndTemporaryStatuses(t *testing.T) {
	cases := []struct {
		name string
		err  *HTTPError
		want ErrorClass
	}{
		{"429", &HTTPError{Status: 429, Message: "429 Too Many Requests"}, ErrorClassRateLimited},
		{"503", &HTTPError{Status: 503, Message: "503 Service Unavailable"}, ErrorClassTemporary},
		{"trial balance", &HTTPError{Status: 422, Message: "422 Unprocessable Entity: trial balance or model context exhausted"}, ErrorClassAmbiguous},
		{"trial balance shorthand", &HTTPError{Status: 422, Message: "trial balance or context"}, ErrorClassAmbiguous},
		{"trial balance hyphenated", &HTTPError{Status: 422, Message: "trial-balance or context"}, ErrorClassAmbiguous},
		{"trial balance exhausted", &HTTPError{Status: 422, Message: "422 Unprocessable Entity: trial balance exhausted"}, ErrorClassAmbiguous},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := ClassifyError(tc.err); got != tc.want {
				t.Fatalf("ClassifyError = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestStreamErrorDefaultsToFailover(t *testing.T) {
	err := &StreamError{Provider: "ccode", Message: "The model provider returned an error during generation. Please retry."}
	if got := ClassifyError(err); got != ErrorClassTemporary {
		t.Fatalf("ClassifyError = %q, want %q", got, ErrorClassTemporary)
	}
	if !IsFailoverError(err) || !IsRetryableError(err) || IsQuotaError(err) {
		t.Fatalf("failover=%v retryable=%v quota=%v", IsFailoverError(err), IsRetryableError(err), IsQuotaError(err))
	}
	if want := "ccode: The model provider returned an error during generation. Please retry."; err.Error() != want {
		t.Fatalf("Error() = %q, want %q", err.Error(), want)
	}
	cases := []struct {
		msg  string
		want ErrorClass
	}{
		{"maximum context length exceeded", ErrorClassContextLimit},
		{"quota exhausted", ErrorClassCapacityExhausted},
		{"429 rate limit exceeded", ErrorClassRateLimited},
		{"invalid api key", ErrorClassProviderAuth},
	}
	for _, tc := range cases {
		if got := ClassifyError(&StreamError{Message: tc.msg}); got != tc.want {
			t.Errorf("ClassifyError(%q) = %q, want %q", tc.msg, got, tc.want)
		}
	}
}

func TestIsRetryableError(t *testing.T) {
	retryable := []string{
		"503 Service Unavailable",
		"502 Bad Gateway",
		"upstream overloaded",
		"429 rate limit exceeded",
		"quota exhausted",
		"401 Unauthorized",
		"unexpected EOF",
		"read: connection reset by peer",
		`Post "https://api2.qoder.sh/algo/api/v2/service/pro/sse/agent_chat_generation?FetchKeys=llm_model_result": remote error: tls: bad record MAC`,
		"http2: server sent GOAWAY and closed the connection",
		"qoder HTTP 403: Billing daily count exceeded",
		`qoder HTTP 403: {"pricingUrl":"https://qoder.com/pricing?client=qoder"}`,
	}
	for _, msg := range retryable {
		if !IsRetryableError(errors.New(msg)) {
			t.Errorf("IsRetryableError(%q) = false, want true", msg)
		}
	}
	permanent := []string{"400 Bad Request: invalid model", "404 not found", "403 Forbidden: permission denied"}
	for _, msg := range permanent {
		if IsRetryableError(errors.New(msg)) {
			t.Errorf("IsRetryableError(%q) = true, want false", msg)
		}
	}
	if IsRetryableError(nil) {
		t.Error("nil error must not be retryable")
	}
}

func TestAPIHTTPErrorSanitizesNVIDIABody(t *testing.T) {
	resp := &http.Response{
		Status:     "404 Not Found",
		StatusCode: http.StatusNotFound,
		Body:       io.NopCloser(strings.NewReader(`{"status":404,"title":"Not Found","detail":"Function 'cd89bd68-13e3-47a9-861e-9a62e6e14b05': Not found for account 'gNziUwRZAk4JnkrOnsLGkZmEx0SG39bORP9QFc7b2_A'"}`)),
	}
	err := APIHTTPError(resp)
	msg := err.Error()
	if strings.Contains(msg, "gNziUwRZAk4") || strings.Contains(msg, "cd89bd68") {
		t.Fatalf("upstream identifiers leaked: %q", msg)
	}
	if !strings.Contains(msg, "Not Found") {
		t.Fatalf("message lost its meaning: %q", msg)
	}
	if StatusCode(err) != http.StatusNotFound {
		t.Fatalf("status = %d", StatusCode(err))
	}
}

func TestAPIHTTPErrorKeepsOpenAIShape(t *testing.T) {
	resp := &http.Response{
		Status:     "401 Unauthorized",
		StatusCode: http.StatusUnauthorized,
		Body:       io.NopCloser(strings.NewReader(`{"error":{"message":"Invalid API Key","type":"invalid_request_error"}}`)),
	}
	if got := APIHTTPError(resp).Error(); got != "401 Unauthorized: Invalid API Key" {
		t.Fatalf("message = %q", got)
	}
}

func TestAPIHTTPErrorTruncatesPlainText(t *testing.T) {
	resp := &http.Response{
		Status:     "502 Bad Gateway",
		StatusCode: http.StatusBadGateway,
		Body:       io.NopCloser(strings.NewReader(strings.Repeat("x", 500))),
	}
	msg := APIHTTPError(resp).Error()
	if len(msg) > 260 {
		t.Fatalf("message not bounded: %d chars", len(msg))
	}
}
