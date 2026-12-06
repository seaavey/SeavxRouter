package completions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"seavxrouter/internal/backend"
	"seavxrouter/internal/multi"
)

// comboHandlerBackend is a deterministic backend.BackendAPI fixture. Streaming
// handlers reach a provider through Chat's delta callback and never through
// Stream, so every streaming behaviour under test (success, failure before the
// first delta, failure after output, cancellation) is expressed by the Chat
// fields below.
type comboHandlerBackend struct {
	models       []backend.Model
	modelsErr    error
	err          error
	result       *backend.ChatResult
	chatCalls    int
	callCount    *atomic.Int32
	countMu      *sync.Mutex
	lastRequest  *backend.ChatRequest
	requestOrder []string
	orderMu      *sync.Mutex
	orderLog     *[]string
	providerTag  string
	chatCtx      context.Context

	// deltas are delivered through the Chat callback, in order.
	deltas []string
	// callbackDeltas exercise reasoning, tool-call and metadata-only callbacks.
	callbackDeltas []backend.ChatDelta
	// deltaWait gates immediately after the next callback, for deterministic writer-error tests.
	deltaWait chan struct{}
	// lateErr fails the request after every delta was already delivered, which
	// is what a provider does when it dies mid-stream.
	lateErr error
	// started is signalled once Chat is entered; release gates progress so a
	// test can cancel while the provider is still working.
	started chan struct{}
	release chan struct{}
	// canceled is closed when Chat observes context cancellation.
	canceled chan struct{}
	// cancelAfterErr cancels at the failure boundary for deterministic selection tests.
	cancelAfterErr context.CancelFunc
}

func (b *comboHandlerBackend) Models(context.Context) ([]backend.Model, error) {
	if b.modelsErr != nil {
		return nil, b.modelsErr
	}
	return b.models, nil
}

func (b *comboHandlerBackend) HasModel(_ context.Context, id string) bool {
	for _, model := range b.models {
		if model.ID == id {
			return true
		}
	}
	return false
}
func (b *comboHandlerBackend) Complete(context.Context, string, string) (*backend.Result, error) {
	return nil, b.err
}

// Stream exists only to satisfy BackendAPI. The streaming HTTP handlers never
// call it: they stream through Chat's delta callback, so a test that reached
// this method would be testing a path production code does not take.
func (b *comboHandlerBackend) Stream(context.Context, string, string, func(string)) (*backend.Result, error) {
	return nil, errors.New("test fixture: stream handlers must use Chat, not Stream")
}

func (b *comboHandlerBackend) Chat(ctx context.Context, req *backend.ChatRequest, onDelta func(backend.ChatDelta)) (*backend.ChatResult, error) {
	if b.callCount != nil {
		b.callCount.Add(1)
	}
	b.chatCalls++
	b.lastRequest = req
	if b.orderMu != nil && b.orderLog != nil {
		b.orderMu.Lock()
		*b.orderLog = append(*b.orderLog, b.providerTag)
		b.orderMu.Unlock()
	}
	if b.chatCtx != nil {
		ctx = b.chatCtx
	}
	if b.started != nil {
		select {
		case b.started <- struct{}{}:
		default:
		}
	}
	if b.release != nil {
		select {
		case <-b.release:
		case <-ctx.Done():
			if b.canceled != nil {
				select {
				case <-b.canceled:
				default:
					close(b.canceled)
				}
			}
			return nil, ctx.Err()
		}
	}
	if err := ctx.Err(); err != nil {
		if b.canceled != nil {
			select {
			case <-b.canceled:
			default:
				close(b.canceled)
			}
		}
		return nil, err
	}
	// A provider can fail after the request was accepted but before any output.
	if b.err != nil {
		return nil, b.err
	}

	for _, delta := range b.callbackDeltas {
		if onDelta != nil {
			onDelta(delta)
		}
		if b.deltaWait != nil {
			<-b.deltaWait
		}
	}
	for _, piece := range b.deltas {
		if onDelta != nil {
			onDelta(backend.ChatDelta{Content: piece})
		}
	}
	// ...or after output was committed, which forbids falling back.
	if b.lateErr != nil {
		return nil, b.lateErr
	}
	if b.result != nil {
		return b.result, nil
	}
	if len(b.deltas) == 0 && len(b.callbackDeltas) == 0 {
		return nil, errors.New("unexpected success without result")
	}
	return &backend.ChatResult{Content: strings.Join(b.deltas, ""), FinishReason: "stop"}, nil
}
func (*comboHandlerBackend) Default() string { return "m" }

func TestComboHandlerAllRateLimitsAreQuotaExhausted(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "429 rate limit"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "429 rate limit"}}
	comboFile := filepath.Join(t.TempDir(), "rate-limits.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusTooManyRequests || !strings.Contains(response.Body.String(), `"type":"rate_limit_error"`) || !strings.Contains(response.Body.String(), `"code":"combo_providers_exhausted"`) || first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("status/body/calls = %d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerQuotaAndAmbiguous422IsMixed(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "This request is too large for the remaining trial balance or model context. Reduce the conversation context or upgrade your plan."}}
	comboFile := filepath.Join(t.TempDir(), "quota-ambiguous.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), "combo_provider_failures") || strings.Contains(response.Body.String(), "combo_providers_exhausted") || first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("status/body/calls = %d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerTemporaryFailuresOnlyAreGatewayError(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusServiceUnavailable, Message: "temporary outage"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusBadGateway, Message: "gateway timeout"}}
	comboFile := filepath.Join(t.TempDir(), "temporary.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), "combo_provider_failures") || strings.Contains(response.Body.String(), "invalid_request") || first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("status/body/calls = %d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerAuthFailuresOnlyAreGatewayError(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnauthorized, Message: "unauthorized"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnauthorized, Message: "invalid token"}}
	comboFile := filepath.Join(t.TempDir(), "auth.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), "combo_provider_failures") || strings.Contains(response.Body.String(), "invalid_request") || first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("status/body/calls = %d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerQuotaOutageThenSuccess(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusServiceUnavailable, Message: "temporary outage"}}
	third := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, result: &backend.ChatResult{Content: "Provider C completion"}}
	comboFile := filepath.Join(t.TempDir(), "success-after-mixed.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m","third/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second, "third": third}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "Provider C completion") || first.chatCalls != 1 || second.chatCalls != 1 || third.chatCalls != 1 {
		t.Fatalf("status/body/calls = %d/%s/%d/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls, third.chatCalls)
	}
}

func TestComboHandlerWrappedFailureClassifications(t *testing.T) {
	for _, tc := range []struct {
		name       string
		upstream   error
		wantStatus int
		wantCode   string
	}{
		{"wrapped quota", fmt.Errorf("provider wrapper: %w", &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}), http.StatusTooManyRequests, "combo_providers_exhausted"},
		{"wrapped ambiguous", fmt.Errorf("provider wrapper: %w", &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "trial balance or context"}), http.StatusBadGateway, "combo_provider_failures"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: tc.upstream}
			comboFile := filepath.Join(t.TempDir(), "wrapped.jsonc")
			if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m"]}`), 0600); err != nil {
				t.Fatal(err)
			}
			response := httptest.NewRecorder()
			New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
			if response.Code != tc.wantStatus || !strings.Contains(response.Body.String(), tc.wantCode) || first.chatCalls != 1 {
				t.Fatalf("status/body/calls=%d/%s/%d", response.Code, response.Body.String(), first.chatCalls)
			}
		})
	}
}

func TestComboHandlerTemporaryOutageMixedWithQuota(t *testing.T) {
	for _, members := range [][]string{{"first/m", "second/m"}, {"second/m", "first/m"}} {
		quota := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "rate limit"}}
		outage := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusServiceUnavailable, Message: "temporary outage"}}
		comboFile := filepath.Join(t.TempDir(), "mixed-quota-outage.jsonc")
		encoded, _ := json.Marshal(map[string][]string{"demo": members})
		if err := os.WriteFile(comboFile, encoded, 0600); err != nil {
			t.Fatal(err)
		}
		response := httptest.NewRecorder()
		New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": quota, "second": outage}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
		if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), "combo_provider_failures") || strings.Contains(response.Body.String(), "combo_providers_exhausted") || quota.chatCalls != 1 || outage.chatCalls != 1 {
			t.Fatalf("members=%v status/body/calls=%d/%s/%d/%d", members, response.Code, response.Body.String(), quota.chatCalls, outage.chatCalls)
		}
	}
}

func TestComboHandlerAmbiguous422OnlyIsNotQuota(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "This request is too large for the remaining trial balance or model context."}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "This request is too large for the remaining trial balance or model context."}}
	comboFile := filepath.Join(t.TempDir(), "ambiguous-only.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), "combo_provider_failures") || strings.Contains(response.Body.String(), "combo_providers_exhausted") || first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("status/body/calls=%d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerAllProvidersAmbiguous422RemainsMixed(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "This request is too large for the remaining trial balance or model context. Reduce the conversation context or upgrade your plan."}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: fmt.Errorf("wrapped: %w", &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "This request is too large for the remaining trial balance or model context. Reduce the conversation context or upgrade your plan."})}
	comboFile := filepath.Join(t.TempDir(), "ambiguous-all.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), `"type":"backend_error"`) || !strings.Contains(response.Body.String(), `"code":"combo_provider_failures"`) || strings.Contains(response.Body.String(), "combo_providers_exhausted") || first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("status/body/calls=%d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerContextLimitFallsBackAndPreservesPayload(t *testing.T) {
	contextFailure := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "maximum context length exceeded"}}
	success := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, result: &backend.ChatResult{Content: "context served by provider B"}}
	comboFile := filepath.Join(t.TempDir(), "context-fallback.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"ctx":["context/m","success/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	payload := `{"model":"combo/ctx","messages":[{"role":"user","content":"preserve this exact request"}],"max_tokens":17}`
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"context": contextFailure, "success": success}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(payload)))
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "context served by provider B") || contextFailure.chatCalls != 1 || success.chatCalls != 1 {
		t.Fatalf("status/body/calls=%d/%s/%d/%d", response.Code, response.Body.String(), contextFailure.chatCalls, success.chatCalls)
	}
	if contextFailure.lastRequest == nil || success.lastRequest == nil || backend.ChatMessagesToPrompt(contextFailure.lastRequest.Messages) != backend.ChatMessagesToPrompt(success.lastRequest.Messages) || contextFailure.lastRequest.MaxTokens == nil || success.lastRequest.MaxTokens == nil || *contextFailure.lastRequest.MaxTokens != 17 || *success.lastRequest.MaxTokens != 17 {
		t.Fatalf("request payload was not preserved: first=%+v second=%+v", contextFailure.lastRequest, success.lastRequest)
	}
}

func TestComboHandlerAllProvidersContextLimited(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "maximum context length exceeded"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "prompt is too long"}}
	comboFile := filepath.Join(t.TempDir(), "context-only.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"ctx":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/ctx","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusUnprocessableEntity || !strings.Contains(response.Body.String(), `"type":"invalid_request_error"`) || !strings.Contains(response.Body.String(), `"code":"context_length_exceeded"`) || strings.Contains(response.Body.String(), "combo_providers_exhausted") || first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("status/body/calls=%d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerContextQuotaMixedBothOrders(t *testing.T) {
	for _, members := range [][]string{{"context/m", "quota/m"}, {"quota/m", "context/m"}} {
		contextBackend := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "maximum context length exceeded"}}
		quota := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}}
		comboFile := filepath.Join(t.TempDir(), "context-quota.jsonc")
		data, _ := json.Marshal(map[string][]string{"ctx": members})
		if err := os.WriteFile(comboFile, data, 0600); err != nil {
			t.Fatal(err)
		}
		response := httptest.NewRecorder()
		New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"context": contextBackend, "quota": quota}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/ctx","messages":[{"role":"user","content":"hello"}]}`)))
		if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), `"type":"backend_error"`) || !strings.Contains(response.Body.String(), `"code":"combo_provider_failures"`) || strings.Contains(response.Body.String(), "combo_providers_exhausted") || contextBackend.chatCalls != 1 || quota.chatCalls != 1 {
			t.Fatalf("members=%v status/body/calls=%d/%s/%d/%d", members, response.Code, response.Body.String(), contextBackend.chatCalls, quota.chatCalls)
		}
	}
}

func TestComboHandlerContextOutageMixedBothOrders(t *testing.T) {
	for _, members := range [][]string{{"context/m", "outage/m"}, {"outage/m", "context/m"}} {
		contextBackend := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "maximum context length exceeded"}}
		outage := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusServiceUnavailable, Message: "temporary outage"}}
		comboFile := filepath.Join(t.TempDir(), "context-outage.jsonc")
		data, _ := json.Marshal(map[string][]string{"ctx": members})
		if err := os.WriteFile(comboFile, data, 0600); err != nil {
			t.Fatal(err)
		}
		response := httptest.NewRecorder()
		New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"context": contextBackend, "outage": outage}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/ctx","messages":[{"role":"user","content":"hello"}]}`)))
		if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), `"type":"backend_error"`) || !strings.Contains(response.Body.String(), `"code":"combo_provider_failures"`) || strings.Contains(response.Body.String(), "context_length_exceeded") || contextBackend.chatCalls != 1 || outage.chatCalls != 1 {
			t.Fatalf("members=%v status/body/calls=%d/%s/%d/%d", members, response.Code, response.Body.String(), contextBackend.chatCalls, outage.chatCalls)
		}
	}
}

func TestComboHandlerInvalidClientRequestStopsFallback(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusBadRequest, Message: "invalid field"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, result: &backend.ChatResult{Content: "must not be called"}}
	comboFile := filepath.Join(t.TempDir(), "invalid.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"invalid":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/invalid","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), `"type":"invalid_request_error"`) || !strings.Contains(response.Body.String(), `"code":"invalid_request"`) || first.chatCalls != 1 || second.chatCalls != 0 || strings.Contains(response.Body.String(), "combo_providers_exhausted") {
		t.Fatalf("status/body/calls=%d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerInvalidRequestQuotaWordsNotQuota(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusBadRequest, Message: "invalid parameter: credits field is not accepted"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusBadRequest, Message: "invalid balance field"}}
	comboFile := filepath.Join(t.TempDir(), "invalid-quota-words.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"invalid":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/invalid","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), `"type":"invalid_request_error"`) || !strings.Contains(response.Body.String(), `"code":"invalid_request"`) || strings.Contains(response.Body.String(), "combo_providers_exhausted") || first.chatCalls != 1 || second.chatCalls != 0 {
		t.Fatalf("status/body/calls=%d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerInvalidRequestBodyRejectedBeforeProvider(t *testing.T) {
	provider := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, result: &backend.ChatResult{Content: "should not run"}}
	response := httptest.NewRecorder()
	New(provider).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"m","messages":"not-an-array"}`)))
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), `"type":"invalid_request_error"`) || !strings.Contains(response.Body.String(), `"code":"invalid_json"`) || provider.chatCalls != 0 || strings.Contains(response.Body.String(), "combo_") {
		t.Fatalf("status/body/calls=%d/%s/%d", response.Code, response.Body.String(), provider.chatCalls)
	}
}

func TestComboHandlerUnknown422RemainsClientError(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "unsupported response mode"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, result: &backend.ChatResult{Content: "fallback"}}
	comboFile := filepath.Join(t.TempDir(), "unknown-422.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"unknown":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	New(&multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/unknown","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), `"type":"invalid_request_error"`) || !strings.Contains(response.Body.String(), `"code":"invalid_request"`) || first.chatCalls != 1 || second.chatCalls != 0 {
		t.Fatalf("status/body/calls=%d/%s/%d/%d", response.Code, response.Body.String(), first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerWrappedContextAndInvalidErrors(t *testing.T) {
	for _, tc := range []struct {
		name       string
		err        error
		wantStatus int
		wantCode   string
	}{
		{"wrapped context", fmt.Errorf("provider wrapper: %w", &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "maximum context length exceeded"}), http.StatusUnprocessableEntity, "context_length_exceeded"},
		{"wrapped invalid", fmt.Errorf("provider wrapper: %w", &backend.HTTPError{Status: http.StatusBadRequest, Message: "invalid field"}), http.StatusBadRequest, "invalid_request"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			direct := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: tc.err}
			response := httptest.NewRecorder()
			New(direct).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"m","messages":[{"role":"user","content":"hello"}]}`)))
			if response.Code != tc.wantStatus || !strings.Contains(response.Body.String(), tc.wantCode) || strings.Contains(response.Body.String(), "combo_") || direct.chatCalls != 1 {
				t.Fatalf("status/body/calls=%d/%s/%d", response.Code, response.Body.String(), direct.chatCalls)
			}
		})
	}
}

func TestComboHandlerFallbackOutcomeUsesHTTPErrorBody(t *testing.T) {
	quota := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: errors.New("quota exhausted")}
	comboFile := filepath.Join(t.TempDir(), "combos.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: errors.New("quota exhausted")}
	b := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": quota, "second": second}, Combos: multi.NewCombos(comboFile)}
	s := New(b)
	body := `{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`
	w := httptest.NewRecorder()
	s.HandleChat(w, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(body)))
	if w.Code != http.StatusTooManyRequests || w.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("status/content-type = %d/%q, want 429/application/json; body=%s", w.Code, w.Header().Get("Content-Type"), w.Body.String())
	}
	if quotaCalls := quota.chatCalls; quotaCalls != 1 {
		t.Fatalf("first attempts = %d, want 1", quotaCalls)
	}
	if second.chatCalls != 1 {
		t.Fatalf("second attempts = %d, want 1", second.chatCalls)
	}
	var got struct {
		Error struct {
			Message string `json:"message"`
			Type    string `json:"type"`
			Code    string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("invalid error JSON: %v; body=%s", err, w.Body.String())
	}
	if got.Error.Type != "rate_limit_error" || got.Error.Code != "combo_providers_exhausted" {
		t.Fatalf("error metadata = %+v", got.Error)
	}
}

func TestComboHandlerFallsBackAfterAmbiguous422(t *testing.T) {
	const ambiguousMessage = "This request is too large for the remaining trial balance or model context. Reduce the conversation context or upgrade your plan."
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: ambiguousMessage}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, result: &backend.ChatResult{Content: "response from Provider B"}}
	comboFile := filepath.Join(t.TempDir(), "ambiguous-fallback.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}
	server := New(combo)
	request := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`))
	response := httptest.NewRecorder()
	server.HandleChat(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("HTTP status = %d, want 200; body=%s", response.Code, response.Body.String())
	}
	var body struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v; body=%s", err, response.Body.String())
	}
	if len(body.Choices) != 1 || body.Choices[0].Message.Content != "response from Provider B" {
		t.Fatalf("choices = %+v; want Provider B response", body.Choices)
	}
	if first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("attempts: A=%d B=%d, want 1 each", first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerAllResolutionFailuresAreUnavailable(t *testing.T) {
	for _, unresolved := range []string{"nvidia/m"} {
		first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}}
		comboFile := filepath.Join(t.TempDir(), "resolution-failure.jsonc")
		if err := os.WriteFile(comboFile, []byte(`{"demo":["`+unresolved+`"]}`), 0o600); err != nil {
			t.Fatal(err)
		}
		combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first}, Combos: multi.NewCombos(comboFile)}
		server := New(combo)
		response := httptest.NewRecorder()
		server.HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
		if response.Code != http.StatusBadGateway {
			t.Fatalf("%s HTTP status = %d, want 502; body=%s", unresolved, response.Code, response.Body.String())
		}
		var got struct {
			Error struct{ Message, Type, Code string } `json:"error"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode error body: %v", err)
		}
		if got.Error.Type != "backend_error" || got.Error.Code != "combo_providers_unavailable" || strings.Contains(strings.ToLower(got.Error.Message), "quota") {
			t.Fatalf("%s error = %+v; want unavailable without quota claim", unresolved, got.Error)
		}
		if first.chatCalls != 0 {
			t.Fatalf("%s unresolved provider requests = %d, want 0", unresolved, first.chatCalls)
		}
	}
}

func TestComboHandlerResolutionFailureFallsBackToSuccess(t *testing.T) {
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, result: &backend.ChatResult{Content: "response from Provider B"}}
	comboFile := filepath.Join(t.TempDir(), "resolution-fallback.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["nvidia/m","second/m"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"second": second}, Combos: multi.NewCombos(comboFile)}
	response := httptest.NewRecorder()
	New(combo).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "response from Provider B") || second.chatCalls != 1 {
		t.Fatalf("status/body/calls = %d/%s/%d", response.Code, response.Body.String(), second.chatCalls)
	}
}

func TestComboHandlerResolutionAndQuotaIsMixed(t *testing.T) {
	quota := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "rate limit"}}
	for _, members := range [][]string{{"nvidia/m", "first/m"}, {"first/m", "nvidia/m"}} {
		comboFile := filepath.Join(t.TempDir(), "mixed-quota.jsonc")
		encoded, _ := json.Marshal(map[string][]string{"demo": members})
		if err := os.WriteFile(comboFile, encoded, 0o600); err != nil {
			t.Fatal(err)
		}
		combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": quota}, Combos: multi.NewCombos(comboFile)}
		response := httptest.NewRecorder()
		New(combo).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
		if response.Code != http.StatusBadGateway || strings.Contains(response.Body.String(), "combo_providers_exhausted") || !strings.Contains(response.Body.String(), "combo_provider_failures") {
			t.Fatalf("members=%v status/body=%d/%s", members, response.Code, response.Body.String())
		}
		quota.chatCalls = 0
	}
}

func TestComboHandlerResolutionAndOutageIsGatewayError(t *testing.T) {
	outage := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusServiceUnavailable, Message: "temporary outage"}}
	for _, members := range [][]string{{"nvidia/m", "first/m"}, {"first/m", "nvidia/m"}} {
		comboFile := filepath.Join(t.TempDir(), "mixed-outage.jsonc")
		encoded, _ := json.Marshal(map[string][]string{"demo": members})
		if err := os.WriteFile(comboFile, encoded, 0o600); err != nil {
			t.Fatal(err)
		}
		combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": outage}, Combos: multi.NewCombos(comboFile)}
		response := httptest.NewRecorder()
		New(combo).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
		if response.Code != http.StatusBadGateway || strings.Contains(response.Body.String(), "combo_providers_exhausted") || !strings.Contains(response.Body.String(), "combo_provider_failures") {
			t.Fatalf("members=%v status/body=%d/%s", members, response.Code, response.Body.String())
		}
		outage.chatCalls = 0
	}
}

// Test D (PR #8 P2 review finding): an unknown provider prefix inside a
// combo is a resolution failure, not a silent forward to the first custom
// backend. Combined with an unavailable member it aggregates as mixed and
// the handler returns 502 combo_provider_failures in both member orders,
// without ever invoking a backend for the unknown member.
func TestComboHandlerUnknownProviderInComboIsGatewayError(t *testing.T) {
	outage := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusServiceUnavailable, Message: "temporary outage"}}
	for _, members := range [][]string{{"custmo/model", "first/m"}, {"first/m", "custmo/model"}} {
		comboFile := filepath.Join(t.TempDir(), "unknown-provider.jsonc")
		encoded, _ := json.Marshal(map[string][]string{"demo": members})
		if err := os.WriteFile(comboFile, encoded, 0o600); err != nil {
			t.Fatal(err)
		}
		combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": outage}, Combos: multi.NewCombos(comboFile)}
		response := httptest.NewRecorder()
		New(combo).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
		if response.Code != http.StatusBadGateway || strings.Contains(response.Body.String(), "combo_providers_exhausted") || !strings.Contains(response.Body.String(), "combo_provider_failures") {
			t.Fatalf("members=%v status/body=%d/%s", members, response.Code, response.Body.String())
		}
		if outage.chatCalls != 1 {
			t.Fatalf("members=%v outage attempts = %d, want 1 (unknown member must not invoke a backend)", members, outage.chatCalls)
		}
		outage.chatCalls = 0
	}
}

// Catalog-outage companion to TestComboHandlerUnknownProviderInComboIsGatewayError:
// when the only custom backend's model catalog cannot be read, the unknown
// member fails closed with a catalog-unavailable resolution error instead
// of being silently forwarded. Combined with an unavailable member it still
// aggregates as mixed and the handler returns 502 combo_provider_failures.
func TestComboHandlerUnknownProviderCatalogOutageIsGatewayError(t *testing.T) {
	outage := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, modelsErr: errors.New("catalog fetch failed"), err: &backend.HTTPError{Status: http.StatusServiceUnavailable, Message: "temporary outage"}}
	for _, members := range [][]string{{"custmo/model", "first/m"}, {"first/m", "custmo/model"}} {
		comboFile := filepath.Join(t.TempDir(), "unknown-provider-outage.jsonc")
		encoded, _ := json.Marshal(map[string][]string{"demo": members})
		if err := os.WriteFile(comboFile, encoded, 0o600); err != nil {
			t.Fatal(err)
		}
		combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": outage}, Combos: multi.NewCombos(comboFile)}
		response := httptest.NewRecorder()
		New(combo).HandleChat(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"combo/demo","messages":[{"role":"user","content":"hello"}]}`)))
		if response.Code != http.StatusBadGateway || strings.Contains(response.Body.String(), "combo_providers_exhausted") || !strings.Contains(response.Body.String(), "combo_provider_failures") {
			t.Fatalf("members=%v status/body=%d/%s", members, response.Code, response.Body.String())
		}
		if outage.chatCalls != 1 {
			t.Fatalf("members=%v outage attempts = %d, want 1 (unknown member must not invoke a backend)", members, outage.chatCalls)
		}
		outage.chatCalls = 0
	}
}

func TestStandaloneHandlerErrorHasNoComboMetadata(t *testing.T) {
	b := &comboHandlerBackend{
		models: []backend.Model{{ID: "m"}},
		err:    &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "429 Too Many Requests: rate limited"},
	}
	s := New(b)
	body := `{"model":"m","messages":[{"role":"user","content":"hello"}]}`
	w := httptest.NewRecorder()
	s.HandleChat(w, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(body)))
	if w.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429; body=%s", w.Code, w.Body.String())
	}
	if strings.Contains(w.Body.String(), "combo_providers_exhausted") {
		t.Fatalf("standalone response includes combo metadata: %s", w.Body.String())
	}
}

// streamComboServer mounts a real HTTP server so streaming tests observe the
// status code and SSE framing the client actually receives. A recorder cannot
// show whether a status was committed before the provider was called.
func streamComboServer(t *testing.T, members map[string]backend.BackendAPI, combo map[string][]string) *httptest.Server {
	t.Helper()
	file := filepath.Join(t.TempDir(), "stream-combo.jsonc")
	encoded, err := json.Marshal(combo)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, encoded, 0o600); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		New(&multi.MultiBackend{Custom: members, Combos: multi.NewCombos(file)}).HandleChat(w, r)
	}))
	t.Cleanup(server.Close)
	return server
}

const streamComboBody = `{"model":"combo/demo","stream":true,"messages":[{"role":"user","content":"hi"}]}`

// postStreamCombo sends the streaming request under a hard deadline so a handler
// regression fails the test instead of hanging the suite.
func postStreamCombo(t *testing.T, serverURL string) (*http.Response, string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, serverURL+"/v1/chat/completions", strings.NewReader(streamComboBody))
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Timeout: 12 * time.Second}
	response, err := client.Do(request)
	if err != nil {
		t.Fatalf("stream request failed: %v", err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatalf("read stream body: %v", err)
	}
	return response, string(data)
}

// streamOutcome is what a client can observe in an SSE completion stream.
type streamOutcome struct {
	content       string
	errors        []string
	finishes      []string
	terminat      bool
	roles         int
	reasoning     []string
	toolIDs       []string
	toolNames     []string
	toolIndexes   []int
	arguments     []string
	errorTypes    []string
	errorCodes    []string
	errorStatuses []int
}

// parseStream reassembles the deltas so assertions cover the whole visible
// output, which is how a duplicated fallback token or a truncated stream shows
// up instead of being hidden by a substring match.
func parseStream(t *testing.T, body string) streamOutcome {
	t.Helper()
	var out streamOutcome
	for _, line := range strings.Split(body, "\n") {
		payload, ok := strings.CutPrefix(line, "data: ")
		if !ok {
			continue
		}
		if payload == "[DONE]" {
			out.terminat = true
			continue
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Role      string `json:"role"`
					Content   string `json:"content"`
					Reasoning string `json:"reasoning_content"`
					ToolCalls []struct {
						ID       string `json:"id"`
						Index    int    `json:"index"`
						Function struct {
							Name      string `json:"name"`
							Arguments string `json:"arguments"`
						} `json:"function"`
					} `json:"tool_calls"`
				} `json:"delta"`
				FinishReason *string `json:"finish_reason"`
			} `json:"choices"`
			Error *struct {
				Message string `json:"message"`
				Type    string `json:"type"`
				Code    string `json:"code"`
				Status  int    `json:"status"`
			} `json:"error"`
		}
		if err := json.Unmarshal([]byte(payload), &chunk); err != nil {
			t.Fatalf("malformed SSE payload %q: %v", payload, err)
		}
		if chunk.Error != nil {
			out.errors = append(out.errors, chunk.Error.Message)
			out.errorTypes = append(out.errorTypes, chunk.Error.Type)
			out.errorCodes = append(out.errorCodes, chunk.Error.Code)
			out.errorStatuses = append(out.errorStatuses, chunk.Error.Status)
		}
		for _, choice := range chunk.Choices {
			if choice.Delta.Role == "assistant" {
				out.roles++
			}
			if choice.Delta.Content != "" {
				out.content += choice.Delta.Content
			}
			if choice.Delta.Reasoning != "" {
				out.reasoning = append(out.reasoning, choice.Delta.Reasoning)
			}
			for _, tool := range choice.Delta.ToolCalls {
				out.toolIndexes = append(out.toolIndexes, tool.Index)
				if tool.ID != "" {
					out.toolIDs = append(out.toolIDs, tool.ID)
				}
				if tool.Function.Name != "" {
					out.toolNames = append(out.toolNames, tool.Function.Name)
				}
				if tool.Function.Arguments != "" {
					out.arguments = append(out.arguments, tool.Function.Arguments)
				}
			}
			if choice.FinishReason != nil {
				out.finishes = append(out.finishes, *choice.FinishReason)
			}
		}
	}
	return out
}

func TestComboHandlerStreamSuccessCompatibility(t *testing.T) {
	provider := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"hello", " world"}}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": provider}, map[string][]string{"demo": {"first/m"}})
	response, body := postStreamCombo(t, server.URL)

	if response.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", response.StatusCode, body)
	}
	if got := response.Header.Get("Content-Type"); !strings.Contains(got, "text/event-stream") {
		t.Fatalf("content-type = %q", got)
	}
	out := parseStream(t, body)
	if out.content != "hello world" {
		t.Fatalf("streamed content = %q, want %q", out.content, "hello world")
	}
	if len(out.errors) != 0 {
		t.Fatalf("successful stream carried errors: %v", out.errors)
	}
	if len(out.finishes) != 1 || out.finishes[0] != "stop" {
		t.Fatalf("finish reasons = %v, want one stop", out.finishes)
	}
	if !out.terminat {
		t.Fatalf("stream missing [DONE]; body=%s", body)
	}
	if provider.chatCalls != 1 {
		t.Fatalf("provider calls = %d, want 1", provider.chatCalls)
	}
}

func TestComboHandlerStreamEarlyFailureBeforeOutputFallsBack(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
	}{
		{"quota", &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}},
		{"rate limit", &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "rate limit"}},
		{"temporary", &backend.HTTPError{Status: http.StatusServiceUnavailable, Message: "temporary outage"}},
		{"ambiguous 422", &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "This request is too large for the remaining trial balance or model context. Reduce the conversation context or upgrade your plan."}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: tc.err}
			second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"provider B stream"}}
			server := streamComboServer(t,
				map[string]backend.BackendAPI{"first": first, "second": second},
				map[string][]string{"demo": {"first/m", "second/m"}})

			response, body := postStreamCombo(t, server.URL)
			out := parseStream(t, body)
			if response.StatusCode != http.StatusOK || !strings.Contains(response.Header.Get("Content-Type"), "text/event-stream") {
				t.Fatalf("status/content-type = %d/%s; body=%s", response.StatusCode, response.Header.Get("Content-Type"), body)
			}
			if out.content != "provider B stream" {
				t.Fatalf("streamed content = %q, want only the fallback provider output; body=%s", out.content, body)
			}
			if len(out.errors) != 0 {
				t.Fatalf("successful fallback carried errors: %v", out.errors)
			}
			if !out.terminat || len(out.finishes) != 1 || out.finishes[0] != "stop" {
				t.Fatalf("terminator/finish = %v/%v; body=%s", out.terminat, out.finishes, body)
			}
			if first.chatCalls != 1 || second.chatCalls != 1 {
				t.Fatalf("attempts: first=%d second=%d, want 1 each", first.chatCalls, second.chatCalls)
			}
		})
	}
}

func TestComboHandlerStreamClientErrorStopsFallback(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusBadRequest, Message: "invalid field"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"must not run"}}
	server := streamComboServer(t,
		map[string]backend.BackendAPI{"first": first, "second": second},
		map[string][]string{"demo": {"first/m", "second/m"}})

	response, body := postStreamCombo(t, server.URL)
	if response.StatusCode != http.StatusBadRequest || !strings.Contains(response.Header.Get("Content-Type"), "application/json") {
		t.Fatalf("pre-commit client error status/content-type = %d/%q; body=%s", response.StatusCode, response.Header.Get("Content-Type"), body)
	}
	if strings.Contains(body, "must not run") || second.chatCalls != 0 {
		t.Fatalf("fallback ran after a non-retryable client error: calls=%d body=%s", second.chatCalls, body)
	}
	if !strings.Contains(body, "invalid field") || strings.Contains(body, "data: ") {
		t.Fatalf("pre-commit error was not a JSON response: %s", body)
	}
}

func TestComboHandlerStreamLateFailureStopsWithoutFallback(t *testing.T) {
	first := &comboHandlerBackend{
		models:  []backend.Model{{ID: "m"}},
		deltas:  []string{"partial answer"},
		lateErr: &backend.HTTPError{Status: http.StatusServiceUnavailable, Message: "upstream died mid-stream"},
	}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"provider B text"}}
	server := streamComboServer(t,
		map[string]backend.BackendAPI{"first": first, "second": second},
		map[string][]string{"demo": {"first/m", "second/m"}})

	_, body := postStreamCombo(t, server.URL)
	out := parseStream(t, body)
	if out.content != "partial answer" {
		t.Fatalf("streamed content = %q, want exactly the committed output", out.content)
	}
	if strings.Contains(body, "provider B text") || second.chatCalls != 0 {
		t.Fatalf("switched providers after output commitment: calls=%d body=%s", second.chatCalls, body)
	}
	if len(out.errors) != 1 || !strings.Contains(out.errors[0], "upstream died mid-stream") {
		t.Fatalf("error events = %v, want one describing the late failure", out.errors)
	}
	if !out.terminat {
		t.Fatalf("stream missing [DONE] after late failure; body=%s", body)
	}
}

func TestComboHandlerStreamCancellationBeforeProviderSelection(t *testing.T) {
	started := make(chan struct{}, 1)
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, started: started}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first}, map[string][]string{"demo": {"first/m"}})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL+"/v1/chat/completions", strings.NewReader(streamComboBody))
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Timeout: 5 * time.Second}
	response, err := client.Do(request)
	if err == nil {
		response.Body.Close()
	}
	if err == nil {
		t.Fatal("expected canceled request")
	}
	select {
	case <-started:
		t.Fatal("provider invoked despite pre-canceled request")
	default:
	}
	if first.chatCalls != 0 {
		t.Fatalf("provider calls=%d", first.chatCalls)
	}
}

func TestComboHandlerStreamCancellationDuringSecondProvider(t *testing.T) {
	started := make(chan struct{}, 1)
	ctx, cancel := context.WithCancel(context.Background())
	var firstCalls, secondCalls atomic.Int32
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: 503, Message: "retryable outage"}, callCount: &firstCalls}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, started: started, release: make(chan struct{}), canceled: make(chan struct{}), callCount: &secondCalls}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL+"/v1/chat/completions", strings.NewReader(streamComboBody))
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		response, err := (&http.Client{Timeout: 5 * time.Second}).Do(request)
		if err == nil {
			response.Body.Close()
		}
	}()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("provider B was not selected")
	}
	cancel()
	select {
	case <-second.canceled:
	case <-time.After(3 * time.Second):
		t.Fatal("provider B did not observe cancellation")
	}
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("handler did not terminate")
	}
	if firstCalls.Load() != 1 || secondCalls.Load() != 1 {
		t.Fatalf("attempts=%d/%d", firstCalls.Load(), secondCalls.Load())
	}
}

func TestComboHandlerStreamCancelDuringFirstProviderPreventsFallback(t *testing.T) {
	started := make(chan struct{}, 1)
	canceled := make(chan struct{})
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, started: started, release: make(chan struct{}), canceled: canceled, err: &backend.HTTPError{Status: 503, Message: "would retry if not canceled"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	ctx, cancel := context.WithCancel(context.Background())
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL+"/v1/chat/completions", strings.NewReader(streamComboBody))
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		response, err := (&http.Client{Timeout: 8 * time.Second}).Do(request)
		if err == nil {
			response.Body.Close()
		}
	}()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("provider did not start")
	}
	cancel()
	select {
	case <-canceled:
	case <-time.After(3 * time.Second):
		t.Fatal("first provider did not observe cancellation")
	}
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("handler/client did not terminate")
	}
	if first.chatCalls != 1 || second.chatCalls != 0 {
		t.Fatalf("provider attempts=%d/%d, want only first", first.chatCalls, second.chatCalls)
	}
}

func TestComboHandlerStreamCancellationStopsUpstream(t *testing.T) {
	started := make(chan struct{}, 1)
	release := make(chan struct{})
	canceled := make(chan struct{})
	// release is never closed: the only way out of Chat is context cancellation,
	// which is exactly the behaviour under test.
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"never sent"}, started: started, release: release, canceled: canceled}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"unreachable"}}
	server := streamComboServer(t,
		map[string]backend.BackendAPI{"first": first, "second": second},
		map[string][]string{"demo": {"first/m", "second/m"}})

	ctx, cancel := context.WithCancel(context.Background())
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL+"/v1/chat/completions", strings.NewReader(streamComboBody))
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		response, err := http.DefaultClient.Do(request)
		if err == nil {
			response.Body.Close()
		}
	}()

	select {
	case <-started:
	case <-time.After(10 * time.Second):
		t.Fatal("provider never received the request")
	}
	cancel()

	select {
	case <-canceled:
	case <-time.After(10 * time.Second):
		t.Fatal("provider did not observe context cancellation")
	}
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("client did not return after cancellation")
	}
	if second.chatCalls != 0 {
		t.Fatalf("cancelled request fell back to the next member: calls=%d", second.chatCalls)
	}
}

// TestComboHandlerStreamPreCommitStatusReproduction documents the defect this
// milestone repairs: the handler writes the 200 SSE header before the provider
// is called, so a failure that happens strictly before any output cannot be
// reported with the status the contract requires. It is opt-in because it is a
// reproduction, not an accepted behaviour; it turns into a normal test once
// pre-commit lazy commitment lands.
func TestComboHandlerStreamPreCommitStatusReproduction(t *testing.T) {
	if os.Getenv("SEAVXROUTER_STREAM_REPRO") == "" {
		t.Skip("reproduction of eager stream commitment; set SEAVXROUTER_STREAM_REPRO=1 to run")
	}
	for _, tc := range []struct {
		name       string
		err        error
		wantStatus int
		wantType   string
		wantCode   string
	}{
		{"all quota exhausted", &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}, http.StatusTooManyRequests, "rate_limit_error", "combo_providers_exhausted"},
		{"all context limited", &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "maximum context length exceeded"}, http.StatusUnprocessableEntity, "invalid_request_error", "context_length_exceeded"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: tc.err}
			second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: tc.err}
			server := streamComboServer(t,
				map[string]backend.BackendAPI{"first": first, "second": second},
				map[string][]string{"demo": {"first/m", "second/m"}})

			response, body := postStreamCombo(t, server.URL)
			if response.StatusCode != tc.wantStatus {
				t.Fatalf("HTTP status = %d, want %d before any output was committed; content-type=%s body=%s",
					response.StatusCode, tc.wantStatus, response.Header.Get("Content-Type"), body)
			}
			if !strings.Contains(response.Header.Get("Content-Type"), "application/json") ||
				!strings.Contains(body, `"`+tc.wantType+`"`) || !strings.Contains(body, `"`+tc.wantCode+`"`) {
				t.Fatalf("error envelope = %s/%s", response.Header.Get("Content-Type"), body)
			}
		})
	}
}

func TestComboStreamingFixtureSanity(t *testing.T) {
	provider := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"sanity"}}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": provider}, map[string][]string{"demo": {"first/m"}})
	response, body := postStreamCombo(t, server.URL)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, body=%s", response.StatusCode, body)
	}
	if provider.chatCalls != 1 {
		t.Fatalf("Chat calls = %d, want 1", provider.chatCalls)
	}
	if !strings.Contains(body, `"content":"sanity"`) || strings.Contains(body, "fixture: stream handlers") {
		t.Fatalf("Chat callback output missing or Stream path used: %s", body)
	}
}

func TestComboStreamingFallbackAfterAmbiguous422(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "This request is too large for the remaining trial balance or model context. Reduce the conversation context or upgrade your plan."}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"Provider B response"}}
	var orderMu sync.Mutex
	var order []string
	first.orderMu, first.orderLog, first.providerTag = &orderMu, &order, "first"
	second.orderMu, second.orderLog, second.providerTag = &orderMu, &order, "second"
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamCombo(t, server.URL)
	out := parseStream(t, body)
	if response.StatusCode != http.StatusOK || !strings.Contains(response.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("status/content-type = %d/%q; body=%s", response.StatusCode, response.Header.Get("Content-Type"), body)
	}
	if out.content != "Provider B response" || len(out.errors) != 0 {
		t.Fatalf("output/errors = %q/%v; body=%s", out.content, out.errors, body)
	}
	if first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("Chat attempts = %d/%d, want ordered 1/1", first.chatCalls, second.chatCalls)
	}
	orderMu.Lock()
	defer orderMu.Unlock()
	if len(order) != 2 || order[0] != "first" || order[1] != "second" {
		t.Fatalf("provider order = %v, want [first second]", order)
	}
}

func TestComboStreamingQuotaExhaustionBeforeCommitment(t *testing.T) {
	quota := &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: quota}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: quota}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamCombo(t, server.URL)
	defer response.Body.Close()
	if response.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("HTTP status = %d, want 429 before stream commitment; content-type=%s sanitized-body=%s attempts=%d/%d", response.StatusCode, response.Header.Get("Content-Type"), body, first.chatCalls, second.chatCalls)
	}
	if !strings.Contains(response.Header.Get("Content-Type"), "application/json") || !strings.Contains(body, `"type":"rate_limit_error"`) || !strings.Contains(body, `"code":"combo_providers_exhausted"`) || strings.Contains(body, `"role":"assistant"`) || strings.Contains(response.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("unexpected response %s/%s attempts=%d/%d", response.Header.Get("Content-Type"), body, first.chatCalls, second.chatCalls)
	}
	if first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("Chat attempts = %d/%d, want 1/1", first.chatCalls, second.chatCalls)
	}
}

func TestComboStreamingQuotaThenSuccess(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"quota fallback"}}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamCombo(t, server.URL)
	if response.StatusCode != 200 || !strings.Contains(response.Header.Get("Content-Type"), "text/event-stream") || !strings.Contains(body, `"content":"quota fallback"`) || strings.Contains(body, "quota exhausted") {
		t.Fatalf("quota fallback = %d/%q/%s", response.StatusCode, response.Header.Get("Content-Type"), body)
	}
}

func TestComboStreamingAllProvidersQuotaExhausted(t *testing.T) {
	errQuota := &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: errQuota}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: errQuota}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamCombo(t, server.URL)
	if response.StatusCode != 429 || !strings.Contains(body, `"type":"rate_limit_error"`) || !strings.Contains(body, `"code":"combo_providers_exhausted"`) || strings.Contains(body, "data: ") {
		t.Fatalf("quota exhausted = %d/%s", response.StatusCode, body)
	}
}

func TestComboStreamingMixedFailureSemantics(t *testing.T) {
	cases := []struct {
		name     string
		failures map[string]error
		orders   [][]string
	}{
		{"quota and ambiguous", map[string]error{"quota": &backend.HTTPError{Status: 402, Message: "quota exhausted"}, "ambiguous": &backend.HTTPError{Status: 422, Message: "trial balance or context"}}, [][]string{{"quota/m", "ambiguous/m"}, {"ambiguous/m", "quota/m"}}},
		{"quota and outage", map[string]error{"quota": &backend.HTTPError{Status: 402, Message: "quota exhausted"}, "outage": &backend.HTTPError{Status: 503, Message: "temporary outage"}}, [][]string{{"quota/m", "outage/m"}, {"outage/m", "quota/m"}}},
	}
	for _, tc := range cases {
		for i, order := range tc.orders {
			t.Run(fmt.Sprintf("%s/order%d", tc.name, i+1), func(t *testing.T) {
				members := map[string]backend.BackendAPI{}
				for name, err := range tc.failures {
					members[name] = &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: err}
				}
				server := streamComboServer(t, members, map[string][]string{"demo": order})
				response, body := postStreamCombo(t, server.URL)
				if response.StatusCode != http.StatusBadGateway || !strings.Contains(response.Header.Get("Content-Type"), "application/json") || !strings.Contains(body, `"code":"combo_provider_failures"`) || strings.Contains(body, "data: ") {
					t.Fatalf("mixed response = %d/%q/%s", response.StatusCode, response.Header.Get("Content-Type"), body)
				}
			})
		}
	}
}

func TestComboStreamingTerminalInvalidRequest(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: 400, Message: "invalid field"}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamCombo(t, server.URL)
	if response.StatusCode != 400 || !strings.Contains(body, `"code":"invalid_request"`) || strings.Contains(body, "data: ") || second.chatCalls != 0 {
		t.Fatalf("terminal response = %d/%s calls=%d", response.StatusCode, body, second.chatCalls)
	}
}

func TestComboStreamingResolutionFailures(t *testing.T) {
	t.Run("resolution and quota", func(t *testing.T) {
		quota := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: 402, Message: "quota exhausted"}}
		server := streamComboServer(t, map[string]backend.BackendAPI{"first": quota}, map[string][]string{"demo": {"nvidia/m", "first/m"}})
		response, body := postStreamCombo(t, server.URL)
		if response.StatusCode != 502 || !strings.Contains(body, `"code":"combo_provider_failures"`) || strings.Contains(body, "data: ") || quota.chatCalls != 1 {
			t.Fatalf("resolution+quota = %d/%s calls=%d", response.StatusCode, body, quota.chatCalls)
		}
	})
	t.Run("all unresolved", func(t *testing.T) {
		server := streamComboServer(t, map[string]backend.BackendAPI{}, map[string][]string{"demo": {"nvidia/m", "groq/m"}})
		response, body := postStreamCombo(t, server.URL)
		if response.StatusCode != 502 || !strings.Contains(body, `"code":"combo_providers_unavailable"`) || strings.Contains(body, "data: ") {
			t.Fatalf("all unresolved = %d/%s", response.StatusCode, body)
		}
	})
}

func TestComboStreamingAllProvidersRateLimited(t *testing.T) {
	rate := &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "rate limit"}
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: rate}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: rate}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamCombo(t, server.URL)
	if response.StatusCode != 429 || !strings.Contains(body, `"code":"combo_providers_exhausted"`) || strings.Contains(body, "data: ") || first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("rate exhaustion = %d/%s attempts=%d/%d", response.StatusCode, body, first.chatCalls, second.chatCalls)
	}
}

func TestComboStreamingAllProvidersContextLimited(t *testing.T) {
	ctxErr := &backend.HTTPError{Status: 422, Message: "maximum context length exceeded"}
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: ctxErr}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: ctxErr}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamCombo(t, server.URL)
	if response.StatusCode != 422 || !strings.Contains(body, `"code":"context_length_exceeded"`) || strings.Contains(body, "data: ") {
		t.Fatalf("context failure = %d/%s", response.StatusCode, body)
	}
}

// responsesComboServer mounts HandleResponses on a real HTTP server, so
// Responses streaming tests observe the status code the client actually
// receives — a recorder cannot show whether 200 was committed before the
// provider was called.
func responsesComboServer(t *testing.T, members map[string]backend.BackendAPI, combo map[string][]string) *httptest.Server {
	t.Helper()
	file := filepath.Join(t.TempDir(), "responses-combo.jsonc")
	encoded, err := json.Marshal(combo)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, encoded, 0o600); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		New(&multi.MultiBackend{Custom: members, Combos: multi.NewCombos(file)}).HandleResponses(w, r)
	}))
	t.Cleanup(server.Close)
	return server
}

const streamResponsesBody = `{"model":"combo/demo","stream":true,"input":"hi"}`

func postStreamResponses(t *testing.T, serverURL string) (*http.Response, string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, serverURL+"/v1/responses", strings.NewReader(streamResponsesBody))
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Timeout: 12 * time.Second}
	response, err := client.Do(request)
	if err != nil {
		t.Fatalf("responses stream request failed: %v", err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatalf("read responses stream body: %v", err)
	}
	return response, string(data)
}

func TestComboResponsesStreamQuotaExhaustionBeforeCommitment(t *testing.T) {
	quota := &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: quota}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: quota}
	server := responsesComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamResponses(t, server.URL)
	if response.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("HTTP status = %d, want 429 before stream commitment; content-type=%s body=%s attempts=%d/%d", response.StatusCode, response.Header.Get("Content-Type"), body, first.chatCalls, second.chatCalls)
	}
	if !strings.Contains(response.Header.Get("Content-Type"), "application/json") || !strings.Contains(body, `"type":"rate_limit_error"`) || !strings.Contains(body, `"code":"combo_providers_exhausted"`) || strings.Contains(body, "response.created") || strings.Contains(body, "response.failed") {
		t.Fatalf("unexpected response %s/%s attempts=%d/%d", response.Header.Get("Content-Type"), body, first.chatCalls, second.chatCalls)
	}
	if first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("Chat attempts = %d/%d, want 1/1", first.chatCalls, second.chatCalls)
	}
}

func TestComboResponsesStreamContextLimitBeforeCommitment(t *testing.T) {
	ctxErr := &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "maximum context length exceeded"}
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: ctxErr}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: ctxErr}
	server := responsesComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamResponses(t, server.URL)
	if response.StatusCode != http.StatusUnprocessableEntity || !strings.Contains(response.Header.Get("Content-Type"), "application/json") || !strings.Contains(body, `"code":"context_length_exceeded"`) || strings.Contains(body, "response.created") {
		t.Fatalf("context failure = %d/%s/%s", response.StatusCode, response.Header.Get("Content-Type"), body)
	}
}

func TestComboResponsesStreamFallbackAfterAmbiguous422(t *testing.T) {
	first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, err: &backend.HTTPError{Status: http.StatusUnprocessableEntity, Message: "This request is too large for the remaining trial balance or model context. Reduce the conversation context or upgrade your plan."}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"Provider B response"}}
	server := responsesComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
	response, body := postStreamResponses(t, server.URL)
	if response.StatusCode != http.StatusOK || !strings.Contains(response.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("status/content-type = %d/%q; body=%s", response.StatusCode, response.Header.Get("Content-Type"), body)
	}
	events := []string{"response.created", "response.output_item.added", "response.content_part.added", "response.output_text.delta", "response.output_text.done", "response.completed"}
	last := -1
	for _, event := range events {
		idx := strings.Index(body, "event: "+event)
		if idx < 0 {
			t.Fatalf("missing event %s in body=%s", event, body)
		}
		if idx < last {
			t.Fatalf("event %s out of order in body=%s", event, body)
		}
		last = idx
	}
	if !strings.Contains(body, `"delta":"Provider B response"`) || strings.Contains(body, "response.failed") || strings.Contains(body, "trial balance") {
		t.Fatalf("unexpected output: %s", body)
	}
	if first.chatCalls != 1 || second.chatCalls != 1 {
		t.Fatalf("Chat attempts = %d/%d, want 1/1", first.chatCalls, second.chatCalls)
	}
}

func TestComboResponsesStreamEmptyCompletionStillCompletes(t *testing.T) {
	provider := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, result: &backend.ChatResult{Content: "", FinishReason: "stop"}}
	server := responsesComboServer(t, map[string]backend.BackendAPI{"first": provider}, map[string][]string{"demo": {"first/m"}})
	response, body := postStreamResponses(t, server.URL)
	if response.StatusCode != http.StatusOK || !strings.Contains(body, "event: response.created") || !strings.Contains(body, "event: response.completed") || strings.Contains(body, "response.failed") {
		t.Fatalf("empty completion = %d/%s", response.StatusCode, body)
	}
}

func TestComboStreamingMeaningfulDeltaBoundary(t *testing.T) {
	cases := []struct {
		name  string
		delta backend.ChatDelta
		want  string
	}{
		{"text", backend.ChatDelta{Content: "text"}, `"content":"text"`},
		{"reasoning", backend.ChatDelta{Thinking: "thought"}, `"reasoning_content":"thought"`},
		{"tool identifier", backend.ChatDelta{ToolCalls: []backend.ToolCall{{ID: "call-id"}}}, `"id":"call-id"`},
		{"tool name", backend.ChatDelta{ToolCalls: []backend.ToolCall{{Name: "lookup"}}}, `"name":"lookup"`},
		{"tool argument fragment", backend.ChatDelta{ToolCalls: []backend.ToolCall{{Arguments: `{"x":`}}}, `"arguments":"{\"x\":"`},
		{"metadata-only", backend.ChatDelta{}, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			provider := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, callbackDeltas: []backend.ChatDelta{tc.delta}}
			server := streamComboServer(t, map[string]backend.BackendAPI{"first": provider}, map[string][]string{"demo": {"first/m"}})
			response, body := postStreamCombo(t, server.URL)
			if response.StatusCode != http.StatusOK || strings.Count(body, `"role":"assistant"`) != 1 || !strings.Contains(body, "data: [DONE]") {
				t.Fatalf("stream boundary = %d/%s", response.StatusCode, body)
			}
			if tc.want != "" && !strings.Contains(body, tc.want) {
				t.Fatalf("missing callback delta %q: %s", tc.want, body)
			}
		})
	}
}

func TestAnthropicWriterFailureCancelsUpstream(t *testing.T) {
	base := httptest.NewRecorder()
	writer := &failingResponseWriter{ResponseWriter: base}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	stub := &preCommitWriteErrorBackend{started: make(chan struct{}, 1), cancelled: make(chan struct{}), failure: errors.New("downstream write failed")}
	request := httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(`{"model":"first/m","stream":true,"max_tokens":100,"messages":[{"role":"user","content":"hi"}]}`)).WithContext(ctx)
	done := make(chan struct{})
	server := New(stub)
	go func() { defer close(done); server.HandleAnthropicMessages(writer, request) }()
	select {
	case <-stub.started:
	case <-done:
		t.Fatalf("handler ended before backend start: code=%d body=%q", base.Code, base.Body.String())
	case <-time.After(time.Second):
		t.Fatal("provider didn't start")
	}
	select {
	case <-stub.cancelled:
	case <-time.After(time.Second):
		t.Fatal("provider context not canceled")
	}
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("handler didn't terminate")
	}
	if base.Code != http.StatusOK || base.Body.Len() != 0 {
		t.Fatalf("committed response after failed first SSE frame: %d %q", base.Code, base.Body.String())
	}
}

type failingResponseWriter struct{ http.ResponseWriter }

func (w *failingResponseWriter) Write([]byte) (int, error) { return 0, errors.New("write failed") }
func (w *failingResponseWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}
func (w *failingResponseWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

type preCommitWriteErrorBackend struct {
	started   chan struct{}
	cancelled chan struct{}
	failure   error
}

func (b *preCommitWriteErrorBackend) Models(context.Context) ([]backend.Model, error) {
	return []backend.Model{{ID: "m"}}, nil
}
func (b *preCommitWriteErrorBackend) HasModel(context.Context, string) bool { return true }
func (b *preCommitWriteErrorBackend) Complete(context.Context, string, string) (*backend.Result, error) {
	return nil, nil
}
func (b *preCommitWriteErrorBackend) Stream(context.Context, string, string, func(string)) (*backend.Result, error) {
	return nil, nil
}
func (b *preCommitWriteErrorBackend) Default() string { return "m" }
func (b *preCommitWriteErrorBackend) Chat(ctx context.Context, _ *backend.ChatRequest, delta func(backend.ChatDelta)) (*backend.ChatResult, error) {
	b.started <- struct{}{}
	if delta != nil {
		delta(backend.ChatDelta{Content: "commits response"})
	}
	<-ctx.Done()
	b.cancelled <- struct{}{}
	return nil, b.failure
}

func TestComboStreamingSuccessfulEmptyCompletion(t *testing.T) {
	provider := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, result: &backend.ChatResult{FinishReason: "stop"}}
	server := streamComboServer(t, map[string]backend.BackendAPI{"first": provider}, map[string][]string{"demo": {"first/m"}})
	response, body := postStreamCombo(t, server.URL)
	if response.StatusCode != http.StatusOK || !strings.Contains(response.Header.Get("Content-Type"), "text/event-stream") || strings.Count(body, `"role":"assistant"`) != 1 || !strings.Contains(body, `"finish_reason":"stop"`) || !strings.Contains(body, "data: [DONE]") {
		t.Fatalf("empty completion = %d/%q/%s", response.StatusCode, response.Header.Get("Content-Type"), body)
	}
}

type writerFailureBackend struct {
	*comboHandlerBackend
	calls int
}

func (b *writerFailureBackend) Chat(ctx context.Context, req *backend.ChatRequest, onDelta func(backend.ChatDelta)) (*backend.ChatResult, error) {
	b.calls++
	if b.orderMu != nil && b.orderLog != nil {
		b.orderMu.Lock()
		*b.orderLog = append(*b.orderLog, b.providerTag)
		b.orderMu.Unlock()
	}
	if b.started != nil {
		select {
		case b.started <- struct{}{}:
		default:
		}
	}
	defer func() {
		if b.canceled != nil && ctx.Err() != nil {
			close(b.canceled)
		}
	}()
	if len(b.callbackDeltas) > 0 && b.callbackDeltas[0].Content == "delta one" {
		if onDelta != nil {
			onDelta(b.callbackDeltas[0])
		}
		<-b.deltaWait
		if onDelta != nil {
			onDelta(b.callbackDeltas[1])
		}
		select {
		case <-b.deltaWait:
		default:
		}
	} else if onDelta != nil {
		onDelta(backend.ChatDelta{Content: "first delta"})
	}
	<-ctx.Done()
	return nil, &backend.HTTPError{Status: http.StatusPaymentRequired, Message: "quota exhausted"}
}

type controlledFailWriter struct {
	header      http.Header
	writes      int
	failAt      int
	writeErr    error
	flushErr    error
	flushes     int
	writeNotify chan struct{}
}

func (w *controlledFailWriter) Header() http.Header {
	if w.header == nil {
		w.header = make(http.Header)
	}
	return w.header
}
func (w *controlledFailWriter) WriteHeader(int) {}
func (w *controlledFailWriter) Write(p []byte) (int, error) {
	w.writes++
	if w.writeNotify != nil {
		select {
		case w.writeNotify <- struct{}{}:
		default:
		}
	}
	if w.failAt > 0 && w.writes == w.failAt {
		return 0, w.writeErr
	}
	return len(p), nil
}
func (w *controlledFailWriter) Flush()            { w.flushes++ }
func (w *controlledFailWriter) FlushError() error { w.flushes++; return w.flushErr }

func TestComboStreamingWriterFailureCancelsUpstreamAndPreventsFallback(t *testing.T) {
	started, canceled := make(chan struct{}, 1), make(chan struct{})
	first := &writerFailureBackend{comboHandlerBackend: &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, started: started, canceled: canceled}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}}
	var orderMu sync.Mutex
	var order []string
	first.orderMu, first.orderLog, first.providerTag = &orderMu, &order, "first"
	second.orderMu, second.orderLog, second.providerTag = &orderMu, &order, "second"
	comboFile := filepath.Join(t.TempDir(), "writer-failure.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}
	writer := &controlledFailWriter{failAt: 1, writeErr: errors.New("write failed")}
	request := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(streamComboBody))
	requestCtx, requestCancel := context.WithCancel(request.Context())
	request = request.WithContext(requestCtx)
	defer requestCancel()
	done := make(chan struct{})
	go func() { defer close(done); New(combo).HandleChat(writer, request) }()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("backend not started")
	}
	select {
	case <-canceled:
	case <-time.After(2 * time.Second):
		t.Fatal("upstream context not canceled after downstream write failure")
	}
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("handler did not terminate")
	}
	if first.calls != 1 || second.chatCalls != 0 {
		t.Fatalf("calls first=%d second=%d", first.calls, second.chatCalls)
	}
	orderMu.Lock()
	defer orderMu.Unlock()
	if len(order) != 1 || order[0] != "first" {
		t.Fatalf("attempt order=%v, want only first", order)
	}
	if writer.writes != 1 {
		t.Fatalf("writes=%d, want stop at first failed write", writer.writes)
	}
}

func TestComboStreamingSecondDeltaWriteFailureCancelsWithoutFallback(t *testing.T) {
	started, canceled := make(chan struct{}, 1), make(chan struct{})
	base := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, started: started, canceled: canceled, callbackDeltas: []backend.ChatDelta{{Content: "delta one"}, {Content: "delta two"}}, deltaWait: make(chan struct{})}
	first := &writerFailureBackend{comboHandlerBackend: base}
	first.orderMu, first.orderLog, first.providerTag = &sync.Mutex{}, new([]string), "first"
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}}
	second.orderMu, second.orderLog, second.providerTag = first.orderMu, first.orderLog, "second"
	comboFile := filepath.Join(t.TempDir(), "writer-second.jsonc")
	if err := os.WriteFile(comboFile, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(comboFile)}
	writer := &controlledFailWriter{failAt: 3, writeErr: errors.New("second delta write failed")}
	writer.writeNotify = make(chan struct{}, 8)
	done := make(chan struct{})
	go func() {
		defer close(done)
		New(combo).HandleChat(writer, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(streamComboBody)))
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("backend not started")
	}
	select {
	case <-writer.writeNotify:
	case <-time.After(2 * time.Second):
		t.Fatal("first write missing")
	}
	select {
	case <-writer.writeNotify:
	case <-time.After(2 * time.Second):
		t.Fatal("first delta write missing")
	}
	close(base.deltaWait)
	select {
	case <-canceled:
	case <-time.After(2 * time.Second):
		t.Fatal("upstream not canceled")
	}
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("handler did not return")
	}
	if len(*first.orderLog) != 1 || (*first.orderLog)[0] != "first" || first.calls != 1 || second.chatCalls != 0 || writer.writes != 3 {
		t.Fatalf("order=%v calls=%d/%d writes=%d", *first.orderLog, first.calls, second.chatCalls, writer.writes)
	}
}

func TestComboStreamingToolWriteFailureCancelsWithoutFallback(t *testing.T) {
	started, canceled := make(chan struct{}, 1), make(chan struct{})
	base := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, started: started, canceled: canceled, callbackDeltas: []backend.ChatDelta{{ToolCalls: []backend.ToolCall{{ID: "call"}}}}}
	first := &writerFailureBackend{comboHandlerBackend: base}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}}
	file := filepath.Join(t.TempDir(), "writer-tool.jsonc")
	if err := os.WriteFile(file, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(file)}
	writer := &controlledFailWriter{failAt: 2, writeErr: errors.New("tool write failed")}
	done := make(chan struct{})
	go func() {
		defer close(done)
		New(combo).HandleChat(writer, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(streamComboBody)))
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("backend not started")
	}
	select {
	case <-canceled:
	case <-time.After(2 * time.Second):
		t.Fatal("upstream not canceled")
	}
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("handler not returned")
	}
	if first.calls != 1 || second.chatCalls != 0 || writer.writes != 2 {
		t.Fatalf("calls=%d/%d writes=%d", first.calls, second.chatCalls, writer.writes)
	}
}

func TestComboStreamingFlushFailureCancelsWithoutFallback(t *testing.T) {
	started, canceled := make(chan struct{}, 1), make(chan struct{})
	first := &writerFailureBackend{comboHandlerBackend: &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, started: started, canceled: canceled}}
	second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}}
	file := filepath.Join(t.TempDir(), "writer-flush.jsonc")
	if err := os.WriteFile(file, []byte(`{"demo":["first/m","second/m"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	combo := &multi.MultiBackend{Custom: map[string]backend.BackendAPI{"first": first, "second": second}, Combos: multi.NewCombos(file)}
	writer := &controlledFailWriter{flushErr: errors.New("flush failed")}
	done := make(chan struct{})
	go func() {
		defer close(done)
		New(combo).HandleChat(writer, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(streamComboBody)))
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("backend not started")
	}
	select {
	case <-canceled:
	case <-time.After(2 * time.Second):
		t.Fatal("flush failure did not cancel upstream")
	}
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("handler did not return")
	}
	if first.calls != 1 || second.chatCalls != 0 {
		t.Fatalf("calls=%d/%d", first.calls, second.chatCalls)
	}
}

func TestComboStreamingPostCommitFailureSafety(t *testing.T) {
	cases := []struct {
		name              string
		deltas            []backend.ChatDelta
		err               error
		wantContent       string
		wantReasoning     []string
		wantIDs           []string
		wantNames         []string
		wantArgs          []string
		wantIndexes       []int
		wantErrorTypes    []string
		wantErrorCodes    []string
		wantErrorStatuses []int
	}{
		{"single text", []backend.ChatDelta{{Content: "once"}}, &backend.HTTPError{Status: 503, Message: "outage"}, "once", nil, nil, nil, nil, nil, []string{"backend_error"}, []string{"combo_provider_failures"}, []int{503}},
		{"multiple ordered text", []backend.ChatDelta{{Content: "one"}, {Content: "two"}}, &backend.HTTPError{Status: 503, Message: "outage"}, "onetwo", nil, nil, nil, nil, nil, []string{"backend_error"}, []string{"combo_provider_failures"}, []int{503}},
		{"reasoning", []backend.ChatDelta{{Thinking: "private reasoning"}}, &backend.HTTPError{Status: 503, Message: "outage"}, "", []string{"private reasoning"}, nil, nil, nil, nil, []string{"backend_error"}, []string{"combo_provider_failures"}, []int{503}},
		{"partial tool", []backend.ChatDelta{{ToolCalls: []backend.ToolCall{{ID: "call-partial", Name: "lookup", Arguments: `{"q":`}}}}, &backend.HTTPError{Status: 503, Message: "outage"}, "", nil, []string{"call-partial"}, []string{"lookup"}, []string{`{"q":`}, []int{0}, []string{"backend_error"}, []string{"combo_provider_failures"}, []int{503}},
		{"complete tool", []backend.ChatDelta{{ToolCalls: []backend.ToolCall{{ID: "call-complete", Name: "lookup", Arguments: `{"q":"x"}`}}}}, &backend.HTTPError{Status: 503, Message: "outage"}, "", nil, []string{"call-complete"}, []string{"lookup"}, []string{`{"q":"x"}`}, []int{0}, []string{"backend_error"}, []string{"combo_provider_failures"}, []int{503}},
		{"multiple tools", []backend.ChatDelta{{ToolCalls: []backend.ToolCall{{ID: "call-1", Name: "one", Arguments: "{"}, {ID: "call-2", Name: "two", Arguments: "[]"}}}}, &backend.HTTPError{Status: 503, Message: "outage"}, "", nil, []string{"call-1", "call-2"}, []string{"one", "two"}, []string{"{", "[]"}, []int{0, 1}, []string{"backend_error"}, []string{"combo_provider_failures"}, []int{503}},

		{"quota after output", []backend.ChatDelta{{Content: "before quota"}}, &backend.HTTPError{Status: 429, Message: "quota exhausted"}, "before quota", nil, nil, nil, nil, nil, []string{"rate_limit_error"}, []string{"combo_providers_exhausted"}, []int{429}},
		{"rate-limit after output", []backend.ChatDelta{{Content: "before 429"}}, &backend.HTTPError{Status: 429, Message: "rate limited"}, "before 429", nil, nil, nil, nil, nil, []string{"rate_limit_error"}, []string{"combo_providers_exhausted"}, []int{429}},
		{"metadata only retries", []backend.ChatDelta{{}}, &backend.HTTPError{Status: 503, Message: "ambiguous metadata"}, "fallback only", nil, nil, nil, nil, nil, nil, nil, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var mu sync.Mutex
			var order []string
			first := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, callbackDeltas: tc.deltas, lateErr: tc.err, orderMu: &mu, orderLog: &order, providerTag: "first"}
			second := &comboHandlerBackend{models: []backend.Model{{ID: "m"}}, deltas: []string{"fallback only"}, orderMu: &mu, orderLog: &order, providerTag: "second"}
			server := streamComboServer(t, map[string]backend.BackendAPI{"first": first, "second": second}, map[string][]string{"demo": {"first/m", "second/m"}})
			response, body := postStreamCombo(t, server.URL)
			out := parseStream(t, body)
			if response.StatusCode != 200 {
				t.Fatalf("status=%d", response.StatusCode)
			}
			if len(tc.wantErrorTypes) == 0 {
				if first.chatCalls != 1 || second.chatCalls != 1 || out.content != tc.wantContent || len(out.errors) != 0 || out.roles != 1 || len(out.finishes) != 1 || out.finishes[0] != "stop" || !out.terminat {
					t.Fatalf("safe fallback calls=%d/%d outcome=%+v body=%s", first.chatCalls, second.chatCalls, out, body)
				}
				mu.Lock()
				defer mu.Unlock()
				if len(order) != 2 || order[0] != "first" || order[1] != "second" {
					t.Fatalf("order=%v", order)
				}
				return
			}
			if first.chatCalls != 1 || second.chatCalls != 0 {
				t.Fatalf("unsafe fallback calls=%d/%d", first.chatCalls, second.chatCalls)
			}
			if tc.wantContent != "" && strings.Count(out.content, tc.wantContent) != 1 {
				t.Fatalf("content occurrences=%d, expected once", strings.Count(out.content, tc.wantContent))
			}
			if tc.wantReasoning != nil && !reflect.DeepEqual(out.reasoning, tc.wantReasoning) {
				t.Fatalf("reasoning=%v want=%v", out.reasoning, tc.wantReasoning)
			}
			if tc.wantIDs != nil && !reflect.DeepEqual(out.toolIDs, tc.wantIDs) {
				t.Fatalf("tool IDs=%v want=%v", out.toolIDs, tc.wantIDs)
			}
			if tc.wantNames != nil && !reflect.DeepEqual(out.toolNames, tc.wantNames) {
				t.Fatalf("tool names=%v want=%v", out.toolNames, tc.wantNames)
			}
			if tc.wantArgs != nil && !reflect.DeepEqual(out.arguments, tc.wantArgs) {
				t.Fatalf("arguments=%v want=%v", out.arguments, tc.wantArgs)
			}
			if tc.wantIndexes != nil && !reflect.DeepEqual(out.toolIndexes, tc.wantIndexes) {
				t.Fatalf("indexes=%v want=%v", out.toolIndexes, tc.wantIndexes)
			}
			if strings.Contains(out.content, "fallback only") && len(tc.wantErrorTypes) > 0 {
				t.Fatal("failed provider output contaminated response")
			}
			if out.roles != 1 || !out.terminat || len(out.errors) != 1 || !reflect.DeepEqual(out.errorTypes, tc.wantErrorTypes) || !reflect.DeepEqual(out.errorCodes, tc.wantErrorCodes) || len(out.finishes) != 0 {
				t.Fatalf("termination/error mismatch %+v body=%s", out, body)
			}
			if len(tc.wantErrorStatuses) > 0 && !reflect.DeepEqual(out.errorStatuses, tc.wantErrorStatuses) {
				t.Fatalf("error HTTP status metadata=%v, want %v", out.errorStatuses, tc.wantErrorStatuses)
			}
		})
	}
}

func TestStreamingHandlerWritesErrorEventAfterProviderFailure(t *testing.T) {
	b := &comboHandlerBackend{
		models:  []backend.Model{{ID: "m"}},
		deltas:  []string{"started"},
		lateErr: errors.New("stream connection reset"),
	}
	s := New(b)
	body := `{"model":"m","stream":true,"messages":[{"role":"user","content":"hello"}]}`
	w := httptest.NewRecorder()
	s.HandleChat(w, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(body)))
	if w.Code != http.StatusOK {
		t.Fatalf("stream status = %d, want 200 after stream begins; body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), `"error"`) || !strings.Contains(w.Body.String(), "stream connection reset") {
		t.Fatalf("stream error event missing: %s", w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "data: [DONE]") {
		t.Fatalf("stream terminator missing: %s", w.Body.String())
	}
}
