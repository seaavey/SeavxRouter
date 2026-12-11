package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
)

// settingsStore is the subset of *DB the admin settings endpoint needs to
// persist changes made from the panel.
type settingsStore interface {
	SetRequireKeys(required bool) error
}

// handleAdminSetSettings changes one runtime setting from the admin panel.
// Only require_keys is writable: it is the tenant-key management opt-out.
//
// The same guardrails as the `key require-keys` CLI apply:
//   - a configured -api-key always wins, so the setting cannot be turned off
//     on a server that already has a master key;
//   - the opt-out is only honored on a loopback listener, so it cannot be
//     turned off on a network-exposed server.
//
// The change applies immediately (no restart) and is persisted in seavx.db.
func (s *Server) handleAdminSetSettings(w http.ResponseWriter, r *http.Request) {
	if s.settings == nil {
		writeError(w, &apiError{http.StatusServiceUnavailable, "settings are not available on this server (seavx.db is disabled)", "server_error", "settings_unavailable"})
		return
	}
	var req struct {
		RequireKeys *bool `json:"require_keys"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	if req.RequireKeys == nil {
		writeError(w, &apiError{http.StatusBadRequest, "nothing to update: provide require_keys", "invalid_request_error", "invalid_request"})
		return
	}
	required := *req.RequireKeys
	if !required {
		switch {
		case s.apiKey != "":
			writeError(w, &apiError{http.StatusConflict, "require_keys cannot be disabled while the server runs with -api-key", "invalid_request_error", "master_key_configured"})
			return
		case !IsLoopbackAddr(s.listenAddr):
			writeError(w, &apiError{http.StatusConflict, fmt.Sprintf("require_keys cannot be disabled on a non-loopback listener (%s)", strings.TrimSpace(s.listenAddr)), "invalid_request_error", "listener_not_loopback"})
			return
		}
	}
	if err := s.settings.SetRequireKeys(required); err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, fmt.Sprintf("cannot save setting: %v", err), "server_error", "settings_save_failed"})
		return
	}
	s.setRequireKeys(required)
	s.audit("setting.require_keys", "require_keys", fmt.Sprintf("%t", required))
	writeJSON(w, map[string]any{
		"object":              "admin_settings",
		"require_keys":        required,
		"key_management_open": s.keysManagementOpen(),
	})
}
