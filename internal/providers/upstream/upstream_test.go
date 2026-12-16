package upstream

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
)

func newTestEngine(t *testing.T, handler http.HandlerFunc) (*Engine, *httptest.Server) {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	e, err := NewEngine("groq", srv.URL, auth.AuthStore{}, []*auth.Auth{{Provider: "groq", AccessToken: "gsk_test"}})
	if err != nil {
		t.Fatal(err)
	}
	e.HTTP = srv.Client()
	return e, srv
}

func TestModelsParsesCatalog(t *testing.T) {
	e, _ := newTestEngine(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models" {
			t.Errorf("path = %q", r.URL.Path)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer gsk_test" {
			t.Errorf("auth header = %q", got)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"openai/gpt-oss-120b","name":"GPT OSS 120B"},{"id":"llama-3.3-70b","owned_by":"meta"}]}`))
	})
	models, err := e.Models(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 2 {
		t.Fatalf("models = %+v", models)
	}
	if models[0].ID != "openai/gpt-oss-120b" || models[0].Name != "GPT OSS 120B" {
		t.Fatalf("model[0] = %+v", models[0])
	}
	// A missing name falls back to the ID.
	if models[1].Name != "llama-3.3-70b" {
		t.Fatalf("model[1].Name = %q", models[1].Name)
	}
}

func TestCCodeSendsPinnedUserAgentToModelsAndChat(t *testing.T) {
	var got []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = append(got, r.URL.Path+" "+r.Header.Get("User-Agent"))
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/models" {
			_, _ = w.Write([]byte(`{"data":[{"id":"glm-5.3"}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}`))
	}))
	defer srv.Close()

	p := Providers["ccode"]
	if p.Name != "ccode" || p.BaseURL != "https://api.ccode.si/v1" || p.DefaultModel != "glm-5.3" {
		t.Fatalf("CCode provider = %+v", p)
	}
	p.BaseURL = srv.URL
	p.BaseURLEnv = ""
	e, err := NewProviderEngine(p, auth.AuthStore{}, []*auth.Auth{{Provider: "ccode", AccessToken: "sk-test"}})
	if err != nil {
		t.Fatal(err)
	}
	if e.Default() != "glm-5.3" {
		t.Fatalf("default model = %q, want glm-5.3", e.Default())
	}
	e.HTTP = srv.Client()
	if _, err := e.Models(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "glm-5.3",
		Messages: []backend.ChatMessage{{Role: "user", Content: "ping"}},
	}, nil); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("requests = %v", got)
	}
	for _, request := range got {
		if !strings.HasSuffix(request, " ccode/1.12.2") {
			t.Errorf("request %q missing pinned CCode User-Agent", request)
		}
	}
}

func TestChatForwardsReasoningDeltas(t *testing.T) {
	e, _ := newTestEngine(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte(
			"data: {\"choices\":[{\"delta\":{\"reasoning\":\"think \"}}]}\n\n" +
				"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"more\"}}]}\n\n" +
				"data: {\"choices\":[{\"delta\":{\"content\":\"answer\"},\"finish_reason\":\"stop\"}]}\n\n" +
				"data: [DONE]\n\n"))
	})
	var thinking, content []string
	res, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "test-model",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, func(d backend.ChatDelta) {
		if d.Thinking != "" {
			thinking = append(thinking, d.Thinking)
		}
		if d.Content != "" {
			content = append(content, d.Content)
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(thinking, "") != "think more" {
		t.Fatalf("thinking deltas = %v, want both reasoning field spellings", thinking)
	}
	if strings.Join(content, "") != "answer" || res.Content != "answer" {
		t.Fatalf("content deltas = %v, result = %+v", content, res)
	}
}

// TestReasoningCountsAsStreamStart guards that a stream that already emitted
// reasoning is not retried on another account when the provider aborts: the
// client has already received part of the answer.
func TestReasoningCountsAsStreamStart(t *testing.T) {
	var calls int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte(
			"data: {\"choices\":[{\"delta\":{\"reasoning\":\"hmm\"}}]}\n\n" +
				"data: {\"error\":{\"message\":\"boom\"}}\n\n"))
	}))
	defer srv.Close()
	e, err := NewEngine("groq", srv.URL, auth.AuthStore{}, []*auth.Auth{
		{Provider: "groq", AccessToken: "one"},
		{Provider: "groq", AccessToken: "two"},
	})
	if err != nil {
		t.Fatal(err)
	}
	e.HTTP = srv.Client()
	_, err = e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "test-model",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, nil)
	if err == nil {
		t.Fatal("expected the in-stream provider error to surface")
	}
	if calls != 1 {
		t.Fatalf("calls = %d, want 1: reasoning already started the stream, no failover", calls)
	}
}

func TestChatFoldsSSEStream(t *testing.T) {
	e, _ := newTestEngine(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" {
			t.Errorf("path = %q", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("decode body: %v", err)
		}
		if body["stream"] != true {
			t.Errorf("stream = %v, want true", body["stream"])
		}
		if body["reasoning_effort"] != "high" {
			t.Errorf("reasoning_effort = %v, want high", body["reasoning_effort"])
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte(
			"data: {\"choices\":[{\"delta\":{\"content\":\"PO\"}}]}\n\n" +
				"data: {\"choices\":[{\"delta\":{\"content\":\"NG\"},\"finish_reason\":\"stop\"}]}\n\n" +
				"data: {\"choices\":[],\"usage\":{\"prompt_tokens\":7,\"completion_tokens\":2,\"total_tokens\":9,\"completion_tokens_details\":{\"reasoning_tokens\":1},\"prompt_tokens_details\":{\"cached_tokens\":3}}}\n\n" +
				"data: [DONE]\n\n"))
	})
	var deltas []string
	res, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:           "test-model",
		Messages:        []backend.ChatMessage{{Role: "user", Content: "hi"}},
		ReasoningEffort: "high",
	}, func(d backend.ChatDelta) {
		if d.Content != "" {
			deltas = append(deltas, d.Content)
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "PONG" {
		t.Fatalf("content = %q", res.Content)
	}
	if strings.Join(deltas, "") != "PONG" {
		t.Fatalf("deltas = %v", deltas)
	}
	if res.Usage.InputTokens != 7 || res.Usage.OutputTokens != 2 || res.Usage.ThinkingTokens != 1 || res.Usage.CacheReadTokens != 3 || res.Usage.TotalTokens != 9 {
		t.Fatalf("usage = %+v", res.Usage)
	}
	if res.FinishReason != "stop" {
		t.Fatalf("finish = %q", res.FinishReason)
	}
}

// TestChatReadsDeepSeekTopLevelCacheTokens guards the DeepSeek-native usage
// shape: prompt_cache_hit_tokens at the top level instead of
// prompt_tokens_details.cached_tokens. Missing it bills every cached input
// token as cold and shows 0% cache on the usage page.
func TestChatReadsDeepSeekTopLevelCacheTokens(t *testing.T) {
	e, _ := newTestEngine(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte(
			"data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\n" +
				"data: {\"choices\":[],\"usage\":{\"prompt_tokens\":100,\"completion_tokens\":5,\"total_tokens\":105,\"prompt_cache_hit_tokens\":96,\"prompt_cache_miss_tokens\":4}}\n\n" +
				"data: [DONE]\n\n"))
	})
	res, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "deepseek/deepseek-v4.1-flash-1214-free",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Usage.CacheReadTokens != 96 {
		t.Fatalf("cache_read_tokens = %d, want 96", res.Usage.CacheReadTokens)
	}
	if res.Usage.InputTokens != 100 || res.Usage.OutputTokens != 5 {
		t.Fatalf("usage = %+v", res.Usage)
	}
}

func TestChatStreamErrorBeforeContentIsFailoverEligible(t *testing.T) {
	e, _ := newTestEngine(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: {\"error\":{\"message\":\"The model provider returned an error during generation. Please retry.\"}}\n\n"))
	})
	_, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "test-model",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, nil)
	if err == nil {
		t.Fatal("expected the in-stream provider error to surface")
	}
	if !strings.Contains(err.Error(), "groq: The model provider returned an error during generation. Please retry.") {
		t.Fatalf("error = %q", err)
	}
	if !backend.IsFailoverError(err) {
		t.Fatalf("in-stream provider abort %q must allow combo fallback", err)
	}
}

func TestChatAccumulatesToolCallDeltas(t *testing.T) {
	e, _ := newTestEngine(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte(
			"data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\",\"function\":{\"name\":\"get_weather\",\"arguments\":\"{\\\"ci\"}}]}}]}\n\n" +
				"data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"ty\\\":\\\"SF\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\n" +
				"data: [DONE]\n\n"))
	})
	res, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "test-model",
		Messages: []backend.ChatMessage{{Role: "user", Content: "weather?"}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.ToolCalls) != 1 {
		t.Fatalf("tool calls = %+v", res.ToolCalls)
	}
	tc := res.ToolCalls[0]
	if tc.ID != "call_1" || tc.Name != "get_weather" || tc.Arguments != `{"city":"SF"}` {
		t.Fatalf("tool call = %+v", tc)
	}
	if res.FinishReason != "tool_calls" {
		t.Fatalf("finish = %q", res.FinishReason)
	}
}

func TestChatFallsBackToPlainJSON(t *testing.T) {
	e, _ := newTestEngine(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"plain"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}`))
	})
	res, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "test-model",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "plain" || res.Usage.TotalTokens != 2 {
		t.Fatalf("result = %+v", res)
	}
}

func TestChatRotatesKeysOnAuthFailure(t *testing.T) {
	var calls int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Header.Get("Authorization") == "Bearer bad" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":{"message":"invalid api key"}}`))
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n"))
	}))
	defer srv.Close()

	e, err := NewEngine("groq", srv.URL, auth.AuthStore{}, []*auth.Auth{
		{Provider: "groq", AccessToken: "bad"},
		{Provider: "groq", AccessToken: "good"},
	})
	if err != nil {
		t.Fatal(err)
	}
	e.HTTP = srv.Client()
	res, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "test-model",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "ok" {
		t.Fatalf("content = %q", res.Content)
	}
	if calls != 2 {
		t.Fatalf("calls = %d, want 2 (bad key then good key)", calls)
	}
}

func TestQuotaReportsStoredAccounts(t *testing.T) {
	acct := &auth.Auth{Provider: "groq", AccessToken: "gsk_test", AccountID: "acc-1"}
	e, err := NewEngine("groq", "https://api.groq.test/openai/v1", auth.AuthStore{}, []*auth.Auth{acct})
	if err != nil {
		t.Fatal(err)
	}
	e.DefaultModel = "m"
	q := e.Quota()
	if q.Provider != "groq" || q.DefaultModel != "m" || len(q.Accounts) != 1 {
		t.Fatalf("quota = %+v", q)
	}
	a := q.Accounts[0]
	if a.Provider != "groq" || a.AccountID != "acc-1" || a.Status != "ready" {
		t.Fatalf("account = %+v", a)
	}

	// A quota rejection on the chat path flips the key to limited until it
	// succeeds again.
	e.Track(acct, &backend.HTTPError{Status: http.StatusTooManyRequests, Message: "rate limited"})
	if got := e.Quota().Accounts[0]; got.Status != "limited" || got.LimitedSince == nil {
		t.Fatalf("after quota error account = %+v, want limited", got)
	}
	e.Track(acct, nil)
	if got := e.Quota().Accounts[0]; got.Status != "ready" || got.LimitedSince != nil {
		t.Fatalf("after success account = %+v, want ready", got)
	}

	// A plain upstream error is not quota and must not mark the key limited.
	e.Track(acct, &backend.HTTPError{Status: http.StatusInternalServerError, Message: "boom"})
	if got := e.Quota().Accounts[0]; got.Status != "ready" {
		t.Fatalf("after server error account = %+v, want ready", got)
	}
}

func TestCloudflareAccountScopedPaths(t *testing.T) {
	var gotModelPath, gotChatPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/ai/models/search"):
			gotModelPath = r.URL.Path
			_, _ = w.Write([]byte(`{"result":[{"name":"@cf/meta/llama-3.1-8b-instruct"}]}`))
		case strings.HasSuffix(r.URL.Path, "/ai/v1/chat/completions"):
			gotChatPath = r.URL.Path
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"cf\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n"))
		default:
			t.Errorf("unexpected path %q", r.URL.Path)
		}
	}))
	defer srv.Close()

	acct := &auth.Auth{Provider: "cloudflare", AccessToken: "tok", AccountID: "acct123"}
	e, err := NewEngine("cloudflare", srv.URL, auth.AuthStore{}, []*auth.Auth{acct})
	if err != nil {
		t.Fatal(err)
	}
	e.HTTP = srv.Client()
	e.ModelsPath = "accounts/%s/ai/models/search"
	e.ChatPath = "accounts/%s/ai/v1/chat/completions"

	if _, err := e.Models(context.Background()); err != nil {
		t.Fatal(err)
	}
	if want := "/accounts/acct123/ai/models/search"; gotModelPath != want {
		t.Fatalf("models path = %q, want %q", gotModelPath, want)
	}
	res, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "@cf/meta/llama-3.1-8b-instruct",
		Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "cf" {
		t.Fatalf("content = %q", res.Content)
	}
	if want := "/accounts/acct123/ai/v1/chat/completions"; gotChatPath != want {
		t.Fatalf("chat path = %q, want %q", gotChatPath, want)
	}
}

func TestWireMessagesPreservesToolTurns(t *testing.T) {
	msgs := wireMessages([]backend.ChatMessage{
		{Role: "system", Content: "sys"},
		{Role: "assistant", Content: "checking", ToolCalls: []backend.ToolCall{{ID: "call_1", Name: "get_weather", Arguments: `{"city":"Jakarta"}`}}},
		{Role: "tool", ToolCallID: "call_1", Name: "get_weather", Content: "28C"},
		{Role: "user", Content: "and now?", Images: []backend.ImagePart{{MIMEType: "image/png", Data: "QUJD"}}},
	})
	if len(msgs) != 4 {
		t.Fatalf("messages = %d", len(msgs))
	}
	if msgs[1]["tool_calls"] == nil {
		t.Fatalf("assistant tool_calls dropped: %#v", msgs[1])
	}
	if msgs[2]["tool_call_id"] != "call_1" {
		t.Fatalf("tool message = %#v", msgs[2])
	}
	parts, ok := msgs[3]["content"].([]map[string]any)
	if !ok || len(parts) != 2 {
		t.Fatalf("image parts = %#v", msgs[3]["content"])
	}
	if parts[1]["type"] != "image_url" {
		t.Fatalf("image part = %#v", parts[1])
	}
}
