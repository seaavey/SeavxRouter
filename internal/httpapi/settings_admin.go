package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
)

// settingsStore is the subset of *DB the admin settings endpoint needs to
// persist changes made from the panel.
type settingsStore interface {
	SetRequireKeys(required bool) error
}

// handleAdminSetSettings changes runtime settings from the admin panel:
// require_keys (tenant-key management opt-out) and admin_password (rotate the
// password the panel logs in with). Both apply immediately and persist in
// seavx.db.
//
// The require_keys guardrails match the `key require-keys` CLI:
//   - a configured -api-key always wins, so the setting cannot be turned off
//     on a server that already has a master key;
//   - the opt-out is only honored on a loopback listener, so it cannot be
//     turned off on a network-exposed server.
func (s *Server) handleAdminSetSettings(w http.ResponseWriter, r *http.Request) {
	if s.settings == nil {
		writeError(w, &apiError{http.StatusServiceUnavailable, "settings are not available on this server (seavx.db is disabled)", "server_error", "settings_unavailable"})
		return
	}
	var req struct {
		RequireKeys   *bool   `json:"require_keys"`
		AdminPassword *string `json:"admin_password"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	if req.RequireKeys == nil && req.AdminPassword == nil {
		writeError(w, &apiError{http.StatusBadRequest, "nothing to update: provide require_keys or admin_password", "invalid_request_error", "invalid_request"})
		return
	}
	resp := map[string]any{"object": "admin_settings"}
	if req.AdminPassword != nil {
		if s.adminAuth == nil {
			writeError(w, &apiError{http.StatusServiceUnavailable, "admin password is not available on this server", "server_error", "admin_auth_unavailable"})
			return
		}
		if err := s.adminAuth.SetPassword(*req.AdminPassword); err != nil {
			if errors.Is(err, ErrAdminPasswordInvalid) {
				writeError(w, &apiError{http.StatusBadRequest, err.Error(), "invalid_request_error", "invalid_admin_password"})
				return
			}
			writeError(w, &apiError{http.StatusInternalServerError, fmt.Sprintf("cannot save admin password: %v", err), "server_error", "admin_password_save_failed"})
			return
		}
		s.audit("setting.admin_password", "admin_password", "")
		resp["admin_password"] = "updated"
	}
	if req.RequireKeys != nil {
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
		resp["require_keys"] = required
		resp["key_management_open"] = s.keysManagementOpen()
	}
	writeJSON(w, resp)
}
