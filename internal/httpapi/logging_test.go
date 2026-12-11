package httpapi

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"seavxrouter/internal/backend"
	"seavxrouter/internal/completions"
)

func newLoggingServer(t *testing.T, stub *chatStub) (*Server, string) {
	t.Helper()
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	t.Cleanup(func() { store.Close() })
	return NewServer(stub, "", store), "/v1/chat/completions"
}

func TestRequestLogging(t *testing.T) {
	stub := &chatStub{result: &backend.ChatResult{
		Content:      "hi there",
		FinishReason: "stop",
		Account:      "alice@example.com",
		Usage:        backend.Usage{InputTokens: 3, OutputTokens: 2, ThinkingTokens: 1, CacheReadTokens: 4, TotalTokens: 5},
	}}
	s, path := newLoggingServer(t, stub)
	h := s.Handler()

	body := `{"model":"m","messages":[{"role":"user","content":"hello"}]}`
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(body)))
	if w.Code != 200 {
		t.Fatalf("chat code %d body %s", w.Code, w.Body.String())
	}

	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging", nil))
	if w.Code != 200 {
		t.Fatalf("logging code %d body %s", w.Code, w.Body.String())
	}
	var list struct {
		Object string           `json:"object"`
		Data   []map[string]any `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if list.Object != "logging" || len(list.Data) != 1 {
		t.Fatalf("list = %s", w.Body.String())
	}
	raw := list.Data[0]
	if _, ok := raw["request"]; ok {
		t.Fatalf("list must omit request body by default: %v", raw)
	}
	if raw["id"] == "" || raw["endpoint"] != "chat" || raw["provider"] != "antigravity" || raw["model"] != "m" || raw["status"] != float64(200) {
		t.Fatalf("entry = %v", raw)
	}
	if raw["account"] != "alice@example.com" {
		t.Fatalf("account = %v", raw["account"])
	}
	if raw["request_bytes"].(float64) != 0 || raw["response_bytes"].(float64) == 0 {
		t.Fatalf("body sizes = %v / %v", raw["request_bytes"], raw["response_bytes"])
	}
	usage := raw["usage"].(map[string]any)
	if usage["prompt_tokens"] != float64(3) || usage["completion_tokens"] != float64(2) ||
		usage["thinking_tokens"] != float64(1) || usage["cached_tokens"] != float64(4) ||
		usage["total_tokens"] != float64(5) {
		t.Fatalf("usage = %v", usage)
	}
	id := raw["id"].(string)

	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging?include=all&limit=1", nil))
	if w.Code != 200 {
		t.Fatalf("include=all code %d body %s", w.Code, w.Body.String())
	}
	var fullList struct {
		Data []struct {
			Request       json.RawMessage `json:"request"`
			RequestBytes  int64           `json:"request_bytes"`
			ResponseBytes int64           `json:"response_bytes"`
			Response      struct {
				Content string `json:"content"`
			} `json:"response"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &fullList); err != nil {
		t.Fatal(err)
	}
	if len(fullList.Data) != 1 || string(fullList.Data[0].Request) != `""` ||
		fullList.Data[0].Response.Content != "hi there" {
		t.Fatalf("include=all request body must be omitted: %s", w.Body.String())
	}
	// QueryLogs must derive the byte counts from the retained bodies, like
	// QueryLog does; the request body is never stored, the response is.
	if fullList.Data[0].RequestBytes != 0 || fullList.Data[0].ResponseBytes == 0 {
		t.Fatalf("include=all bytes = %d/%d", fullList.Data[0].RequestBytes, fullList.Data[0].ResponseBytes)
	}

	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/"+id, nil))
	if w.Code != 200 {
		t.Fatalf("detail code %d body %s", w.Code, w.Body.String())
	}
	var detail struct {
		ID       string          `json:"id"`
		Endpoint string          `json:"endpoint"`
		Request  json.RawMessage `json:"request"`
		Response struct {
			Content      string `json:"content"`
			FinishReason string `json:"finish_reason"`
		} `json:"response"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &detail); err != nil {
		t.Fatal(err)
	}
	if detail.ID != id || detail.Endpoint != "chat" {
		t.Fatalf("detail = %s", w.Body.String())
	}
	if string(detail.Request) != `""` {
		t.Fatalf("detail request body must be omitted: %s", w.Body.String())
	}
	if detail.Response.Content != "hi there" || detail.Response.FinishReason != "stop" {
		t.Fatalf("detail response = %+v", detail.Response)
	}

	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/nope", nil))
	if w.Code != 404 {
		t.Fatalf("unknown id code %d body %s", w.Code, w.Body.String())
	}

	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging?include=bogus", nil))
	if w.Code != 400 {
		t.Fatalf("bad include code %d body %s", w.Code, w.Body.String())
	}
}

func TestRequestLoggingStream(t *testing.T) {
	stub := &chatStub{result: &backend.ChatResult{
		Content:      "hi there",
		FinishReason: "stop",
		Account:      "bob@example.com",
		Usage:        backend.Usage{InputTokens: 3, OutputTokens: 2, TotalTokens: 5},
	}}
	s, path := newLoggingServer(t, stub)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", ts.URL+"/v1/logging/stream", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("stream code %d", resp.StatusCode)
	}
	sc := bufio.NewScanner(resp.Body)
	readSSEEvent(t, sc, "ready")

	body := `{"model":"m","messages":[{"role":"user","content":"hello"}]}`
	cr, err := http.Post(ts.URL+path, "application/json", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	io.Copy(io.Discard, cr.Body)
	cr.Body.Close()
	if cr.StatusCode != 200 {
		t.Fatalf("chat code %d", cr.StatusCode)
	}

	data := readSSEEvent(t, sc, "log")
	var e struct {
		Endpoint     string `json:"endpoint"`
		Model        string `json:"model"`
		Account      string `json:"account"`
		Status       int    `json:"status"`
		RequestBytes int    `json:"request_bytes"`
		Usage        struct {
			PromptTokens int `json:"prompt_tokens"`
			TotalTokens  int `json:"total_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal([]byte(data), &e); err != nil {
		t.Fatal(err)
	}
	if e.Endpoint != "chat" || e.Model != "m" || e.Status != 200 || e.RequestBytes != 0 {
		t.Fatalf("streamed log = %s", data)
	}
	if e.Account != "bob@example.com" {
		t.Fatalf("streamed account = %s", data)
	}
	if e.Usage.PromptTokens != 3 || e.Usage.TotalTokens != 5 {
		t.Fatalf("streamed usage = %s", data)
	}
}

// readSSEEvent scans until the data line of the next named event.
func readSSEEvent(t *testing.T, sc *bufio.Scanner, want string) string {
	t.Helper()
	event := ""
	for sc.Scan() {
		line := sc.Text()
		if name, ok := strings.CutPrefix(line, "event: "); ok {
			event = name
			continue
		}
		if data, ok := strings.CutPrefix(line, "data: "); ok && event == want {
			return data
		}
	}
	t.Fatalf("stream ended before event %q: %v", want, sc.Err())
	return ""
}

func TestRequestLoggingCapturesErrors(t *testing.T) {
	s, path := newLoggingServer(t, &chatStub{result: &backend.ChatResult{Content: "x"}})
	h := s.Handler()

	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(`{"model":"m","messages":[]}`)))
	if w.Code != 400 {
		t.Fatalf("chat code %d body %s", w.Code, w.Body.String())
	}

	logs, err := s.usage.QueryLogs(10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 1 || logs[0].Status != 400 {
		t.Fatalf("logs = %+v", logs)
	}
	if logs[0].Request != "" || !strings.Contains(logs[0].Response, "messages must not be empty") {
		t.Fatalf("response not captured or request body stored: %+v", logs[0])
	}
}

// TestStreamFailureLogsUpstreamStatus guards that a pre-commit stream failure
// returns the provider status as a normal JSON response and logs that status.
func TestStreamFailureLogsUpstreamStatus(t *testing.T) {
	stub := &chatStub{err: &backend.HTTPError{Status: 492, Message: "492 status code 492: upstream exploded"}}
	s, path := newLoggingServer(t, stub)
	h := s.Handler()

	body := `{"model":"m","messages":[{"role":"user","content":"hi"}],"stream":true}`
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(body)))
	if w.Code != 502 {
		t.Fatalf("stream code %d", w.Code)
	}
	if !strings.Contains(w.Header().Get("Content-Type"), "application/json") || !strings.Contains(w.Body.String(), "backend_error") {
		t.Fatalf("pre-commit failure response = %d/%q/%s", w.Code, w.Header().Get("Content-Type"), w.Body.String())
	}

	logs, err := s.usage.QueryLogs(10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 1 || logs[0].Status != 492 {
		t.Fatalf("logs = %+v", logs)
	}
	if !strings.Contains(logs[0].Response, "upstream exploded") {
		t.Fatalf("error body not logged: %q", logs[0].Response)
	}
}

// TestStreamQuotaFailureLogs429 guards that pre-commit quota exhaustion is
// returned as a JSON 429 while retaining the upstream quota detail in logs.
func TestStreamQuotaFailureLogs429(t *testing.T) {
	stub := &chatStub{err: &backend.HTTPError{Status: 492, Message: "492 status code 492: quota exceeded"}}
	s, path := newLoggingServer(t, stub)
	h := s.Handler()

	body := `{"model":"m","messages":[{"role":"user","content":"hi"}],"stream":true}`
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(body)))
	if w.Code != 429 {
		t.Fatalf("stream code %d", w.Code)
	}
	if !strings.Contains(w.Header().Get("Content-Type"), "application/json") || !strings.Contains(w.Body.String(), "insufficient_quota") {
		t.Fatalf("pre-commit quota response = %d/%q/%s", w.Code, w.Header().Get("Content-Type"), w.Body.String())
	}

	logs, err := s.usage.QueryLogs(10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 1 || logs[0].Status != 429 {
		t.Fatalf("logs = %+v", logs)
	}
	if !strings.Contains(logs[0].Response, "quota exceeded") {
		t.Fatalf("error body not logged: %q", logs[0].Response)
	}
}

func TestRequestLoggingDisabled(t *testing.T) {
	s := NewServer(&chatStub{}, "", nil)
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging", nil))
	if w.Code != 404 {
		t.Fatalf("code %d body %s", w.Code, w.Body.String())
	}
}

// TestRequestLogRecordsParsedMeta guards that handlers report the model and
// stream flag themselves: the logging middleware no longer reads request bodies.
func TestRequestLogRecordsParsedMeta(t *testing.T) {
	stub := &chatStub{result: &backend.ChatResult{Content: "x", FinishReason: "stop"}}
	s, path := newLoggingServer(t, stub)
	h := s.Handler()

	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(`{"model":"m","messages":[{"role":"user","content":"hi"}],"stream":true}`)))
	if w.Code != 200 {
		t.Fatalf("chat code %d body %s", w.Code, w.Body.String())
	}

	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", "/v1/messages",
		strings.NewReader(`{"model":"m","max_tokens":16,"messages":[{"role":"user","content":"hi"}]}`)))
	if w.Code != 200 {
		t.Fatalf("messages code %d body %s", w.Code, w.Body.String())
	}

	logs, err := s.usage.QueryLogs(10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 2 {
		t.Fatalf("logs = %+v", logs)
	}
	byEndpoint := map[string]RequestLog{}
	for _, e := range logs {
		byEndpoint[e.Endpoint] = e
	}
	if e := byEndpoint["chat"]; e.Model != "m" || !e.Stream {
		t.Fatalf("chat log = %+v", e)
	}
	if e := byEndpoint["messages"]; e.Model != "m" || e.Stream {
		t.Fatalf("messages log = %+v", e)
	}
}

// TestUsageStoreMigratesRequestLogAccount guards that databases created before
// account attribution existed gain the column instead of failing inserts.
func TestUsageStoreMigratesRequestLogAccount(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`CREATE TABLE request_logs (
		id TEXT PRIMARY KEY, ts TEXT NOT NULL, endpoint TEXT NOT NULL DEFAULT '',
		provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
		user TEXT NOT NULL DEFAULT '', status INTEGER NOT NULL DEFAULT 0,
		duration_ms INTEGER NOT NULL DEFAULT 0, stream INTEGER NOT NULL DEFAULT 0,
		request TEXT NOT NULL DEFAULT '', response TEXT NOT NULL DEFAULT '',
		prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0,
		thinking_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0,
		total_tokens INTEGER NOT NULL DEFAULT 0)`)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := OpenUsageStore(path)
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()
	if err := store.RecordLog(RequestLog{ID: "x", Account: "alice@example.com", Status: 200}); err != nil {
		t.Fatalf("RecordLog: %v", err)
	}
	logs, err := store.QueryLogs(10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 1 || logs[0].Account != "alice@example.com" {
		t.Fatalf("logs = %+v", logs)
	}
}

// TestUsageStoreMigratesRequestLogBodies guards that databases created before
// request/response capture existed gain those columns instead of failing
// inserts and /v1/logging queries.
func TestUsageStoreMigratesRequestLogBodies(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`CREATE TABLE request_logs (
		id TEXT PRIMARY KEY, ts TEXT NOT NULL, endpoint TEXT NOT NULL DEFAULT '',
		provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
		account TEXT NOT NULL DEFAULT '', user TEXT NOT NULL DEFAULT '',
		status INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER NOT NULL DEFAULT 0,
		stream INTEGER NOT NULL DEFAULT 0,
		prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0,
		thinking_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0,
		total_tokens INTEGER NOT NULL DEFAULT 0)`)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := OpenUsageStore(path)
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()
	if err := store.RecordLog(RequestLog{ID: "x", Request: `{"a":1}`, Response: `{"b":2}`}); err != nil {
		t.Fatalf("RecordLog: %v", err)
	}
	logs, err := store.QueryLogs(10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 1 || logs[0].Request != `{"a":1}` || logs[0].Response != `{"b":2}` {
		t.Fatalf("logs = %+v", logs)
	}
}

// TestOversizedRequestBodyReturns413 keeps the old middleware behavior: bodies
// past the limit are rejected with body_too_large even though the handler now
// owns the body read.
func TestOversizedRequestBodyReturns413(t *testing.T) {
	stub := &chatStub{result: &backend.ChatResult{Content: "x"}}
	s, path := newLoggingServer(t, stub)
	h := s.Handler()

	body := `{"model":"m","messages":[{"role":"user","content":"hi"}],"padding":"` + strings.Repeat("a", 11<<20) + `"}`
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(body)))
	if w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("code = %d body %s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "body_too_large") {
		t.Fatalf("body = %s", w.Body.String())
	}
	if stub.gotReq != nil {
		t.Fatal("backend must not see an oversized request")
	}

	logs, err := s.usage.QueryLogs(10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 1 || logs[0].Status != http.StatusRequestEntityTooLarge {
		t.Fatalf("logs = %+v", logs)
	}
}

func TestRecordLogWritesRequestStats(t *testing.T) {
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()

	if err := store.RecordLog(RequestLog{
		ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex",
		Model: "gpt-x", Status: 500, DurationMS: 250,
	}); err != nil {
		t.Fatalf("RecordLog: %v", err)
	}
	if err := store.Flush(); err != nil {
		t.Fatalf("Flush: %v", err)
	}

	var provider, model string
	var status, duration int
	err = store.db.QueryRow(
		`SELECT provider, model, status, duration_ms FROM request_stats`,
	).Scan(&provider, &model, &status, &duration)
	if err != nil {
		t.Fatalf("query request_stats: %v", err)
	}
	if provider != "codex" || model != "gpt-x" || status != 500 || duration != 250 {
		t.Fatalf("stats row = %s/%s/%d/%d", provider, model, status, duration)
	}
}

func TestOpenUsageStoreBackfillsRequestStats(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`CREATE TABLE request_logs (
		id TEXT PRIMARY KEY, ts TEXT NOT NULL, endpoint TEXT NOT NULL DEFAULT '',
		provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
		account TEXT NOT NULL DEFAULT '', user TEXT NOT NULL DEFAULT '',
		status INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER NOT NULL DEFAULT 0,
		stream INTEGER NOT NULL DEFAULT 0,
		request TEXT NOT NULL DEFAULT '', response TEXT NOT NULL DEFAULT '',
		prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0,
		thinking_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0,
		total_tokens INTEGER NOT NULL DEFAULT 0)`)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO request_logs (id, ts, provider, model, status, duration_ms) VALUES
		('a', '2026-12-07T10:00:00Z', 'codex', 'm', 200, 100),
		('b', '2026-12-07T10:01:00Z', 'codex', 'm', 500, 300)`)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := OpenUsageStore(path)
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	var count int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM request_stats`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("backfilled rows = %d, want 2", count)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	store, err = OpenUsageStore(path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer store.Close()
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM request_stats`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("reopen duplicated rows: %d", count)
	}
}

func TestQueryLogStats(t *testing.T) {
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()

	entries := []RequestLog{
		{ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex", Model: "m1", Status: 200, DurationMS: 100},
		{ID: "b", TS: "2026-12-07T10:01:00Z", Provider: "codex", Model: "m1", Status: 500, DurationMS: 300},
		{ID: "c", TS: "2026-12-06T10:00:00Z", Provider: "opencode", Model: "m2", Status: 404, DurationMS: 200},
		{ID: "d", TS: "2026-12-07T10:02:00Z", Provider: "codex", Model: "m2", Status: 302, DurationMS: 400},
	}
	for _, e := range entries {
		if err := store.RecordLog(e); err != nil {
			t.Fatalf("RecordLog: %v", err)
		}
	}

	all, err := store.QueryLogStats(LogStatsFilter{})
	if err != nil {
		t.Fatalf("QueryLogStats: %v", err)
	}
	if all.Requests != 4 || all.Successful != 1 || all.ClientErrors != 1 ||
		all.ServerErrors != 1 || all.Other != 1 || all.SuccessRate != 25 ||
		all.AvgDurationMS != 250 || all.P95DurationMS != 400 {
		t.Fatalf("all stats = %+v", all)
	}

	codex, err := store.QueryLogStats(LogStatsFilter{Provider: "codex"})
	if err != nil {
		t.Fatal(err)
	}
	// Durations 100, 300, 400 -> average 267; p95 index floor(3*0.95)=2 -> 400.
	if codex.Requests != 3 || codex.Successful != 1 || codex.ClientErrors != 0 ||
		codex.ServerErrors != 1 || codex.Other != 1 || codex.AvgDurationMS != 267 ||
		codex.P95DurationMS != 400 {
		t.Fatalf("codex stats = %+v", codex)
	}

	start := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	recent, err := store.QueryLogStats(LogStatsFilter{Start: &start})
	if err != nil {
		t.Fatal(err)
	}
	if recent.Requests != 3 || recent.ClientErrors != 0 {
		t.Fatalf("recent stats = %+v", recent)
	}

	empty, err := store.QueryLogStats(LogStatsFilter{Provider: "missing"})
	if err != nil {
		t.Fatal(err)
	}
	if empty.Requests != 0 || empty.SuccessRate != 0 || empty.AvgDurationMS != 0 || empty.P95DurationMS != 0 {
		t.Fatalf("empty stats = %+v", empty)
	}
}

func TestLogStatsHandler(t *testing.T) {
	s, _ := newLoggingServer(t, &chatStub{})
	if err := s.usage.RecordLog(RequestLog{
		ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex", Status: 200, DurationMS: 120,
	}); err != nil {
		t.Fatalf("RecordLog: %v", err)
	}

	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/stats?provider=codex", nil))
	if w.Code != 200 {
		t.Fatalf("stats code %d body %s", w.Code, w.Body.String())
	}
	var got struct {
		Object string   `json:"object"`
		Data   LogStats `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Object != "logging.stats" || got.Data.Requests != 1 ||
		got.Data.Successful != 1 || got.Data.SuccessRate != 100 ||
		got.Data.AvgDurationMS != 120 || got.Data.P95DurationMS != 120 {
		t.Fatalf("stats = %s", w.Body.String())
	}

	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/stats?start=not-a-date", nil))
	if w.Code != 400 {
		t.Fatalf("invalid start code %d body %s", w.Code, w.Body.String())
	}
}

func TestWriteOneKeepsLogAndStatsTogether(t *testing.T) {
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()

	// Bikin insert stat gagal supaya jalur tulis sinkron (queue penuh) harus
	// rollback baris detail juga. Tanpa transaksi, request_logs tertinggal dan
	// metrik diam-diam mengurangi satu request.
	if _, err := store.db.Exec("DROP TABLE request_stats"); err != nil {
		t.Fatalf("drop request_stats: %v", err)
	}
	entry := RequestLog{ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex", Status: 200, DurationMS: 120}
	if err := store.writeOne(ledgerOp{log: &entry}); err == nil {
		t.Fatal("writeOne must fail when the stats insert fails")
	}
	var count int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM request_logs`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("request_logs rows after failed write = %d, want 0", count)
	}
}

func TestQueryLogStatsTwoRequests(t *testing.T) {
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()

	for _, e := range []RequestLog{
		{ID: "a", TS: "2026-12-07T10:00:00Z", Status: 200, DurationMS: 100},
		{ID: "b", TS: "2026-12-07T10:01:00Z", Status: 200, DurationMS: 300},
	} {
		if err := store.RecordLog(e); err != nil {
			t.Fatalf("RecordLog: %v", err)
		}
	}

	// n=2: index floor(2*0.95)=1, tepat batas clamp; p95 = durasi terbesar.
	stats, err := store.QueryLogStats(LogStatsFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if stats.Requests != 2 || stats.SuccessRate != 100 || stats.AvgDurationMS != 200 || stats.P95DurationMS != 300 {
		t.Fatalf("stats = %+v", stats)
	}
}

func TestQueryLogHistory(t *testing.T) {
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()

	entries := []RequestLog{
		{ID: "a", TS: "2026-12-07T10:00:00Z", Endpoint: "chat", Provider: "codex", Model: "m1", User: "alice", Status: 200, DurationMS: 100, Response: "hello", Usage: backend.Usage{TotalTokens: 42}},
		{ID: "b", TS: "2026-12-07T11:00:00Z", Provider: "codex", Model: "m1", Status: 500, DurationMS: 300},
		{ID: "c", TS: "2026-12-06T10:00:00Z", Provider: "opencode", Model: "m2", Status: 404, DurationMS: 200},
	}
	for _, e := range entries {
		if err := store.RecordLog(e); err != nil {
			t.Fatalf("RecordLog: %v", err)
		}
	}

	// Page 1 of 2 (newest first): total still counts every matching row.
	page, total, providers, err := store.QueryLogHistory(LogHistoryFilter{}, "timestamp:desc", 2, 0)
	if err != nil {
		t.Fatal(err)
	}
	if total != 3 || len(page) != 2 || page[0].ID != "b" || page[1].ID != "a" {
		t.Fatalf("page = %+v total=%d", page, total)
	}
	if len(providers) != 2 || providers[0] != "codex" || providers[1] != "opencode" {
		t.Fatalf("providers = %v", providers)
	}
	if !page[1].HasBody || page[1].TotalTokens != 42 || page[1].User != "alice" || page[1].ResponseBytes != 5 {
		t.Fatalf("page[1] = %+v", page[1])
	}

	filtered, total, _, err := store.QueryLogHistory(LogHistoryFilter{Provider: "codex", Status: "5xx"}, "timestamp:desc", 25, 0)
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || len(filtered) != 1 || filtered[0].ID != "b" {
		t.Fatalf("filtered = %+v total=%d", filtered, total)
	}

	matched, total, _, err := store.QueryLogHistory(LogHistoryFilter{Query: "alice"}, "timestamp:desc", 25, 0)
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || len(matched) != 1 || matched[0].ID != "a" {
		t.Fatalf("query matched = %+v total=%d", matched, total)
	}

	// Once the body row is pruned from request_logs, the history row stays
	// but reports no body.
	if _, err := store.db.Exec("DELETE FROM request_logs WHERE id = 'a'"); err != nil {
		t.Fatal(err)
	}
	matched, _, _, err = store.QueryLogHistory(LogHistoryFilter{Query: "alice"}, "timestamp:desc", 25, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(matched) != 1 || matched[0].HasBody {
		t.Fatalf("after prune matched = %+v", matched)
	}
}

func TestQueryLogBuckets(t *testing.T) {
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()

	for _, e := range []RequestLog{
		{ID: "a", TS: "2026-12-07T01:00:00Z", Status: 200, DurationMS: 100, Usage: backend.Usage{TotalTokens: 100}},
		{ID: "b", TS: "2026-12-07T01:30:00Z", Status: 500, DurationMS: 300, Usage: backend.Usage{TotalTokens: 50}},
		{ID: "c", TS: "2026-12-07T23:00:00Z", Status: 404, DurationMS: 200},
	} {
		if err := store.RecordLog(e); err != nil {
			t.Fatalf("RecordLog: %v", err)
		}
	}

	start := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	end := start.Add(24 * time.Hour)
	buckets, err := store.QueryLogBuckets(LogHistoryFilter{Start: &start, End: &end})
	if err != nil {
		t.Fatal(err)
	}
	if len(buckets) != 24 {
		t.Fatalf("buckets = %d, want 24", len(buckets))
	}
	if buckets[1].Total != 2 || buckets[1].Successful != 1 || buckets[1].ServerErrors != 1 || buckets[1].AvgDurationMS != 200 || buckets[1].TotalTokens != 150 {
		t.Fatalf("buckets[1] = %+v", buckets[1])
	}
	if buckets[23].Total != 1 || buckets[23].ClientErrors != 1 {
		t.Fatalf("buckets[23] = %+v", buckets[23])
	}

	// Without a window the span derives from the oldest/newest rows.
	buckets, err = store.QueryLogBuckets(LogHistoryFilter{})
	if err != nil {
		t.Fatal(err)
	}
	sum := 0
	for _, b := range buckets {
		sum += b.Total
	}
	if sum != 3 {
		t.Fatalf("all-range bucket sum = %d, want 3 (%+v)", sum, buckets)
	}
}

func TestLogHistoryAndBucketsHandlers(t *testing.T) {
	s, _ := newLoggingServer(t, &chatStub{})
	if err := s.usage.RecordLog(RequestLog{
		ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex", Status: 200, DurationMS: 120,
		Usage: backend.Usage{TotalTokens: 7},
	}); err != nil {
		t.Fatalf("RecordLog: %v", err)
	}

	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/history?provider=codex", nil))
	if w.Code != 200 {
		t.Fatalf("history code %d body %s", w.Code, w.Body.String())
	}
	var got struct {
		Object    string           `json:"object"`
		Data      []map[string]any `json:"data"`
		Total     int              `json:"total"`
		Providers []string         `json:"providers"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Object != "logging.history" || got.Total != 1 || len(got.Data) != 1 ||
		len(got.Providers) != 1 || got.Providers[0] != "codex" {
		t.Fatalf("history = %s", w.Body.String())
	}
	if got.Data[0]["has_body"] != true {
		t.Fatalf("history row has_body = %v, want true", got.Data[0]["has_body"])
	}

	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/history?status=bogus", nil))
	if w.Code != 400 {
		t.Fatalf("invalid status code %d body %s", w.Code, w.Body.String())
	}

	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/buckets?range=all", nil))
	if w.Code != 200 {
		t.Fatalf("buckets code %d body %s", w.Code, w.Body.String())
	}
	var bucketsGot struct {
		Object string      `json:"object"`
		Data   []LogBucket `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &bucketsGot); err != nil {
		t.Fatal(err)
	}
	if bucketsGot.Object != "logging.buckets" || len(bucketsGot.Data) == 0 {
		t.Fatalf("buckets = %s", w.Body.String())
	}

	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/buckets?range=bogus", nil))
	if w.Code != 400 {
		t.Fatalf("invalid range code %d body %s", w.Code, w.Body.String())
	}
}

func TestHandleLogExpiredBody(t *testing.T) {
	s, _ := newLoggingServer(t, &chatStub{})
	if err := s.usage.RecordLog(RequestLog{
		ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex", Status: 200, DurationMS: 120,
	}); err != nil {
		t.Fatalf("RecordLog: %v", err)
	}

	// Detail resolves while the body row exists.
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/a", nil))
	if w.Code != 200 {
		t.Fatalf("detail code %d body %s", w.Code, w.Body.String())
	}

	// Simulate retention pruning the body row: history still knows the ID.
	if _, err := s.usage.db.Exec("DELETE FROM request_logs WHERE id = 'a'"); err != nil {
		t.Fatal(err)
	}
	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/a", nil))
	if w.Code != http.StatusGone {
		t.Fatalf("expired detail code %d body %s, want 410", w.Code, w.Body.String())
	}

	// A never-recorded ID is still a plain 404.
	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/v1/logging/nope", nil))
	if w.Code != http.StatusNotFound {
		t.Fatalf("unknown detail code %d body %s, want 404", w.Code, w.Body.String())
	}
}

func TestBackfillStatsMetadata(t *testing.T) {
	store, err := OpenUsageStore(filepath.Join(t.TempDir(), "usage.db"))
	if err != nil {
		t.Fatalf("OpenUsageStore: %v", err)
	}
	defer store.Close()

	// "a" has a unique tuple; "b"/"c" are identical duplicates.
	for _, e := range []RequestLog{
		{ID: "a", TS: "2026-12-07T10:00:00Z", Provider: "codex", Model: "m1", User: "alice", Status: 200, DurationMS: 100, Usage: backend.Usage{TotalTokens: 42}},
		{ID: "b", TS: "2026-12-07T11:00:00Z", Provider: "codex", Model: "m1", Status: 200, DurationMS: 100},
		{ID: "c", TS: "2026-12-07T11:00:00Z", Provider: "codex", Model: "m1", Status: 200, DurationMS: 100},
	} {
		if err := store.RecordLog(e); err != nil {
			t.Fatalf("RecordLog: %v", err)
		}
	}
	if err := store.Flush(); err != nil {
		t.Fatal(err)
	}

	// Simulate rows recorded before the metadata columns existed.
	if _, err := store.db.Exec("UPDATE request_stats SET id = '', endpoint = '', account = '', user = '', stream = 0, prompt_tokens = 0, completion_tokens = 0, thinking_tokens = 0, cached_tokens = 0, total_tokens = 0, request_bytes = 0, response_bytes = 0"); err != nil {
		t.Fatal(err)
	}
	if err := backfillStatsMetadata(store.db); err != nil {
		t.Fatal(err)
	}

	rows, _, _, err := store.QueryLogHistory(LogHistoryFilter{Query: "alice"}, "timestamp:desc", 25, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].ID != "a" || !rows[0].HasBody || rows[0].TotalTokens != 42 {
		t.Fatalf("backfilled row = %+v", rows)
	}

	// Ambiguous duplicates are left untouched instead of guessing a body.
	var assigned int
	if err := store.db.QueryRow("SELECT COUNT(*) FROM request_stats WHERE ts = '2026-12-07T11:00:00Z' AND id <> ''").Scan(&assigned); err != nil {
		t.Fatal(err)
	}
	if assigned != 0 {
		t.Fatalf("ambiguous rows assigned = %d, want 0", assigned)
	}
}

// newUnifiedServer returns a Server over its own seavx.db.
func newUnifiedServer(t *testing.T) (*Server, *KeyStore, *UsageStore) {
	t.Helper()
	db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	ks := NewKeyStore(db.Write(), db.Read())
	usage := OpenUnifiedUsageStore(db)
	t.Cleanup(func() { usage.Close() })
	return NewServer(&chatStub{}, "master", usage, WithKeys(ks)), ks, usage
}

func TestLoggedCountsBytesAndSetsRequestID(t *testing.T) {
	s, _, usage := newUnifiedServer(t)
	var seen string
	h := s.logged("chat", func(w http.ResponseWriter, r *http.Request) {
		seen = w.Header().Get("X-Request-Id")
		body, _ := io.ReadAll(r.Body)
		_ = body
		io.WriteString(w, "hello")
	})
	req := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader("abcdef"))
	rec := httptest.NewRecorder()
	h(rec, req)
	if seen == "" || rec.Header().Get("X-Request-Id") != seen {
		t.Fatalf("request id = %q / %q", seen, rec.Header().Get("X-Request-Id"))
	}
	if err := usage.Flush(); err != nil {
		t.Fatal(err)
	}
	var reqBytes, resBytes int64
	if err := s.usage.db.QueryRow(`SELECT request_bytes, response_bytes FROM requests WHERE id=?`, seen).Scan(&reqBytes, &resBytes); err != nil {
		t.Fatal(err)
	}
	if reqBytes != 6 || resBytes != 5 {
		t.Fatalf("bytes = %d/%d", reqBytes, resBytes)
	}
}

func TestCountingWriterKeepsFlusher(t *testing.T) {
	s, _, _ := newUnifiedServer(t)
	h := s.logged("chat", func(w http.ResponseWriter, r *http.Request) {
		f, ok := w.(http.Flusher)
		if !ok {
			t.Error("counting writer dropped http.Flusher")
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(200)
		f.Flush()
	})
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest("POST", "/v1/chat/completions", nil))
	if rec.Code != 200 {
		t.Fatalf("status = %d", rec.Code)
	}
	if !rec.Flushed {
		t.Fatal("Flush did not reach the underlying writer")
	}
}

func TestUsageLinksRequestID(t *testing.T) {
	s, ks, usage := newUnifiedServer(t)
	key, _, err := ks.Create("tenant", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	ctx := withTenantKey(context.Background(), &key)
	ctx = context.WithValue(ctx, logKey{}, &logEntry{RequestLog: RequestLog{ID: "r9"}})
	s.RecordUsage(ctx, "chat", "m", "antigravity", "key:tenant", backend.Usage{InputTokens: 1, OutputTokens: 2}, http.StatusOK)
	if err := usage.Flush(); err != nil {
		t.Fatal(err)
	}
	var requestID string
	var keyID sql.NullInt64
	if err := s.usage.db.QueryRow(`SELECT request_id, api_key_id FROM usage`).Scan(&requestID, &keyID); err != nil {
		t.Fatal(err)
	}
	if requestID != "r9" {
		t.Fatalf("request_id = %q, want r9", requestID)
	}
	if !keyID.Valid || keyID.Int64 != key.ID {
		t.Fatalf("api_key_id = %+v, want %d", keyID, key.ID)
	}
}

func TestClientRequestIDIgnored(t *testing.T) {
	s, _, usage := newUnifiedServer(t)
	h := s.logged("chat", func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
	})
	req := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader("abc"))
	req.Header.Set("X-Request-Id", "client")
	rec := httptest.NewRecorder()
	h(rec, req)
	got := rec.Header().Get("X-Request-Id")
	if got == "" || got == "client" {
		t.Fatalf("request id = %q, want a server-generated id", got)
	}
	if err := usage.Flush(); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := s.usage.db.QueryRow(`SELECT COUNT(*) FROM requests WHERE id=?`, got).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("requests rows for %q = %d, want 1", got, count)
	}
	if err := s.usage.db.QueryRow(`SELECT COUNT(*) FROM requests WHERE id='client'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatal("client-supplied request id was stored")
	}
}

// TestFirstTokenRecordedAsTTFT guards that the first forwarded stream delta
// stamps ttft_ms on the request log and that a later delta cannot move it,
// while a request that never streams a delta keeps it at zero.
func TestFirstTokenRecordedAsTTFT(t *testing.T) {
	s, _, usage := newUnifiedServer(t)
	h := s.logged("chat", func(w http.ResponseWriter, r *http.Request) {
		entry := logFromContext(r.Context())
		entry.SetRequestMeta("m", true)
		time.Sleep(20 * time.Millisecond)
		entry.SetFirstToken()
		time.Sleep(20 * time.Millisecond)
		entry.SetFirstToken()
	})
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest("POST", "/v1/chat/completions", nil))

	noToken := s.logged("chat", func(w http.ResponseWriter, r *http.Request) {
		logFromContext(r.Context()).SetRequestMeta("m", false)
	})
	recNoToken := httptest.NewRecorder()
	noToken(recNoToken, httptest.NewRequest("POST", "/v1/chat/completions", nil))

	if err := usage.Flush(); err != nil {
		t.Fatal(err)
	}
	var ttft, duration int64
	if err := s.usage.db.QueryRow(`SELECT ttft_ms, duration_ms FROM requests WHERE id=?`,
		rec.Header().Get("X-Request-Id")).Scan(&ttft, &duration); err != nil {
		t.Fatal(err)
	}
	if ttft < 20 || ttft > duration-10 {
		t.Fatalf("ttft_ms = %d (duration %d), want the first delta's ~20ms, not the second", ttft, duration)
	}
	var none int64
	if err := s.usage.db.QueryRow(`SELECT ttft_ms FROM requests WHERE id=?`,
		recNoToken.Header().Get("X-Request-Id")).Scan(&none); err != nil {
		t.Fatal(err)
	}
	if none != 0 {
		t.Fatalf("ttft_ms without a delta = %d, want 0", none)
	}
}

func TestRequestBytesPartialRead(t *testing.T) {
	s, _, usage := newUnifiedServer(t)
	h := s.logged("chat", func(w http.ResponseWriter, r *http.Request) {
		buf := make([]byte, 4)
		if _, err := r.Body.Read(buf); err != nil && err != io.EOF {
			t.Fatal(err)
		}
	})
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader("0123456789")))
	if err := usage.Flush(); err != nil {
		t.Fatal(err)
	}
	var reqBytes int64
	if err := s.usage.db.QueryRow(`SELECT request_bytes FROM requests WHERE id=?`, rec.Header().Get("X-Request-Id")).Scan(&reqBytes); err != nil {
		t.Fatal(err)
	}
	if reqBytes != 4 {
		t.Fatalf("request_bytes = %d, want 4", reqBytes)
	}
}

// slowChatStub delays the first delta so TTFT is measurable in whole
// milliseconds; the stock stub answers instantly, rounding both to zero.
type slowChatStub struct {
	chatStub
}

func (c *slowChatStub) Chat(_ context.Context, _ *backend.ChatRequest, onDelta func(backend.ChatDelta)) (*backend.ChatResult, error) {
	time.Sleep(15 * time.Millisecond)
	onDelta(backend.ChatDelta{Content: "one "})
	time.Sleep(15 * time.Millisecond)
	onDelta(backend.ChatDelta{Content: "two"})
	return &backend.ChatResult{Content: "one two", FinishReason: "stop",
		Usage: backend.Usage{InputTokens: 3, OutputTokens: 2, TotalTokens: 5}}, nil
}

// TestStreamedChatRecordsTTFTEndToEnd drives a real streaming chat request
// through the HTTP handler and checks that time-to-first-token lands in the
// unified requests table and in the logging API, while the total duration
// stays larger than the first-token time.
func TestStreamedChatRecordsTTFTEndToEnd(t *testing.T) {
	stub := &slowChatStub{}
	s, _, usage := newUnifiedServer(t)
	s.wire = completions.New(stub, completions.WithLogAccessor(func(ctx context.Context) completions.LogEntry {
		entry := logFromContext(ctx)
		if entry == nil {
			return nil
		}
		return entry
	}))

	body := `{"model":"m","stream":true,"messages":[{"role":"user","content":"hi"}]}`
	req := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer master")
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("chat code %d body %s", w.Code, w.Body.String())
	}
	id := w.Header().Get("X-Request-Id")
	if err := usage.Flush(); err != nil {
		t.Fatal(err)
	}

	var ttft, duration int64
	if err := s.usage.db.QueryRow(`SELECT ttft_ms, duration_ms FROM requests WHERE id=?`, id).Scan(&ttft, &duration); err != nil {
		t.Fatal(err)
	}
	if ttft <= 0 || duration < ttft {
		t.Fatalf("ttft_ms = %d, duration_ms = %d; want 0 < ttft <= duration", ttft, duration)
	}
	// The stub sleeps 15ms before the first delta and 15ms before the second:
	// a sane TTFT sits near the first sleep, well under the total.
	if ttft < 10 || ttft > duration-10 {
		t.Fatalf("ttft_ms = %d, duration_ms = %d; want ~15ms and clearly under the total", ttft, duration)
	}

	w = httptest.NewRecorder()
	detailReq := httptest.NewRequest("GET", "/v1/logging/"+id, nil)
	detailReq.Header.Set("Authorization", "Bearer master")
	s.Handler().ServeHTTP(w, detailReq)
	if w.Code != 200 {
		t.Fatalf("logging detail code %d body %s", w.Code, w.Body.String())
	}
	var detail struct {
		TTFTMS     int64 `json:"ttft_ms"`
		DurationMS int64 `json:"duration_ms"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &detail); err != nil {
		t.Fatal(err)
	}
	if detail.TTFTMS != ttft || detail.DurationMS != duration {
		t.Fatalf("logging API ttft/duration = %d/%d, table = %d/%d", detail.TTFTMS, detail.DurationMS, ttft, duration)
	}
}

func TestRemoteIPIgnoresForwardedFor(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "203.0.113.5:9999"
	r.Header.Set("X-Forwarded-For", "10.0.0.1")
	if got := remoteIP(r); got != "203.0.113.5" {
		t.Fatalf("remoteIP = %q", got)
	}
	r.RemoteAddr = " 203.0.113.9 "
	if got := remoteIP(r); got != "203.0.113.9" {
		t.Fatalf("fallback remoteIP = %q", got)
	}
}

func TestTruncateRunes(t *testing.T) {
	if got := truncateRunes("héllo", 4); got != "héll" {
		t.Fatalf("truncateRunes = %q", got)
	}
	if got := truncateRunes("short", 10); got != "short" {
		t.Fatalf("truncateRunes = %q", got)
	}
}

func TestUnifiedLogHistoryAndDetail(t *testing.T) {
	_, _, usage := newUnifiedServer(t)
	for _, e := range []RequestLog{
		{ID: "a", TS: "2026-12-08T10:00:00Z", Provider: "p", Model: "m", Status: 200, DurationMS: 10, RequestBytes: 11, ResponseBytes: 22, TotalTokens: 3},
		{ID: "b", TS: "2026-12-08T10:01:00Z", Provider: "p", Model: "m", Status: 500, DurationMS: 30, TotalTokens: 4},
	} {
		if err := usage.RecordLog(e); err != nil {
			t.Fatal(err)
		}
	}
	if err := usage.Flush(); err != nil {
		t.Fatal(err)
	}

	summaries, err := usage.QueryLogSummaries(10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(summaries) != 2 || summaries[1].RequestBytes != 11 || summaries[1].HasBody {
		t.Fatalf("summaries = %+v", summaries)
	}

	detail, err := usage.QueryLog("a")
	if err != nil || detail == nil {
		t.Fatalf("detail = %+v, %v", detail, err)
	}
	if detail.Request != "" || detail.Response != "" {
		t.Fatalf("bodies stored: %+v", detail)
	}
	if detail.RequestBytes != 11 || detail.ResponseBytes != 22 {
		t.Fatalf("detail bytes = %+v", detail)
	}

	stats, err := usage.QueryLogStats(LogStatsFilter{})
	if err != nil || stats.Requests != 2 || stats.ServerErrors != 1 {
		t.Fatalf("stats = %+v, %v", stats, err)
	}

	hist, total, _, err := usage.QueryLogHistory(LogHistoryFilter{}, "", 10, 0)
	if err != nil || total != 2 || len(hist) != 2 {
		t.Fatalf("history = %d/%d, %v", total, len(hist), err)
	}
	for _, e := range hist {
		if e.HasBody {
			t.Fatalf("unified history row has_body = %+v", e)
		}
	}

	buckets, err := usage.QueryLogBuckets(LogHistoryFilter{})
	if err != nil || len(buckets) == 0 {
		t.Fatalf("buckets = %+v, %v", buckets, err)
	}

	// QueryLogs stays compatible with the summary rows: metadata only.
	logs, err := usage.QueryLogs(10, 0)
	if err != nil || len(logs) != 2 || logs[0].ID != "b" || logs[1].Request != "" {
		t.Fatalf("logs = %+v, %v", logs, err)
	}
}

func TestUnifiedLoggingHandlers(t *testing.T) {
	s, _, usage := newUnifiedServer(t)
	if err := usage.RecordLog(RequestLog{
		ID: "a", TS: "2026-12-08T10:00:00Z", Provider: "p", Model: "m",
		Status: 200, DurationMS: 10, RequestBytes: 11, ResponseBytes: 22,
		IP: "127.0.0.1", UserAgent: "test-agent",
	}); err != nil {
		t.Fatal(err)
	}
	if err := usage.Flush(); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest("GET", "/v1/logging?include=all", nil)
	req.Header.Set("Authorization", "Bearer master")
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("logging code %d body %s", w.Code, w.Body.String())
	}
	var list struct {
		Data []map[string]any `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if len(list.Data) != 1 {
		t.Fatalf("list = %s", w.Body.String())
	}
	raw := list.Data[0]
	if _, ok := raw["request"]; ok {
		t.Fatalf("include=all must not expose request bodies in unified mode: %v", raw)
	}
	if _, ok := raw["response"]; ok {
		t.Fatalf("include=all must not expose response bodies in unified mode: %v", raw)
	}
	if raw["request_bytes"] != float64(11) || raw["response_bytes"] != float64(22) {
		t.Fatalf("byte sizes = %v / %v", raw["request_bytes"], raw["response_bytes"])
	}
	if raw["has_body"] != false {
		t.Fatalf("has_body = %v, want false", raw["has_body"])
	}

	req = httptest.NewRequest("GET", "/v1/logging/a", nil)
	req.Header.Set("Authorization", "Bearer master")
	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("detail code %d body %s", w.Code, w.Body.String())
	}
	var detail struct {
		ID            string          `json:"id"`
		Request       json.RawMessage `json:"request"`
		Response      json.RawMessage `json:"response"`
		RequestBytes  int64           `json:"request_bytes"`
		ResponseBytes int64           `json:"response_bytes"`
		IP            string          `json:"ip"`
		UserAgent     string          `json:"user_agent"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &detail); err != nil {
		t.Fatal(err)
	}
	if detail.ID != "a" || string(detail.Request) != `""` || string(detail.Response) != `""` {
		t.Fatalf("detail = %s", w.Body.String())
	}
	if detail.RequestBytes != 11 || detail.ResponseBytes != 22 || detail.IP != "127.0.0.1" || detail.UserAgent != "test-agent" {
		t.Fatalf("detail metadata = %+v", detail)
	}

	req = httptest.NewRequest("GET", "/v1/logging/nope", nil)
	req.Header.Set("Authorization", "Bearer master")
	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	if w.Code != http.StatusNotFound {
		t.Fatalf("unknown detail code %d body %s, want 404", w.Code, w.Body.String())
	}
}
