package multi

import (
	"errors"
	"net/http"
	"testing"

	"seavxrouter/internal/backend"
)

func TestAggregateComboFailureOrderIndependent(t *testing.T) {
	quota := &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "429 rate limit"}
	contextErr := &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "maximum context length exceeded"}
	for _, attempts := range [][]ComboAttempt{
		{{Model: "a", Err: quota}, {Model: "b", Err: contextErr}},
		{{Model: "b", Err: contextErr}, {Model: "a", Err: quota}},
	} {
		failure := aggregateComboFailure("x", attempts)
		if failure.QuotaOnly || failure.Class != ComboFailureMixed || failure.EligibleTried != 2 {
			t.Fatalf("aggregate = %+v", failure)
		}
	}
}

func TestAggregateComboFailureKinds(t *testing.T) {
	outageMixed := aggregateComboFailure("x", []ComboAttempt{{Model: "a", Err: errors.New("quota exhausted")}, {Model: "b", Err: errors.New("unclassified provider failure")}})
	if outageMixed.Class != ComboFailureMixed || outageMixed.QuotaOnly {
		t.Fatalf("quota plus upstream outage aggregate = %+v", outageMixed)
	}
	cases := []struct {
		name      string
		attempts  []ComboAttempt
		class     ComboFailureClass
		quotaOnly bool
	}{
		{"quota", []ComboAttempt{{Model: "a", Err: errors.New("quota exhausted")}}, ComboFailureQuotaOnly, true},
		{"context", []ComboAttempt{{Model: "a", Err: &backend.HTTPError{Status: 422, Message: "maximum context length exceeded"}}}, ComboFailureContextOnly, false},
		{"ambiguous", []ComboAttempt{{Model: "a", Err: &backend.HTTPError{Status: 422, Message: "This request is too large for the remaining trial balance or model context"}}}, ComboFailureMixed, false},
		{"quota plus upstream outage", []ComboAttempt{{Model: "a", Err: errors.New("quota exhausted")}, {Model: "b", Err: errors.New("unclassified provider failure")}}, ComboFailureMixed, false},
		{"terminal", []ComboAttempt{{Model: "a", Err: &backend.HTTPError{Status: 400, Message: "invalid field"}}}, ComboFailureTerminal, false},
		{"unsupported capability", []ComboAttempt{{Model: "a", Err: &backend.HTTPError{Status: 400, Message: "messages[3].role must be one of system, user, assistant (tool calling is not supported)"}}}, ComboFailureMixed, false},
		{"auth only", []ComboAttempt{{Model: "a", Err: &backend.HTTPError{Status: 401, Message: "unauthorized"}}, {Model: "b", Err: &backend.HTTPError{Status: 401, Message: "invalid token"}}}, ComboFailureMixed, false},
		{"auth plus quota", []ComboAttempt{{Model: "a", Err: &backend.HTTPError{Status: 401, Message: "unauthorized"}}, {Model: "b", Err: errors.New("quota exhausted")}}, ComboFailureMixed, false},
		{"resolution plus auth", []ComboAttempt{{Model: "a", Err: errors.New("provider not configured")}, {Model: "b", Err: &backend.HTTPError{Status: 401, Message: "unauthorized"}}}, ComboFailureMixed, false},
		{"unavailable", []ComboAttempt{{Model: "a", Err: errors.New("provider not configured")}}, ComboFailureUnavailable, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := aggregateComboFailure("x", tc.attempts)
			if f.Class != tc.class || f.QuotaOnly != tc.quotaOnly {
				t.Fatalf("got %+v", f)
			}
		})
	}
}

func TestAggregateComboFailureUnsupportedCapabilityIsNotClientError(t *testing.T) {
	// Every member rejecting tool calling is a provider capability gap, not a
	// malformed request: the client must not receive a 400 it cannot fix.
	attempts := []ComboAttempt{
		{Model: "a", Err: &backend.HTTPError{Status: http.StatusBadRequest, Message: "400 Bad Request: messages[3].role must be one of system, user, assistant (tool calling is not supported)"}},
		{Model: "b", Err: &backend.HTTPError{Status: http.StatusBadRequest, Message: "400 Bad Request: messages[1].content must be a string (multimodal content not supported)"}},
	}
	failure := aggregateComboFailure("x", attempts)
	if failure.Class != ComboFailureMixed || failure.QuotaOnly {
		t.Fatalf("aggregate = %+v", failure)
	}
}

func TestComboFailureRecordsAttemptsOnce(t *testing.T) {
	cause := errors.New("quota exhausted")
	f := aggregateComboFailure("x", []ComboAttempt{{Model: "a", Err: cause}, {Model: "b", Err: cause}})
	if len(f.Attempts) != 2 || f.Attempts[0].Model != "a" || f.Attempts[1].Model != "b" {
		t.Fatalf("attempts = %+v", f.Attempts)
	}
}
