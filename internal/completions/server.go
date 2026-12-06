// Package completions serves the OpenAI- and Anthropic-compatible completion
// endpoints (/v1/chat/completions, /v1/responses, /v1/messages) on top of a
// provider-neutral backend. Routing, auth and usage storage stay in httpapi;
// this package only owns request/response translation and streaming.
package completions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"

	"seavxrouter/internal/backend"
	"seavxrouter/internal/multi"
)

// UsageRecorder persists token usage for one completed request.
type UsageRecorder interface {
	RecordUsage(endpoint, model, provider, user string, usage backend.Usage, status int)
}

// PriceTable prices a model in USD per 1M tokens.
type PriceTable interface {
	Price(model string) (input, output float64, ok bool)
}

// LogEntry is the in-flight request log record the handlers annotate.
type LogEntry interface {
	SetRequestMeta(model string, stream bool)
	SetModel(model, provider string)
	SetAccount(account string)
	SetResult(content string, toolCalls []backend.ToolCall, finishReason string)
	SetUsage(u backend.Usage)
	SetError(status int, message string)
}

// LogAccessor returns the in-flight log entry attached to a request context, or
// nil when request logging is disabled.
type LogAccessor func(ctx context.Context) LogEntry

// UserResolver names the caller a request is attributed to.
type UserResolver func(ctx context.Context) string

// userFromCtx is the installed resolver; it defaults to an empty name so tests
// and embedders that never set one still record usage.
var userFromCtx UserResolver = func(context.Context) string { return "unknown" }

// WithUserResolver installs the caller-attribution resolver.
func WithUserResolver(f UserResolver) Option {
	return func(s *Server) {
		if f != nil {
			userFromCtx = f
		}
	}
}

// UserFromContext reports the caller the installed resolver attributes ctx to.
func UserFromContext(ctx context.Context) string {
	if userFromCtx == nil {
		return "unknown"
	}
	return userFromCtx(ctx)
}

// CompressFunc rewrites oversized tool results in a request and reports the
// saving to whatever recorder the host owns. Returning false means nothing was
// compressed.
type CompressFunc func(r *http.Request, cr *backend.ChatRequest, endpoint string)

// Server translates wire formats. It holds no HTTP routes of its own.
type Server struct {
	backend    backend.BackendAPI
	compress   CompressFunc
	pricing    PriceTable
	usage      UsageRecorder
	logFromCtx LogAccessor
}

// Option customizes a Server.
type Option func(*Server)

// WithCompression installs the tool-output compression hook.
func WithCompression(f CompressFunc) Option {
	return func(s *Server) { s.compress = f }
}

// WithPricing sets the model price table used for cost reporting.
func WithPricing(p PriceTable) Option {
	return func(s *Server) { s.pricing = p }
}

// WithUsage attaches the token-usage recorder.
func WithUsage(u UsageRecorder) Option {
	return func(s *Server) { s.usage = u }
}

// WithLogAccessor attaches the request-log accessor, which lets handlers report
// upstream failures on an already-streamed response.
func WithLogAccessor(f LogAccessor) Option {
	return func(s *Server) { s.logFromCtx = f }
}

// New builds a Server for one backend.
func New(b backend.BackendAPI, opts ...Option) *Server {
	s := &Server{backend: b}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

// sseStream writes a Server-Sent Events completion stream whose HTTP
// commitment is deferred until the first event. Sending 200 and the SSE
// content type up front made a failure that produced no output impossible to
// report with its own status: the client had already been told the request
// succeeded, so a 429 or 422 could only arrive as an in-band error event.
// Deferring WriteHeader keeps successful streams byte-identical (the protocol
// preamble is written immediately before the first event) while letting a
// pre-output failure surface as a normal JSON error envelope.
type sseStream struct {
	w       http.ResponseWriter
	flusher http.Flusher
	// begin is the protocol preamble for the endpoint (OpenAI role chunk,
	// Anthropic message_start, Responses creation events). It is written once,
	// right after the headers, so the frame order clients already see holds.
	begin   string
	started bool
}

func newSSEStream(w http.ResponseWriter, flusher http.Flusher, begin string) *sseStream {
	return &sseStream{w: w, flusher: flusher, begin: begin}
}

// WriteEvent commits the response on first use and then writes one framed
// event. After commitment the status line is immutable, which is why handlers
// must check Committed before choosing between an event and an error envelope.
func (s *sseStream) WriteEvent(event string) {
	if !s.started {
		s.started = true
		h := s.w.Header()
		h.Set("Content-Type", "text/event-stream")
		h.Set("Cache-Control", "no-cache")
		s.w.WriteHeader(http.StatusOK)
		if s.begin != "" {
			_, _ = io.WriteString(s.w, s.begin)
		}
	}
	_, _ = io.WriteString(s.w, event)
	s.flusher.Flush()
}

// Committed reports whether the status line is already on the wire.
func (s *sseStream) Committed() bool { return s.started }

// sseEventPayload renders one named SSE event as a frame. The event name is
// also mirrored into the JSON body, which both the Anthropic and the Responses
// streams require.
func sseEventPayload(event string, payload map[string]any) string {
	payload["type"] = event
	data, _ := json.Marshal(payload)
	return fmt.Sprintf("event: %s\ndata: %s\n\n", event, data)
}

type cancelOnWriteError struct {
	http.ResponseWriter
	cancel context.CancelFunc
	once   sync.Once
	failed atomic.Bool
}

func (w *cancelOnWriteError) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *cancelOnWriteError) Write(p []byte) (int, error) {
	if w.failed.Load() {
		return 0, context.Canceled
	}
	n, err := w.ResponseWriter.Write(p)
	if err == nil && n != len(p) {
		err = io.ErrShortWrite
	}
	if err != nil {
		w.failed.Store(true)
		w.once.Do(w.cancel)
	}
	return n, err
}

func (w *cancelOnWriteError) Failed() bool { return w.failed.Load() }

func (w *cancelOnWriteError) FlushError() error {
	if w.failed.Load() {
		return context.Canceled
	}
	err := http.NewResponseController(w.ResponseWriter).Flush()
	if err != nil {
		w.failed.Store(true)
		w.once.Do(w.cancel)
	}
	return err
}

func (w *cancelOnWriteError) Flush() {
	_ = w.FlushError()
}

type apiError struct {
	status int
	msg    string
	typ    string
	code   string
}

func (e *apiError) Error() string { return e.msg }

func writeError(w http.ResponseWriter, err error) {
	var ae *apiError
	if !errors.As(err, &ae) {
		ae = upstreamError(err)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(ae.status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error": map[string]any{"message": ae.msg, "type": ae.typ, "code": ae.code},
	})
}

// upstreamError classifies a provider failure. A quota rejection surfaces only
// after the provider rotated through every account, so it means "nothing left
// right now": return 429 so clients back off or switch models instead of
// treating it as a gateway fault.
func upstreamError(err error) *apiError {
	class := backend.ClassifyError(err)
	var combo *multi.ComboFailure
	if errors.As(err, &combo) {
		switch combo.Class {
		case multi.ComboFailureQuotaOnly:
			return &apiError{http.StatusTooManyRequests, "All eligible providers for this combo are currently rate limited or have exhausted their quota.", "rate_limit_error", "combo_providers_exhausted"}
		case multi.ComboFailureUnavailable:
			return &apiError{http.StatusBadGateway, err.Error(), "backend_error", "combo_providers_unavailable"}
		case multi.ComboFailureContextOnly:
			return &apiError{http.StatusUnprocessableEntity, err.Error(), "invalid_request_error", "context_length_exceeded"}
		case multi.ComboFailureMixed:
			return &apiError{http.StatusBadGateway, err.Error(), "backend_error", "combo_provider_failures"}
		case multi.ComboFailureTerminal:
			return &apiError{http.StatusBadRequest, err.Error(), "invalid_request_error", "invalid_request"}
		default:
			return &apiError{http.StatusServiceUnavailable, err.Error(), "server_error", "combo_no_eligible_providers"}
		}
	}
	switch class {
	case backend.ErrorClassRateLimited, backend.ErrorClassCapacityExhausted:
		return &apiError{http.StatusTooManyRequests, err.Error(), "insufficient_quota", "insufficient_quota"}
	case backend.ErrorClassContextLimit:
		return &apiError{http.StatusUnprocessableEntity, err.Error(), "invalid_request_error", "context_length_exceeded"}
	case backend.ErrorClassClient:
		return &apiError{backend.StatusCode(err), err.Error(), "invalid_request_error", "invalid_request"}
	case backend.ErrorClassProviderAuth:
		return &apiError{http.StatusBadGateway, err.Error(), "backend_error", "provider_authentication_failure"}
	case backend.ErrorClassProviderAccess:
		return &apiError{http.StatusBadGateway, err.Error(), "backend_error", "provider_access_failure"}
	case backend.ErrorClassAmbiguous:
		return &apiError{http.StatusBadGateway, err.Error(), "backend_error", "ambiguous_provider_rejection"}
	default:
		return &apiError{http.StatusBadGateway, err.Error(), "backend_error", "backend_error"}
	}
}

// failureStatus is the status recorded when a failure arrives after the
// streaming response has already sent its 200 headers.
func failureStatus(err error) int {
	// Preserve the legacy quota override in logs, while retaining provider-
	// specific upstream statuses for other failures.
	classified := upstreamError(err).status
	if classified == http.StatusTooManyRequests {
		return classified
	}
	return backend.StatusCode(err)
}

type streamErrorInfo struct {
	status        int
	typ           string
	code          string
	anthropicType string
	combo         bool
}

// streamErrorMetadata uses the same normalized classification for both wire
// formats. Combo exhaustion metadata is emitted only for an explicit aggregate.
func streamErrorMetadata(err error) streamErrorInfo {
	ae := upstreamError(err)
	class := backend.ClassifyError(err)
	var combo *multi.ComboFailure
	isCombo := errors.As(err, &combo)
	info := streamErrorInfo{status: ae.status, typ: ae.typ, code: ae.code, anthropicType: "api_error", combo: isCombo && combo.Class == multi.ComboFailureQuotaOnly}
	if class == backend.ErrorClassContextLimit {
		info.status = http.StatusUnprocessableEntity
	}
	if isCombo {
		class = backend.ErrorClassUnknown
		switch combo.Class {
		case multi.ComboFailureQuotaOnly:
			class = backend.ErrorClassCapacityExhausted
		case multi.ComboFailureContextOnly:
			class = backend.ErrorClassContextLimit
		case multi.ComboFailureUnavailable:
			class = backend.ErrorClassTemporary
		case multi.ComboFailureTerminal:
			class = backend.ClassifyError(combo.Cause)
		case multi.ComboFailureMixed:
			class = backend.ErrorClassAmbiguous
		default:
			class = backend.ErrorClassUnknown
		}
	}
	switch class {
	case backend.ErrorClassRateLimited, backend.ErrorClassCapacityExhausted:
		info.anthropicType = "rate_limit_error"
	case backend.ErrorClassContextLimit, backend.ErrorClassClient:
		info.anthropicType = "invalid_request_error"
	case backend.ErrorClassAmbiguous:
		info.anthropicType = "api_error"
	}
	var upstreamHTTPError *backend.HTTPError
	if errors.As(err, &upstreamHTTPError) && upstreamHTTPError.Status > 0 && (upstreamHTTPError.Status == http.StatusTooManyRequests || upstreamHTTPError.Status == http.StatusBadGateway || upstreamHTTPError.Status == http.StatusServiceUnavailable || upstreamHTTPError.Status == http.StatusPaymentRequired) {
		info.status = upstreamHTTPError.Status
	}
	return info
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

// maxRequestBody bounds one completion request body.
const maxRequestBody = 10 << 20

// decodeBody decodes the request body, mapping oversized payloads to the same
// 413 the logging middleware used to produce.
func decodeBody(w http.ResponseWriter, r *http.Request, v any) error {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequestBody)).Decode(v); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return &apiError{http.StatusRequestEntityTooLarge, "request body too large", "invalid_request_error", "body_too_large"}
		}
		return &apiError{http.StatusBadRequest, "invalid JSON body: " + err.Error(), "invalid_request_error", "invalid_json"}
	}
	return nil
}

// setRequestMeta reports the model and streaming mode parsed by the handler so
// the request log does not need to re-read the body.
func (s *Server) setRequestMeta(r *http.Request, model string, stream bool) {
	if s.logFromCtx == nil {
		return
	}
	if entry := s.logFromCtx(r.Context()); entry != nil {
		entry.SetRequestMeta(model, stream)
	}
}

// ownerOf reports which provider serves a model ID, including provider-prefixed
// IDs. It returns "" when the backend cannot say.
func (s *Server) ownerOf(ctx context.Context, id string) string {
	if pn, ok := s.backend.(ProviderNamer); ok {
		if name := pn.Provider(ctx, id); name != "" {
			return name
		}
	}
	// A prefixed ID names its own provider even when the backend cannot resolve
	// it (for example a catalog entry that vanished between list and lookup).
	if name, _, ok := strings.Cut(id, "/"); ok && name != "" {
		return name
	}
	return fallbackProvider
}

// fallbackProvider labels models from backends that cannot name a provider,
// matching httpapi's historical default.
const fallbackProvider = "antigravity"

// ProviderNamer lets a backend report which provider serves a model ID.
type ProviderNamer interface {
	Provider(context.Context, string) string
}

func (s *Server) resolveModel(w http.ResponseWriter, r *http.Request, requested string) (string, bool) {
	model := requested
	if model == "" || model == "auto" || model == "default" {
		if resolver, ok := s.backend.(backend.DefaultModelResolver); ok {
			var err error
			model, _, err = resolver.ResolveDefault(r.Context())
			if err != nil {
				writeError(w, err)
				return "", false
			}
			if model == "" {
				writeError(w, &apiError{http.StatusServiceUnavailable, "no models available", "server_error", "model_unavailable"})
				return "", false
			}
		} else {
			model = s.backend.Default()
			if model != "" && !s.backend.HasModel(r.Context(), model) {
				model = ""
			}
		}
	} else if !s.backend.HasModel(r.Context(), model) {
		writeError(w, &apiError{http.StatusNotFound, "model not found: " + model, "invalid_request_error", "model_not_found"})
		return "", false
	}
	return model, true
}

// logFailure records a backend failure on the in-flight request log. Streaming
// handlers call it after the 200 header was already sent, so the log reports
// the real upstream status instead of a fake success.
func (s *Server) logFailure(r *http.Request, status int, err error) {
	if s.logFromCtx == nil {
		return
	}
	entry := s.logFromCtx(r.Context())
	if entry == nil {
		return
	}
	entry.SetError(status, err.Error())
}

// applyCompression rewrites oversized tool results through the host hook.
func (s *Server) applyCompression(r *http.Request, cr *backend.ChatRequest, endpoint string) {
	if s.compress == nil {
		return
	}
	s.compress(r, cr, endpoint)
}

// recordResult reports a completed request to the usage recorder and the
// in-flight log entry. A router that served an alias (combo/<name>) fills
// result.Model/Provider with the concrete model, which is what gets billed and
// logged; the response still echoes the requested ID.
func (s *Server) recordResult(r *http.Request, endpoint, model string, result *backend.ChatResult) {
	served := model
	provider := result.Provider
	if result.Model != "" {
		served = result.Model
	}
	if provider == "" {
		provider = s.ownerOf(r.Context(), model)
	}
	if s.logFromCtx != nil {
		if entry := s.logFromCtx(r.Context()); entry != nil {
			entry.SetModel(served, provider)
			entry.SetAccount(result.Account)
			entry.SetUsage(result.Usage)
			entry.SetResult(result.Content, result.ToolCalls, result.FinishReason)
		}
	}
	if s.usage != nil {
		s.usage.RecordUsage(endpoint, served, provider, UserFromContext(r.Context()), result.Usage, http.StatusOK)
	}
}
