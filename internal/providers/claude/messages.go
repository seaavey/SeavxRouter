package claude

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"strings"

	"seavxrouter/internal/backend"
)

// buildMessagesRequest converts a unified chat request into an Anthropic
// Messages request body. It always asks for a stream.
func buildMessagesRequest(model string, req *backend.ChatRequest) map[string]any {
	system, msgs := toAnthropicMessages(req.Messages)
	maxTokens := defaultMaxTokens
	if req.MaxTokens != nil && *req.MaxTokens > 0 {
		maxTokens = *req.MaxTokens
	}
	payload := map[string]any{
		"model":      model,
		"max_tokens": maxTokens,
		"messages":   msgs,
		"stream":     true,
	}
	if system != "" {
		payload["system"] = system
	}
	if tools := toAnthropicTools(req.Tools); len(tools) > 0 {
		payload["tools"] = tools
		if choice := toAnthropicToolChoice(req.ToolChoice); choice != nil {
			payload["tool_choice"] = choice
		}
	}
	if req.Temperature != nil {
		// Anthropic accepts 0-1; the unified contract allows up to 2.
		t := *req.Temperature
		if t > 1 {
			t = 1
		}
		if t < 0 {
			t = 0
		}
		payload["temperature"] = t
	}
	return payload
}

// toAnthropicMessages folds system/developer turns into one system string and
// maps the rest onto alternating user/assistant messages. Adjacent turns with
// the same role are merged, because a tool result must sit in the user turn
// right after the tool_use it answers.
func toAnthropicMessages(msgs []backend.ChatMessage) (string, []map[string]any) {
	var system []string
	out := make([]map[string]any, 0, len(msgs))
	add := func(role string, blocks ...map[string]any) {
		if len(blocks) == 0 {
			return
		}
		if n := len(out); n > 0 && out[n-1]["role"] == role {
			content := out[n-1]["content"].([]map[string]any)
			out[n-1]["content"] = append(content, blocks...)
			return
		}
		out = append(out, map[string]any{"role": role, "content": blocks})
	}
	for _, m := range msgs {
		switch m.Role {
		case "system", "developer":
			if m.Content != "" {
				system = append(system, m.Content)
			}
		case "assistant":
			var blocks []map[string]any
			if m.Content != "" {
				blocks = append(blocks, textBlock(m.Content))
			}
			for _, tc := range m.ToolCalls {
				blocks = append(blocks, map[string]any{
					"type":  "tool_use",
					"id":    tc.ID,
					"name":  tc.Name,
					"input": toolInput(tc.Arguments),
				})
			}
			add("assistant", blocks...)
		case "tool":
			add("user", map[string]any{
				"type":        "tool_result",
				"tool_use_id": m.ToolCallID,
				"content":     m.Content,
			})
		default:
			add("user", userBlocks(m)...)
		}
	}
	return strings.Join(system, "\n\n"), out
}

func textBlock(text string) map[string]any {
	return map[string]any{"type": "text", "text": text}
}

// userBlocks skips empty text, which the Messages API rejects.
func userBlocks(m backend.ChatMessage) []map[string]any {
	var blocks []map[string]any
	if m.Content != "" {
		blocks = append(blocks, textBlock(m.Content))
	}
	for _, img := range m.Images {
		blocks = append(blocks, imageBlock(img))
	}
	return blocks
}

func imageBlock(img backend.ImagePart) map[string]any {
	if img.URL != "" {
		return map[string]any{
			"type":   "image",
			"source": map[string]any{"type": "url", "url": img.URL},
		}
	}
	mime := img.MIMEType
	if mime == "" {
		mime = "image/png"
	}
	return map[string]any{
		"type": "image",
		"source": map[string]any{
			"type":       "base64",
			"media_type": mime,
			"data":       img.Data,
		},
	}
}

// toolInput returns tool arguments as a JSON object. The Messages API needs
// an object, so anything else becomes {}.
func toolInput(args string) json.RawMessage {
	args = strings.TrimSpace(args)
	if !strings.HasPrefix(args, "{") || !json.Valid([]byte(args)) {
		return json.RawMessage("{}")
	}
	return json.RawMessage(args)
}

func toAnthropicTools(tools []backend.ToolDefinition) []map[string]any {
	out := make([]map[string]any, 0, len(tools))
	for _, t := range tools {
		schema := t.Parameters
		if schema == nil {
			schema = map[string]any{"type": "object", "properties": map[string]any{}}
		}
		tool := map[string]any{"name": t.Name, "input_schema": schema}
		if t.Description != "" {
			tool["description"] = t.Description
		}
		out = append(out, tool)
	}
	return out
}

// toAnthropicToolChoice maps the OpenAI-shaped tool_choice the router passes
// through. Unknown shapes return nil, which leaves the API default in place.
func toAnthropicToolChoice(v any) map[string]any {
	switch c := v.(type) {
	case string:
		switch strings.ToLower(strings.TrimSpace(c)) {
		case "auto":
			return map[string]any{"type": "auto"}
		case "required", "any":
			return map[string]any{"type": "any"}
		case "none":
			return map[string]any{"type": "none"}
		}
	case map[string]any:
		if fn, ok := c["function"].(map[string]any); ok {
			if name, _ := fn["name"].(string); name != "" {
				return map[string]any{"type": "tool", "name": name}
			}
		}
	}
	return nil
}

// stream folds one Messages SSE response into a ChatResult, emitting deltas
// as they arrive. started records whether any output reached the caller,
// which decides whether a retry on another account is still safe.
type stream struct {
	onDelta func(backend.ChatDelta)
	started bool
	done    bool

	text    strings.Builder
	calls   []*toolUse
	byIndex map[int]*toolUse

	finish                               string
	input, cacheRead, cacheWrite, output int
}

// toolUse accumulates one streamed tool_use block. The call is sealed once,
// so a generated ID is the same in the delta and in the final result.
type toolUse struct {
	id, name string
	args     strings.Builder
	sealed   bool
	final    backend.ToolCall
}

func (t *toolUse) call() backend.ToolCall {
	if !t.sealed {
		args := strings.TrimSpace(t.args.String())
		if args == "" {
			args = "{}"
		}
		id := t.id
		if id == "" {
			id = backend.NewID("call_")
		}
		t.final = backend.ToolCall{ID: id, Type: "function", Name: t.name, Arguments: args}
		t.sealed = true
	}
	return t.final
}

type usageBlock struct {
	InputTokens              int `json:"input_tokens"`
	OutputTokens             int `json:"output_tokens"`
	CacheCreationInputTokens int `json:"cache_creation_input_tokens"`
	CacheReadInputTokens     int `json:"cache_read_input_tokens"`
}

type streamEvent struct {
	Type    string `json:"type"`
	Index   int    `json:"index"`
	Message *struct {
		Usage *usageBlock `json:"usage"`
	} `json:"message"`
	ContentBlock *struct {
		Type string `json:"type"`
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"content_block"`
	Delta *struct {
		Type        string `json:"type"`
		Text        string `json:"text"`
		PartialJSON string `json:"partial_json"`
		Thinking    string `json:"thinking"`
		StopReason  string `json:"stop_reason"`
	} `json:"delta"`
	Usage *usageBlock `json:"usage"`
	Error *struct {
		Type    string `json:"type"`
		Message string `json:"message"`
	} `json:"error"`
}

// read consumes the SSE body. A stream that ends before message_stop was cut
// off, so it is an error rather than a truncated answer recorded as success.
func (s *stream) read(reader *bufio.Reader) error {
	for {
		line, readErr := reader.ReadBytes('\n')
		if payload, ok := bytes.CutPrefix(bytes.TrimSpace(line), []byte("data:")); ok {
			var ev streamEvent
			if json.Unmarshal(bytes.TrimSpace(payload), &ev) == nil {
				if err := s.handle(&ev); err != nil {
					return err
				}
			}
		}
		if readErr != nil {
			if readErr == io.EOF {
				break
			}
			return readErr
		}
	}
	if !s.done {
		return &backend.StreamError{Provider: "claude", Message: "stream ended before message_stop"}
	}
	return nil
}

func (s *stream) handle(ev *streamEvent) error {
	switch ev.Type {
	case "message_start":
		if ev.Message != nil && ev.Message.Usage != nil {
			s.absorb(ev.Message.Usage)
		}
	case "content_block_start":
		if cb := ev.ContentBlock; cb != nil && cb.Type == "tool_use" {
			tu := &toolUse{id: cb.ID, name: cb.Name}
			if s.byIndex == nil {
				s.byIndex = map[int]*toolUse{}
			}
			s.byIndex[ev.Index] = tu
			s.calls = append(s.calls, tu)
			s.started = true
		}
	case "content_block_delta":
		if ev.Delta == nil {
			return nil
		}
		switch ev.Delta.Type {
		case "text_delta":
			if ev.Delta.Text != "" {
				s.text.WriteString(ev.Delta.Text)
				s.emit(backend.ChatDelta{Content: ev.Delta.Text})
			}
		case "thinking_delta":
			if ev.Delta.Thinking != "" {
				s.emit(backend.ChatDelta{Thinking: ev.Delta.Thinking})
			}
		case "input_json_delta":
			if tu := s.byIndex[ev.Index]; tu != nil {
				tu.args.WriteString(ev.Delta.PartialJSON)
			}
		}
	case "content_block_stop":
		if tu := s.byIndex[ev.Index]; tu != nil {
			delete(s.byIndex, ev.Index)
			s.emit(backend.ChatDelta{ToolCalls: []backend.ToolCall{tu.call()}})
		}
	case "message_delta":
		if ev.Delta != nil && ev.Delta.StopReason != "" {
			s.finish = ev.Delta.StopReason
		}
		if ev.Usage != nil {
			s.absorb(ev.Usage)
		}
	case "message_stop":
		s.done = true
	case "error":
		msg := "stream error"
		if ev.Error != nil && ev.Error.Message != "" {
			msg = ev.Error.Message
		}
		return &backend.StreamError{Provider: "claude", Message: msg}
	}
	return nil
}

// absorb keeps the latest non-zero token counts. message_start reports input
// and a first output estimate; message_delta reports the final output count.
func (s *stream) absorb(u *usageBlock) {
	if u.InputTokens > 0 {
		s.input = u.InputTokens
	}
	if u.CacheReadInputTokens > 0 {
		s.cacheRead = u.CacheReadInputTokens
	}
	if u.CacheCreationInputTokens > 0 {
		s.cacheWrite = u.CacheCreationInputTokens
	}
	if u.OutputTokens > 0 {
		s.output = u.OutputTokens
	}
}

// emit reports a delta. Any delta counts as delivered output.
func (s *stream) emit(d backend.ChatDelta) {
	s.started = true
	if s.onDelta != nil {
		s.onDelta(d)
	}
}

// usage reports input the way the router expects: the cached part is a
// subset of InputTokens, so cost math can split it out. Cache-write tokens
// are folded into input and billed at the plain input rate, which is an
// approximation the price table cannot express.
func (s *stream) usage() backend.Usage {
	in := s.input + s.cacheWrite + s.cacheRead
	return backend.Usage{
		InputTokens:     in,
		OutputTokens:    s.output,
		CacheReadTokens: s.cacheRead,
		TotalTokens:     in + s.output,
	}
}

func (s *stream) finishReason() string {
	if len(s.calls) > 0 {
		return "tool_calls"
	}
	if s.finish == "max_tokens" {
		return "length"
	}
	return "stop"
}

func (s *stream) result() *backend.ChatResult {
	calls := make([]backend.ToolCall, 0, len(s.calls))
	for _, tu := range s.calls {
		calls = append(calls, tu.call())
	}
	return &backend.ChatResult{
		Content:      s.text.String(),
		ToolCalls:    calls,
		Usage:        s.usage(),
		FinishReason: s.finishReason(),
	}
}
