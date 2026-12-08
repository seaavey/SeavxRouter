package httpapi

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	_ "modernc.org/sqlite"
)

// usageTimestampLayout is fixed-width UTC so TEXT comparison stays a valid
// time ordering for range filters.
const usageTimestampLayout = "2006-01-02T15:04:05Z"

// Keep the WAL near 1 MiB instead of the default 1000 pages (~4 MiB).
const (
	usageWalAutocheckpoint = 256
	usageJournalSizeLimit  = 1 << 20

	ledgerQueueDepth = 128
	ledgerBatchMax   = 128
	ledgerFlushEvery = 75 * time.Millisecond
	ledgerPruneEvery = 10 * time.Second
)

var errUsageStoreClosed = errors.New("usage store closed")

// UsageEntry is one recorded billable request.
type UsageEntry struct {
	TS               string
	Provider         string
	Model            string
	Endpoint         string
	User             string
	PromptTokens     int
	CompletionTokens int
	ThinkingTokens   int
	CachedTokens     int
	TotalTokens      int
	CostUSD          float64
	APIKeyID         int64
	RequestID        string
}

// UsageTotals aggregates usage rows.
type UsageTotals struct {
	Requests         int     `json:"requests"`
	PromptTokens     int     `json:"prompt_tokens"`
	CompletionTokens int     `json:"completion_tokens"`
	ThinkingTokens   int     `json:"thinking_tokens"`
	CachedTokens     int     `json:"cached_tokens"`
	TotalTokens      int     `json:"total_tokens"`
	CostUSD          float64 `json:"cost_usd"`
}

// UsageGroup is one row of a grouped usage query.
type UsageGroup struct {
	Key string `json:"key"`
	UsageTotals
}

// CompressionEntry is one persisted compression event: a request whose tool
// results were rewritten before reaching the backend.
type CompressionEntry struct {
	TS          string
	Endpoint    string
	ToolResults int64
	Compressed  int64
	BytesBefore int64
	BytesAfter  int64
}

// CompressionTotals aggregates persisted compression events.
type CompressionTotals struct {
	Events         int64   `json:"events"`
	ToolResults    int64   `json:"tool_results"`
	Compressed     int64   `json:"compressed"`
	BytesBefore    int64   `json:"bytes_before"`
	BytesAfter     int64   `json:"bytes_after"`
	BytesSaved     int64   `json:"bytes_saved"`
	SavedPercent   float64 `json:"saved_percent"`
	EstTokensSaved int64   `json:"estimated_tokens_saved"`
}

// UsageFilter selects and groups usage rows.
type UsageFilter struct {
	Start    *time.Time
	End      *time.Time
	Provider string
	Model    string
	User     string
	GroupBy  string
}

// UsageStore persists request usage in SQLite. Writes are queued and committed
// in batches off the request path; reads flush the queue first so callers keep
// read-your-writes semantics.
type UsageStore struct {
	db *sql.DB
	// read is the pooled handle for queries; it equals db for the legacy
	// single-file store and is the read handle of seavx.db otherwise.
	read *sql.DB
	// unified marks a store over seavx.db: request metadata lives in the
	// requests table and nothing is pruned.
	unified bool
	// owned reports whether Close closes db. Handles shared through DB are
	// closed by DB.Close instead.
	owned bool
	// readOnly stores have no writer goroutine and skip the WAL checkpoint.
	readOnly bool

	ops       chan ledgerOp
	done      chan struct{}
	lifeMu    sync.RWMutex
	closed    bool
	closeOnce sync.Once
	closeErr  error
	pending   atomic.Int64
	overflow  atomic.Int64
}

// ledgerOp is one queued write. ack marks a Flush barrier: the writer commits
// everything queued before it, then reports the transaction result.
type ledgerOp struct {
	usage       *UsageEntry
	log         *RequestLog
	compression *CompressionEntry
	ack         chan error
}

// execer is satisfied by both *sql.DB and *sql.Tx.
type execer interface {
	Exec(query string, args ...any) (sql.Result, error)
}

const usageSchema = `CREATE TABLE IF NOT EXISTS usage (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	ts TEXT NOT NULL,
	provider TEXT NOT NULL DEFAULT '',
	model TEXT NOT NULL DEFAULT '',
	endpoint TEXT NOT NULL DEFAULT '',
	user TEXT NOT NULL DEFAULT '',
	prompt_tokens INTEGER NOT NULL DEFAULT 0,
	completion_tokens INTEGER NOT NULL DEFAULT 0,
	thinking_tokens INTEGER NOT NULL DEFAULT 0,
	cached_tokens INTEGER NOT NULL DEFAULT 0,
	total_tokens INTEGER NOT NULL DEFAULT 0,
	cost_usd REAL NOT NULL DEFAULT 0
)`

const compressionSchema = `CREATE TABLE IF NOT EXISTS compression (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	ts TEXT NOT NULL,
	endpoint TEXT NOT NULL DEFAULT '',
	tool_results INTEGER NOT NULL DEFAULT 0,
	compressed INTEGER NOT NULL DEFAULT 0,
	bytes_before INTEGER NOT NULL DEFAULT 0,
	bytes_after INTEGER NOT NULL DEFAULT 0
)`

// defaultUsageDBPath mirrors defaultAuthPath: keep state under ~/.seavx.
func DefaultUsageDBPath() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return filepath.Join(".seavx", "usage.db")
	}
	return filepath.Join(home, ".seavx", "usage.db")
}

func OpenUsageStore(path string) (*UsageStore, error) {
	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, fmt.Errorf("creating usage db dir: %w", err)
		}
	}
	dsn := fmt.Sprintf("%s?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=wal_autocheckpoint(%d)&_pragma=journal_size_limit(%d)",
		path, usageWalAutocheckpoint, usageJournalSizeLimit)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("opening usage db: %w", err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(usageSchema); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating usage table: %w", err)
	}
	if err := ensureUsageCostColumn(db); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrating usage table: %w", err)
	}
	if _, err := db.Exec(requestLogSchema); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating request log table: %w", err)
	}
	for _, mig := range []struct{ column, addSQL string }{
		{"account", "ALTER TABLE request_logs ADD COLUMN account TEXT NOT NULL DEFAULT ''"},
		// Databases created before request/response capture lack these columns;
		// without them inserts and /v1/logging?include=all fail.
		{"request", "ALTER TABLE request_logs ADD COLUMN request TEXT NOT NULL DEFAULT ''"},
		{"response", "ALTER TABLE request_logs ADD COLUMN response TEXT NOT NULL DEFAULT ''"},
	} {
		if err := ensureColumn(db, "request_logs", mig.column, mig.addSQL); err != nil {
			db.Close()
			return nil, fmt.Errorf("migrating request log table: %w", err)
		}
	}
	if _, err := db.Exec(requestStatsSchema); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating request stats table: %w", err)
	}
	// Databases whose stats table predates the history columns: add them so
	// the full-history list can serve metadata for every recorded request.
	for _, mig := range []struct{ column, addSQL string }{
		{"id", "ALTER TABLE request_stats ADD COLUMN id TEXT NOT NULL DEFAULT ''"},
		{"endpoint", "ALTER TABLE request_stats ADD COLUMN endpoint TEXT NOT NULL DEFAULT ''"},
		{"account", "ALTER TABLE request_stats ADD COLUMN account TEXT NOT NULL DEFAULT ''"},
		{"user", "ALTER TABLE request_stats ADD COLUMN user TEXT NOT NULL DEFAULT ''"},
		{"stream", "ALTER TABLE request_stats ADD COLUMN stream INTEGER NOT NULL DEFAULT 0"},
		{"prompt_tokens", "ALTER TABLE request_stats ADD COLUMN prompt_tokens INTEGER NOT NULL DEFAULT 0"},
		{"completion_tokens", "ALTER TABLE request_stats ADD COLUMN completion_tokens INTEGER NOT NULL DEFAULT 0"},
		{"thinking_tokens", "ALTER TABLE request_stats ADD COLUMN thinking_tokens INTEGER NOT NULL DEFAULT 0"},
		{"cached_tokens", "ALTER TABLE request_stats ADD COLUMN cached_tokens INTEGER NOT NULL DEFAULT 0"},
		{"total_tokens", "ALTER TABLE request_stats ADD COLUMN total_tokens INTEGER NOT NULL DEFAULT 0"},
		{"request_bytes", "ALTER TABLE request_stats ADD COLUMN request_bytes INTEGER NOT NULL DEFAULT 0"},
		{"response_bytes", "ALTER TABLE request_stats ADD COLUMN response_bytes INTEGER NOT NULL DEFAULT 0"},
	} {
		if err := ensureColumn(db, "request_stats", mig.column, mig.addSQL); err != nil {
			db.Close()
			return nil, fmt.Errorf("migrating request stats table: %w", err)
		}
	}
	// Backfill once for databases created before request_stats existed. The
	// uncorrelated NOT EXISTS makes restarts a no-op after the first row lands.
	if _, err := db.Exec(`INSERT INTO request_stats (ts, provider, model, status, duration_ms)
		SELECT ts, provider, model, status, duration_ms FROM request_logs
		WHERE NOT EXISTS (SELECT 1 FROM request_stats)`); err != nil {
		db.Close()
		return nil, fmt.Errorf("backfilling request stats: %w", err)
	}
	// Fill metadata columns on rows recorded before they existed, matching
	// against the bodies retained in request_logs (unambiguous matches only).
	if err := backfillStatsMetadata(db); err != nil {
		db.Close()
		return nil, fmt.Errorf("backfilling request stats metadata: %w", err)
	}
	if _, err := db.Exec(compressionSchema); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating compression table: %w", err)
	}
	if _, err := db.Exec(auditSchema); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating audit table: %w", err)
	}
	if _, err := db.Exec("CREATE INDEX IF NOT EXISTS usage_ts ON usage(ts)"); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating usage index: %w", err)
	}
	if _, err := db.Exec("CREATE INDEX IF NOT EXISTS usage_user_ts ON usage(user, ts)"); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating usage user index: %w", err)
	}
	if _, err := db.Exec("CREATE INDEX IF NOT EXISTS request_logs_ts ON request_logs(ts)"); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating request log index: %w", err)
	}
	if _, err := db.Exec("CREATE INDEX IF NOT EXISTS request_stats_ts ON request_stats(ts)"); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating request stats index: %w", err)
	}
	if _, err := db.Exec("CREATE INDEX IF NOT EXISTS request_stats_provider_ts ON request_stats(provider, ts)"); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating request stats provider index: %w", err)
	}
	// p95 sorts by duration over the whole (never-pruned) ledger; without an
	// index SQLite builds a temp B-tree on every stats request.
	if _, err := db.Exec("CREATE INDEX IF NOT EXISTS request_stats_duration ON request_stats(duration_ms)"); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating request stats duration index: %w", err)
	}
	if _, err := db.Exec("CREATE INDEX IF NOT EXISTS request_stats_provider_duration ON request_stats(provider, duration_ms)"); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating request stats provider duration index: %w", err)
	}
	if _, err := db.Exec("CREATE INDEX IF NOT EXISTS compression_ts ON compression(ts)"); err != nil {
		db.Close()
		return nil, fmt.Errorf("creating compression index: %w", err)
	}
	store := &UsageStore{
		db:    db,
		read:  db,
		owned: true,
		ops:   make(chan ledgerOp, ledgerQueueDepth),
		done:  make(chan struct{}),
	}
	go store.writer()
	return store, nil
}

// OpenUnifiedUsageStore returns a usage store over the shared seavx.db. The
// caller keeps ownership of db: Close drains the writer but leaves both
// handles open for DB.Close.
func OpenUnifiedUsageStore(db *DB) *UsageStore {
	store := &UsageStore{
		db:      db.Write(),
		read:    db.Read(),
		unified: true,
		ops:     make(chan ledgerOp, ledgerQueueDepth),
		done:    make(chan struct{}),
	}
	// Redact once on open so a restart applies the retention window even when
	// the process never reaches the first hourly tick.
	_ = store.redactOldRequests(time.Now())
	go store.writer()
	return store
}

// OpenUnifiedUsageStoreReadOnly opens seavx.db for read-only clients such as
// the tui. It creates no schema and starts no writer: the TUI is a separate
// process and must only read.
func OpenUnifiedUsageStoreReadOnly(path string) (*UsageStore, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("usage db %s is not available: %w (start seavxrouter with the unified database enabled or pass -db)", path, err)
	}
	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, fmt.Errorf("opening usage db read-only: %w", err)
	}
	db.SetMaxOpenConns(1)
	// closed: true makes the queued write paths return errUsageStoreClosed
	// instead of hitting the read-only handle. ops and done stay nil: Close
	// tolerates both and skips the WAL checkpoint because readOnly is set.
	return &UsageStore{db: db, read: db, unified: true, readOnly: true, owned: true, closed: true}, nil
}

// redactOldRequests clears request metadata older than the 30-day retention
// window. Unified mode keeps requests rows forever, but the IP address and
// user agent must not outlive it. Failures are logged and returned so the
// caller (or a test) can still observe them.
func (s *UsageStore) redactOldRequests(now time.Time) error {
	cutoff := now.UTC().AddDate(0, 0, -30).Format(usageTimestampLayout)
	_, err := s.db.Exec(`UPDATE requests SET ip = '', user_agent = ''
		WHERE ts < ? AND (ip <> '' OR user_agent <> '')`, cutoff)
	if err != nil {
		slog.Warn("request metadata redaction failed", "err", err)
	}
	return err
}

// Unified reports whether the store writes the unified seavx.db schema.
func (s *UsageStore) Unified() bool { return s.unified }

// Close stops accepting writes and drains the queue. An owned handle then
// truncates the WAL back into the main database (unless read-only) and closes
// it; handles shared through DB are left to DB.Close.
func (s *UsageStore) Close() error {
	s.closeOnce.Do(func() {
		s.lifeMu.Lock()
		s.closed = true
		if s.ops != nil {
			close(s.ops)
		}
		s.lifeMu.Unlock()
		if s.done != nil {
			<-s.done
		}
		if !s.owned {
			return
		}
		if !s.readOnly {
			var busy, log, checkpointed int
			_ = s.db.QueryRow("PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &log, &checkpointed)
		}
		s.closeErr = s.db.Close()
	})
	return s.closeErr
}

// ensureUsageCostColumn adds cost_usd to databases created before cost
// tracking existed.
func ensureUsageCostColumn(db *sql.DB) error {
	return ensureColumn(db, "usage", "cost_usd", "ALTER TABLE usage ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0")
}

// ensureColumn adds column to table when the table predates it.
func ensureColumn(db *sql.DB, table, column, addSQL string) error {
	rows, err := db.Query("PRAGMA table_info(" + table + ")")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			cid     int
			name    string
			typ     string
			notnull int
			dflt    any
			pk      int
		)
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err != nil {
			return err
		}
		if name == column {
			return nil
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	_, err = db.Exec(addSQL)
	return err
}

// Record queues one usage row, stamping TS with the current UTC time when unset.
func (s *UsageStore) Record(e UsageEntry) error {
	if e.TS == "" {
		e.TS = time.Now().UTC().Format(usageTimestampLayout)
	}
	return s.enqueue(ledgerOp{usage: &e})
}

// Flush waits until every write queued before the call is committed. Read paths
// call it so callers keep read-your-writes semantics.
func (s *UsageStore) Flush() error {
	if s.pending.Load() == 0 {
		return nil
	}
	ack := make(chan error, 1)
	s.lifeMu.RLock()
	if s.closed {
		s.lifeMu.RUnlock()
		return errUsageStoreClosed
	}
	s.ops <- ledgerOp{ack: ack}
	s.lifeMu.RUnlock()
	return <-ack
}

// enqueue appends one write to the queue. A full queue falls back to a
// synchronous write so no row is lost while the database catches up.
func (s *UsageStore) enqueue(op ledgerOp) error {
	s.pending.Add(1)
	s.lifeMu.RLock()
	if s.closed {
		s.lifeMu.RUnlock()
		s.pending.Add(-1)
		return errUsageStoreClosed
	}
	select {
	case s.ops <- op:
		s.lifeMu.RUnlock()
		return nil
	default:
		err := s.writeOne(op)
		s.lifeMu.RUnlock()
		s.pending.Add(-1)
		if n := s.overflow.Add(1); n == 1 || n%1000 == 0 {
			slog.Warn("usage queue full; wrote synchronously", "count", n, "err", err)
		}
		return err
	}
}

// writer commits queued writes in batches, flushing on size, timer, or a Flush
// barrier. It exits after the queue is closed and drained.
//
// Flush and SpendSince must never be called from inside a transaction on the
// same handle: the single write connection would wait on itself.
func (s *UsageStore) writer() {
	defer close(s.done)
	batch := make([]ledgerOp, 0, ledgerBatchMax)
	var acks []chan error
	lastPrune := time.Now()
	timer := time.NewTimer(ledgerFlushEvery)
	defer timer.Stop()
	// Only unified stores have a requests table to redact; the nil channel
	// keeps the case disabled for the legacy writer.
	var redact <-chan time.Time
	if s.unified {
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		redact = ticker.C
	}

	commit := func() {
		if len(batch) == 0 && len(acks) == 0 {
			return
		}
		n := len(batch)
		err := s.commitBatch(batch, &lastPrune)
		s.pending.Add(-int64(n))
		for _, ack := range acks {
			ack <- err
		}
		batch = batch[:0]
		acks = acks[:0]
		if err != nil {
			slog.Error("usage batch write failed", "ops", n, "err", err)
		}
	}
	resetTimer := func() {
		if !timer.Stop() {
			select {
			case <-timer.C:
			default:
			}
		}
		timer.Reset(ledgerFlushEvery)
	}

	for {
		select {
		case op, ok := <-s.ops:
			if !ok {
				commit()
				return
			}
			if op.ack != nil {
				acks = append(acks, op.ack)
				commit()
				resetTimer()
				continue
			}
			batch = append(batch, op)
			if len(batch) >= ledgerBatchMax {
				commit()
				resetTimer()
			}
		case <-timer.C:
			commit()
			timer.Reset(ledgerFlushEvery)
		case <-redact:
			// The writer holds no transaction here, so the redaction runs
			// between batches on the same single write connection.
			_ = s.redactOldRequests(time.Now())
		}
	}
}

// commitBatch writes one batch in a single transaction to amortize the WAL
// commit cost. Retention pruning is best-effort and rate-limited.
func (s *UsageStore) commitBatch(batch []ledgerOp, lastPrune *time.Time) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	logs := 0
	for i := range batch {
		op := &batch[i]
		switch {
		case op.usage != nil:
			err = s.insertUsage(tx, op.usage)
		case op.log != nil:
			err = s.insertLog(tx, op.log)
			logs++
		case op.compression != nil:
			err = insertCompression(tx, op.compression)
		}
		if err != nil {
			tx.Rollback()
			return err
		}
	}
	// Unified mode keeps every request row, so the legacy retention prune
	// never runs there.
	if logs > 0 && !s.unified && time.Since(*lastPrune) >= ledgerPruneEvery {
		if _, err := tx.Exec(pruneRequestLogsSQL, logRetention); err != nil {
			slog.Warn("request log prune failed", "err", err)
		}
		*lastPrune = time.Now()
	}
	return tx.Commit()
}

// writeOne is the synchronous fallback used when the queue is full. The log
// path keeps its own transaction so request_logs and request_stats still land
// together: a failed stats insert must not leave a detail-only row behind.
func (s *UsageStore) writeOne(op ledgerOp) error {
	switch {
	case op.usage != nil:
		return s.insertUsage(s.db, op.usage)
	case op.log != nil:
		tx, err := s.db.Begin()
		if err != nil {
			return err
		}
		if err := s.insertLog(tx, op.log); err != nil {
			tx.Rollback()
			return err
		}
		return tx.Commit()
	case op.compression != nil:
		return insertCompression(s.db, op.compression)
	}
	return nil
}

const insertUsageSQL = `INSERT INTO usage (ts, provider, model, endpoint, user,
	prompt_tokens, completion_tokens, thinking_tokens, cached_tokens, total_tokens, cost_usd)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

// insertUnifiedUsageSQL targets the seavx.db usage table, which links each
// row to the tenant key and the request that produced it.
const insertUnifiedUsageSQL = `INSERT INTO usage (ts, provider, model, endpoint, user,
	prompt_tokens, completion_tokens, thinking_tokens, cached_tokens, total_tokens, cost_usd, api_key_id, request_id)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

// nullableID maps the zero key ID to SQL NULL so the foreign key stays unset
// instead of pointing at a row that does not exist.
func nullableID(id int64) any {
	if id == 0 {
		return nil
	}
	return id
}

// nullableText maps an empty string to SQL NULL for optional link columns.
func nullableText(v string) any {
	if v == "" {
		return nil
	}
	return v
}

func (s *UsageStore) insertUsage(db execer, e *UsageEntry) error {
	if s.unified {
		_, err := db.Exec(insertUnifiedUsageSQL,
			e.TS, e.Provider, e.Model, e.Endpoint, e.User,
			e.PromptTokens, e.CompletionTokens, e.ThinkingTokens, e.CachedTokens, e.TotalTokens, e.CostUSD,
			nullableID(e.APIKeyID), nullableText(e.RequestID),
		)
		return err
	}
	_, err := db.Exec(insertUsageSQL,
		e.TS, e.Provider, e.Model, e.Endpoint, e.User,
		e.PromptTokens, e.CompletionTokens, e.ThinkingTokens, e.CachedTokens, e.TotalTokens, e.CostUSD,
	)
	return err
}

func usageWhere(f UsageFilter) (string, []any) {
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
	if len(conds) == 0 {
		return "", args
	}
	return " WHERE " + strings.Join(conds, " AND "), args
}

// usageGroupExpr maps group_by values to an allowlisted SQL expression.
func usageGroupExpr(groupBy string) (string, bool) {
	switch groupBy {
	case "", "day":
		return "substr(ts, 1, 10)", true
	case "hour":
		return "substr(ts, 1, 13)", true
	case "provider":
		return "provider", true
	case "model":
		return "model", true
	case "user":
		return "user", true
	case "endpoint":
		return "endpoint", true
	}
	return "", false
}

// Prompt tokens are derived from the recorded total so cached input is always
// part of input: some upstreams report cache reads outside prompt_tokens, and
// their total_tokens still includes them. This keeps input + output == total
// for every provider and makes cached_tokens a subset of input.
const usageSumColumns = `COUNT(*),
	COALESCE(SUM(CASE WHEN total_tokens >= completion_tokens AND total_tokens > 0 THEN total_tokens - completion_tokens ELSE prompt_tokens END), 0),
	COALESCE(SUM(completion_tokens), 0),
	COALESCE(SUM(thinking_tokens), 0),
	COALESCE(SUM(cached_tokens), 0),
	COALESCE(SUM(total_tokens), 0),
	COALESCE(SUM(cost_usd), 0)`

func scanUsageTotals(row interface{ Scan(...any) error }, t *UsageTotals) error {
	return row.Scan(&t.Requests, &t.PromptTokens, &t.CompletionTokens, &t.ThinkingTokens, &t.CachedTokens, &t.TotalTokens, &t.CostUSD)
}

// Query returns filtered totals plus one row per group.
func (s *UsageStore) Query(f UsageFilter) (UsageTotals, []UsageGroup, error) {
	if err := s.Flush(); err != nil {
		return UsageTotals{}, nil, err
	}
	where, args := usageWhere(f)

	var totals UsageTotals
	row := s.read.QueryRow("SELECT "+usageSumColumns+" FROM usage"+where, args...)
	if err := scanUsageTotals(row, &totals); err != nil {
		return UsageTotals{}, nil, fmt.Errorf("summing usage: %w", err)
	}

	expr, ok := usageGroupExpr(f.GroupBy)
	if !ok {
		return UsageTotals{}, nil, fmt.Errorf("invalid group_by %q", f.GroupBy)
	}
	rows, err := s.read.Query(
		"SELECT "+expr+" AS key, "+usageSumColumns+" FROM usage"+where+" GROUP BY key ORDER BY key",
		args...,
	)
	if err != nil {
		return UsageTotals{}, nil, fmt.Errorf("grouping usage: %w", err)
	}
	defer rows.Close()

	groups := []UsageGroup{}
	for rows.Next() {
		var g UsageGroup
		err := rows.Scan(&g.Key, &g.Requests, &g.PromptTokens, &g.CompletionTokens,
			&g.ThinkingTokens, &g.CachedTokens, &g.TotalTokens, &g.CostUSD)
		if err != nil {
			return UsageTotals{}, nil, fmt.Errorf("scanning usage group: %w", err)
		}
		groups = append(groups, g)
	}
	if err := rows.Err(); err != nil {
		return UsageTotals{}, nil, fmt.Errorf("iterating usage groups: %w", err)
	}
	return totals, groups, nil
}

// usageUser attributes a request to a user: a tenant key's billing identity,
// else explicit X-Seavx-User header, else a short hash of the bearer token,
// else "anonymous".
func usageUser(r *http.Request) string {
	if k := tenantKeyFromContext(r.Context()); k != nil {
		return tenantUser(k.Name)
	}
	if u := strings.TrimSpace(r.Header.Get("X-Seavx-User")); u != "" {
		if len(u) > 128 {
			u = u[:128]
		}
		return u
	}
	if token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok && token != "" {
		sum := sha256.Sum256([]byte(token))
		return hex.EncodeToString(sum[:])[:12]
	}
	return "anonymous"
}

// SpendSince sums recorded cost and total tokens for one attributed user,
// which is how tenant limits are enforced.
func (s *UsageStore) SpendSince(ctx context.Context, user string, since time.Time) (costUSD float64, totalTokens int64, err error) {
	if err := s.Flush(); err != nil {
		return 0, 0, err
	}
	err = s.read.QueryRowContext(ctx,
		"SELECT COALESCE(SUM(cost_usd), 0), COALESCE(SUM(total_tokens), 0) FROM usage WHERE user = ? AND ts >= ?",
		user, since.UTC().Format(usageTimestampLayout),
	).Scan(&costUSD, &totalTokens)
	if err != nil {
		return 0, 0, fmt.Errorf("summing usage spend: %w", err)
	}
	return costUSD, totalTokens, nil
}

// RecordCompression queues one compression event, stamping TS with the current
// UTC time when unset.
func (s *UsageStore) RecordCompression(e CompressionEntry) error {
	if e.TS == "" {
		e.TS = time.Now().UTC().Format(usageTimestampLayout)
	}
	return s.enqueue(ledgerOp{compression: &e})
}

const insertCompressionSQL = `INSERT INTO compression (ts, endpoint, tool_results, compressed, bytes_before, bytes_after)
 VALUES (?, ?, ?, ?, ?, ?)`

func insertCompression(db execer, e *CompressionEntry) error {
	_, err := db.Exec(insertCompressionSQL,
		e.TS, e.Endpoint, e.ToolResults, e.Compressed, e.BytesBefore, e.BytesAfter,
	)
	return err
}

// QueryCompressionTotals returns persisted compression totals since start
// (nil = all time).
func (s *UsageStore) QueryCompressionTotals(start *time.Time) (CompressionTotals, error) {
	if err := s.Flush(); err != nil {
		return CompressionTotals{}, err
	}
	where := ""
	args := []any{}
	if start != nil {
		where = " WHERE ts >= ?"
		args = append(args, start.UTC().Format(usageTimestampLayout))
	}
	var t CompressionTotals
	err := s.read.QueryRow(
		`SELECT COUNT(*),
			COALESCE(SUM(tool_results), 0),
			COALESCE(SUM(compressed), 0),
			COALESCE(SUM(bytes_before), 0),
			COALESCE(SUM(bytes_after), 0)
		 FROM compression`+where,
		args...,
	).Scan(&t.Events, &t.ToolResults, &t.Compressed, &t.BytesBefore, &t.BytesAfter)
	if err != nil {
		return CompressionTotals{}, fmt.Errorf("summing compression: %w", err)
	}
	t.BytesSaved = t.BytesBefore - t.BytesAfter
	t.EstTokensSaved = t.BytesSaved / 4
	if t.BytesBefore > 0 {
		t.SavedPercent = float64(t.BytesSaved) * 100 / float64(t.BytesBefore)
	}
	return t, nil
}

func parseUsageTime(v string) (*time.Time, error) {
	if v == "" {
		return nil, nil
	}
	if t, err := time.Parse(time.RFC3339, v); err == nil {
		return &t, nil
	}
	if t, err := time.Parse("2006-01-02", v); err == nil {
		return &t, nil
	}
	return nil, fmt.Errorf("invalid time %q (want RFC3339 or YYYY-MM-DD)", v)
}

func (s *Server) handleUsage(w http.ResponseWriter, r *http.Request) {
	if s.usage == nil {
		writeError(w, &apiError{http.StatusNotFound, "usage tracking is disabled", "invalid_request_error", "usage_disabled"})
		return
	}
	q := r.URL.Query()
	f := UsageFilter{
		Provider: q.Get("provider"),
		Model:    q.Get("model"),
		User:     q.Get("user"),
		GroupBy:  q.Get("group_by"),
	}
	var err error
	if f.Start, err = parseUsageTime(q.Get("start")); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid start: " + err.Error(), "invalid_request_error", "invalid_time"})
		return
	}
	if f.End, err = parseUsageTime(q.Get("end")); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid end: " + err.Error(), "invalid_request_error", "invalid_time"})
		return
	}
	if _, ok := usageGroupExpr(f.GroupBy); !ok {
		writeError(w, &apiError{http.StatusBadRequest, `invalid group_by (want day, hour, provider, model, user or endpoint)`, "invalid_request_error", "invalid_group_by"})
		return
	}
	totals, groups, err := s.usage.Query(f)
	if err != nil {
		slog.Warn("usage query failed", "err", err)
		writeError(w, &apiError{http.StatusInternalServerError, "usage query failed", "server_error", "usage_query_failed"})
		return
	}
	writeJSON(w, map[string]any{
		"object":       "usage",
		"generated_at": time.Now().UTC(),
		"totals":       totals,
		"data":         groups,
	})
}
