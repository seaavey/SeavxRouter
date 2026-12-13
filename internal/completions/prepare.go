package completions

import (
	"net/http"

	"seavxrouter/internal/backend"
)

// prepareChat runs the preamble every chat-style handler repeats: decode the
// body, reject an empty message list, resolve the model, stamp the request
// metadata, build the neutral request and apply compression.
//
// req is the wire-specific request value (already allocated by the caller) and
// requested reads its model field AFTER decoding (a getter, not a value: the
// field is still empty when the call is evaluated). build converts the decoded
// request to the neutral ChatRequest for the resolved model. ok is false when a
// response was already written; the caller must then return.
func (s *Server) prepareChat(w http.ResponseWriter, r *http.Request, req any, requested func() string, stream func() bool, endpoint string, build func(model string) (*backend.ChatRequest, error)) (model string, cr *backend.ChatRequest, ok bool) {
	if err := decodeBody(w, r, req); err != nil {
		writeError(w, err)
		return "", nil, false
	}
	if !hasMessages(req) {
		writeError(w, &apiError{http.StatusBadRequest, "messages must not be empty", "invalid_request_error", "missing_messages"})
		return "", nil, false
	}
	model, ok = s.resolveModel(w, r, requested())
	if !ok {
		return "", nil, false
	}
	s.setRequestMeta(r, model, stream())
	cr, err := build(model)
	if err != nil {
		writeError(w, err)
		return "", nil, false
	}
	s.applyCompression(r, cr, endpoint)
	return model, cr, true
}

// hasMessages reports whether a decoded wire request carries at least one
// message. Requests without a Messages field (responses input) are handled by
// their own parser and always pass here.
func hasMessages(req any) bool {
	switch v := req.(type) {
	case *chatRequest:
		return len(v.Messages) > 0
	case *anthropicRequest:
		return len(v.Messages) > 0
	default:
		return true
	}
}
