package httpapi

import (
	"encoding/json"
	"log/slog"
	"math"
	"net/http"

	"seavxrouter/internal/backend"
)

func (s *Server) applyCompression(cr *backend.ChatRequest, endpoint string) {
	if s.compressor == nil {
		return
	}
	st := s.compressor.CompressRequest(cr)
	if st.Compressed == 0 {
		return
	}
	saved := st.BytesBefore - st.BytesAfter
	pct := 0.0
	if st.BytesBefore > 0 {
		pct = float64(saved) * 100 / float64(st.BytesBefore)
	}
	slog.Info("compression",
		"endpoint", endpoint,
		"tool_results", st.ToolResults,
		"compressed", st.Compressed,
		"bytes_before", st.BytesBefore,
		"bytes_after", st.BytesAfter,
		"bytes_saved", saved,
		"est_tokens_saved", saved/4,
		"saved_pct", math.Round(pct*10)/10,
	)
	if s.usage != nil {
		err := s.usage.RecordCompression(CompressionEntry{
			Endpoint:    endpoint,
			ToolResults: st.ToolResults,
			Compressed:  st.Compressed,
			BytesBefore: st.BytesBefore,
			BytesAfter:  st.BytesAfter,
		})
		if err != nil {
			slog.Warn("compression record failed", "endpoint", endpoint, "err", err)
		}
	}
}

// handleAdminCompression updates compression options live. Omitted fields
// keep their current values; the response is the same snapshot shape as
// GET /v1/compression.
func (s *Server) handleAdminCompression(w http.ResponseWriter, r *http.Request) {
	if s.compressor == nil {
		writeError(w, &apiError{http.StatusServiceUnavailable, "compression is not configured on this server", "server_error", "compression_unavailable"})
		return
	}
	var req struct {
		Enabled    *bool    `json:"enabled"`
		MinBytes   *int     `json:"min_bytes"`
		MinSavings *float64 `json:"min_savings"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	if req.Enabled == nil && req.MinBytes == nil && req.MinSavings == nil {
		writeError(w, &apiError{http.StatusBadRequest, "nothing to update: provide enabled, min_bytes or min_savings", "invalid_request_error", "invalid_request"})
		return
	}
	if req.MinBytes != nil && *req.MinBytes <= 0 {
		writeError(w, &apiError{http.StatusBadRequest, "min_bytes must be positive", "invalid_request_error", "invalid_min_bytes"})
		return
	}
	if req.MinSavings != nil && (*req.MinSavings <= 0 || *req.MinSavings >= 1) {
		writeError(w, &apiError{http.StatusBadRequest, "min_savings must be between 0 and 1", "invalid_request_error", "invalid_min_savings"})
		return
	}
	// Serialize with the other admin writes behind adminMu for consistency;
	// the engine setters themselves are internally synchronized.
	s.adminMu.Lock()
	if req.Enabled != nil {
		s.compressor.SetEnabled(*req.Enabled)
	}
	if req.MinBytes != nil {
		s.compressor.SetMinBytes(*req.MinBytes)
	}
	if req.MinSavings != nil {
		s.compressor.SetMinSavings(*req.MinSavings)
	}
	s.adminMu.Unlock()
	s.audit("compression.update", "compression", "")
	s.handleCompression(w, r)
}

func (s *Server) handleCompression(w http.ResponseWriter, r *http.Request) {
	snap := s.compressor.Snapshot()
	writeJSON(w, map[string]any{
		"object":                 "compression",
		"enabled":                snap.Enabled,
		"requests":               snap.Requests,
		"tool_results":           snap.ToolResults,
		"compressed":             snap.Compressed,
		"bytes_before":           snap.BytesBefore,
		"bytes_after":            snap.BytesAfter,
		"bytes_saved":            snap.BytesSaved,
		"saved_percent":          math.Round(snap.SavedPercent*10) / 10,
		"estimated_tokens_saved": snap.EstTokensSaved,
		"min_bytes":              snap.MinBytes,
		"min_savings":            snap.MinSavings,
	})
}
