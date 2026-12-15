// Package buddy implements the shared protocol of the CodeBuddy-family
// gateways (CodeBuddy, WorkBuddy): sign-in, model discovery, chat
// streaming, quota tracking, and account rotation. Everything that
// differs between gateways lives in a Profile supplied by the
// provider wrapper package.
package buddy

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
)

// Profile carries everything that differs between the gateways sharing
// this engine. The X-Domain header is derived from BaseURL's host, so it
// is deliberately not a separate field.
type Profile struct {
	ProviderID   string // account-store provider key, e.g. "codebuddy"
	DisplayName  string // human-readable name, e.g. "CodeBuddy"
	BaseURL      string // gateway origin, e.g. "https://www.codebuddy.ai"
	UserAgent    string
	DefaultModel string
	Fallback     []string // fallback catalog model IDs
	Aliases      map[string]string
	AgentName    string // /v3/config agent whose models are chat models

	// IDEVersion is the X-IDE-Version identity. When set, discovery
	// also sends the X-IDE-Type/Name/Version header set: the
	// WorkBuddy gateway rejects catalog requests without the app
	// identity (400, business code 12403, confirmed live 2026-12-15).
	// Empty preserves CodeBuddy's historical header set exactly;
	// chat then keeps its historical X-IDE-Version "1.0.7".
	IDEVersion string

	// DiscoveryTimeout bounds one whole catalog refresh across every
	// account attempt, not per account. Zero keeps the shared catalog
	// default (backend.DefaultFetchTimeout) with no profile bound, which
	// is CodeBuddy's historical behavior.
	DiscoveryTimeout time.Duration
	// FilterNonChat drops catalog entries whose metadata explicitly
	// marks them as non-chat (image/audio/completion-only backends).
	FilterNonChat bool
	// StrictHistory normalizes replayed conversation history into the
	// strict tool-call sequencing the gateway accepts and maps its
	// history-rejection business codes to terminal errors. Inert when
	// false: messages pass through exactly as before.
	StrictHistory bool
	// RotateOnEntitlement also rotates accounts on plan-entitlement
	// rejections (provider-access class), since plans differ per
	// account. Quota and auth failures always rotate.
	RotateOnEntitlement bool
}

type Engine struct {
	Profile Profile

	Store        auth.AuthStore
	HTTP         *http.Client
	DefaultModel string
	BaseURL      string
	PollInterval time.Duration

	auth.AccountRotation

	catalog *backend.Catalog[[]backend.Model]

	// discoveryWarnMu guards lastDiscoveryWarn: a dead upstream must
	// produce one fallback warning per refresh window, not one per
	// request that happens to ask for models.
	discoveryWarnMu   sync.Mutex
	lastDiscoveryWarn time.Time

	backend.QuotaTracker
}

func (e *Engine) apiBase() string {
	base := e.BaseURL
	if base == "" {
		base = e.Profile.BaseURL
	}
	return strings.TrimRight(base, "/")
}

// NewEngine builds an engine for one gateway profile. It fails when no
// accounts are stored for the provider.
func NewEngine(profile Profile, store auth.AuthStore, auths []*auth.Auth) (*Engine, error) {
	if len(auths) == 0 {
		return nil, fmt.Errorf("no %s accounts", profile.ProviderID)
	}
	e := &Engine{Profile: profile, Store: store, HTTP: backend.NewHTTPClient()}
	e.Init(store, profile.ProviderID, auths)
	e.catalog = backend.NewCatalog(profile.ProviderID, 5*time.Minute, e.fetchModels)
	return e, nil
}

func (e *Engine) Default() string {
	if e.DefaultModel != "" {
		return e.DefaultModel
	}
	return e.Profile.DefaultModel
}

// ModelID resolves a user-supplied model name through the profile's
// alias table.
func (p Profile) ModelID(model string) string {
	model = strings.TrimSpace(model)
	if alias, ok := p.Aliases[strings.ToLower(model)]; ok {
		return alias
	}
	return model
}

func (e *Engine) fallbackModels() []backend.Model {
	out := make([]backend.Model, 0, len(e.Profile.Fallback))
	for _, id := range e.Profile.Fallback {
		out = append(out, backend.Model{ID: id, Name: id})
	}
	return out
}

// Models discovers the account's catalog from GET /v3/config, falling back to
// the built-in list when upstream is unreachable.
func (e *Engine) Models(ctx context.Context) ([]backend.Model, error) {
	models, err := e.catalog.Get(ctx)
	if err != nil || len(models) == 0 {
		if err != nil && (e.Profile.DiscoveryTimeout <= 0 || e.shouldWarnDiscovery(time.Now())) {
			slog.Warn(e.Profile.ProviderID+" model discovery failed; using built-in catalog", "err", err)
		}
		return e.fallbackModels(), nil
	}
	return models, nil
}

// discoveryWarnInterval matches the catalog TTL: at most one fallback
// warning per refresh window, however many requests ask meanwhile.
const discoveryWarnInterval = 5 * time.Minute

func (e *Engine) shouldWarnDiscovery(now time.Time) bool {
	e.discoveryWarnMu.Lock()
	defer e.discoveryWarnMu.Unlock()
	if !e.lastDiscoveryWarn.IsZero() && now.Sub(e.lastDiscoveryWarn) < discoveryWarnInterval {
		return false
	}
	e.lastDiscoveryWarn = now
	return true
}

// Check verifies each account against upstream.
func (e *Engine) Check(ctx context.Context) []backend.AccountCheck {
	auths := e.Snapshot()
	out := make([]backend.AccountCheck, 0, len(auths))
	for _, a := range auths {
		start := time.Now()
		models, err := e.fetchModelsWith(ctx, a)
		out = append(out, backend.AccountCheck{
			Account:   a.Email,
			AccountID: a.AccountID,
			Models:    models,
			Err:       err,
			Latency:   time.Since(start),
		})
	}
	return out
}

func (e *Engine) fetchModels(ctx context.Context) ([]backend.Model, error) {
	// The profile timeout is a total budget across all account
	// attempts: one hanging account consumes it and the rest are not
	// tried, so a dead upstream cannot stall admin endpoints the way
	// the unbounded per-account loop did. The shared catalog's own
	// 20-second bound still applies outside this.
	if e.Profile.DiscoveryTimeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, e.Profile.DiscoveryTimeout)
		defer cancel()
	}
	var lastErr error
	for i, n := 0, e.Count(); i < n; i++ {
		if err := ctx.Err(); err != nil {
			lastErr = err
			break
		}
		a := e.Pick()
		models, err := e.fetchModelsWith(ctx, a)
		if err == nil {
			return models, nil
		}
		lastErr = err
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("no %s accounts", e.Profile.ProviderID)
	}
	return nil, lastErr
}

func (e *Engine) fetchModelsWith(ctx context.Context, a *auth.Auth) ([]backend.Model, error) {
	if e.HTTP == nil {
		return nil, fmt.Errorf("no http client")
	}
	req, err := http.NewRequestWithContext(ctx, "GET", e.apiBase()+"/v3/config", nil)
	if err != nil {
		return nil, err
	}
	e.setModelHeaders(req, a)
	resp, err := e.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, backend.APIHTTPError(resp)
	}
	var cfg buddyConfig
	if err := json.NewDecoder(resp.Body).Decode(&cfg); err != nil {
		return nil, err
	}
	if cfg.Code != 0 {
		return nil, fmt.Errorf("%s config: code %d %s", e.Profile.ProviderID, cfg.Code, strings.TrimSpace(cfg.Msg))
	}
	models := cfg.agentModels(e.Profile.AgentName, e.Profile.FilterNonChat)
	if len(models) == 0 {
		return nil, fmt.Errorf("%s config: no %s models", e.Profile.ProviderID, e.Profile.AgentName)
	}
	return models, nil
}

func (e *Engine) setModelHeaders(req *http.Request, a *auth.Auth) {
	req.Header.Set("Authorization", "Bearer "+a.AccessToken)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.Header.Set("X-Request-ID", backend.NewID(""))
	req.Header.Set("X-Domain", domain(e.apiBase(), e.profileDomain()))
	req.Header.Set("User-Agent", e.Profile.UserAgent)
	req.Header.Set("X-Product", "SaaS")
	e.setIDEHeaders(req)
	if a.AccountID != "" {
		req.Header.Set("X-User-Id", a.AccountID)
	}
}

// setIDEHeaders sends the app-identity header set on discovery when
// the profile carries an IDE version. Profiles without one
// (CodeBuddy) send exactly the headers they always sent.
func (e *Engine) setIDEHeaders(req *http.Request) {
	if e.Profile.IDEVersion == "" {
		return
	}
	req.Header.Set("X-IDE-Type", "CLI")
	req.Header.Set("X-IDE-Name", "CLI")
	req.Header.Set("X-IDE-Version", e.Profile.IDEVersion)
}

// ideVersion is the X-IDE-Version sent on chat: the profile value
// when set, else CodeBuddy's historical "1.0.7".
func (e *Engine) ideVersion() string {
	if e.Profile.IDEVersion != "" {
		return e.Profile.IDEVersion
	}
	return "1.0.7"
}

type buddyConfig struct {
	Code int    `json:"code"`
	Msg  string `json:"msg"`
	Data *struct {
		Agents []struct {
			Name   string   `json:"name"`
			Models []string `json:"models"`
		} `json:"agents"`
		Models []buddyModelMeta `json:"models"`
	} `json:"data"`
}

type buddyModelMeta struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Disabled bool   `json:"disabled"`
	// Non-chat markers. Still unconfirmed after the 2026-12-15 live
	// spike: the successful catalog capture recorded the agent model
	// list, not data.models[] metadata fields, so which of these the
	// gateway actually sends (if any) is unknown. Only an explicit
	// marker drops an entry; absence keeps it.
	Type         string `json:"type"`
	Category     string `json:"category"`
	Kind         string `json:"kind"`
	Chat         *bool  `json:"chat"`
	SupportsChat *bool  `json:"supports_chat"`
	IsChat       *bool  `json:"is_chat"`
}

// nonChat reports whether catalog metadata explicitly marks an entry as
// unable to serve chat. Only explicit markers count: an entry with no
// marker stays listed, because catalog presence is not entitlement and
// chat errors remain authoritative.
func (m *buddyModelMeta) nonChat() bool {
	for _, flag := range []*bool{m.Chat, m.SupportsChat, m.IsChat} {
		if flag != nil && !*flag {
			return true
		}
	}
	for _, kind := range []string{m.Type, m.Category, m.Kind} {
		switch strings.ToLower(strings.TrimSpace(kind)) {
		case "image", "audio", "embedding", "embeddings", "completion",
			"completions", "tts", "asr", "video", "rerank", "reranker":
			return true
		}
	}
	return false
}

// agentModels resolves the named agent's model list against the catalog
// metadata, dropping disabled entries and, when filterNonChat is set,
// entries explicitly marked non-chat. Exact upstream IDs (including
// suffixes such as -sg) and upstream order are preserved.
func (c *buddyConfig) agentModels(agentName string, filterNonChat bool) []backend.Model {
	if c.Data == nil {
		return nil
	}
	names := make(map[string]string, len(c.Data.Models))
	disabled := make(map[string]bool, len(c.Data.Models))
	for i := range c.Data.Models {
		m := &c.Data.Models[i]
		names[m.ID] = m.Name
		disabled[m.ID] = m.Disabled || (filterNonChat && m.nonChat())
	}
	var ids []string
	for _, agent := range c.Data.Agents {
		if agent.Name == agentName {
			ids = agent.Models
			break
		}
	}
	if len(ids) == 0 {
		for _, m := range c.Data.Models {
			ids = append(ids, m.ID)
		}
	}
	out := make([]backend.Model, 0, len(ids))
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if id == "" || seen[id] || disabled[id] {
			continue
		}
		seen[id] = true
		name := names[id]
		if name == "" {
			name = id
		}
		out = append(out, backend.Model{ID: id, Name: name})
	}
	return out
}

func (e *Engine) HasModel(ctx context.Context, id string) bool {
	id = e.Profile.ModelID(id)
	models, err := e.Models(ctx)
	if err != nil {
		return true
	}
	for _, m := range models {
		if m.ID == id {
			return true
		}
	}
	return false
}

func (e *Engine) Complete(ctx context.Context, model, prompt string) (*backend.Result, error) {
	res, err := e.Chat(ctx, &backend.ChatRequest{Model: model, Messages: []backend.ChatMessage{{Role: "user", Content: prompt}}}, nil)
	if err != nil {
		return nil, err
	}
	return &backend.Result{Response: res.Content, Usage: res.Usage, Status: "SUCCESS"}, nil
}

func (e *Engine) Stream(ctx context.Context, model, prompt string, onDelta func(string)) (*backend.Result, error) {
	return backend.StreamViaChat(ctx, e, model, prompt, onDelta)
}

func (e *Engine) Chat(ctx context.Context, req *backend.ChatRequest, onDelta func(backend.ChatDelta)) (*backend.ChatResult, error) {
	model := req.Model
	if model == "" {
		model = e.Default()
	}
	payload := map[string]any{
		"model":    e.Profile.ModelID(model),
		"messages": e.messages(req.Messages),
		"stream":   true,
	}
	if tools := buddyTools(req.Tools); tools != nil {
		payload["tools"] = tools
	}
	if req.ToolChoice != nil {
		payload["tool_choice"] = req.ToolChoice
	}
	if req.Temperature != nil {
		payload["temperature"] = *req.Temperature
	}
	if req.MaxTokens != nil {
		payload["max_tokens"] = *req.MaxTokens
	}
	if req.ReasoningEffort != "" {
		payload["reasoning_effort"] = req.ReasoningEffort
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	var lastErr error
	for i, n := 0, e.Count(); i < n; i++ {
		a := e.Pick()
		result, started, err := e.chatStreamOnce(ctx, a, data, onDelta)
		e.Track(a, err)
		if err == nil {
			result.Account = a.Label()
			return result, nil
		}
		lastErr = err
		if started || ctx.Err() != nil {
			return nil, err
		}
		if !e.rotatable(err) {
			return nil, err
		}
		slog.Warn(e.Profile.ProviderID+" account failed, trying next", "email", a.Email, "err", err)
	}
	return nil, lastErr
}

// buddyMessages converts unified messages to the OpenAI wire format the
// /v2/chat/completions gateway accepts. Structured Anthropic-style tool_use
// blocks are rejected with "unsupported content type", so tool history is
// sent as assistant tool_calls plus role "tool" result messages.
func buddyMessages(msgs []backend.ChatMessage) []map[string]any {
	out := backend.OpenAIMessages(msgs, "system")
	// The gateway rejects any conversation not starting with a system prompt and
	// requires at least two messages, so synthesize a leading system turn.
	if len(out) > 0 && out[0]["role"] != "system" {
		out = append([]map[string]any{{"role": "system", "content": "You are a helpful assistant."}}, out...)
	}
	return out
}

func buddyTools(tools []backend.ToolDefinition) []map[string]any {
	return backend.OpenAITools(tools)
}

// rotatable reports whether a failed attempt may move to the next
// account: quota and auth failures always, plan-entitlement rejections
// only when the profile opts in. Malformed-request and strict-history
// rejections are terminal — every account would reject the same
// request — so they never rotate and never mark an account limited.
func (e *Engine) rotatable(err error) bool {
	if backend.IsQuotaError(err) || backend.IsAuthError(err) {
		return true
	}
	return e.Profile.RotateOnEntitlement &&
		backend.ClassifyError(err) == backend.ErrorClassProviderAccess
}

// messages converts unified messages to the gateway wire format,
// applying the strict-history normalization when the profile asks for
// it. Without the flag the conversion is exactly buddyMessages.
func (e *Engine) messages(msgs []backend.ChatMessage) []map[string]any {
	if !e.Profile.StrictHistory {
		return buddyMessages(msgs)
	}
	norm := strictHistory(msgs)
	wire := buddyMessages(norm)
	// Pass prior-turn reasoning back in reasoning_content. The
	// 2026-12-15 live spike showed upstream accepting reasoning
	// omitted and each of reasoning_content / reasoning / thinking
	// for deepseek-v4.1-flash, so this field is safe; it stays
	// because other models may be stricter.
	// buddyMessages maps each normalized message to one wire entry
	// (plus a possible synthesized system turn), so assistant turns
	// align in order.
	next := 0
	for _, m := range norm {
		if m.Role != "assistant" {
			continue
		}
		for next < len(wire) && wire[next]["role"] != "assistant" {
			next++
		}
		if next >= len(wire) {
			break
		}
		if m.Reasoning != "" {
			wire[next]["reasoning_content"] = m.Reasoning
		}
		next++
	}
	return wire
}

// strictHistory normalizes replayed history into strict tool-call
// sequencing: every assistant tool_calls entry is answered by its
// role:"tool" results before the next turn, and prior-turn reasoning
// the client supplied rides along for the wire conversion.
//
// Nothing is silently truncated. An orphaned tool result (no pending
// call with its ID) is folded into a user turn carrying its content,
// and a tool call the history never answered gets an explicit
// placeholder result instead of vanishing. The 2026-12-15 live
// spike accepted multi-turn text, a replayed tool round trip, and
// reasoning omitted or passed back, so the transform is a
// normalization safety net, not a single-turn workaround.
func strictHistory(msgs []backend.ChatMessage) []backend.ChatMessage {
	out := make([]backend.ChatMessage, 0, len(msgs))
	var pending []backend.ToolCall // calls awaiting a result, in order
	flushPending := func() {
		for _, tc := range pending {
			out = append(out, backend.ChatMessage{
				Role:       "tool",
				ToolCallID: tc.ID,
				Name:       tc.Name,
				Content:    "Tool call interrupted; no result was recorded.",
			})
		}
		pending = nil
	}
	for _, m := range msgs {
		switch m.Role {
		case "tool":
			idx := -1
			for i, tc := range pending {
				if tc.ID == m.ToolCallID {
					idx = i
					break
				}
			}
			if idx < 0 {
				// Orphaned or duplicate result: fold, never drop.
				label := m.Name
				if label == "" {
					label = m.ToolCallID
				}
				out = append(out, backend.ChatMessage{
					Role:    "user",
					Content: "Tool result (" + label + "): " + m.Content,
					Images:  m.Images,
				})
				continue
			}
			pending = append(pending[:idx], pending[idx+1:]...)
			out = append(out, m)
		case "assistant":
			flushPending()
			if m.Content == "" && len(m.ToolCalls) == 0 && m.Reasoning == "" {
				continue // empty turn carries no meaning to preserve
			}
			// Give ID-less calls a stable ID so their results and
			// placeholders reference the same call on the wire.
			for i := range m.ToolCalls {
				if m.ToolCalls[i].ID == "" {
					m.ToolCalls[i].ID = fmt.Sprintf("tool_%d", len(out))
				}
			}
			out = append(out, m)
			pending = append(pending, m.ToolCalls...)
		default:
			flushPending()
			out = append(out, m)
		}
	}
	flushPending()
	return out
}

// toolCallAcc accumulates streamed tool-call fragments without quadratic
// string concatenation.
type toolCallAcc struct {
	*backend.ToolCall
	args strings.Builder
}

type buddyChunk struct {
	// Code/Msg carry the gateway business envelope some error frames
	// use instead of an OpenAI error object.
	Code  json.RawMessage `json:"code"`
	Msg   string          `json:"msg"`
	Error *struct {
		Message string          `json:"message"`
		Code    json.RawMessage `json:"code"`
	} `json:"error"`
	Usage *struct {
		PromptTokens        int `json:"prompt_tokens"`
		CompletionTokens    int `json:"completion_tokens"`
		TotalTokens         int `json:"total_tokens"`
		PromptTokensDetails struct {
			CachedTokens int `json:"cached_tokens"`
		} `json:"prompt_tokens_details"`
		CompletionTokensDetails struct {
			ReasoningTokens int `json:"reasoning_tokens"`
		} `json:"completion_tokens_details"`
	} `json:"usage"`
	Choices []struct {
		Delta struct {
			Content string `json:"content"`
			// Reasoning deltas, when upstream sends them separately
			// instead of inlining them in content. Spike fixtures
			// carry an (empty) reasoning_content field on deltas;
			// no non-empty reasoning delta was observed.
			ReasoningContent string `json:"reasoning_content"`
			Reasoning        string `json:"reasoning"`
			ToolCalls        []struct {
				Index    int    `json:"index"`
				ID       string `json:"id"`
				Type     string `json:"type"`
				Function struct {
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
		} `json:"delta"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
}

func mapBuddyFinish(reason string) string {
	switch reason {
	case "", "stop":
		return "stop"
	case "length":
		return "length"
	case "tool_calls", "function_call":
		return "tool_calls"
	}
	return reason
}

// chatStreamOnce sends one upstream request. The gateway always answers with
// an OpenAI-style SSE stream even for non-streaming clients, so every response is
// parsed incrementally and aggregated here.
func (e *Engine) chatStreamOnce(ctx context.Context, a *auth.Auth, data []byte, onDelta func(backend.ChatDelta)) (*backend.ChatResult, bool, error) {
	req, err := http.NewRequestWithContext(ctx, "POST", e.apiBase()+"/v2/chat/completions", bytes.NewReader(data))
	if err != nil {
		return nil, false, err
	}
	e.setHeaders(req, a)
	resp, err := e.HTTP.Do(req)
	if err != nil {
		return nil, false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, false, e.upstreamError(resp)
	}
	var (
		full    strings.Builder
		usage   backend.Usage
		finish  string
		started bool
		all     []*toolCallAcc
		cur     = map[int]*toolCallAcc{}
	)
	reader := backend.AcquireSSEReader(resp.Body)
	defer backend.ReleaseSSEReader(reader)
	for {
		line, readErr := reader.ReadBytes('\n')
		trimmed := bytes.TrimSpace(line)
		if payload, ok := bytes.CutPrefix(trimmed, []byte("data:")); ok {
			payload = bytes.TrimSpace(payload)
			if !bytes.Equal(payload, []byte("[DONE]")) {
				var chunk buddyChunk
				if json.Unmarshal(payload, &chunk) == nil {
					if err := e.chunkError(&chunk); err != nil {
						return nil, started, err
					}
					for _, c := range chunk.Choices {
						if thinking := c.Delta.ReasoningContent + c.Delta.Reasoning; thinking != "" && e.Profile.StrictHistory {
							started = true
							if onDelta != nil {
								onDelta(backend.ChatDelta{Thinking: thinking})
							}
						}
						if c.Delta.Content != "" {
							full.WriteString(c.Delta.Content)
							started = true
							if onDelta != nil {
								onDelta(backend.ChatDelta{Content: c.Delta.Content})
							}
						}
						for _, tc := range c.Delta.ToolCalls {
							acc := cur[tc.Index]
							// The gateway reuses index 0 for parallel calls; a fresh
							// non-empty ID starts a new accumulator.
							if acc == nil || (tc.ID != "" && acc.ID != "" && tc.ID != acc.ID) {
								acc = &toolCallAcc{ToolCall: &backend.ToolCall{Type: "function"}}
								cur[tc.Index] = acc
								all = append(all, acc)
							}
							if tc.ID != "" {
								acc.ID = tc.ID
							}
							if tc.Type != "" {
								acc.Type = tc.Type
							}
							if tc.Function.Name != "" {
								acc.Name = tc.Function.Name
							}
							acc.args.WriteString(tc.Function.Arguments)
						}
						if c.FinishReason != "" {
							finish = c.FinishReason
						}
					}
					if chunk.Usage != nil {
						u := chunk.Usage
						usage = backend.Usage{
							InputTokens:     u.PromptTokens,
							OutputTokens:    u.CompletionTokens,
							ThinkingTokens:  u.CompletionTokensDetails.ReasoningTokens,
							CacheReadTokens: u.PromptTokensDetails.CachedTokens,
							TotalTokens:     u.TotalTokens,
						}
					}
				}
			}
		} else if e.Profile.StrictHistory && bytes.HasPrefix(trimmed, []byte("{")) {
			// A strict-history rejection may arrive as a bare JSON
			// business envelope on a 200 instead of an SSE frame.
			var chunk buddyChunk
			if json.Unmarshal(trimmed, &chunk) == nil {
				if err := e.chunkError(&chunk); err != nil {
					return nil, started, err
				}
			}
		}
		if readErr != nil {
			break
		}
	}
	if ctx.Err() != nil {
		return nil, started, ctx.Err()
	}
	toolCalls := make([]backend.ToolCall, 0, len(all))
	for _, acc := range all {
		tc := *acc.ToolCall
		tc.Arguments = acc.args.String()
		if tc.ID == "" {
			tc.ID = backend.NewID("call_")
		}
		if tc.Arguments == "" {
			tc.Arguments = "{}"
		}
		toolCalls = append(toolCalls, tc)
		started = true
		if onDelta != nil {
			onDelta(backend.ChatDelta{ToolCalls: []backend.ToolCall{tc}})
		}
	}
	reason := mapBuddyFinish(finish)
	if len(toolCalls) > 0 {
		reason = "tool_calls"
	}
	return &backend.ChatResult{Content: full.String(), ToolCalls: toolCalls, Usage: usage, FinishReason: reason}, started, nil
}

// strictHistoryCodes are the gateway business codes for rejected
// request shape/history. They classify as malformed-request
// terminal: no account rotation (every account rejects the same
// request), never quota/auth, and the upstream code stays in the
// surfaced message so operators recognize the class. Live spike
// 2026-12-15 confirmed 11128 (missing conversation headers) and
// 11101 (non-stream); 11148/11155 were not reproduced — replayed
// history was accepted — and stay mapped defensively.
var strictHistoryCodes = map[string]string{
	"11148": "tool_call_sequence_broken",
	"11155": "reasoning_content_required",
	"11128": "illegal_api_invocation",
	"11101": "non_stream_rejected",
}

// businessCode normalizes a JSON business code that may arrive as a
// number (11148) or a string ("11148").
func businessCode(raw json.RawMessage) string {
	s := strings.Trim(strings.TrimSpace(string(raw)), `"`)
	if s == "0" || s == "null" {
		return ""
	}
	return s
}

// strictError builds the terminal error for a strict-history code, or
// nil when the code is not one. The 400 status classifies it as a
// client error downstream: not retryable, no combo failover masking.
func (e *Engine) strictError(code, msg string) error {
	label, ok := strictHistoryCodes[code]
	if !ok || !e.Profile.StrictHistory {
		return nil
	}
	msg = strings.Join(strings.Fields(msg), " ")
	if len(msg) > 200 {
		msg = msg[:200] + "..."
	}
	text := fmt.Sprintf("%s: upstream rejected the request (code %s %s)",
		e.Profile.ProviderID, code, label)
	if msg != "" {
		text += ": " + msg
	}
	return &backend.HTTPError{Status: http.StatusBadRequest, Message: text}
}

// chunkError extracts an error from one streamed frame: a strict
// business code (top-level or inside the error object) maps terminal,
// any other error object keeps the historical provider-prefixed form.
func (e *Engine) chunkError(chunk *buddyChunk) error {
	if err := e.strictError(businessCode(chunk.Code), chunk.Msg); err != nil {
		return err
	}
	if chunk.Error != nil {
		if err := e.strictError(businessCode(chunk.Error.Code), chunk.Error.Message); err != nil {
			return err
		}
		if chunk.Error.Message != "" {
			return fmt.Errorf("%s: %s", e.Profile.ProviderID, chunk.Error.Message)
		}
	}
	return nil
}

// upstreamError converts a non-200 chat response. Strict-history codes
// hiding in the business envelope map terminal; everything else keeps
// the shared HTTP error shape and classification.
func (e *Engine) upstreamError(resp *http.Response) error {
	if !e.Profile.StrictHistory {
		return backend.APIHTTPError(resp)
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))
	var envelope struct {
		Code  json.RawMessage `json:"code"`
		Msg   string          `json:"msg"`
		Error *struct {
			Message string          `json:"message"`
			Code    json.RawMessage `json:"code"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &envelope) == nil {
		if err := e.strictError(businessCode(envelope.Code), envelope.Msg); err != nil {
			return err
		}
		if envelope.Error != nil {
			if err := e.strictError(businessCode(envelope.Error.Code), envelope.Error.Message); err != nil {
				return err
			}
		}
	}
	resp.Body = io.NopCloser(bytes.NewReader(body))
	return backend.APIHTTPError(resp)
}

func (e *Engine) setHeaders(req *http.Request, a *auth.Auth) {
	req.Header.Set("Authorization", "Bearer "+a.AccessToken)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream, application/json")
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.Header.Set("X-Conversation-ID", backend.UUID())
	req.Header.Set("X-Conversation-Request-ID", backend.NewID(""))
	req.Header.Set("X-Conversation-Message-ID", backend.NewID(""))
	req.Header.Set("X-Request-ID", backend.NewID(""))
	req.Header.Set("X-Agent-Intent", "craft")
	req.Header.Set("X-IDE-Type", "CLI")
	req.Header.Set("X-IDE-Name", "CLI")
	req.Header.Set("X-IDE-Version", e.ideVersion())
	req.Header.Set("X-Domain", domain(e.apiBase(), e.profileDomain()))
	req.Header.Set("User-Agent", e.Profile.UserAgent)
	req.Header.Set("X-Product", "SaaS")
	userID := a.AccountID
	if userID == "" {
		userID = "anonymous"
	}
	req.Header.Set("X-User-Id", userID)
}

// profileDomain is the X-Domain value for the profile's own host.
func (e *Engine) profileDomain() string {
	return domain(e.Profile.BaseURL, "")
}

// domain extracts the host from a base URL for the X-Domain header,
// falling back when the URL carries no recognizable host.
func domain(base, fallback string) string {
	rest, ok := strings.CutPrefix(base, "https://")
	if !ok {
		rest, ok = strings.CutPrefix(base, "http://")
	}
	if !ok {
		return fallback
	}
	if i := strings.IndexAny(rest, "/:"); i >= 0 {
		rest = rest[:i]
	}
	if rest == "" {
		return fallback
	}
	return rest
}

type buddyAuthState struct {
	Code int    `json:"code"`
	Msg  string `json:"msg"`
	Data *struct {
		State   string `json:"state"`
		AuthURL string `json:"authUrl"`
	} `json:"data"`
}

type buddyTokenData struct {
	Code int    `json:"code"`
	Msg  string `json:"msg"`
	Data *struct {
		AccessToken  string `json:"accessToken"`
		TokenType    string `json:"tokenType"`
		ExpiresIn    int    `json:"expiresIn"`
		RefreshToken string `json:"refreshToken"`
		Scope        string `json:"scope"`
		Domain       string `json:"domain"`
	} `json:"data"`
}

// buddyClaims decodes the payload of a JWT-encoded access token.
func buddyClaims(token string) (email, subject string, expiry time.Time) {
	parts := strings.Split(token, ".")
	if len(parts) < 2 {
		return "", "", time.Time{}
	}
	payload := parts[1]
	if pad := len(payload) % 4; pad != 0 {
		payload += strings.Repeat("=", 4-pad)
	}
	raw, err := base64.URLEncoding.DecodeString(payload)
	if err != nil {
		return "", "", time.Time{}
	}
	var claims struct {
		Email             string `json:"email"`
		PreferredUsername string `json:"preferred_username"`
		Sub               string `json:"sub"`
		Exp               int64  `json:"exp"`
	}
	if json.Unmarshal(raw, &claims) != nil {
		return "", "", time.Time{}
	}
	email = claims.Email
	if email == "" {
		email = claims.PreferredUsername
	}
	if claims.Exp > 0 {
		expiry = time.Unix(claims.Exp, 0)
	}
	return email, claims.Sub, expiry
}

// NewSignInEngine builds an engine that can only run sign-in: it holds no
// accounts, so it must not be registered as a serving backend. The panel
// login framework uses it to onboard the first account of a provider that
// has none yet; on completion the caller builds the real engine with
// NewEngine over the stored accounts.
func NewSignInEngine(profile Profile, store auth.AuthStore) *Engine {
	e := &Engine{Profile: profile, Store: store, HTTP: backend.NewHTTPClient()}
	e.Init(store, profile.ProviderID, nil)
	e.catalog = backend.NewCatalog(profile.ProviderID, 5*time.Minute, e.fetchModels)
	return e
}

// StartSignIn asks upstream for a sign-in state and auth URL pair. The
// state is a single-use secret: callers keep it server-side, hand the
// auth URL to the operator exactly once, and never log either value.
func (e *Engine) StartSignIn(ctx context.Context) (state, authURL string, err error) {
	nonce := backend.NewID("")
	stateURL := e.apiBase() + "/v2/plugin/auth/state?platform=CLI&nonce=" + nonce
	body, _ := json.Marshal(map[string]string{"nonce": nonce})
	req, err := http.NewRequestWithContext(ctx, "POST", stateURL, bytes.NewReader(body))
	if err != nil {
		return "", "", err
	}
	e.authHeaders(req, false)
	resp, err := e.HTTP.Do(req)
	if err != nil {
		// The transport error embeds the request URL (nonce included);
		// never propagate it into logs or API responses.
		return "", "", fmt.Errorf("%s auth state: upstream unreachable", e.Profile.ProviderID)
	}
	var st buddyAuthState
	err = json.NewDecoder(resp.Body).Decode(&st)
	resp.Body.Close()
	if err != nil {
		return "", "", fmt.Errorf("%s auth state: malformed upstream response", e.Profile.ProviderID)
	}
	if resp.StatusCode != http.StatusOK || st.Code != 0 || st.Data == nil || st.Data.State == "" || st.Data.AuthURL == "" {
		return "", "", fmt.Errorf("%s auth state: %s (code %d)", e.Profile.ProviderID, strings.TrimSpace(st.Msg), st.Code)
	}
	return st.Data.State, st.Data.AuthURL, nil
}

// PollSignIn checks the token endpoint once for a pending sign-in. A
// non-zero upstream code (or a success code without a token yet) means
// the operator has not finished signing in: done is false and err is
// nil. Transport failures and malformed responses are errors; their
// messages never carry the state or the request URL.
func (e *Engine) PollSignIn(ctx context.Context, state string) (account *auth.Auth, done bool, err error) {
	tokenURL := e.apiBase() + "/v2/plugin/auth/token?state=" + state
	req, err := http.NewRequestWithContext(ctx, "GET", tokenURL, nil)
	if err != nil {
		return nil, false, err
	}
	e.authHeaders(req, true)
	resp, err := e.HTTP.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, false, ctx.Err()
		}
		return nil, false, fmt.Errorf("%s sign-in poll: upstream unreachable", e.Profile.ProviderID)
	}
	var tok buddyTokenData
	err = json.NewDecoder(resp.Body).Decode(&tok)
	resp.Body.Close()
	if err != nil {
		return nil, false, fmt.Errorf("%s sign-in poll: malformed upstream response", e.Profile.ProviderID)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, false, fmt.Errorf("%s sign-in poll: upstream HTTP %d", e.Profile.ProviderID, resp.StatusCode)
	}
	if tok.Code != 0 || tok.Data == nil || tok.Data.AccessToken == "" {
		return nil, false, nil
	}
	acct := &auth.Auth{Provider: e.Profile.ProviderID, AccessToken: tok.Data.AccessToken, RefreshToken: tok.Data.RefreshToken}
	acct.Email, acct.AccountID, acct.Expiry = buddyClaims(tok.Data.AccessToken)
	if acct.Expiry.IsZero() && tok.Data.ExpiresIn > 0 {
		acct.Expiry = time.Now().Add(time.Duration(tok.Data.ExpiresIn) * time.Second)
	}
	if acct.AccountID == "" {
		acct.AccountID = tok.Data.Domain
	}
	return acct, true, nil
}

// StoreSignInAccount persists a completed sign-in under the profile's
// provider ID and returns the account label (never the credential). An
// account minted for another provider is refused: a sign-in attempt for
// one gateway must never store credentials under another gateway's name.
// Re-login with the same email replaces that account in place; other
// providers' accounts in the store are untouched.
func (e *Engine) StoreSignInAccount(acct *auth.Auth) (label string, err error) {
	label, _, err = e.storeSignInAccount(acct)
	return label, err
}

func (e *Engine) storeSignInAccount(acct *auth.Auth) (label string, total int, err error) {
	if acct == nil || acct.Provider != e.Profile.ProviderID {
		return "", 0, fmt.Errorf("%s sign-in: refusing to store an account for another provider", e.Profile.ProviderID)
	}
	existing, _ := e.Store.Load()
	own := make([]*auth.Auth, 0, len(existing)+1)
	for _, a := range existing {
		if a.Provider == e.Profile.ProviderID {
			own = append(own, a)
		}
	}
	merged := false
	for i, a := range own {
		if acct.Email != "" && strings.EqualFold(a.Email, acct.Email) {
			own[i] = acct
			merged = true
			break
		}
	}
	if !merged {
		own = append(own, acct)
	}
	e.Replace(own)
	if err := e.Store.Save(own); err != nil {
		return "", 0, err
	}
	name := acct.Email
	if name == "" {
		name = acct.AccountID
	}
	return name, len(own), nil
}

// Login starts the CLI device flow: fetch a state/auth URL pair, then
// poll the token endpoint until the browser sign-in completes. The
// account is stored under the profile's provider ID.
func (e *Engine) Login(ctx context.Context) error {
	state, authURL, err := e.StartSignIn(ctx)
	if err != nil {
		return err
	}

	fmt.Println("Open this URL to sign in to " + e.Profile.DisplayName + ":\n\n" + authURL + "\n")
	auth.OpenBrowser(authURL)

	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	interval := e.PollInterval
	if interval <= 0 {
		interval = 5 * time.Second
	}
	var acct *auth.Auth
	for {
		var done bool
		acct, done, err = e.PollSignIn(ctx, state)
		if err != nil {
			if ctx.Err() != nil {
				return fmt.Errorf("login timed out")
			}
			return err
		}
		if done {
			break
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("login timed out")
		case <-time.After(interval):
		}
	}

	name, total, err := e.storeSignInAccount(acct)
	if err != nil {
		return err
	}
	fmt.Printf("Logged in as %s\n%d account(s) stored in %s\n", name, total, e.Store.Path)
	return nil
}

func (e *Engine) authHeaders(req *http.Request, poll bool) {
	req.Header.Set("Accept", "application/json, text/plain, */*")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Cache-Control", "no-cache")
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.Header.Set("X-Request-ID", backend.NewID(""))
	req.Header.Set("X-No-Authorization", "true")
	req.Header.Set("X-No-User-Id", "true")
	req.Header.Set("X-No-Enterprise-Id", "true")
	req.Header.Set("X-No-Department-Info", "true")
	req.Header.Set("X-Domain", e.profileDomain())
	if poll {
		req.Header.Del("Content-Type")
		span := backend.NewID("")
		req.Header.Set("b3", req.Header.Get("X-Request-ID")+"-"+span+"-1-")
		req.Header.Set("X-B3-TraceId", req.Header.Get("X-Request-ID"))
		req.Header.Set("X-B3-SpanId", span)
		req.Header.Set("X-B3-Sampled", "1")
	}
	req.Header.Set("User-Agent", e.Profile.UserAgent)
	req.Header.Set("X-Product", "SaaS")
}
