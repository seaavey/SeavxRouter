package httpapi

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"seavxrouter/internal/backend"
)

const (
	// logRetention bounds the request log table to the newest entries.
	logRetention = 1000
	// maxLogBody caps captured response bodies. Request bodies are never read
	// or persisted: they dwarf everything else in the DB.
	maxLogBody = 10 << 20
)

// RequestLog is one captured API request with its response and token usage.
type RequestLog struct {
	ID         string
	TS         string
	Endpoint   string
	Provider   string
	Model      string
	Account    string
	User       string
	APIKeyID   int64
	Status     int
	DurationMS int64
	// TTFTMS is time-to-first-token in milliseconds. Unified storage records
	// it from the first forwarded stream delta; 0 means none was observed.
	TTFTMS   int64
	Stream   bool
	Request  string
	Response string
	CostUSD  float64
	// RequestBytes and ResponseBytes are the counted body sizes. Legacy
	// storage derives them from the retained bodies; unified storage records
	// them without keeping the bodies.
	RequestBytes  int64
	ResponseBytes int64
	IP            string
	UserAgent     string
	backend.Usage
}

const requestLogSchema = `CREATE TABLE IF NOT EXISTS request_logs (
	id TEXT PRIMARY KEY,
	ts TEXT NOT NULL,
	endpoint TEXT NOT NULL DEFAULT '',
	provider TEXT NOT NULL DEFAULT '',
	model TEXT NOT NULL DEFAULT '',
	account TEXT NOT NULL DEFAULT '',
	user TEXT NOT NULL DEFAULT '',
	status INTEGER NOT NULL DEFAULT 0,
	duration_ms INTEGER NOT NULL DEFAULT 0,
	stream INTEGER NOT NULL DEFAULT 0,
	request TEXT NOT NULL DEFAULT '',
	response TEXT NOT NULL DEFAULT '',
	prompt_tokens INTEGER NOT NULL DEFAULT 0,
	completion_tokens INTEGER NOT NULL DEFAULT 0,
	thinking_tokens INTEGER NOT NULL DEFAULT 0,
	cached_tokens INTEGER NOT NULL DEFAULT 0,
	total_tokens INTEGER NOT NULL DEFAULT 0
)`

// requestStatsSchema is the compact, never-pruned ledger behind the aggregate
// metrics and the full-history log list. request_logs keeps only the newest
// bodies; this table keeps one small row per request (metadata only, no
// bodies) so success rate, latency, and history cover all recorded traffic.
// Rows recorded before the metadata columns existed carry empty defaults.
const requestStatsSchema = `CREATE TABLE IF NOT EXISTS request_stats (
	ts TEXT NOT NULL,
	provider TEXT NOT NULL DEFAULT '',
	model TEXT NOT NULL DEFAULT '',
	status INTEGER NOT NULL DEFAULT 0,
	duration_ms INTEGER NOT NULL DEFAULT 0,
	id TEXT NOT NULL DEFAULT '',
	endpoint TEXT NOT NULL DEFAULT '',
	account TEXT NOT NULL DEFAULT '',
	user TEXT NOT NULL DEFAULT '',
	stream INTEGER NOT NULL DEFAULT 0,
	prompt_tokens INTEGER NOT NULL DEFAULT 0,
	completion_tokens INTEGER NOT NULL DEFAULT 0,
	thinking_tokens INTEGER NOT NULL DEFAULT 0,
	cached_tokens INTEGER NOT NULL DEFAULT 0,
	total_tokens INTEGER NOT NULL DEFAULT 0,
	request_bytes INTEGER NOT NULL DEFAULT 0,
	response_bytes INTEGER NOT NULL DEFAULT 0
)`

const insertRequestStatSQL = `INSERT INTO request_stats (ts, provider, model, status, duration_ms,
	id, endpoint, account, user, stream, prompt_tokens, completion_tokens,
	thinking_tokens, cached_tokens, total_tokens, request_bytes, response_bytes)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

// RecordLog queues one request log. Retention pruning runs in batches with the
// other queued writes instead of on every request.
func (s *UsageStore) RecordLog(e RequestLog) error {
	if e.TS == "" {
		e.TS = time.Now().UTC().Format(usageTimestampLayout)
	}
	return s.enqueue(ledgerOp{log: &e})
}

const insertRequestLogSQL = `INSERT INTO request_logs (id, ts, endpoint, provider, model, account, user, status, duration_ms, stream,
	request, response, prompt_tokens, completion_tokens, thinking_tokens, cached_tokens, total_tokens)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

func insertRequestLog(db execer, e *RequestLog) error {
	_, err := db.Exec(insertRequestLogSQL,
		e.ID, e.TS, e.Endpoint, e.Provider, e.Model, e.Account, e.User, e.Status, e.DurationMS, e.Stream,
		e.Request, e.Response,
		e.InputTokens, e.OutputTokens, e.ThinkingTokens, e.CacheReadTokens, e.TotalTokens,
	)
	if err != nil {
		return err
	}
	// Same transaction as the detail row: a request is either fully recorded
	// in both ledgers or not recorded at all.
	_, err = db.Exec(insertRequestStatSQL, e.TS, e.Provider, e.Model, e.Status, e.DurationMS,
		e.ID, e.Endpoint, e.Account, e.User, e.Stream,
		e.InputTokens, e.OutputTokens, e.ThinkingTokens, e.CacheReadTokens, e.TotalTokens,
		len(e.Request), len(e.Response))
	return err
}

// insertLog dispatches to the legacy request_logs+request_stats pair or to the
// unified requests table.
func (s *UsageStore) insertLog(db execer, e *RequestLog) error {
	if s.unified {
		return insertRequest(db, e)
	}
	return insertRequestLog(db, e)
}

const insertRequestSQL = `INSERT INTO requests (id, ts, endpoint, provider, model, account, user, api_key_id,
	status, duration_ms, ttft_ms, stream, prompt_tokens, cached_tokens, completion_tokens, thinking_tokens, total_tokens,
	cost_usd, request_bytes, response_bytes, ip, user_agent)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

// insertRequest writes one metadata-only row to the unified requests table.
// Request and response bodies are never stored there.
func insertRequest(db execer, e *RequestLog) error {
	_, err := db.Exec(insertRequestSQL,
		e.ID, e.TS, e.Endpoint, e.Provider, e.Model, e.Account, e.User, nullableID(e.APIKeyID),
		e.Status, e.DurationMS, e.TTFTMS, e.Stream,
		e.InputTokens, e.CacheReadTokens, e.OutputTokens, e.ThinkingTokens, e.TotalTokens,
		e.CostUSD, e.RequestBytes, e.ResponseBytes, e.IP, e.UserAgent,
	)
	return err
}

const pruneRequestLogsSQL = `DELETE FROM request_logs WHERE rowid IN
	(SELECT rowid FROM request_logs ORDER BY ts DESC, rowid DESC LIMIT -1 OFFSET ?)`

// statsTable is the table behind aggregate metrics and full history: the
// never-pruned legacy stats ledger, or the unified requests table.
func (s *UsageStore) statsTable() string {
	if s.unified {
		return "requests"
	}
	return "request_stats"
}

// logsTable is the table behind per-request detail rows: the body-retained
// legacy log table, or the unified requests table.
func (s *UsageStore) logsTable() string {
	if s.unified {
		return "requests"
	}
	return "request_logs"
}

const requestLogColumns = `id, ts, endpoint, provider, model, account, user, status, duration_ms, stream,
	request, response, prompt_tokens, completion_tokens, thinking_tokens, cached_tokens, total_tokens`

func scanRequestLog(row interface{ Scan(...any) error }) (RequestLog, error) {
	var e RequestLog
	err := row.Scan(&e.ID, &e.TS, &e.Endpoint, &e.Provider, &e.Model, &e.Account, &e.User,
		&e.Status, &e.DurationMS, &e.Stream, &e.Request, &e.Response,
		&e.InputTokens, &e.OutputTokens, &e.ThinkingTokens, &e.CacheReadTokens, &e.TotalTokens)
	return e, err
}

// unifiedRequestLogColumns mirrors requestLogColumns over the requests table:
// bodies are never stored, so they are selected as empty strings, and the
// metadata only the unified table keeps is appended.
const unifiedRequestLogColumns = `id, ts, endpoint, provider, model, account, user, status, duration_ms, ttft_ms, stream,
	'' AS request, '' AS response,
	prompt_tokens, completion_tokens, thinking_tokens, cached_tokens, total_tokens,
	request_bytes, response_bytes, ip, user_agent`

func scanUnifiedRequestLog(row interface{ Scan(...any) error }) (RequestLog, error) {
	var e RequestLog
	err := row.Scan(&e.ID, &e.TS, &e.Endpoint, &e.Provider, &e.Model, &e.Account, &e.User,
		&e.Status, &e.DurationMS, &e.TTFTMS, &e.Stream, &e.Request, &e.Response,
		&e.InputTokens, &e.OutputTokens, &e.ThinkingTokens, &e.CacheReadTokens, &e.TotalTokens,
		&e.RequestBytes, &e.ResponseBytes, &e.IP, &e.UserAgent)
	return e, err
}

// QueryLogs returns the newest logs first, including request and response bodies.
// Unified storage keeps no bodies, so there it returns the summary rows.
func (s *UsageStore) QueryLogs(limit, offset int) ([]RequestLog, error) {
	if err := s.Flush(); err != nil {
		return nil, err
	}
	if s.unified {
		summaries, err := s.queryLogSummaries(limit, offset)
		if err != nil {
			return nil, err
		}
		out := make([]RequestLog, len(summaries))
		for i := range summaries {
			out[i] = summaries[i].RequestLog
		}
		return out, nil
	}
	rows, err := s.read.Query(
		"SELECT "+requestLogColumns+" FROM "+s.logsTable()+" ORDER BY ts DESC, rowid DESC LIMIT ? OFFSET ?",
		limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []RequestLog{}
	for rows.Next() {
		e, err := scanRequestLog(rows)
		if err != nil {
			return nil, err
		}
		// Legacy rows keep the bodies, not the counted sizes; derive them
		// here exactly like QueryLog does.
		e.RequestBytes = int64(len(e.Request))
		e.ResponseBytes = int64(len(e.Response))
		out = append(out, e)
	}
	return out, rows.Err()
}

// LogSummary is a list row: request/response bodies are replaced by their sizes
// so a dozen screenshot-sized bodies do not dominate the response payload.
// HasBody reports whether the full row still exists in request_logs (history
// rows from request_stats whose bodies were pruned report false).
type LogSummary struct {
	RequestLog
	HasBody bool
}

// requestLogSummaryColumns keeps the legacy pair's shape identical to
// unifiedLogSummaryColumns: TTFT is only recorded by unified storage, so
// legacy rows select a literal 0.
const requestLogSummaryColumns = `id, ts, endpoint, provider, model, account, user, status, duration_ms, 0 AS ttft_ms, stream,
	length(CAST(request AS BLOB)), length(CAST(response AS BLOB)),
	prompt_tokens, completion_tokens, thinking_tokens, cached_tokens, total_tokens`

// unifiedLogSummaryColumns is requestLogSummaryColumns over the requests
// table: the counted wire sizes replace the retained-body lengths.
const unifiedLogSummaryColumns = `id, ts, endpoint, provider, model, account, user, status, duration_ms, ttft_ms, stream,
	request_bytes, response_bytes,
	prompt_tokens, completion_tokens, thinking_tokens, cached_tokens, total_tokens`

// QueryLogSummaries returns the newest logs first without body payloads.
func (s *UsageStore) QueryLogSummaries(limit, offset int) ([]LogSummary, error) {
	if err := s.Flush(); err != nil {
		return nil, err
	}
	return s.queryLogSummaries(limit, offset)
}

// queryLogSummaries runs the summary query on an already flushed store.
func (s *UsageStore) queryLogSummaries(limit, offset int) ([]LogSummary, error) {
	columns, order := requestLogSummaryColumns, "ts DESC, rowid DESC"
	if s.unified {
		// The unified table has no rowid ordering contract; the request ID
		// breaks ties between equal timestamps.
		columns, order = unifiedLogSummaryColumns, "ts DESC, id DESC"
	}
	rows, err := s.read.Query(
		"SELECT "+columns+" FROM "+s.logsTable()+" ORDER BY "+order+" LIMIT ? OFFSET ?",
		limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []LogSummary{}
	for rows.Next() {
		var e LogSummary
		err := rows.Scan(&e.ID, &e.TS, &e.Endpoint, &e.Provider, &e.Model, &e.Account, &e.User,
			&e.Status, &e.DurationMS, &e.TTFTMS, &e.Stream, &e.RequestBytes, &e.ResponseBytes,
			&e.InputTokens, &e.OutputTokens, &e.ThinkingTokens, &e.CacheReadTokens, &e.TotalTokens)
		if err != nil {
			return nil, err
		}
		// Legacy rows come straight from request_logs, so a body row exists;
		// unified storage never keeps bodies.
		e.HasBody = !s.unified && e.ID != ""
		out = append(out, e)
	}
	return out, rows.Err()
}

// QueryLog returns one log by ID; (nil, nil) when it does not exist.
func (s *UsageStore) QueryLog(id string) (*RequestLog, error) {
	if err := s.Flush(); err != nil {
		return nil, err
	}
	var (
		e   RequestLog
		err error
	)
	if s.unified {
		e, err = scanUnifiedRequestLog(s.read.QueryRow(
			"SELECT "+unifiedRequestLogColumns+" FROM "+s.logsTable()+" WHERE id = ?", id))
	} else {
		e, err = scanRequestLog(s.read.QueryRow(
			"SELECT "+requestLogColumns+" FROM "+s.logsTable()+" WHERE id = ?", id))
		if err == nil {
			e.RequestBytes = int64(len(e.Request))
			e.ResponseBytes = int64(len(e.Response))
		}
	}
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &e, nil
}

// HasStatsEntry reports whether the never-pruned ledger holds a row for this
// ID. Used to distinguish "body pruned by retention" (410) from "unknown ID"
// (404) when a detail lookup misses request_logs.
func (s *UsageStore) HasStatsEntry(id string) (bool, error) {
	if err := s.Flush(); err != nil {
		return false, err
	}
	var exists int
	err := s.read.QueryRow("SELECT EXISTS(SELECT 1 FROM "+s.statsTable()+" WHERE id = ?)", id).Scan(&exists)
	return exists != 0, err
}

// backfillStatsMetadata fills the metadata columns (id, endpoint, tokens,
// …) on stats rows recorded before those columns existed, by matching them
// against the still-retained request_logs bodies. A row is only matched when
// the match is unambiguous on both sides — identical (ts, provider, model,
// status, duration) tuples with several candidates stay empty rather than
// risk pointing a history row at the wrong body.
func backfillStatsMetadata(db *sql.DB) error {
	type tuple struct {
		ts         string
		provider   string
		model      string
		status     int
		durationMs int64
	}
	statsRows, err := db.Query("SELECT rowid, ts, provider, model, status, duration_ms FROM request_stats WHERE id = ''")
	if err != nil {
		return err
	}
	pending := map[tuple][]int64{}
	for statsRows.Next() {
		var (
			rowid int64
			key   tuple
		)
		if err := statsRows.Scan(&rowid, &key.ts, &key.provider, &key.model, &key.status, &key.durationMs); err != nil {
			statsRows.Close()
			return err
		}
		pending[key] = append(pending[key], rowid)
	}
	if err := statsRows.Err(); err != nil {
		statsRows.Close()
		return err
	}
	statsRows.Close()
	if len(pending) == 0 {
		return nil
	}

	type candidate struct {
		id            string
		endpoint      string
		account       string
		user          string
		stream        int
		promptTokens  int
		completionTok int
		thinkingTok   int
		cachedTok     int
		totalTok      int
		requestBytes  int64
		responseBytes int64
	}
	logRows, err := db.Query(`SELECT mode.rowid, mode.id, mode.ts, mode.provider, mode.model, mode.status, mode.duration_ms,
		mode.endpoint, mode.account, mode.user, mode.stream,
		mode.prompt_tokens, mode.completion_tokens, mode.thinking_tokens, mode.cached_tokens, mode.total_tokens,
		length(CAST(mode.request AS BLOB)), length(CAST(mode.response AS BLOB))
		FROM request_logs mode
		WHERE mode.id NOT IN (SELECT id FROM request_stats WHERE id <> '')`)
	if err != nil {
		return err
	}
	candidates := map[tuple][]candidate{}
	for logRows.Next() {
		var (
			rowid int64
			key   tuple
			cand  candidate
		)
		if err := logRows.Scan(&rowid, &cand.id, &key.ts, &key.provider, &key.model, &key.status, &key.durationMs,
			&cand.endpoint, &cand.account, &cand.user, &cand.stream,
			&cand.promptTokens, &cand.completionTok, &cand.thinkingTok, &cand.cachedTok, &cand.totalTok,
			&cand.requestBytes, &cand.responseBytes); err != nil {
			logRows.Close()
			return err
		}
		candidates[key] = append(candidates[key], cand)
	}
	if err := logRows.Err(); err != nil {
		logRows.Close()
		return err
	}
	logRows.Close()

	for key, rowids := range pending {
		cands := candidates[key]
		if len(rowids) != 1 || len(cands) != 1 {
			continue
		}
		cand := cands[0]
		if _, err := db.Exec(`UPDATE request_stats SET id = ?, endpoint = ?, account = ?, user = ?, stream = ?,
			prompt_tokens = ?, completion_tokens = ?, thinking_tokens = ?, cached_tokens = ?, total_tokens = ?,
			request_bytes = ?, response_bytes = ? WHERE rowid = ?`,
			cand.id, cand.endpoint, cand.account, cand.user, cand.stream,
			cand.promptTokens, cand.completionTok, cand.thinkingTok, cand.cachedTok, cand.totalTok,
			cand.requestBytes, cand.responseBytes, rowids[0]); err != nil {
			return err
		}
	}
	return nil
}

// LogStats aggregates the compact stats ledger. It covers every recorded
// request, not just the bodies still present in request_logs.
type LogStats struct {
	Requests      int     `json:"requests"`
	Successful    int     `json:"successful"`
	ClientErrors  int     `json:"client_errors"`
	ServerErrors  int     `json:"server_errors"`
	Other         int     `json:"other"`
	SuccessRate   float64 `json:"success_rate"`
	AvgDurationMS int64   `json:"avg_duration_ms"`
	P95DurationMS int64   `json:"p95_duration_ms"`
}

// LogStatsFilter narrows the aggregate by time range, provider, or model.
type LogStatsFilter struct {
	Start    *time.Time
	End      *time.Time
	Provider string
	Model    string
}

func logStatsWhere(f LogStatsFilter) (string, []any) {
	conds := []string{}
	args := []any{}
	if f.Start != nil {
		conds = append(conds, "ts >= ?")
		args = append(args, f.Start.UTC().Format(usageTimestampLayout))
	}
	if f.End != nil {
		conds = append(conds, "ts <= ?")
		args = append(args, f.End.UTC().Format(usageTimestampLayout))
	}
	if f.Provider != "" {
		conds = append(conds, "provider = ?")
		args = append(args, f.Provider)
	}
	if f.Model != "" {
		conds = append(conds, "model = ?")
		args = append(args, f.Model)
	}
	if len(conds) == 0 {
		return "", args
	}
	return " WHERE " + strings.Join(conds, " AND "), args
}

// QueryLogStats returns aggregate counts, success rate, average duration, and
// p95 duration over the matching rows in the stats table.
func (s *UsageStore) QueryLogStats(f LogStatsFilter) (LogStats, error) {
	if err := s.Flush(); err != nil {
		return LogStats{}, err
	}
	where, args := logStatsWhere(f)

	var st LogStats
	var totalDuration int64
	err := s.read.QueryRow(`SELECT COUNT(*),
		COALESCE(SUM(CASE WHEN status BETWEEN 200 AND 299 THEN 1 ELSE 0 END), 0),
		COALESCE(SUM(CASE WHEN status BETWEEN 400 AND 499 THEN 1 ELSE 0 END), 0),
		COALESCE(SUM(CASE WHEN status >= 500 THEN 1 ELSE 0 END), 0),
		COALESCE(SUM(duration_ms), 0)
		FROM `+s.statsTable()+where, args...).
		Scan(&st.Requests, &st.Successful, &st.ClientErrors, &st.ServerErrors, &totalDuration)
	if err != nil {
		return LogStats{}, fmt.Errorf("summing request stats: %w", err)
	}
	if st.Requests == 0 {
		return LogStats{}, nil
	}
	st.Other = st.Requests - st.Successful - st.ClientErrors - st.ServerErrors
	st.SuccessRate = float64(st.Successful) * 100 / float64(st.Requests)
	st.AvgDurationMS = int64(math.Round(float64(totalDuration) / float64(st.Requests)))

	// Nearest-rank percentile, matching the panel's previous calculation:
	// index floor(n * 0.95), clamped to the last row.
	idx := int(float64(st.Requests) * 0.95)
	if idx >= st.Requests {
		idx = st.Requests - 1
	}
	err = s.read.QueryRow(
		"SELECT duration_ms FROM "+s.statsTable()+where+" ORDER BY duration_ms LIMIT 1 OFFSET ?",
		append(args, idx)...,
	).Scan(&st.P95DurationMS)
	if err != nil {
		return LogStats{}, fmt.Errorf("reading request stats p95: %w", err)
	}
	return st, nil
}

// LogHistoryFilter narrows the full-history list and bucket aggregation.
// Unlike the body-retained window, this runs over the never-pruned stats
// ledger, so it covers every recorded request.
type LogHistoryFilter struct {
	Start    *time.Time
	End      *time.Time
	Provider string
	Model    string
	User     string
	// Status is a bucket filter: "2xx", "4xx", or "5xx" ("" means all).
	Status string
	// Query matches id/provider/model/account/user/endpoint substrings.
	Query string
}

func escapeLikePattern(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `%`, `\%`)
	s = strings.ReplaceAll(s, `_`, `\_`)
	return "%" + s + "%"
}

func logHistoryWhere(f LogHistoryFilter) (string, []any) {
	conds := []string{}
	args := []any{}
	if f.Start != nil {
		conds = append(conds, "ts >= ?")
		args = append(args, f.Start.UTC().Format(usageTimestampLayout))
	}
	if f.End != nil {
		conds = append(conds, "ts <= ?")
		args = append(args, f.End.UTC().Format(usageTimestampLayout))
	}
	if f.Provider != "" {
		conds = append(conds, "provider = ?")
		args = append(args, f.Provider)
	}
	if f.Model != "" {
		conds = append(conds, "model = ?")
		args = append(args, f.Model)
	}
	if f.User != "" {
		conds = append(conds, "user = ?")
		args = append(args, f.User)
	}
	switch f.Status {
	case "2xx":
		conds = append(conds, "status BETWEEN 200 AND 299")
	case "4xx":
		conds = append(conds, "status BETWEEN 400 AND 499")
	case "5xx":
		conds = append(conds, "status >= 500")
	}
	if f.Query != "" {
		pattern := escapeLikePattern(f.Query)
		conds = append(conds, "(id LIKE ? ESCAPE '\\' OR provider LIKE ? ESCAPE '\\' OR model LIKE ? ESCAPE '\\' OR account LIKE ? ESCAPE '\\' OR user LIKE ? ESCAPE '\\' OR endpoint LIKE ? ESCAPE '\\')")
		for range 6 {
			args = append(args, pattern)
		}
	}
	if len(conds) == 0 {
		return "", args
	}
	return " WHERE " + strings.Join(conds, " AND "), args
}

// logHistoryOrder validates a "column:dir" sort spec and renders the ORDER BY
// clause. The rowid tie-break keeps paging stable over equal timestamps.
func logHistoryOrder(sort string) (string, *apiError) {
	key, dir := "timestamp", "desc"
	if sort != "" {
		parts := strings.Split(sort, ":")
		if len(parts) != 2 {
			return "", &apiError{http.StatusBadRequest, "invalid sort (want column:dir)", "invalid_request_error", "invalid_sort"}
		}
		key, dir = parts[0], strings.ToLower(parts[1])
	}
	column, ok := map[string]string{
		"timestamp":   "ts",
		"id":          "id",
		"provider":    "provider",
		"model":       "model",
		"status":      "status",
		"duration_ms": "duration_ms",
		"tokens":      "total_tokens",
	}[key]
	if !ok || (dir != "asc" && dir != "desc") {
		return "", &apiError{http.StatusBadRequest, "invalid sort (want column:dir)", "invalid_request_error", "invalid_sort"}
	}
	dirSQL := "DESC"
	if dir == "asc" {
		dirSQL = "ASC"
	}
	return column + " " + dirSQL + ", rowid " + dirSQL, nil
}

// logHistoryColumns is the full-history projection. has_body is a literal 0
// in unified mode: bodies are never stored there. TTFT is a literal 0 on the
// legacy stats ledger, which never recorded it.
func (s *UsageStore) logHistoryColumns() string {
	hasBody, ttft := "0", "0"
	if !s.unified {
		hasBody = `(id <> '' AND EXISTS(SELECT 1 FROM request_logs WHERE request_logs.id = request_stats.id))`
	} else {
		ttft = "ttft_ms"
	}
	return `id, ts, endpoint, provider, model, account, user, status, duration_ms, ` + ttft + ` AS ttft_ms, stream,
	prompt_tokens, completion_tokens, thinking_tokens, cached_tokens, total_tokens,
	request_bytes, response_bytes, ` + hasBody
}

// QueryLogHistory returns one page of the full history (newest first unless
// ordered otherwise by the sort spec), the total matching row count, and
// every distinct provider in the ledger (for filter dropdowns, including
// retired ones).
func (s *UsageStore) QueryLogHistory(f LogHistoryFilter, sort string, limit, offset int) ([]LogSummary, int, []string, error) {
	if err := s.Flush(); err != nil {
		return nil, 0, nil, err
	}
	order, apiErr := logHistoryOrder(sort)
	if apiErr != nil {
		return nil, 0, nil, fmt.Errorf("invalid log history sort: %w", apiErr)
	}
	where, args := logHistoryWhere(f)

	var total int
	if err := s.read.QueryRow("SELECT COUNT(*) FROM "+s.statsTable()+where, args...).Scan(&total); err != nil {
		return nil, 0, nil, fmt.Errorf("counting log history: %w", err)
	}

	rows, err := s.read.Query(
		"SELECT "+s.logHistoryColumns()+" FROM "+s.statsTable()+where+" ORDER BY "+order+" LIMIT ? OFFSET ?",
		append(append([]any{}, args...), limit, offset)...,
	)
	if err != nil {
		return nil, 0, nil, fmt.Errorf("querying log history: %w", err)
	}
	defer rows.Close()

	out := []LogSummary{}
	for rows.Next() {
		var (
			e         LogSummary
			streamInt int
			hasBody   int
		)
		err := rows.Scan(&e.ID, &e.TS, &e.Endpoint, &e.Provider, &e.Model, &e.Account, &e.User,
			&e.Status, &e.DurationMS, &e.TTFTMS, &streamInt,
			&e.InputTokens, &e.OutputTokens, &e.ThinkingTokens, &e.CacheReadTokens, &e.TotalTokens,
			&e.RequestBytes, &e.ResponseBytes, &hasBody)
		if err != nil {
			return nil, 0, nil, err
		}
		e.Stream = streamInt != 0
		e.HasBody = hasBody != 0
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, nil, err
	}

	providers := []string{}
	prows, err := s.read.Query("SELECT DISTINCT provider FROM " + s.statsTable() + " WHERE provider <> '' ORDER BY provider")
	if err != nil {
		return nil, 0, nil, fmt.Errorf("listing log providers: %w", err)
	}
	defer prows.Close()
	for prows.Next() {
		var name string
		if err := prows.Scan(&name); err != nil {
			return nil, 0, nil, err
		}
		providers = append(providers, name)
	}
	return out, total, providers, prows.Err()
}

// LogBucket is one time bucket of the history aggregation behind the chart.
type LogBucket struct {
	Start         string `json:"start"`
	Total         int    `json:"total"`
	Successful    int    `json:"successful"`
	ClientErrors  int    `json:"client_errors"`
	ServerErrors  int    `json:"server_errors"`
	Other         int    `json:"other"`
	TotalTokens   int64  `json:"total_tokens"`
	AvgDurationMS int64  `json:"avg_duration_ms"`
}

const logBucketCount = 24

// QueryLogBuckets aggregates the filtered history into roughly
// logBucketCount equal time buckets. When the filter carries no time window,
// the window spans the oldest to the newest matching row.
func (s *UsageStore) QueryLogBuckets(f LogHistoryFilter) ([]LogBucket, error) {
	if err := s.Flush(); err != nil {
		return nil, err
	}
	where, args := logHistoryWhere(f)

	start, end := f.Start, f.End
	if start == nil || end == nil {
		noTime := f
		noTime.Start, noTime.End = nil, nil
		whereNoTime, argsNoTime := logHistoryWhere(noTime)
		var minTS, maxTS sql.NullString
		err := s.read.QueryRow("SELECT MIN(ts), MAX(ts) FROM "+s.statsTable()+whereNoTime, argsNoTime...).Scan(&minTS, &maxTS)
		if err != nil {
			return nil, fmt.Errorf("bounding log buckets: %w", err)
		}
		if !minTS.Valid || !maxTS.Valid {
			return []LogBucket{}, nil
		}
		lo, err := time.Parse(usageTimestampLayout, minTS.String)
		if err != nil {
			return nil, fmt.Errorf("parsing oldest log timestamp: %w", err)
		}
		hi, err := time.Parse(usageTimestampLayout, maxTS.String)
		if err != nil {
			return nil, fmt.Errorf("parsing newest log timestamp: %w", err)
		}
		start, end = &lo, &hi
	}

	spanSec := int64(end.Sub(*start).Seconds())
	if spanSec < 1 {
		spanSec = 1
	}
	bucketSec := spanSec / logBucketCount
	if bucketSec < 1 {
		bucketSec = 1
	}
	bucketCount := int((spanSec + bucketSec - 1) / bucketSec)
	startUnix := start.Unix()
	buckets := make([]LogBucket, bucketCount)
	for i := range buckets {
		buckets[i].Start = time.Unix(startUnix+int64(i)*bucketSec, 0).UTC().Format(usageTimestampLayout)
	}

	rows, err := s.read.Query(
		`SELECT CAST((unixepoch(ts) - ?) / ? AS INTEGER),
			COUNT(*),
			COALESCE(SUM(CASE WHEN status BETWEEN 200 AND 299 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status BETWEEN 400 AND 499 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status >= 500 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status NOT BETWEEN 200 AND 299 AND status NOT BETWEEN 400 AND 499 AND status < 500 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(total_tokens), 0),
			COALESCE(AVG(duration_ms), 0)
		 FROM `+s.statsTable()+where+` GROUP BY 1 ORDER BY 1`,
		append([]any{startUnix, bucketSec}, args...)...,
	)
	if err != nil {
		return nil, fmt.Errorf("aggregating log buckets: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var (
			idx                        int
			avg                        float64
			total, succ, cli, srv, oth int
			tokens                     int64
		)
		if err := rows.Scan(&idx, &total, &succ, &cli, &srv, &oth, &tokens, &avg); err != nil {
			return nil, err
		}
		if idx < 0 {
			continue
		}
		// A row exactly at the window end computes one past the last bucket;
		// it belongs to that last bucket.
		if idx >= bucketCount {
			idx = bucketCount - 1
		}
		buckets[idx].Total = total
		buckets[idx].Successful = succ
		buckets[idx].ClientErrors = cli
		buckets[idx].ServerErrors = srv
		buckets[idx].Other = oth
		buckets[idx].TotalTokens = tokens
		buckets[idx].AvgDurationMS = int64(math.Round(avg))
	}
	return buckets, rows.Err()
}

// logEntry is the in-flight log record attached to a request context.
type logEntry struct {
	RequestLog
	started        time.Time
	firstToken     time.Time
	statusOverride int
}

type logKey struct{}

// userKey carries the request used for caller attribution into contexts that
// only expose a context (the completions package).
type userKey struct{}

// withUser stores the request so usage attribution can read its headers.
func withUser(ctx context.Context, r *http.Request) context.Context {
	return context.WithValue(ctx, userKey{}, r)
}

func logFromContext(ctx context.Context) *logEntry {
	entry, _ := ctx.Value(logKey{}).(*logEntry)
	return entry
}

// SetRequestMeta records the model and streaming mode parsed by the handler.
func (e *logEntry) SetRequestMeta(model string, stream bool) {
	e.Model = model
	e.Stream = stream
}

// SetFirstToken records when the first streamed delta was forwarded. Only the
// first call counts, so a handler callback that fires per delta stays cheap.
func (e *logEntry) SetFirstToken() {
	if e.firstToken.IsZero() {
		e.firstToken = time.Now()
	}
}

// SetModel records which model and provider served the request.
func (e *logEntry) SetModel(model, provider string) {
	e.Model = model
	e.Provider = provider
}

// SetAccount records which provider account served the request.
func (e *logEntry) SetAccount(account string) {
	e.Account = account
}

// SetUsage stores the token accounting reported for the request.
func (e *logEntry) SetUsage(u backend.Usage) {
	e.Usage = u
}

// SetResult stores the response body captured from the completed chat result.
func (e *logEntry) SetResult(content string, toolCalls []backend.ToolCall, finishReason string) {
	if e.Response != "" {
		return
	}
	resp := struct {
		Content      string             `json:"content,omitempty"`
		ToolCalls    []backend.ToolCall `json:"tool_calls,omitempty"`
		FinishReason string             `json:"finish_reason,omitempty"`
	}{Content: content, ToolCalls: toolCalls, FinishReason: finishReason}
	if b, err := json.Marshal(resp); err == nil {
		e.Response = string(b)
	}
}

// SetError marks the log entry failed with the upstream status and message.
func (e *logEntry) SetError(status int, message string) {
	e.statusOverride = status
	if e.Response != "" {
		return
	}
	data, err := json.Marshal(map[string]any{
		"error": map[string]any{"message": message, "type": "backend_error"},
	})
	if err == nil {
		e.Response = string(data)
	}
}

// logResponseWriter records status, written bytes, and buffered body
// (non-stream only).
type logResponseWriter struct {
	http.ResponseWriter
	status  int
	body    bytes.Buffer
	capture bool
	written int64
}

// Unwrap exposes the underlying writer to http.ResponseController.
func (w *logResponseWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *logResponseWriter) WriteHeader(status int) {
	w.status = status
	if strings.HasPrefix(w.Header().Get("Content-Type"), "text/event-stream") {
		w.capture = false
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *logResponseWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	if w.capture && w.body.Len() < maxLogBody {
		n := maxLogBody - w.body.Len()
		if n > len(b) {
			n = len(b)
		}
		w.body.Write(b[:n])
	}
	n, err := w.ResponseWriter.Write(b)
	w.written += int64(n)
	return n, err
}

func (w *logResponseWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// countingReadCloser counts the bytes a handler reads from the request body.
type countingReadCloser struct {
	rc io.ReadCloser
	n  int64
}

func (c *countingReadCloser) Read(p []byte) (int, error) {
	n, err := c.rc.Read(p)
	c.n += int64(n)
	return n, err
}

func (c *countingReadCloser) Close() error { return c.rc.Close() }

// remoteIP returns the client address without its port. X-Forwarded-For is
// deliberately ignored: until admin auth exists the header is client-controlled.
func remoteIP(r *http.Request) string {
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}

// truncateRunes caps s at max runes without splitting a multi-byte rune.
func truncateRunes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}

// logged captures the final status and, for completion endpoints, the
// structured result recorded by the handler. It also assigns the request ID
// (ignoring any client-supplied one), counts body bytes, and buffers bodies only
// for the legacy ledgers; unified storage never keeps request or response
// bodies. Request bodies are never persisted; handlers report the model and
// stream flag via SetRequestMeta.
func (s *Server) logged(endpoint string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		entry := &logEntry{
			RequestLog: RequestLog{ID: backend.UUID(), Endpoint: endpoint, User: usageUser(r)},
			started:    time.Now(),
		}
		if key := tenantKeyFromContext(r.Context()); key != nil {
			entry.APIKeyID = key.ID
		}
		entry.IP = remoteIP(r)
		entry.UserAgent = truncateRunes(r.UserAgent(), 256)
		var counted *countingReadCloser
		if r.Body != nil {
			counted = &countingReadCloser{rc: r.Body}
			r.Body = counted
		}
		w.Header().Set("X-Request-Id", entry.ID)
		lw := &logResponseWriter{ResponseWriter: w, capture: s.usage == nil || !s.usage.Unified()}
		next(lw, r.WithContext(withUser(context.WithValue(r.Context(), logKey{}, entry), r)))
		if counted != nil {
			entry.RequestBytes = counted.n
		}
		entry.ResponseBytes = lw.written
		entry.Status = lw.status
		if entry.statusOverride != 0 {
			entry.Status = entry.statusOverride
		}
		if entry.Response == "" && lw.body.Len() > 0 {
			entry.Response = lw.body.String()
		}
		if entry.Provider == "" && entry.Model != "" {
			entry.Provider = s.ownerOf(r.Context(), entry.Model)
		}
		entry.DurationMS = time.Since(entry.started).Milliseconds()
		if !entry.firstToken.IsZero() {
			entry.TTFTMS = entry.firstToken.Sub(entry.started).Milliseconds()
		}
		entry.TS = entry.started.UTC().Format(usageTimestampLayout)
		if entry.Model != "" {
			entry.CostUSD = s.pricing.Load().Cost(entry.Model, entry.Usage)
		}
		if s.usage != nil && s.usage.Unified() {
			// SetResult/SetError still fill the body fields for the legacy
			// ledgers and SSE subscribers; unified storage never keeps them.
			entry.Request = ""
			entry.Response = ""
		}
		if s.usage != nil {
			if err := s.usage.RecordLog(entry.RequestLog); err != nil {
				slog.Warn("request log failed", "endpoint", endpoint, "err", err)
			}
		}
		s.publishLog(entry.RequestLog)
	}
}

// logBroker fans finished request logs out to SSE subscribers.
type logBroker struct {
	mu   sync.Mutex
	subs map[chan RequestLog]struct{}
}

func newLogBroker() *logBroker {
	return &logBroker{subs: map[chan RequestLog]struct{}{}}
}

func (b *logBroker) publish(e RequestLog) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for ch := range b.subs {
		select {
		case ch <- e:
		default: // slow subscriber: drop instead of stalling the request path
		}
	}
}

func (b *logBroker) subscribe() chan RequestLog {
	ch := make(chan RequestLog, 16)
	b.mu.Lock()
	b.subs[ch] = struct{}{}
	b.mu.Unlock()
	return ch
}

func (b *logBroker) unsubscribe(ch chan RequestLog) {
	b.mu.Lock()
	delete(b.subs, ch)
	b.mu.Unlock()
}

func (s *Server) publishLog(e RequestLog) {
	if s.logs != nil {
		s.logs.publish(e)
	}
}

// rawOrString embeds body JSON as-is, falling back to a JSON string.
func rawOrString(body string) any {
	if body != "" && json.Valid([]byte(body)) {
		return json.RawMessage(body)
	}
	return body
}

func requestLogMeta(e RequestLog) map[string]any {
	return map[string]any{
		"id":          e.ID,
		"timestamp":   e.TS,
		"endpoint":    e.Endpoint,
		"provider":    e.Provider,
		"model":       e.Model,
		"account":     e.Account,
		"user":        e.User,
		"status":      e.Status,
		"duration_ms": e.DurationMS,
		"ttft_ms":     e.TTFTMS,
		"stream":      e.Stream,
		// request_bytes/response_bytes are the counted wire sizes in unified
		// mode and the retained-body lengths in legacy mode. ip/user_agent are
		// recorded only by unified storage.
		"request_bytes":  e.RequestBytes,
		"response_bytes": e.ResponseBytes,
		"ip":             e.IP,
		"user_agent":     e.UserAgent,
		"usage": map[string]any{
			"prompt_tokens":     e.InputTokens,
			"completion_tokens": e.OutputTokens,
			"thinking_tokens":   e.ThinkingTokens,
			"cached_tokens":     e.CacheReadTokens,
			"total_tokens":      e.TotalTokens,
		},
	}
}

func requestLogView(e RequestLog) map[string]any {
	v := requestLogMeta(e)
	v["request"] = rawOrString(e.Request)
	v["response"] = rawOrString(e.Response)
	return v
}

func requestLogSummaryView(e LogSummary) map[string]any {
	v := requestLogMeta(e.RequestLog)
	v["has_body"] = e.HasBody
	return v
}

func (s *Server) handleLogging(w http.ResponseWriter, r *http.Request) {
	if s.usage == nil {
		writeError(w, &apiError{http.StatusNotFound, "logging is disabled", "invalid_request_error", "logging_disabled"})
		return
	}
	q := r.URL.Query()
	limit := 100
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n <= 0 {
			writeError(w, &apiError{http.StatusBadRequest, "invalid limit", "invalid_request_error", "invalid_limit"})
			return
		}
		limit = min(n, logRetention)
	}
	offset := 0
	if v := q.Get("offset"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 {
			writeError(w, &apiError{http.StatusBadRequest, "invalid offset", "invalid_request_error", "invalid_offset"})
			return
		}
		offset = n
	}
	include := q.Get("include")
	if include != "" && include != "all" {
		writeError(w, &apiError{http.StatusBadRequest, `invalid include (want "all")`, "invalid_request_error", "invalid_include"})
		return
	}
	data := []map[string]any{}
	// Unified storage keeps no bodies, so include=all changes nothing there;
	// the legacy body-retained list keeps its exact behavior.
	if include == "all" && !s.usage.Unified() {
		logs, err := s.usage.QueryLogs(limit, offset)
		if err != nil {
			slog.Warn("log query failed", "err", err)
			writeError(w, &apiError{http.StatusInternalServerError, "log query failed", "server_error", "log_query_failed"})
			return
		}
		for _, e := range logs {
			data = append(data, requestLogView(e))
		}
	} else {
		logs, err := s.usage.QueryLogSummaries(limit, offset)
		if err != nil {
			slog.Warn("log query failed", "err", err)
			writeError(w, &apiError{http.StatusInternalServerError, "log query failed", "server_error", "log_query_failed"})
			return
		}
		for _, e := range logs {
			data = append(data, requestLogSummaryView(e))
		}
	}
	writeJSON(w, map[string]any{
		"object":       "logging",
		"generated_at": time.Now().UTC(),
		"data":         data,
	})
}

// handleLogStats returns aggregate metrics from the full stats ledger.
func (s *Server) handleLogStats(w http.ResponseWriter, r *http.Request) {
	if s.usage == nil {
		writeError(w, &apiError{http.StatusNotFound, "logging is disabled", "invalid_request_error", "logging_disabled"})
		return
	}
	q := r.URL.Query()
	f := LogStatsFilter{Provider: q.Get("provider"), Model: q.Get("model")}
	var err error
	if f.Start, err = parseUsageTime(q.Get("start")); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid start: " + err.Error(), "invalid_request_error", "invalid_time"})
		return
	}
	if f.End, err = parseUsageTime(q.Get("end")); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid end: " + err.Error(), "invalid_request_error", "invalid_time"})
		return
	}
	stats, err := s.usage.QueryLogStats(f)
	if err != nil {
		slog.Warn("log stats query failed", "err", err)
		writeError(w, &apiError{http.StatusInternalServerError, "log stats query failed", "server_error", "log_stats_failed"})
		return
	}
	writeJSON(w, map[string]any{
		"object":       "logging.stats",
		"generated_at": time.Now().UTC(),
		"data":         stats,
	})
}

func parseLogHistoryFilter(r *http.Request) (LogHistoryFilter, *apiError) {
	q := r.URL.Query()
	f := LogHistoryFilter{
		Provider: q.Get("provider"),
		Model:    q.Get("model"),
		User:     q.Get("user"),
		Status:   q.Get("status"),
		Query:    q.Get("q"),
	}
	switch f.Status {
	case "", "2xx", "4xx", "5xx":
	default:
		return f, &apiError{http.StatusBadRequest, "invalid status filter (want 2xx, 4xx, or 5xx)", "invalid_request_error", "invalid_status"}
	}
	var err error
	if f.Start, err = parseUsageTime(q.Get("start")); err != nil {
		return f, &apiError{http.StatusBadRequest, "invalid start: " + err.Error(), "invalid_request_error", "invalid_time"}
	}
	if f.End, err = parseUsageTime(q.Get("end")); err != nil {
		return f, &apiError{http.StatusBadRequest, "invalid end: " + err.Error(), "invalid_request_error", "invalid_time"}
	}
	return f, nil
}

// handleLogHistory returns one filtered, paginated page of the full request
// history from the never-pruned stats ledger, plus the total match count and
// the distinct provider list used by the filter dropdown.
func (s *Server) handleLogHistory(w http.ResponseWriter, r *http.Request) {
	if s.usage == nil {
		writeError(w, &apiError{http.StatusNotFound, "logging is disabled", "invalid_request_error", "logging_disabled"})
		return
	}
	f, apiErr := parseLogHistoryFilter(r)
	if apiErr != nil {
		writeError(w, apiErr)
		return
	}
	q := r.URL.Query()
	limit := 25
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n <= 0 {
			writeError(w, &apiError{http.StatusBadRequest, "invalid limit", "invalid_request_error", "invalid_limit"})
			return
		}
		limit = min(n, 100)
	}
	offset := 0
	if v := q.Get("offset"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 {
			writeError(w, &apiError{http.StatusBadRequest, "invalid offset", "invalid_request_error", "invalid_offset"})
			return
		}
		offset = n
	}
	if _, apiErr := logHistoryOrder(q.Get("sort")); apiErr != nil {
		writeError(w, apiErr)
		return
	}
	logs, total, providers, err := s.usage.QueryLogHistory(f, q.Get("sort"), limit, offset)
	if err != nil {
		slog.Warn("log history query failed", "err", err)
		writeError(w, &apiError{http.StatusInternalServerError, "log history query failed", "server_error", "log_query_failed"})
		return
	}
	data := []map[string]any{}
	for _, e := range logs {
		data = append(data, requestLogSummaryView(e))
	}
	writeJSON(w, map[string]any{
		"object":       "logging.history",
		"generated_at": time.Now().UTC(),
		"data":         data,
		"total":        total,
		"providers":    providers,
	})
}

// handleLogBuckets aggregates the filtered history into time buckets for the
// trend chart. The range parameter (1h, 24h, 7d, all) sets the window.
func (s *Server) handleLogBuckets(w http.ResponseWriter, r *http.Request) {
	if s.usage == nil {
		writeError(w, &apiError{http.StatusNotFound, "logging is disabled", "invalid_request_error", "logging_disabled"})
		return
	}
	f, apiErr := parseLogHistoryFilter(r)
	if apiErr != nil {
		writeError(w, apiErr)
		return
	}
	rangeName := r.URL.Query().Get("range")
	if rangeName == "" {
		rangeName = "all"
	}
	durations := map[string]time.Duration{
		"1h":  time.Hour,
		"24h": 24 * time.Hour,
		"7d":  7 * 24 * time.Hour,
	}
	if rangeName != "all" {
		dur, ok := durations[rangeName]
		if !ok {
			writeError(w, &apiError{http.StatusBadRequest, "invalid range (want 1h, 24h, 7d, or all)", "invalid_request_error", "invalid_range"})
			return
		}
		end := time.Now().UTC()
		start := end.Add(-dur)
		f.Start, f.End = &start, &end
	}
	buckets, err := s.usage.QueryLogBuckets(f)
	if err != nil {
		slog.Warn("log bucket query failed", "err", err)
		writeError(w, &apiError{http.StatusInternalServerError, "log bucket query failed", "server_error", "log_query_failed"})
		return
	}
	writeJSON(w, map[string]any{
		"object":       "logging.buckets",
		"generated_at": time.Now().UTC(),
		"data":         buckets,
	})
}

// handleLogStream live-tails request logs as Server-Sent Events.
func (s *Server) handleLogStream(w http.ResponseWriter, r *http.Request) {
	if s.usage == nil {
		writeError(w, &apiError{http.StatusNotFound, "logging is disabled", "invalid_request_error", "logging_disabled"})
		return
	}
	include := r.URL.Query().Get("include")
	if include != "" && include != "all" {
		writeError(w, &apiError{http.StatusBadRequest, `invalid include (want "all")`, "invalid_request_error", "invalid_include"})
		return
	}
	if s.logs == nil {
		writeError(w, &apiError{http.StatusInternalServerError, "log stream unavailable", "server_error", "stream_unavailable"})
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, &apiError{http.StatusInternalServerError, "streaming unsupported", "server_error", "streaming_unsupported"})
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	fmt.Fprint(w, "retry: 3000\n\nevent: ready\ndata: {}\n\n")
	flusher.Flush()

	ch := s.logs.subscribe()
	defer s.logs.unsubscribe(ch)

	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()
	for {
		select {
		case e := <-ch:
			var view map[string]any
			if include == "all" && !s.usage.Unified() {
				view = requestLogView(e)
			} else {
				// Legacy streamed entries carry bodies only, so their byte
				// counts still derive from them; unified entries already hold
				// the counted wire bytes.
				if !s.usage.Unified() {
					e.RequestBytes = int64(len(e.Request))
					e.ResponseBytes = int64(len(e.Response))
				}
				view = requestLogSummaryView(LogSummary{RequestLog: e})
			}
			data, _ := json.Marshal(view)
			fmt.Fprintf(w, "event: log\ndata: %s\n\n", data)
			flusher.Flush()
		case <-ping.C:
			fmt.Fprint(w, ": keepalive\n\n")
			flusher.Flush()
		case <-r.Context().Done():
			return
		}
	}
}

func (s *Server) handleLog(w http.ResponseWriter, r *http.Request) {
	if s.usage == nil {
		writeError(w, &apiError{http.StatusNotFound, "logging is disabled", "invalid_request_error", "logging_disabled"})
		return
	}
	e, err := s.usage.QueryLog(r.PathValue("id"))
	if err != nil {
		slog.Warn("log query failed", "err", err)
		writeError(w, &apiError{http.StatusInternalServerError, "log query failed", "server_error", "log_query_failed"})
		return
	}
	if e == nil {
		// The full history still lists this request; only its body fell out
		// of the retention window. Report that distinctly from an ID that
		// was never recorded. Unified storage never prunes rows, so there the
		// detail is either present or unknown.
		if s.usage.Unified() {
			writeError(w, &apiError{http.StatusNotFound, "log not found", "invalid_request_error", "log_not_found"})
			return
		}
		known, herr := s.usage.HasStatsEntry(r.PathValue("id"))
		if herr != nil {
			slog.Warn("log stats lookup failed", "err", herr)
			writeError(w, &apiError{http.StatusInternalServerError, "log query failed", "server_error", "log_query_failed"})
			return
		}
		if known {
			writeError(w, &apiError{http.StatusGone, "log body is outside the retention window", "invalid_request_error", "log_body_unavailable"})
			return
		}
		writeError(w, &apiError{http.StatusNotFound, "log not found", "invalid_request_error", "log_not_found"})
		return
	}
	writeJSON(w, requestLogView(*e))
}
