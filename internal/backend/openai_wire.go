package backend

import (
	"fmt"
	"strings"
)

// OpenAIMessages converts unified messages to the OpenAI chat-completions wire
// format that most upstreams accept: system/developer turns stay textual,
// assistant turns replay tool_calls, tool results carry role "tool", and user
// turns become multipart only when images are attached.
//
// systemRole overrides the role written for system/developer messages (empty
// keeps the original role); providers that only accept "system" pass it.
func OpenAIMessages(msgs []ChatMessage, systemRole string) []map[string]any {
	out := make([]map[string]any, 0, len(msgs))
	for _, m := range msgs {
		switch m.Role {
		case "system", "developer":
			role := m.Role
			if systemRole != "" {
				role = systemRole
			}
			out = append(out, map[string]any{"role": role, "content": m.Content})
		case "assistant":
			msg := map[string]any{"role": "assistant", "content": m.Content}
			if len(m.ToolCalls) > 0 {
				tcs := make([]map[string]any, 0, len(m.ToolCalls))
				for i, tc := range m.ToolCalls {
					id := tc.ID
					if id == "" {
						id = fmt.Sprintf("tool_%d_%s", i, NewID(""))
					}
					args := tc.Arguments
					if strings.TrimSpace(args) == "" {
						args = "{}"
					}
					tcs = append(tcs, map[string]any{
						"id": id, "type": "function",
						"function": map[string]any{"name": tc.Name, "arguments": args},
					})
				}
				msg["tool_calls"] = tcs
			}
			out = append(out, msg)
		case "tool":
			id := m.ToolCallID
			if id == "" {
				id = NewID("tool_")
			}
			msg := map[string]any{"role": "tool", "tool_call_id": id, "content": m.Content}
			if m.Name != "" {
				msg["name"] = m.Name
			}
			out = append(out, msg)
		default:
			if len(m.Images) == 0 {
				out = append(out, map[string]any{"role": "user", "content": m.Content})
				continue
			}
			parts := make([]map[string]any, 0, 1+len(m.Images))
			if m.Content != "" {
				parts = append(parts, map[string]any{"type": "text", "text": m.Content})
			}
			for _, img := range m.Images {
				parts = append(parts, map[string]any{"type": "image_url", "image_url": map[string]any{"url": img.DataURL()}})
			}
			out = append(out, map[string]any{"role": "user", "content": parts})
		}
	}
	return out
}

// OpenAITools converts tool definitions to the OpenAI function schema, or nil
// when there are none.
func OpenAITools(tools []ToolDefinition) []map[string]any {
	if len(tools) == 0 {
		return nil
	}
	out := make([]map[string]any, 0, len(tools))
	for _, t := range tools {
		fn := map[string]any{"name": t.Name}
		if t.Description != "" {
			fn["description"] = t.Description
		}
		if t.Parameters != nil {
			fn["parameters"] = t.Parameters
		}
		out = append(out, map[string]any{"type": "function", "function": fn})
	}
	return out
}
