package httpapi

import (
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"time"
)

// AuditEntry is one recorded admin mutation. Secrets are never recorded:
// callers pass names, targets, and counts only.
type AuditEntry struct {
	ID     int64  `json:"id"`
	TS     string `json:"ts"`
	Actor  string `json:"actor"`
	Action string `json:"action"`
	Target string `json:"target"`
	Detail string `json:"detail,omitempty"`
}

const auditSchema = `CREATE TABLE IF NOT EXISTS admin_audit (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	ts TEXT NOT NULL,
	actor TEXT NOT NULL DEFAULT '',
	action TEXT NOT NULL DEFAULT '',
	target TEXT NOT NULL DEFAULT '',
	detail TEXT NOT NULL DEFAULT ''
)`

// RecordAudit inserts one entry synchronously: admin mutations are
// low-volume, and read-your-writes matters more than queueing here.
func (s *UsageStore) RecordAudit(e AuditEntry) error {
	if e.TS == "" {
		e.TS = time.Now().UTC().Format(usageTimestampLayout)
	}
	_, err := s.db.Exec(
		"INSERT INTO admin_audit (ts, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)",
		e.TS, e.Actor, e.Action, e.Target, e.Detail,
	)
	return err
}

// QueryAudit returns the newest audit entries first.
func (s *UsageStore) QueryAudit(limit int) ([]AuditEntry, error) {
	if err := s.Flush(); err != nil {
		return nil, err
	}
	rows, err := s.read.Query(
		"SELECT id, ts, actor, action, target, detail FROM admin_audit ORDER BY id DESC LIMIT ?",
		limit,
	)
	if err != nil {
		return nil, fmt.Errorf("querying audit log: %w", err)
	}
	defer rows.Close()
	out := []AuditEntry{}
	for rows.Next() {
		var e AuditEntry
		if err := rows.Scan(&e.ID, &e.TS, &e.Actor, &e.Action, &e.Target, &e.Detail); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// audit records one admin mutation. It never fails the mutation that
// triggered it: a broken audit write is logged and otherwise ignored.
func (s *Server) audit(action, target, detail string) {
	if s.usage == nil {
		return
	}
	if err := s.usage.RecordAudit(AuditEntry{Actor: "master", Action: action, Target: target, Detail: detail}); err != nil {
		slog.Warn("admin audit write failed", "action", action, "target", target, "err", err)
	}
}

func (s *Server) handleAdminAudit(w http.ResponseWriter, r *http.Request) {
	if s.usage == nil {
		writeError(w, &apiError{http.StatusNotFound, "audit log is unavailable (usage tracking disabled)", "invalid_request_error", "audit_disabled"})
		return
	}
	limit := 100
	if v := r.URL.Query().Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n <= 0 {
			writeError(w, &apiError{http.StatusBadRequest, "invalid limit", "invalid_request_error", "invalid_limit"})
			return
		}
		limit = min(n, 500)
	}
	entries, err := s.usage.QueryAudit(limit)
	if err != nil {
		slog.Warn("audit query failed", "err", err)
		writeError(w, &apiError{http.StatusInternalServerError, "audit query failed", "server_error", "audit_query_failed"})
		return
	}
	writeJSON(w, map[string]any{
		"object":       "admin_audit",
		"generated_at": time.Now().UTC(),
		"data":         entries,
	})
}
