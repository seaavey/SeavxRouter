package completions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"seavxrouter/internal/backend"
)

// --- POST /v1/messages (Anthropic Messages API) ---

type anthropicTool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"input_schema"`
}

type anthropicMessage struct {
	Role    string          `json:"role"`
	Content json.RawMessage `json:"content"`
}

type anthropicRequest struct {
	Model       string             `json:"model"`
	System      json.RawMessage    `json:"system"`
	Messages    []anthropicMessage `json:"messages"`
	Tools       []anthropicTool    `json:"tools"`
	Stream      bool               `json:"stream"`
	MaxTokens   *int               `json:"max_tokens"`
	Temperature *float64           `json:"temperature"`
}

type anthropicBlock struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	Thinking  string          `json:"thinking"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"`
	Source    *struct {
		Type      string `json:"type"`
		MediaType string `json:"media_type"`
		Data      string `json:"data"`
		URL       string `json:"url"`
	} `json:"source"`
}

func anthropicImage(bl anthropicBlock) (backend.ImagePart, error) {
	if bl.Source == nil {
		return backend.ImagePart{}, &apiError{http.StatusBadRequest, "image block is missing source", "invalid_request_error", "invalid_content"}
	}
	switch bl.Source.Type {
	case "base64":
		if bl.Source.MediaType == "" || bl.Source.Data == "" {
			return backend.ImagePart{}, &apiError{http.StatusBadRequest, "base64 image source requires media_type and data", "invalid_request_error", "invalid_content"}
		}
		if !strings.HasPrefix(bl.Source.MediaType, "image/") {
			return backend.ImagePart{}, &apiError{http.StatusBadRequest, "unsupported image media type: " + bl.Source.MediaType, "invalid_request_error", "unsupported_content"}
		}
		return backend.ImagePart{MIMEType: bl.Source.MediaType, Data: bl.Source.Data}, nil
	case "url":
		if bl.Source.URL == "" {
			return backend.ImagePart{}, &apiError{http.StatusBadRequest, "url image source requires url", "invalid_request_error", "invalid_content"}
		}
		return backend.ImagePart{URL: bl.Source.URL}, nil
	default:
		return backend.ImagePart{}, &apiError{http.StatusBadRequest, "unsupported image source type: " + bl.Source.Type, "invalid_request_error", "unsupported_content"}
	}
}

func parseAnthropicSystem(raw json.RawMessage) (string, error) {
	if len(raw) == 0 {
		return "", nil
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s, nil
	}
	var blocks []anthropicBlock
	if err := json.Unmarshal(raw, &blocks); err != nil {
		return "", &apiError{http.StatusBadRequest, "system must be a string or an array of text blocks", "invalid_request_error", "invalid_system"}
	}
	var b strings.Builder
	for _, bl := range blocks {
		if bl.Type == "text" {
			b.WriteString(bl.Text)
		}
	}
	return b.String(), nil
}

func parseToolResultContent(raw json.RawMessage) (string, []backend.ImagePart, error) {
	if len(raw) == 0 {
		return "", nil, nil
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s, nil, nil
	}
	var blocks []anthropicBlock
	if json.Unmarshal(raw, &blocks) != nil {
		return string(raw), nil, nil
	}
	var b strings.Builder
	var images []backend.ImagePart
	for _, bl := range blocks {
		switch bl.Type {
		case "text":
			b.WriteString(bl.Text)
		case "image":
			img, err := anthropicImage(bl)
			if err != nil {
				return "", nil, err
			}
			images = append(images, img)
		}
	}
	return b.String(), images, nil
}

// anthropicToMessages converts Anthropic messages into unified chat messages,
// mapping assistant tool_use blocks to ToolCalls and user tool_result blocks to
// tool results (resolving the function name from the originating tool_use id).
func anthropicToMessages(msgs []anthropicMessage) ([]backend.ChatMessage, error) {
	var out []backend.ChatMessage
	toolNames := map[string]string{}
	for _, m := range msgs {
		var s string
		if json.Unmarshal(m.Content, &s) == nil {
			out = append(out, backend.ChatMessage{Role: m.Role, Content: s})
			continue
		}
		var blocks []anthropicBlock
		if err := json.Unmarshal(m.Content, &blocks); err != nil {
			return nil, &apiError{http.StatusBadRequest, "content must be a string or an array of content blocks", "invalid_request_error", "invalid_content"}
		}
		if m.Role == "assistant" {
			cm := backend.ChatMessage{Role: "assistant"}
			var text strings.Builder
			var thinking strings.Builder
			for _, bl := range blocks {
				switch bl.Type {
				case "text":
					text.WriteString(bl.Text)
				case "thinking":
					// Keep prior-turn reasoning: some gateways reject
					// replayed history without it.
					thinking.WriteString(bl.Thinking)
				case "tool_use":
					args := "{}"
					if len(bl.Input) > 0 {
						args = string(bl.Input)
					}
					cm.ToolCalls = append(cm.ToolCalls, backend.ToolCall{ID: bl.ID, Type: "function", Name: bl.Name, Arguments: args})
					toolNames[bl.ID] = bl.Name
				}
			}
			cm.Content = text.String()
			cm.Reasoning = thinking.String()
			out = append(out, cm)
			continue
		}
		var text strings.Builder
		var images []backend.ImagePart
		var results []backend.ChatMessage
		for _, bl := range blocks {
			switch bl.Type {
			case "text":
				text.WriteString(bl.Text)
			case "image":
				img, err := anthropicImage(bl)
				if err != nil {
					return nil, err
				}
				images = append(images, img)
			case "tool_result":
				resultText, resultImages, err := parseToolResultContent(bl.Content)
				if err != nil {
					return nil, err
				}
				results = append(results, backend.ChatMessage{
					Role:       "tool",
					ToolCallID: bl.ToolUseID,
					Name:       toolNames[bl.ToolUseID],
					Content:    resultText,
				})
				images = append(images, resultImages...)
			}
		}
		out = append(out, results...)
		if text.Len() > 0 || len(images) > 0 {
			out = append(out, backend.ChatMessage{Role: "user", Content: text.String(), Images: images})
		}
	}
	return out, nil
}

func buildAnthropicChatRequest(req anthropicRequest, model string) (*backend.ChatRequest, error) {
	cr := &backend.ChatRequest{Model: model, Stream: req.Stream, MaxTokens: req.MaxTokens, Temperature: req.Temperature}
	sys, err := parseAnthropicSystem(req.System)
	if err != nil {
		return nil, err
	}
	if sys != "" {
		cr.Messages = append(cr.Messages, backend.ChatMessage{Role: "system", Content: sys})
	}
	msgs, err := anthropicToMessages(req.Messages)
	if err != nil {
		return nil, err
	}
	cr.Messages = append(cr.Messages, msgs...)
	for _, t := range req.Tools {
		cr.Tools = append(cr.Tools, backend.ToolDefinition{Name: t.Name, Description: t.Description, Parameters: t.InputSchema})
	}
	return cr, nil
}

func anthropicStopReason(result *backend.ChatResult) string {
	if len(result.ToolCalls) > 0 {
		return "tool_use"
	}
	if result.FinishReason == "length" {
		return "max_tokens"
	}
	return "end_turn"
}

func anthropicUsage(u backend.Usage) map[string]any {
	return map[string]any{
		"input_tokens":            u.InputTokens,
		"output_tokens":           u.OutputTokens,
		"cache_read_input_tokens": u.CacheReadTokens,
	}
}

func anthropicMessageObject(id, model string, result *backend.ChatResult) map[string]any {
	content := []map[string]any{}
	if result.Content != "" {
		content = append(content, map[string]any{"type": "text", "text": result.Content})
	}
	for _, tc := range result.ToolCalls {
		var input any = map[string]any{}
		if tc.Arguments != "" {
			var parsed any
			if json.Unmarshal([]byte(tc.Arguments), &parsed) == nil {
				input = parsed
			}
		}
		content = append(content, map[string]any{"type": "tool_use", "id": tc.ID, "name": tc.Name, "input": input})
	}
	return map[string]any{
		"id": id, "type": "message", "role": "assistant", "model": model,
		"content":       content,
		"stop_reason":   anthropicStopReason(result),
		"stop_sequence": nil,
		"usage":         anthropicUsage(result.Usage),
	}
}

func (s *Server) HandleAnthropicMessages(w http.ResponseWriter, r *http.Request) {
	var req anthropicRequest
	model, cr, ok := s.prepareChat(w, r, &req, func() string { return req.Model }, func() bool { return req.Stream }, "messages", func(model string) (*backend.ChatRequest, error) {
		return buildAnthropicChatRequest(req, model)
	})
	if !ok {
		return
	}
	id := backend.NewID("msg_")

	if !req.Stream {
		result, err := s.backend.Chat(r.Context(), cr, nil)
		if err != nil {
			writeError(w, err)
			return
		}
		s.recordResult(r, "messages", model, result)
		writeJSON(w, anthropicMessageObject(id, model, result))
		return
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, &apiError{http.StatusInternalServerError, "streaming unsupported", "server_error", "streaming_unsupported"})
		return
	}
	originalWriter := w
	ctx, cancel := context.WithCancel(r.Context())
	stopRequestCancellation := context.AfterFunc(r.Context(), cancel)
	defer func() { stopRequestCancellation(); cancel() }()
	writer := &cancelOnWriteError{ResponseWriter: w, cancel: cancel}
	w = writer
	flusher = writer
	committed := false
	commit := func() {
		if committed {
			return
		}
		originalWriter.Header().Set("Content-Type", "text/event-stream")
		originalWriter.Header().Set("Cache-Control", "no-cache")
		writer.ResponseWriter.WriteHeader(http.StatusOK)
		committed = true
		payload := map[string]any{"message": map[string]any{"id": id, "type": "message", "role": "assistant", "model": model, "content": []any{}, "stop_reason": nil, "stop_sequence": nil, "usage": map[string]any{"input_tokens": 0, "output_tokens": 0}}}
		raw, _ := json.Marshal(map[string]any{"type": "message_start", "message": payload["message"]})
		fmt.Fprintf(w, "event: message_start\ndata: %s\n\n", raw)
		flusher.Flush()
	}
	send := func(event string, payload map[string]any) {
		commit()
		payload["type"] = event
		data, _ := json.Marshal(payload)
		fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, data)
		flusher.Flush()
	}

	blockIdx := 0
	textOpen := false
	closeText := func() {
		if textOpen {
			send("content_block_stop", map[string]any{"index": blockIdx})
			blockIdx++
			textOpen = false
		}
	}

	result, err := s.backend.Chat(ctx, cr, func(d backend.ChatDelta) {
		if writer.Failed() {
			cancel()
			return
		}
		if d.Content == "" && len(d.ToolCalls) == 0 {
			return
		}
		s.markFirstToken(r)
		if d.Content != "" {
			if !textOpen {
				send("content_block_start", map[string]any{"index": blockIdx, "content_block": map[string]any{"type": "text", "text": ""}})
				textOpen = true
			}
			send("content_block_delta", map[string]any{"index": blockIdx, "delta": map[string]any{"type": "text_delta", "text": d.Content}})
		}
		if len(d.ToolCalls) > 0 {
			closeText()
			for _, tc := range d.ToolCalls {
				send("content_block_start", map[string]any{"index": blockIdx, "content_block": map[string]any{"type": "tool_use", "id": tc.ID, "name": tc.Name, "input": map[string]any{}}})
				send("content_block_delta", map[string]any{"index": blockIdx, "delta": map[string]any{"type": "input_json_delta", "partial_json": tc.Arguments}})
				send("content_block_stop", map[string]any{"index": blockIdx})
				blockIdx++
			}
		}
	})
	if err != nil {
		slog.Warn("anthropic stream failed", "err", err)
		status := failureStatus(err)
		if errors.Is(err, context.Canceled) && status == http.StatusBadGateway {
			status = http.StatusRequestTimeout
		}
		s.logFailure(r, status, err)
		if !committed {
			if writer.Failed() || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return
			}
			writeError(w, err)
			return
		}
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return
		}
		metadata := streamErrorMetadata(err)
		errorBody := map[string]any{"type": metadata.anthropicType, "message": err.Error(), "status": metadata.status}
		if metadata.combo {
			errorBody["combo_providers_exhausted"] = true
		}
		send("error", map[string]any{"error": errorBody})
		return
	}
	s.recordResult(r, "messages", model, result)
	commit()

	closeText()
	if blockIdx == 0 {
		send("content_block_start", map[string]any{"index": 0, "content_block": map[string]any{"type": "text", "text": ""}})
		send("content_block_delta", map[string]any{"index": 0, "delta": map[string]any{"type": "text_delta", "text": ""}})
		send("content_block_stop", map[string]any{"index": 0})
	}
	send("message_delta", map[string]any{
		"delta": map[string]any{"stop_reason": anthropicStopReason(result), "stop_sequence": nil},
		"usage": anthropicUsage(result.Usage),
	})
	send("message_stop", map[string]any{})
}
