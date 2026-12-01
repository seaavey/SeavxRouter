package completions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"seavxrouter/internal/backend"
	"seavxrouter/internal/multi"
)

type comboHandlerBackend struct {
	models       []backend.Model
	err          error
	result       *backend.ChatResult
	chatCalls    int
	lastRequest  *backend.ChatRequest
	requestOrder []string
}

func (b *comboHandlerBackend) Models(context.Context) ([]backend.Model, error) {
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
func (b *comboHandlerBackend) Stream(context.Context, string, string, func(string)) (*backend.Result, error) {
	return nil, b.err
}
func (b *comboHandlerBackend) Chat(_ context.Context, req *backend.ChatRequest, onDelta func(backend.ChatDelta)) (*backend.ChatResult, error) {
	b.chatCalls++
	b.lastRequest = req
	if b.err != nil {
		return nil, b.err
	}
	if b.result == nil {
		return nil, errors.New("unexpected success without result")
	}
	if onDelta != nil {
		onDelta(backend.ChatDelta{Content: "partial"})
	}
	return b.result, nil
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

func TestStreamingHandlerWritesErrorEventAfterProviderFailure(t *testing.T) {
	b := &comboHandlerBackend{
		models: []backend.Model{{ID: "m"}},
		err:    errors.New("stream connection reset"),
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
