package completions

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"seavxrouter/internal/backend"
)

func TestWriteErrorMapsQuotaTo429(t *testing.T) {
	rec := httptest.NewRecorder()
	writeError(rec, errors.New("qoder HTTP 403: Billing daily count exceeded"))
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429", rec.Code)
	}
	var body struct {
		Error struct {
			Type string `json:"type"`
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Error.Type != "insufficient_quota" || body.Error.Code != "insufficient_quota" {
		t.Fatalf("error = %+v", body.Error)
	}
}

func TestWriteErrorKeepsGatewayError(t *testing.T) {
	rec := httptest.NewRecorder()
	writeError(rec, errors.New("connection reset by peer"))
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502", rec.Code)
	}
}

func TestWriteErrorDoesNotMapAmbiguous422To429(t *testing.T) {
	rec := httptest.NewRecorder()
	err := &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "422 Unprocessable Entity: This request is too large for the remaining trial balance or model context."}
	writeError(rec, err)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("ambiguous upstream failure status = %d, want gateway error pending successful fallback", rec.Code)
	}
	standalone := httptest.NewRecorder()
	writeError(standalone, &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "429 Too Many Requests: rate limited"})
	if standalone.Code != http.StatusTooManyRequests || strings.Contains(standalone.Body.String(), "combo_providers_exhausted") {
		t.Fatalf("standalone 429 got status=%d body=%s", standalone.Code, standalone.Body.String())
	}
}

func TestWriteErrorPreservesUnknown422AsClientError(t *testing.T) {
	rec := httptest.NewRecorder()
	writeError(rec, &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "422 Unprocessable Entity: invalid schema"})
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d, want 422", rec.Code)
	}
}

func TestWriteErrorKeepsUnsupportedCapabilityAsClientError(t *testing.T) {
	rec := httptest.NewRecorder()
	err := &backend.HTTPError{
		Status:  http.StatusBadRequest,
		Message: "400 Bad Request: messages[3].role must be one of system, user, assistant (tool calling is not supported)",
	}
	writeError(rec, err)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "invalid_request") {
		t.Fatalf("body = %s, want invalid_request metadata", rec.Body.String())
	}
}

func TestFailureStatusMapsQuotaTo429(t *testing.T) {
	for _, err := range []error{
		errors.New("quota: 402 Payment Required"),
		errors.New("qoder HTTP 403: Billing daily count exceeded"),
	} {
		if got := failureStatus(err); got != http.StatusTooManyRequests {
			t.Fatalf("quota status = %d, want 429 (err=%v)", got, err)
		}
		if !backend.IsRetryableError(err) || !backend.IsQuotaError(err) {
			t.Fatalf("classification retry=%v quota=%v (err=%v)", backend.IsRetryableError(err), backend.IsQuotaError(err), err)
		}
		if got := backend.ClassifyError(err); got != backend.ErrorClassCapacityExhausted {
			t.Fatalf("class = %q, want provider capacity exhaustion (err=%v)", got, err)
		}
	}
	if got := failureStatus(errors.New("connection reset by peer")); got != http.StatusBadGateway {
		t.Fatalf("generic status = %d, want 502", got)
	}
}
