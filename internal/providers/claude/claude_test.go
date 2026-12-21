package claude

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
)

func newTestServer(t *testing.T, mux *http.ServeMux) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func newTestEngine(t *testing.T, srv *httptest.Server, store auth.AuthStore, accounts []*auth.Auth) *Engine {
	t.Helper()
	e, err := NewEngine(store, accounts)
	if err != nil {
		t.Fatal(err)
	}
	e.APIBase = srv.URL
	e.OAuthBase = srv.URL
	e.HTTP = srv.Client()
	return e
}

func testAccount() *auth.Auth {
	return &auth.Auth{
		Provider:     "claude",
		AccessToken:  "tok-access",
		RefreshToken: "ref-old",
		Expiry:       time.Now().Add(time.Hour),
		Email:        "op@example.com",
		AccountID:    "acct-1",
	}
}

func writeSSE(w http.ResponseWriter, events ...string) {
	w.Header().Set("Content-Type", "text/event-stream")
	for _, ev := range events {
		fmt.Fprintf(w, "data: %s\n\n", ev)
	}
}

var textStreamEvents = []string{
	`{"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":10,"cache_read_input_tokens":4,"output_tokens":1}}}`,
	`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`,
	`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}`,
	`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}`,
	`{"type":"content_block_stop","index":0}`,
	`{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}`,
	`{"type":"message_stop"}`,
}

func decodeBody(t *testing.T, r *http.Request) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		t.Errorf("request body is not JSON: %v", err)
	}
	return body
}

func TestClaudeMessagesConversion(t *testing.T) {
	msgs := []backend.ChatMessage{
		{Role: "system", Content: "rules"},
		{Role: "developer", Content: "more"},
		{Role: "user", Content: "look", Images: []backend.ImagePart{{MIMEType: "image/png", Data: "aGk="}}},
		{Role: "user"},
		{Role: "assistant", ToolCalls: []backend.ToolCall{{ID: "t1", Name: "f", Arguments: "not json"}}},
		{Role: "tool", ToolCallID: "t1", Content: "r1"},
		{Role: "tool", ToolCallID: "t2", Content: "r2"},
		{Role: "user", Content: "next"},
	}
	system, out := toAnthropicMessages(msgs)
	if system != "rules\n\nmore" {
		t.Fatalf("system = %q", system)
	}
	if len(out) != 3 {
		t.Fatalf("messages = %d, want 3 (empty user turn dropped, tool results merged): %v", len(out), out)
	}
	if got := out[0]["content"].([]map[string]any); len(got) != 2 || got[1]["type"] != "image" {
		t.Fatalf("user turn blocks = %v", got)
	}
	asst := out[1]["content"].([]map[string]any)
	if asst[0]["type"] != "tool_use" {
		t.Fatalf("assistant block = %v", asst[0])
	}
	if raw, _ := json.Marshal(asst[0]["input"]); string(raw) != "{}" {
		t.Fatalf("invalid tool arguments must become {}, got %s", raw)
	}
	results := out[2]["content"].([]map[string]any)
	if len(results) != 3 || results[0]["type"] != "tool_result" || results[2]["type"] != "text" {
		t.Fatalf("merged user turn = %v", results)
	}

	req := buildMessagesRequest("claude-sonnet-5-5", &backend.ChatRequest{Temperature: ptrFloat(1.7)})
	if req["temperature"] != 1.0 {
		t.Fatalf("temperature = %v, want clamped to 1", req["temperature"])
	}
	if req["max_tokens"] != defaultMaxTokens {
		t.Fatalf("max_tokens = %v, want default %d", req["max_tokens"], defaultMaxTokens)
	}
	if got := toAnthropicToolChoice("required"); got["type"] != "any" {
		t.Fatalf("required -> %v", got)
	}
	if got := toAnthropicToolChoice(map[string]any{"type": "function", "function": map[string]any{"name": "f"}}); got["type"] != "tool" || got["name"] != "f" {
		t.Fatalf("named tool -> %v", got)
	}
}

func ptrFloat(v float64) *float64 { return &v }

func TestClaudeChatStreamsTextAndUsage(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/messages", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Query().Get("beta") != "true" {
			t.Errorf("route = %s %s", r.Method, r.URL)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer tok-access" {
			t.Errorf("Authorization = %q", got)
		}
		if !strings.Contains(r.Header.Get("Anthropic-Beta"), "oauth-2025-04-20") {
			t.Errorf("Anthropic-Beta = %q", r.Header.Get("Anthropic-Beta"))
		}
		if r.Header.Get("X-App") != "cli" || !strings.HasPrefix(r.Header.Get("User-Agent"), "claude-cli/") {
			t.Errorf("client identity headers = %q / %q", r.Header.Get("X-App"), r.Header.Get("User-Agent"))
		}
		body := decodeBody(t, r)
		if body["stream"] != true || body["model"] != "claude-sonnet-5-5" || body["system"] != "be brief" {
			t.Errorf("body = %v", body)
		}
		writeSSE(w, textStreamEvents...)
	})
	srv := newTestServer(t, mux)
	e := newTestEngine(t, srv, auth.AuthStore{}, []*auth.Auth{testAccount()})

	var deltas []string
	res, err := e.Chat(t.Context(), &backend.ChatRequest{
		Model: "claude-sonnet-5-5",
		Messages: []backend.ChatMessage{
			{Role: "system", Content: "be brief"},
			{Role: "user", Content: "hi"},
		},
	}, func(d backend.ChatDelta) {
		deltas = append(deltas, d.Content)
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "Hello" || strings.Join(deltas, "|") != "Hel|lo" {
		t.Fatalf("content = %q deltas = %v", res.Content, deltas)
	}
	if res.Usage.InputTokens != 14 || res.Usage.CacheReadTokens != 4 || res.Usage.OutputTokens != 7 || res.Usage.TotalTokens != 21 {
		t.Fatalf("usage = %+v", res.Usage)
	}
	if res.FinishReason != "stop" || res.Account != "op@example.com" {
		t.Fatalf("finish/account = %q / %q", res.FinishReason, res.Account)
	}
}

func TestClaudeChatToolUseRoundTrip(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/messages", func(w http.ResponseWriter, r *http.Request) {
		body := decodeBody(t, r)
		if choice, _ := body["tool_choice"].(map[string]any); choice["type"] != "tool" || choice["name"] != "get_weather" {
			t.Errorf("tool_choice = %v", body["tool_choice"])
		}
		msgs, _ := body["messages"].([]any)
		if len(msgs) != 3 {
			t.Errorf("messages = %d, want 3", len(msgs))
			return
		}
		last, _ := msgs[2].(map[string]any)["content"].([]any)
		if len(last) != 2 || last[0].(map[string]any)["type"] != "tool_result" {
			t.Errorf("tool result turn = %v", last)
		}
		writeSSE(w,
			`{"type":"message_start","message":{"usage":{"input_tokens":20}}}`,
			`{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_2","name":"get_weather"}}`,
			`{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"city\":"}}`,
			`{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\"Bandung\"}"}}`,
			`{"type":"content_block_stop","index":0}`,
			`{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":12}}`,
			`{"type":"message_stop"}`,
		)
	})
	srv := newTestServer(t, mux)
	e := newTestEngine(t, srv, auth.AuthStore{}, []*auth.Auth{testAccount()})

	var streamed []backend.ToolCall
	res, err := e.Chat(t.Context(), &backend.ChatRequest{
		Model: "claude-sonnet-5-5",
		Messages: []backend.ChatMessage{
			{Role: "user", Content: "weather?"},
			{Role: "assistant", ToolCalls: []backend.ToolCall{{ID: "toolu_1", Name: "get_weather", Arguments: `{"city":"Jakarta"}`}}},
			{Role: "tool", ToolCallID: "toolu_1", Content: `{"temp":31}`},
			{Role: "user", Content: "summarize"},
		},
		Tools:      []backend.ToolDefinition{{Name: "get_weather", Description: "weather", Parameters: map[string]any{"type": "object"}}},
		ToolChoice: map[string]any{"type": "function", "function": map[string]any{"name": "get_weather"}},
	}, func(d backend.ChatDelta) {
		streamed = append(streamed, d.ToolCalls...)
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.FinishReason != "tool_calls" || len(res.ToolCalls) != 1 {
		t.Fatalf("result = %+v", res)
	}
	call := res.ToolCalls[0]
	if call.ID != "toolu_2" || call.Name != "get_weather" || call.Arguments != `{"city":"Bandung"}` {
		t.Fatalf("tool call = %+v", call)
	}
	if len(streamed) != 1 || streamed[0].ID != call.ID {
		t.Fatalf("streamed tool call = %+v, want the same ID as the result", streamed)
	}
}

func TestClaudeRefreshesOn401AndPersistsRotation(t *testing.T) {
	var messageCalls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/oauth/token", func(w http.ResponseWriter, r *http.Request) {
		body := decodeBody(t, r)
		if body["grant_type"] != "refresh_token" || body["refresh_token"] != "ref-old" {
			t.Errorf("refresh body = %v", body)
		}
		fmt.Fprint(w, `{"access_token":"tok-new","refresh_token":"ref-new","expires_in":3600}`)
	})
	mux.HandleFunc("/v1/messages", func(w http.ResponseWriter, r *http.Request) {
		if messageCalls.Add(1) == 1 {
			w.WriteHeader(http.StatusUnauthorized)
			fmt.Fprint(w, `{"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired"}}`)
			return
		}
		if got := r.Header.Get("Authorization"); got != "Bearer tok-new" {
			t.Errorf("retry Authorization = %q, want refreshed token", got)
		}
		writeSSE(w, textStreamEvents...)
	})
	srv := newTestServer(t, mux)
	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	acct := testAccount()
	e := newTestEngine(t, srv, store, []*auth.Auth{acct})

	res, err := e.Chat(t.Context(), &backend.ChatRequest{Model: "claude-sonnet-5-5", Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "Hello" || messageCalls.Load() != 2 {
		t.Fatalf("content = %q, message calls = %d", res.Content, messageCalls.Load())
	}
	if acct.AccessToken != "tok-new" {
		t.Fatalf("access token not refreshed in memory")
	}
	saved, err := os.ReadFile(store.Path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(saved), "ref-new") || strings.Contains(string(saved), "ref-old") {
		t.Fatalf("rotated refresh token was not persisted: %s", saved)
	}
}

func TestClaudeTruncatedStreamIsAnError(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/messages", func(w http.ResponseWriter, r *http.Request) {
		writeSSE(w, textStreamEvents[:3]...)
	})
	srv := newTestServer(t, mux)
	e := newTestEngine(t, srv, auth.AuthStore{}, []*auth.Auth{testAccount()})
	if _, err := e.Chat(t.Context(), &backend.ChatRequest{Model: "claude-sonnet-5-5", Messages: []backend.ChatMessage{{Role: "user", Content: "hi"}}}, nil); err == nil {
		t.Fatal("stream without message_stop returned success")
	}
}

func TestClaudeModelsCatalog(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/models", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("limit") != "1000" {
			t.Errorf("models query = %q", r.URL.RawQuery)
		}
		fmt.Fprint(w, `{"data":[`+
			`{"id":"claude-opus-5-5","display_name":"Claude Opus 5.5","type":"model"},`+
			`{"id":"claude-sonnet-5-5","display_name":"Claude Sonnet 5.5","type":"model"}],"has_more":false}`)
	})
	srv := newTestServer(t, mux)
	e := newTestEngine(t, srv, auth.AuthStore{}, []*auth.Auth{testAccount()})

	models, err := e.Models(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 2 || models[0].Name != "Claude Opus 5.5" {
		t.Fatalf("models = %+v", models)
	}
	if !e.HasModel(t.Context(), "claude-sonnet-5-5") || e.HasModel(t.Context(), "gpt-x") {
		t.Fatal("HasModel does not match the catalog")
	}
	if got := e.Default(); got != "claude-sonnet-5-5" {
		t.Fatalf("Default() = %q, want the preferred listed model", got)
	}
}

func TestClaudeSignInPasteFlow(t *testing.T) {
	var (
		mu       sync.Mutex
		exchange map[string]any
	)
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/oauth/token", func(w http.ResponseWriter, r *http.Request) {
		body := decodeBody(t, r)
		mu.Lock()
		exchange = body
		mu.Unlock()
		fmt.Fprint(w, `{"access_token":"tok-signin","refresh_token":"ref-signin","expires_in":3600}`)
	})
	mux.HandleFunc("/api/oauth/profile", func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Authorization"); got != "Bearer tok-signin" {
			t.Errorf("profile Authorization = %q", got)
		}
		fmt.Fprint(w, `{"account":{"uuid":"acct-9","email":"new@example.com","has_claude_max":true},`+
			`"organization":{"uuid":"org-1","rate_limit_tier":"default_claude_max_5x"}}`)
	})
	srv := newTestServer(t, mux)
	store := auth.AuthStore{Path: filepath.Join(t.TempDir(), "auth.jsonc")}
	e := NewSignInEngine(store)
	e.APIBase = srv.URL
	e.OAuthBase = srv.URL
	e.HTTP = srv.Client()

	state, authURL, err := e.StartSignIn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(authURL)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if q.Get("state") != state || q.Get("client_id") != claudeClientID || q.Get("code_challenge_method") != "S256" {
		t.Fatalf("authorize URL = %s", authURL)
	}

	if acct, done, err := e.PollSignIn(t.Context(), state); acct != nil || done || err != nil {
		t.Fatalf("poll before submit = %v %v %v, want pending", acct, done, err)
	}
	if err := e.SubmitSignInCode(state, "code-123"); err == nil {
		t.Fatal("code without #state accepted")
	}
	if err := e.SubmitSignInCode(state, "code-123#wrong-state"); err == nil {
		t.Fatal("mismatched state accepted")
	}
	if err := e.SubmitSignInCode(state, "code-123#"+state); err != nil {
		t.Fatal(err)
	}
	if err := e.SubmitSignInCode(state, "code-456#"+state); err == nil {
		t.Fatal("second code accepted for one attempt")
	}

	acct, done, err := e.PollSignIn(t.Context(), state)
	if err != nil || !done || acct == nil {
		t.Fatalf("poll after submit = %v %v %v", acct, done, err)
	}
	if acct.Email != "new@example.com" || acct.AccountID != "acct-9" || acct.Tier != "max" ||
		acct.AccessToken != "tok-signin" || acct.RefreshToken != "ref-signin" {
		t.Fatalf("account = %+v", acct)
	}

	// The exchange must carry the PKCE verifier matching the challenge sent
	// in the authorize URL, and the code the operator pasted.
	mu.Lock()
	verifier, _ := exchange["code_verifier"].(string)
	gotCode, _ := exchange["code"].(string)
	mu.Unlock()
	sum := sha256.Sum256([]byte(verifier))
	if base64.RawURLEncoding.EncodeToString(sum[:]) != q.Get("code_challenge") || gotCode != "code-123" {
		t.Fatalf("exchange body = %v", exchange)
	}

	// The attempt is single-use: a second poll finds nothing.
	if _, _, err := e.PollSignIn(t.Context(), state); err == nil {
		t.Fatal("consumed attempt still polls")
	}

	label, err := e.StoreSignInAccount(acct)
	if err != nil || label != "new@example.com" {
		t.Fatalf("store = %q %v", label, err)
	}
	if _, err := e.StoreSignInAccount(&auth.Auth{Provider: "codex"}); err == nil {
		t.Fatal("account for another provider was stored")
	}
}

func TestClaudeQuotaParsesUsageWindows(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/oauth/usage", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"five_hour":{"utilization":42.5,"resets_at":"2026-12-20T10:00:00Z"},`+
			`"seven_day":{"utilization":10,"resets_at":null}}`)
	})
	srv := newTestServer(t, mux)
	e := newTestEngine(t, srv, auth.AuthStore{}, []*auth.Auth{testAccount()})

	quota := e.Quota()
	if quota.Provider != "claude" || len(quota.Accounts) != 1 {
		t.Fatalf("quota = %+v", quota)
	}
	windows := quota.Accounts[0].Windows
	if len(windows) != 2 || windows[0].Name != "5h" || windows[1].Name != "weekly" {
		t.Fatalf("windows = %+v", windows)
	}
	if windows[0].UsedPercent == nil || *windows[0].UsedPercent != 42.5 || windows[0].ResetsAt == nil {
		t.Fatalf("5h window = %+v", windows[0])
	}
}

func TestClaudeNewEngineRequiresAccounts(t *testing.T) {
	if _, err := NewEngine(auth.AuthStore{}, nil); err == nil {
		t.Fatal("engine built with no accounts")
	}
}
