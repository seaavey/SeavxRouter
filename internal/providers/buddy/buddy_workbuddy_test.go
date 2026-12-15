package buddy

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
)

// wbProfile mirrors the WorkBuddy wrapper profile so these tests
// exercise the engine exactly as WorkBuddy configures it. The wrapper
// package's own tests guard the real profile values.
var wbProfile = Profile{
	ProviderID:   "workbuddy",
	DisplayName:  "WorkBuddy",
	BaseURL:      "https://www.workbuddy.ai",
	UserAgent:    "WorkBuddy/5.5.4 WorkBuddy AI/5.5.4 CLI/2.137.1",
	DefaultModel: "auto",
	Fallback: []string{
		"auto", "deepseek-v4.1-flash", "deepseek-v4.1-flash-sg",
		"hy4flash-free",
	},
	AgentName:           "cli",
	IDEVersion:          "2.137.1",
	DiscoveryTimeout:    5 * time.Second,
	FilterNonChat:       true,
	StrictHistory:       true,
	RotateOnEntitlement: true,
}

func wbEngine(t *testing.T, srv *httptest.Server, tokens ...string) *Engine {
	t.Helper()
	auths := make([]*auth.Auth, 0, len(tokens))
	for _, tok := range tokens {
		auths = append(auths, &auth.Auth{Provider: "workbuddy", AccessToken: tok, Email: tok + "@example.com"})
	}
	e, err := NewEngine(wbProfile, auth.AuthStore{}, auths)
	if err != nil {
		t.Fatal(err)
	}
	e.HTTP = &http.Client{}
	e.BaseURL = srv.URL
	return e
}

func wbChat(t *testing.T, e *Engine, msgs []backend.ChatMessage) (*backend.ChatResult, error) {
	t.Helper()
	return e.Chat(context.Background(), &backend.ChatRequest{
		Model:    "deepseek-v4.1-flash",
		Messages: msgs,
	}, nil)
}

var wbUserTurn = []backend.ChatMessage{{Role: "user", Content: "hi"}}

// Discovery: disabled and explicitly non-chat entries drop, exact IDs
// (including -sg) and upstream order survive, duplicates collapse.
func TestWorkBuddyDiscoveryFiltering(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v3/config" {
			http.NotFound(w, r)
			return
		}
		fmt.Fprint(w, `{"code":0,"data":{"agents":[{"name":"cli","models":[`+
			`"auto","deepseek-v4.1-flash","deepseek-v4.1-flash-sg","deepseek-v4.1-flash",`+
			`"gone","img-1","aud-1","emb-1","nochat-1","hy3"]}],`+
			`"models":[`+
			`{"id":"auto","name":"Auto"},`+
			`{"id":"deepseek-v4.1-flash","name":"DeepSeek V4.1 Flash"},`+
			`{"id":"deepseek-v4.1-flash-sg","name":"DeepSeek V4.1 Flash SG"},`+
			`{"id":"gone","name":"Gone","disabled":true},`+
			`{"id":"img-1","name":"Image","type":"image"},`+
			`{"id":"aud-1","name":"Audio","category":"audio"},`+
			`{"id":"emb-1","name":"Embed","kind":"embedding"},`+
			`{"id":"nochat-1","name":"NoChat","supports_chat":false},`+
			`{"id":"hy3","name":"Hy3"}]}}`)
	}))
	defer srv.Close()

	e := wbEngine(t, srv, "tok")
	models, err := e.Models(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := make([]string, 0, len(models))
	for _, m := range models {
		got = append(got, m.ID)
	}
	want := []string{"auto", "deepseek-v4.1-flash", "deepseek-v4.1-flash-sg", "hy3"}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("models = %v, want %v", got, want)
	}
	if !e.HasModel(context.Background(), "deepseek-v4.1-flash-sg") {
		t.Fatal("-sg model not recognized")
	}
	if e.HasModel(context.Background(), "img-1") {
		t.Fatal("non-chat model must not resolve")
	}
}

// The discovery budget is total across accounts: three hanging
// accounts share one budget, the fallback catalog serves, and the
// call returns near the budget — not three budgets later.
func TestWorkBuddyDiscoveryTotalTimeout(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		<-r.Context().Done() // hang until the client gives up
	}))
	defer srv.Close()

	e := wbEngine(t, srv, "tok-1", "tok-2", "tok-3")
	e.Profile.DiscoveryTimeout = 300 * time.Millisecond

	start := time.Now()
	models, err := e.Models(context.Background())
	elapsed := time.Since(start)
	if err != nil {
		t.Fatal(err)
	}
	if elapsed < 250*time.Millisecond || elapsed > 2*time.Second {
		t.Fatalf("discovery took %v, want roughly the 300ms total budget", elapsed)
	}
	if calls.Load() != 1 {
		t.Fatalf("upstream attempts = %d, want 1 (budget spent on first hanging account)", calls.Load())
	}
	if len(models) != len(wbProfile.Fallback) || models[0].ID != "auto" {
		t.Fatalf("fallback models = %+v", models)
	}
}

// A stale catalog keeps serving while a refresh fails in the
// background (stale-while-revalidate), instead of dropping to the
// fallback list.
func TestWorkBuddyDiscoveryStaleWhileRevalidate(t *testing.T) {
	var fail atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if fail.Load() {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		fmt.Fprint(w, `{"code":0,"data":{"agents":[{"name":"cli","models":["hy3"]}],`+
			`"models":[{"id":"hy3","name":"Hy3"}]}}`)
	}))
	defer srv.Close()

	e := wbEngine(t, srv, "tok")
	// Short TTL so the second call triggers a background refresh.
	e.catalog = backend.NewCatalog("workbuddy", time.Millisecond, e.fetchModels)
	models, err := e.Models(context.Background())
	if err != nil || len(models) != 1 || models[0].ID != "hy3" {
		t.Fatalf("first models = %+v err=%v", models, err)
	}
	fail.Store(true)
	time.Sleep(5 * time.Millisecond)
	models, err = e.Models(context.Background())
	if err != nil || len(models) != 1 || models[0].ID != "hy3" {
		t.Fatalf("stale models = %+v err=%v, want cached hy3", models, err)
	}
}

// One fallback warning per refresh window, not per request.
func TestWorkBuddyDiscoveryWarnThrottle(t *testing.T) {
	e := &Engine{Profile: wbProfile}
	now := time.Now()
	if !e.shouldWarnDiscovery(now) {
		t.Fatal("first warning suppressed")
	}
	if e.shouldWarnDiscovery(now.Add(time.Minute)) {
		t.Fatal("second warning inside the window not suppressed")
	}
	if !e.shouldWarnDiscovery(now.Add(discoveryWarnInterval + time.Second)) {
		t.Fatal("warning after the window suppressed")
	}
}

// Strict-history transform fixtures: multi-turn text passes through,
// a replayed tool round trip keeps strict sequencing, reasoning the
// client supplied is passed back, orphaned results fold instead of
// dropping, unanswered calls get an explicit placeholder, and no
// content is truncated.
func TestWorkBuddyStrictHistoryTransform(t *testing.T) {
	e := &Engine{Profile: wbProfile}
	long := strings.Repeat("history ", 500)
	msgs := []backend.ChatMessage{
		{Role: "user", Content: "weather? " + long},
		{Role: "assistant", Content: "checking", Reasoning: "need the tool",
			ToolCalls: []backend.ToolCall{{ID: "call_1", Type: "function", Name: "get_weather", Arguments: `{"city":"SF"}`}}},
		{Role: "tool", ToolCallID: "call_1", Name: "get_weather", Content: "sunny"},
		{Role: "assistant", Content: "It is sunny.", Reasoning: "tool said sunny"},
		{Role: "tool", ToolCallID: "call_ghost", Name: "get_weather", Content: "orphan result"},
		{Role: "assistant", ToolCalls: []backend.ToolCall{{ID: "call_2", Type: "function", Name: "get_time", Arguments: "{}"}}},
		{Role: "user", Content: "and tomorrow?"},
	}
	wire := e.messages(msgs)

	// system + 7 turns + 1 placeholder for the unanswered call_2.
	if len(wire) != 9 {
		t.Fatalf("wire len = %d, want 9: %+v", len(wire), wire)
	}
	if wire[0]["role"] != "system" {
		t.Fatalf("wire[0] = %v, want synthesized system", wire[0])
	}
	if got := wire[1]["content"]; got != "weather? "+long {
		t.Fatal("long history was truncated or altered")
	}
	if wire[2]["reasoning_content"] != "need the tool" {
		t.Fatalf("assistant reasoning not passed back: %v", wire[2])
	}
	if wire[3]["role"] != "tool" || wire[3]["tool_call_id"] != "call_1" {
		t.Fatalf("tool result sequencing broken: %v", wire[3])
	}
	if wire[4]["reasoning_content"] != "tool said sunny" {
		t.Fatalf("second assistant reasoning not passed back: %v", wire[4])
	}
	// Orphan folded into a user turn with its content intact.
	if wire[5]["role"] != "user" || !strings.Contains(wire[5]["content"].(string), "orphan result") {
		t.Fatalf("orphan not folded: %v", wire[5])
	}
	// Unanswered call_2 answered by an explicit placeholder before
	// the next user turn.
	if wire[6]["role"] != "assistant" || wire[7]["role"] != "tool" ||
		wire[7]["tool_call_id"] != "call_2" ||
		!strings.Contains(wire[7]["content"].(string), "interrupted") {
		t.Fatalf("unanswered call not placeholder-answered: %v / %v", wire[6], wire[7])
	}
	if wire[8]["role"] != "user" || wire[8]["content"] != "and tomorrow?" {
		t.Fatalf("final user turn = %v", wire[8])
	}
}

// The transform is inert for CodeBuddy: orphaned results and missing
// reasoning pass through exactly as before.
func TestStrictHistoryInertForCodeBuddy(t *testing.T) {
	e := &Engine{Profile: testProfile}
	msgs := []backend.ChatMessage{
		{Role: "user", Content: "hi"},
		{Role: "tool", ToolCallID: "call_ghost", Content: "orphan"},
		{Role: "assistant", Content: "hello", Reasoning: "secret thoughts"},
	}
	wire := e.messages(msgs)
	if len(wire) != 4 { // system + 3
		t.Fatalf("wire len = %d, want 4: %+v", len(wire), wire)
	}
	if wire[2]["role"] != "tool" || wire[2]["content"] != "orphan" {
		t.Fatalf("orphan changed for codebuddy: %v", wire[2])
	}
	if _, ok := wire[3]["reasoning_content"]; ok {
		t.Fatalf("reasoning leaked into codebuddy wire: %v", wire[3])
	}
}

// Each strict-history business code maps terminal: provider-prefixed
// message keeping the upstream code, client-error classification, no
// rotation to the second account, no quota marking.
func TestWorkBuddyStrictHistoryCodesTerminal(t *testing.T) {
	for _, code := range []string{"11148", "11155", "11128", "11101"} {
		t.Run(code, func(t *testing.T) {
			var calls atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				w.WriteHeader(http.StatusBadRequest)
				fmt.Fprintf(w, `{"code":%s,"msg":"history rejected"}`, code)
			}))
			defer srv.Close()

			e := wbEngine(t, srv, "tok-1", "tok-2")
			_, err := wbChat(t, e, wbUserTurn)
			if err == nil {
				t.Fatal("strict code did not error")
			}
			if !strings.HasPrefix(err.Error(), "workbuddy:") ||
				!strings.Contains(err.Error(), code) {
				t.Fatalf("error = %q, want provider-prefixed with code %s", err, code)
			}
			if backend.IsQuotaError(err) || backend.IsAuthError(err) ||
				backend.IsRetryableError(err) || backend.IsFailoverError(err) {
				t.Fatalf("strict error misclassified: %v class=%s", err, backend.ClassifyError(err))
			}
			if backend.ClassifyError(err) != backend.ErrorClassClient {
				t.Fatalf("class = %s, want client_error", backend.ClassifyError(err))
			}
			if calls.Load() != 1 {
				t.Fatalf("upstream calls = %d, want 1 (no rotation)", calls.Load())
			}
			for _, acct := range e.Quota().Accounts {
				if acct.Status != "ready" {
					t.Fatalf("account marked %q after strict error: %+v", acct.Status, acct)
				}
			}
		})
	}
}

// Strict codes also map terminal when they arrive inside an SSE error
// frame or a bare JSON envelope on a 200.
func TestWorkBuddyStrictCodeStreamShapes(t *testing.T) {
	shapes := []struct {
		name string
		body string
	}{
		{"sse error object", "data: {\"error\":{\"message\":\"sequence broken\",\"code\":11148}}\n\n"},
		{"sse business envelope", "data: {\"code\":11155,\"msg\":\"reasoning required\"}\n\n"},
		{"bare json envelope", "{\"code\":\"11128\",\"msg\":\"illegal invocation\"}\n"},
	}
	for _, shape := range shapes {
		t.Run(shape.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "text/event-stream")
				fmt.Fprint(w, shape.body)
			}))
			defer srv.Close()
			e := wbEngine(t, srv, "tok-1", "tok-2")
			_, err := wbChat(t, e, wbUserTurn)
			if err == nil || !strings.Contains(err.Error(), "workbuddy:") {
				t.Fatalf("err = %v, want terminal workbuddy error", err)
			}
			if backend.ClassifyError(err) != backend.ErrorClassClient {
				t.Fatalf("class = %s, want client_error", backend.ClassifyError(err))
			}
		})
	}
}

// Rotation: quota, auth, and entitlement failures rotate before any
// output; malformed requests do not; nothing rotates after the first
// delta; exhausting every account returns the quota-classified error.
func TestWorkBuddyRotation(t *testing.T) {
	ok := func(w http.ResponseWriter) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\n")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}
	tests := []struct {
		name      string
		first     func(w http.ResponseWriter)
		wantCalls int
		wantErr   bool
		wantQuota bool
	}{
		{
			name: "quota rotates",
			first: func(w http.ResponseWriter) {
				w.WriteHeader(http.StatusTooManyRequests)
				fmt.Fprint(w, `{"error":{"message":"rate limit reached"}}`)
			},
			wantCalls: 2,
		},
		{
			name: "auth rotates",
			first: func(w http.ResponseWriter) {
				w.WriteHeader(http.StatusUnauthorized)
				fmt.Fprint(w, `{"code":401,"msg":"invalid token"}`)
			},
			wantCalls: 2,
		},
		{
			name: "entitlement rotates",
			first: func(w http.ResponseWriter) {
				w.WriteHeader(http.StatusForbidden)
				fmt.Fprint(w, `{"error":{"message":"model not available on your plan"}}`)
			},
			wantCalls: 2,
		},
		{
			name: "malformed does not rotate",
			first: func(w http.ResponseWriter) {
				w.WriteHeader(http.StatusBadRequest)
				fmt.Fprint(w, `{"error":{"message":"messages is required"}}`)
			},
			wantCalls: 1,
			wantErr:   true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var calls atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if calls.Add(1) == 1 {
					tt.first(w)
					return
				}
				ok(w)
			}))
			defer srv.Close()
			e := wbEngine(t, srv, "tok-1", "tok-2")
			res, err := wbChat(t, e, wbUserTurn)
			if tt.wantErr && err == nil {
				t.Fatal("expected error")
			}
			if !tt.wantErr && (err != nil || res.Content != "ok") {
				t.Fatalf("res = %+v err=%v", res, err)
			}
			if calls.Load() != int32(tt.wantCalls) {
				t.Fatalf("upstream calls = %d, want %d", calls.Load(), tt.wantCalls)
			}
		})
	}

	t.Run("no rotation after first delta", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n")
			fmt.Fprint(w, "data: {\"error\":{\"message\":\"rate limit reached\"}}\n\n")
		}))
		defer srv.Close()
		e := wbEngine(t, srv, "tok-1", "tok-2")
		var deltas []backend.ChatDelta
		_, err := e.Chat(context.Background(), &backend.ChatRequest{
			Model: "deepseek-v4.1-flash", Messages: wbUserTurn,
		}, func(d backend.ChatDelta) { deltas = append(deltas, d) })
		if err == nil {
			t.Fatal("expected mid-stream error")
		}
		if calls.Load() != 1 {
			t.Fatalf("upstream calls = %d, want 1 (no rotation after delta)", calls.Load())
		}
		if len(deltas) != 1 || deltas[0].Content != "partial" {
			t.Fatalf("deltas = %+v", deltas)
		}
	})

	t.Run("all accounts exhausted returns quota error", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			w.WriteHeader(http.StatusTooManyRequests)
			fmt.Fprint(w, `{"error":{"message":"quota exceeded"}}`)
		}))
		defer srv.Close()
		e := wbEngine(t, srv, "tok-1", "tok-2")
		_, err := wbChat(t, e, wbUserTurn)
		if err == nil || !backend.IsQuotaError(err) {
			t.Fatalf("err = %v, want quota-classified", err)
		}
		if calls.Load() != 2 {
			t.Fatalf("upstream calls = %d, want 2 (each account once)", calls.Load())
		}
	})
}

// Reasoning deltas surface as thinking deltas for the strict profile.
func TestWorkBuddyReasoningDelta(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"thinking\"}}]}\n\n")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"answer\"},\"finish_reason\":\"stop\"}]}\n\n")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer srv.Close()
	e := wbEngine(t, srv, "tok")
	var deltas []backend.ChatDelta
	res, err := e.Chat(context.Background(), &backend.ChatRequest{
		Model: "deepseek-v4.1-flash", Messages: wbUserTurn,
	}, func(d backend.ChatDelta) { deltas = append(deltas, d) })
	if err != nil {
		t.Fatal(err)
	}
	if res.Content != "answer" {
		t.Fatalf("content = %q", res.Content)
	}
	if len(deltas) != 2 || deltas[0].Thinking != "thinking" || deltas[1].Content != "answer" {
		t.Fatalf("deltas = %+v", deltas)
	}
}
