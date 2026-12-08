package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/backend"
	"seavxrouter/internal/multi"
)

// DB owns one write handle and one read handle over the same seavx.db file.
// Writes go through the single-connection write handle; panel and dashboard
// reads use the pooled read handle.
type DB struct {
	path  string
	write *sql.DB
	read  *sql.DB

	closeOnce sync.Once
	closeErr  error
}

// seavxUsageSchema is the unified usage table: the legacy columns plus the
// key/request attribution links. The legacy usageSchema in usage.go stays
// untouched so -db off files keep their exact schema.
const seavxUsageSchema = `CREATE TABLE IF NOT EXISTS usage (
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
	cost_usd REAL NOT NULL DEFAULT 0,
	api_key_id INTEGER REFERENCES api_keys(id) ON DELETE SET NULL,
	request_id TEXT
)`

// requestsSchema replaces request_logs + request_stats in unified mode: one
// metadata row per request, never pruned, with no body columns.
const requestsSchema = `CREATE TABLE IF NOT EXISTS requests (
	id TEXT PRIMARY KEY,
	ts TEXT NOT NULL,
	endpoint TEXT NOT NULL DEFAULT '',
	provider TEXT NOT NULL DEFAULT '',
	model TEXT NOT NULL DEFAULT '',
	account TEXT NOT NULL DEFAULT '',
	user TEXT NOT NULL DEFAULT '',
	api_key_id INTEGER REFERENCES api_keys(id) ON DELETE SET NULL,
	status INTEGER NOT NULL DEFAULT 0,
	duration_ms INTEGER NOT NULL DEFAULT 0,
	stream INTEGER NOT NULL DEFAULT 0,
	prompt_tokens INTEGER NOT NULL DEFAULT 0,
	cached_tokens INTEGER NOT NULL DEFAULT 0,
	completion_tokens INTEGER NOT NULL DEFAULT 0,
	thinking_tokens INTEGER NOT NULL DEFAULT 0,
	total_tokens INTEGER NOT NULL DEFAULT 0,
	cost_usd REAL NOT NULL DEFAULT 0,
	request_bytes INTEGER NOT NULL DEFAULT 0,
	response_bytes INTEGER NOT NULL DEFAULT 0,
	ip TEXT NOT NULL DEFAULT '',
	user_agent TEXT NOT NULL DEFAULT ''
)`

const appSecretsSchema = `CREATE TABLE IF NOT EXISTS app_secrets (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	created_at TEXT NOT NULL
)`

// providersSchema is the operator-state overlay for provider toggles: one
// row per provider the operator has ever toggled. Which providers exist is
// not stored here (that comes from the configured engines and auth.jsonc
// accounts); a missing row means enabled. See the provider-controls spec.
const providersSchema = `CREATE TABLE IF NOT EXISTS providers (
	name        TEXT PRIMARY KEY,
	type        TEXT NOT NULL DEFAULT '',
	disabled    INTEGER NOT NULL DEFAULT 0,
	disabled_at TEXT,
	updated_at  TEXT NOT NULL,
	updated_by  TEXT NOT NULL DEFAULT ''
)`

// dbDisabledProviders is the unified-mode DisabledProviderStore backed by
// the providers table. Disabled() serves only the in-memory snapshot
// loaded at construction and refreshed after every successful write — the
// routing hot path never queries the database.
type dbDisabledProviders struct {
	db       *DB
	mu       sync.RWMutex
	disabled map[string]bool
}

// NewDBDisabledProviders loads the disabled snapshot from seavx.db. A
// failed initial load logs a warning and treats every provider as enabled:
// routing must not go down because a side table is unreadable.
func NewDBDisabledProviders(d *DB) multi.DisabledProviderStore {
	s := &dbDisabledProviders{db: d, disabled: map[string]bool{}}
	rows, err := d.Read().Query(`SELECT name FROM providers WHERE disabled != 0`)
	if err != nil {
		slog.Warn("cannot load disabled providers, treating all providers as enabled", "err", err)
		return s
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err == nil {
			s.disabled[multi.CanonicalProviderName(name)] = true
		}
	}
	if err := rows.Err(); err != nil {
		slog.Warn("cannot load disabled providers, treating all providers as enabled", "err", err)
		s.disabled = map[string]bool{}
	}
	return s
}

// Disabled reports the cached state for a canonical provider name. It never
// queries the database.
func (s *dbDisabledProviders) Disabled(name string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.disabled[multi.CanonicalProviderName(name)]
}

// SetDisabled upserts the toggle row and refreshes the cache. disabled_at
// records the first disable time and survives repeated disables; enabling
// clears it while keeping the row. updated_by is "master" because the
// master key is the only admin identity today.
func (s *dbDisabledProviders) SetDisabled(name, providerType string, disabled bool) error {
	name = multi.CanonicalProviderName(name)
	if name == "" {
		return errors.New("provider name is empty")
	}
	now := time.Now().UTC().Format(usageTimestampLayout)
	var err error
	if disabled {
		_, err = s.db.Write().Exec(`
			INSERT INTO providers (name, type, disabled, disabled_at, updated_at, updated_by)
			VALUES (?, ?, 1, ?, ?, 'master')
			ON CONFLICT(name) DO UPDATE SET
				type = excluded.type,
				disabled = 1,
				disabled_at = COALESCE(providers.disabled_at, excluded.disabled_at),
				updated_at = excluded.updated_at,
				updated_by = excluded.updated_by`,
			name, providerType, now, now)
	} else {
		_, err = s.db.Write().Exec(`
			INSERT INTO providers (name, type, disabled, disabled_at, updated_at, updated_by)
			VALUES (?, ?, 0, NULL, ?, 'master')
			ON CONFLICT(name) DO UPDATE SET
				type = excluded.type,
				disabled = 0,
				disabled_at = NULL,
				updated_at = excluded.updated_at,
				updated_by = excluded.updated_by`,
			name, providerType, now)
	}
	if err != nil {
		return fmt.Errorf("setting provider disabled state: %w", err)
	}
	s.mu.Lock()
	if s.disabled == nil {
		s.disabled = map[string]bool{}
	}
	if disabled {
		s.disabled[name] = true
	} else {
		delete(s.disabled, name)
	}
	s.mu.Unlock()
	return nil
}

// Delete removes the provider's toggle row (called when a custom provider
// is deleted, so a later re-add starts enabled) and drops it from the cache.
func (s *dbDisabledProviders) Delete(name string) error {
	name = multi.CanonicalProviderName(name)
	if _, err := s.db.Write().Exec(`DELETE FROM providers WHERE name = ?`, name); err != nil {
		return fmt.Errorf("deleting provider disabled state: %w", err)
	}
	s.mu.Lock()
	delete(s.disabled, name)
	s.mu.Unlock()
	return nil
}

// DefaultDBPath mirrors DefaultUsageDBPath: keep unified state under ~/.seavx.
func DefaultDBPath() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return filepath.Join(".seavx", "seavx.db")
	}
	return filepath.Join(home, ".seavx", "seavx.db")
}

// OpenSeavxDB opens (or creates) the unified database. The write handle is
// opened and migrated first so the file exists and WAL is established before
// permissions are tightened and the read handle is opened.
func OpenSeavxDB(path string) (*DB, error) {
	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, fmt.Errorf("creating seavx db dir: %w", err)
		}
	}
	writeDSN := path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(1)&_pragma=wal_autocheckpoint(256)&_pragma=journal_size_limit(1048576)&_txlock=immediate"
	write, err := sql.Open("sqlite", writeDSN)
	if err != nil {
		return nil, fmt.Errorf("opening seavx db: %w", err)
	}
	write.SetMaxOpenConns(1)
	if err := ensureSeavxSchema(write); err != nil {
		write.Close()
		return nil, fmt.Errorf("initializing seavx db: %w", err)
	}
	// sql.Open is lazy: the schema write above is what actually created the
	// file and the WAL side files, so chmod happens only now. The 0700
	// directory is the real boundary; this is defence in depth.
	for _, p := range []string{path, path + "-wal", path + "-shm"} {
		if err := os.Chmod(p, 0o600); err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.Warn("chmod seavx db file failed", "path", p, "err", err)
		}
	}
	readDSN := path + "?_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)"
	read, err := sql.Open("sqlite", readDSN)
	if err != nil {
		write.Close()
		return nil, fmt.Errorf("opening seavx db read handle: %w", err)
	}
	read.SetMaxOpenConns(4)
	return &DB{path: path, write: write, read: read}, nil
}

// ensureSeavxSchema creates every unified table and index idempotently.
func ensureSeavxSchema(db *sql.DB) error {
	if err := ensureKeySchema(db); err != nil {
		return err
	}
	for _, table := range []struct {
		name   string
		schema string
	}{
		{"usage", seavxUsageSchema},
		{"requests", requestsSchema},
		{"compression", compressionSchema},
		{"admin audit", auditSchema},
		{"app secrets", appSecretsSchema},
		{"providers", providersSchema},
	} {
		if _, err := db.Exec(table.schema); err != nil {
			return fmt.Errorf("creating %s table: %w", table.name, err)
		}
	}
	for _, index := range []string{
		"CREATE INDEX IF NOT EXISTS usage_ts ON usage(ts)",
		"CREATE INDEX IF NOT EXISTS usage_user_ts ON usage(user, ts)",
		"CREATE INDEX IF NOT EXISTS usage_request_id ON usage(request_id)",
		"CREATE INDEX IF NOT EXISTS requests_ts ON requests(ts)",
		"CREATE INDEX IF NOT EXISTS requests_user_ts ON requests(user, ts)",
		"CREATE INDEX IF NOT EXISTS requests_provider_ts ON requests(provider, ts)",
		"CREATE INDEX IF NOT EXISTS requests_duration ON requests(duration_ms)",
		"CREATE INDEX IF NOT EXISTS requests_key_ts ON requests(api_key_id, ts)",
		"CREATE INDEX IF NOT EXISTS compression_ts ON compression(ts)",
	} {
		if _, err := db.Exec(index); err != nil {
			return fmt.Errorf("creating seavx db index: %w", err)
		}
	}
	return nil
}

// Write returns the single-connection handle used for every mutation.
func (d *DB) Write() *sql.DB { return d.write }

// Read returns the pooled read-only handle used by panel and dashboard reads.
func (d *DB) Read() *sql.DB { return d.read }

// Path returns the database file path.
func (d *DB) Path() string { return d.path }

// Close truncates the WAL and closes both handles, reporting every error.
// It is idempotent: the work runs once and later calls return the same result
// (nil after a clean close), matching sql.DB.Close.
func (d *DB) Close() error {
	d.closeOnce.Do(func() {
		readErr := d.read.Close()
		var busy, log, checkpointed int
		checkpointErr := d.write.QueryRow("PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &log, &checkpointed)
		writeErr := d.write.Close()
		d.closeErr = errors.Join(readErr, checkpointErr, writeErr)
	})
	return d.closeErr
}

// DBSize sums the main database and its WAL file, mirroring what the
// dashboard reports for the legacy usage database.
func DBSize(path string) int64 {
	var total int64
	for _, p := range []string{path, path + "-wal"} {
		if info, err := os.Stat(p); err == nil {
			total += info.Size()
		}
	}
	return total
}

// legacyImportKey is the app_secrets row that records the one-time import of
// the legacy usage.db and keys.db files.
const legacyImportKey = "legacy_import_v1"

const (
	legacySourceKeys        = "keys"
	legacySourceUsage       = "usage"
	legacySourceRequests    = "requests"
	legacySourceCompression = "compression"
	legacySourceAudit       = "audit"

	legacyStatusDone   = "done"
	legacyStatusAbsent = "absent"
	legacyStatusFailed = "failed"
)

// legacySourceNames is the fixed order (and completeness set) of the import.
var legacySourceNames = []string{
	legacySourceKeys, legacySourceUsage, legacySourceRequests,
	legacySourceCompression, legacySourceAudit,
}

var errInvalidImportMarker = errors.New("invalid legacy import marker")

// importSourceStatus is one source entry in the legacy import marker.
type importSourceStatus struct {
	Status  string `json:"status"`
	Rows    int64  `json:"rows"`
	Skipped int64  `json:"skipped,omitempty"`
	Error   string `json:"error,omitempty"`
}

// importStatus is the JSON document stored under app_secrets.legacy_import_v1.
// A nil source entry means the source is still pending.
type importStatus struct {
	Keys        *importSourceStatus `json:"keys,omitempty"`
	Usage       *importSourceStatus `json:"usage,omitempty"`
	Requests    *importSourceStatus `json:"requests,omitempty"`
	Compression *importSourceStatus `json:"compression,omitempty"`
	Audit       *importSourceStatus `json:"audit,omitempty"`
	DoneAt      string              `json:"done_at,omitempty"`
}

func (s *importStatus) get(name string) *importSourceStatus {
	switch name {
	case legacySourceKeys:
		return s.Keys
	case legacySourceUsage:
		return s.Usage
	case legacySourceRequests:
		return s.Requests
	case legacySourceCompression:
		return s.Compression
	case legacySourceAudit:
		return s.Audit
	}
	return nil
}

func (s *importStatus) set(name string, st *importSourceStatus) {
	switch name {
	case legacySourceKeys:
		s.Keys = st
	case legacySourceUsage:
		s.Usage = st
	case legacySourceRequests:
		s.Requests = st
	case legacySourceCompression:
		s.Compression = st
	case legacySourceAudit:
		s.Audit = st
	}
}

// markDoneAtIfComplete stamps done_at once no source is pending or failed.
// It is called inside the same transaction as the source status that made the
// import complete.
func (s *importStatus) markDoneAtIfComplete() {
	if s.DoneAt != "" {
		return
	}
	for _, name := range legacySourceNames {
		st := s.get(name)
		if st == nil || (st.Status != legacyStatusDone && st.Status != legacyStatusAbsent) {
			return
		}
	}
	s.DoneAt = time.Now().UTC().Format(usageTimestampLayout)
}

// queryer is satisfied by both *sql.DB and *sql.Tx.
type queryer interface {
	Query(query string, args ...any) (*sql.Rows, error)
	QueryRow(query string, args ...any) *sql.Row
}

// loadImportStatus reads and decodes the marker. A missing row is the zero
// status; malformed JSON returns errInvalidImportMarker so callers can skip
// instead of re-importing into a possibly populated database.
func loadImportStatus(q queryer) (importStatus, error) {
	var raw string
	err := q.QueryRow(`SELECT value FROM app_secrets WHERE key = ?`, legacyImportKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return importStatus{}, nil
	}
	if err != nil {
		return importStatus{}, err
	}
	var st importStatus
	if err := json.Unmarshal([]byte(raw), &st); err != nil {
		return importStatus{}, fmt.Errorf("%w: %v", errInvalidImportMarker, err)
	}
	return st, nil
}

// saveImportStatus upserts the marker, keeping the original created_at.
func saveImportStatus(e execer, st *importStatus) error {
	raw, err := json.Marshal(st)
	if err != nil {
		return err
	}
	_, err = e.Exec(`INSERT INTO app_secrets (key, value, created_at) VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		legacyImportKey, string(raw), time.Now().UTC().Format(usageTimestampLayout))
	return err
}

// legacyPathDisabled reports the sentinels that turn an import source off.
// A disabled source keeps its marker status untouched.
func legacyPathDisabled(path string) bool {
	switch strings.ToLower(strings.TrimSpace(path)) {
	case "", "off", "none":
		return true
	}
	return false
}

// legacySource is one legacy table and where it lands.
type legacySource struct {
	name       string
	path       string
	target     string
	importRows func(tx *sql.Tx, legacy *sql.DB, keyIDs map[string]int64) (rows, skipped int64, err error)
}

// ImportLegacy copies the important subset of the legacy usage.db and keys.db
// files into seavx.db exactly once. Each source commits in its own
// BEGIN IMMEDIATE transaction guarded by the legacy_import_v1 marker, so
// concurrent boots import nothing twice. Per-source data errors are recorded in
// the marker and retried on the next call; they never stop the server booting.
// auth.jsonc is never read.
func ImportLegacy(d *DB, usagePath, keysPath string) error {
	marker, err := loadImportStatus(d.Write())
	if err != nil {
		if errors.Is(err, errInvalidImportMarker) {
			slog.Warn("legacy import marker is invalid; skipping import", "key", legacyImportKey, "err", err)
			return nil
		}
		return fmt.Errorf("reading legacy import marker: %w", err)
	}
	if marker.DoneAt != "" {
		return nil
	}
	if legacyPathDisabled(usagePath) && legacyPathDisabled(keysPath) {
		return nil
	}
	sources := []legacySource{
		{name: legacySourceKeys, path: keysPath, target: "api_keys", importRows: importKeys},
		{name: legacySourceUsage, path: usagePath, target: "usage", importRows: importUsage},
		{name: legacySourceRequests, path: usagePath, target: "requests", importRows: importRequests},
		{name: legacySourceCompression, path: usagePath, target: "compression", importRows: importCompression},
		{name: legacySourceAudit, path: usagePath, target: "admin_audit", importRows: importAudit},
	}
	for _, src := range sources {
		if legacyPathDisabled(src.path) {
			continue
		}
		// Reload after every source: an earlier import may have completed one.
		marker, err := loadImportStatus(d.Write())
		if err != nil {
			if errors.Is(err, errInvalidImportMarker) {
				slog.Warn("legacy import marker is invalid; skipping import", "key", legacyImportKey, "err", err)
				return nil
			}
			return fmt.Errorf("reading legacy import marker: %w", err)
		}
		if marker.DoneAt != "" {
			return nil
		}
		if st := marker.get(src.name); st != nil && (st.Status == legacyStatusDone || st.Status == legacyStatusAbsent) {
			continue
		}
		if err := importLegacySource(d, src); err != nil {
			return err
		}
	}
	return nil
}

// importLegacySource imports one legacy table. Data errors are soft: they are
// recorded as failed in the marker and the next source still runs.
func importLegacySource(d *DB, src legacySource) error {
	if _, err := os.Stat(src.path); errors.Is(err, os.ErrNotExist) {
		return recordLegacySource(d, src.name, &importSourceStatus{Status: legacyStatusAbsent})
	}
	tmp, err := os.MkdirTemp("", "seavx-import-*")
	if err != nil {
		return fmt.Errorf("creating legacy import dir: %w", err)
	}
	defer os.RemoveAll(tmp)
	copied, err := copyLegacyDatabase(src.path, tmp)
	if err != nil {
		return recordLegacySource(d, src.name, &importSourceStatus{Status: legacyStatusFailed, Error: err.Error()})
	}
	legacy, err := sql.Open("sqlite", copied+"?_pragma=busy_timeout(5000)")
	if err != nil {
		return recordLegacySource(d, src.name, &importSourceStatus{Status: legacyStatusFailed, Error: err.Error()})
	}
	defer legacy.Close()

	tx, err := d.Write().BeginTx(context.Background(), nil)
	if err != nil {
		return fmt.Errorf("beginning legacy import transaction: %w", err)
	}
	finished := false
	defer func() {
		if !finished {
			_ = tx.Rollback()
		}
	}()

	marker, err := loadImportStatus(tx)
	if err != nil {
		if errors.Is(err, errInvalidImportMarker) {
			slog.Warn("legacy import marker is invalid; skipping import", "key", legacyImportKey, "err", err)
			return nil
		}
		return fmt.Errorf("reading legacy import marker: %w", err)
	}
	if marker.DoneAt != "" {
		return nil
	}
	if st := marker.get(src.name); st != nil && (st.Status == legacyStatusDone || st.Status == legacyStatusAbsent) {
		return nil
	}

	var existing int
	if err := tx.QueryRow("SELECT COUNT(*) FROM " + src.target).Scan(&existing); err != nil {
		return fmt.Errorf("counting %s rows: %w", src.target, err)
	}
	if existing > 0 {
		slog.Warn("legacy import target already has rows; marking source done",
			"source", src.name, "target", src.target, "rows", existing)
		marker.set(src.name, &importSourceStatus{Status: legacyStatusDone})
		marker.markDoneAtIfComplete()
		if err := saveImportStatus(tx, &marker); err != nil {
			return fmt.Errorf("saving legacy import marker: %w", err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("committing legacy import marker: %w", err)
		}
		finished = true
		return nil
	}

	keyIDs, err := loadLegacyKeyIDs(tx)
	if err != nil {
		return err
	}
	rows, skipped, err := src.importRows(tx, legacy, keyIDs)
	if err != nil {
		_ = tx.Rollback()
		finished = true
		slog.Warn("legacy import source failed", "source", src.name, "err", err)
		return recordLegacySource(d, src.name, &importSourceStatus{Status: legacyStatusFailed, Error: err.Error()})
	}
	marker.set(src.name, &importSourceStatus{Status: legacyStatusDone, Rows: rows, Skipped: skipped})
	marker.markDoneAtIfComplete()
	if err := saveImportStatus(tx, &marker); err != nil {
		return fmt.Errorf("saving legacy import marker: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("committing legacy import: %w", err)
	}
	finished = true
	return nil
}

// recordLegacySource stores one source status in its own short transaction so
// a rolled-back source cannot lose the record.
func recordLegacySource(d *DB, name string, st *importSourceStatus) error {
	tx, err := d.Write().BeginTx(context.Background(), nil)
	if err != nil {
		return fmt.Errorf("beginning legacy import marker update: %w", err)
	}
	defer tx.Rollback()
	marker, err := loadImportStatus(tx)
	if err != nil {
		if errors.Is(err, errInvalidImportMarker) {
			slog.Warn("legacy import marker is invalid; skipping update", "key", legacyImportKey, "err", err)
			return nil
		}
		return fmt.Errorf("reading legacy import marker: %w", err)
	}
	marker.set(name, st)
	marker.markDoneAtIfComplete()
	if err := saveImportStatus(tx, &marker); err != nil {
		return fmt.Errorf("saving legacy import marker: %w", err)
	}
	return tx.Commit()
}

// copyLegacyDatabase copies the database and its WAL side files into dir so the
// import never touches the originals; a WAL copy may still need recovery.
func copyLegacyDatabase(path, dir string) (string, error) {
	dst := filepath.Join(dir, filepath.Base(path))
	for _, suffix := range []string{"", "-wal", "-shm"} {
		err := copyLegacyFile(path+suffix, dst+suffix)
		if err != nil {
			if suffix != "" && errors.Is(err, os.ErrNotExist) {
				continue
			}
			return "", err
		}
	}
	return dst, nil
}

// copyLegacyFile streams one file: legacy databases can be large.
func copyLegacyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// legacyColumns returns the columns present in table (empty when it is
// missing), used to tolerate files older than the current legacy schema.
func legacyColumns(q queryer, table string) (map[string]bool, error) {
	rows, err := q.Query("PRAGMA table_info(" + table + ")")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols := map[string]bool{}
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
			return nil, err
		}
		cols[name] = true
	}
	return cols, rows.Err()
}

// legacyExpr selects col with its default when the column is missing or NULL.
func legacyExpr(cols map[string]bool, col, fallback string) string {
	if cols[col] {
		return "COALESCE(" + col + ", " + fallback + ")"
	}
	return fallback
}

// loadLegacyKeyIDs maps api key names to the ids already in seavx.db.
func loadLegacyKeyIDs(tx *sql.Tx) (map[string]int64, error) {
	rows, err := tx.Query(`SELECT name, id FROM api_keys`)
	if err != nil {
		return nil, fmt.Errorf("listing api keys: %w", err)
	}
	defer rows.Close()
	ids := map[string]int64{}
	for rows.Next() {
		var name string
		var id int64
		if err := rows.Scan(&name, &id); err != nil {
			return nil, err
		}
		ids[name] = id
	}
	return ids, rows.Err()
}

// keyIDFor maps a legacy user ("key:<name>") to the imported key id, or NULL.
func keyIDFor(keyIDs map[string]int64, user string) any {
	name, ok := strings.CutPrefix(user, "key:")
	if !ok {
		return nil
	}
	if id, ok := keyIDs[name]; ok {
		return id
	}
	return nil
}

func importKeys(tx *sql.Tx, legacy *sql.DB, _ map[string]int64) (int64, int64, error) {
	cols, err := legacyColumns(legacy, "api_keys")
	if err != nil {
		return 0, 0, err
	}
	if len(cols) == 0 {
		return 0, 0, nil
	}
	rows, err := legacy.Query(`SELECT ` + strings.Join([]string{
		legacyExpr(cols, "id", "NULL"),
		legacyExpr(cols, "name", "''"),
		legacyExpr(cols, "key_hash", "''"),
		legacyExpr(cols, "prefix", "''"),
		legacyExpr(cols, "created_at", "''"),
		legacyExpr(cols, "revoked_at", "NULL"),
		legacyExpr(cols, "budget_usd", "0"),
		legacyExpr(cols, "limit_token", "0"),
	}, ", ") + ` FROM api_keys`)
	if err != nil {
		return 0, 0, err
	}
	defer rows.Close()
	const (
		insert = `INSERT INTO api_keys (id, name, key_hash, prefix, created_at, revoked_at, budget_usd, limit_token)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
		backfillUsage    = `UPDATE usage SET api_key_id = ? WHERE api_key_id IS NULL AND user = ?`
		backfillRequests = `UPDATE requests SET api_key_id = ? WHERE api_key_id IS NULL AND user = ?`
	)
	var count int64
	for rows.Next() {
		var (
			id         sql.NullInt64
			name       string
			keyHash    string
			prefix     string
			createdAt  string
			revoked    sql.NullString
			budget     float64
			limitToken int64
		)
		if err := rows.Scan(&id, &name, &keyHash, &prefix, &createdAt, &revoked, &budget, &limitToken); err != nil {
			return 0, 0, err
		}
		var idArg any
		if id.Valid {
			idArg = id.Int64
		}
		if _, err := tx.Exec(insert, idArg, name, keyHash, prefix, createdAt, revoked, budget, limitToken); err != nil {
			return 0, 0, err
		}
		count++
		// Rows imported before their keys existed get their attribution now.
		if id.Valid {
			user := "key:" + name
			if _, err := tx.Exec(backfillUsage, id.Int64, user); err != nil {
				return 0, 0, err
			}
			if _, err := tx.Exec(backfillRequests, id.Int64, user); err != nil {
				return 0, 0, err
			}
		}
	}
	return count, 0, rows.Err()
}

func importUsage(tx *sql.Tx, legacy *sql.DB, keyIDs map[string]int64) (int64, int64, error) {
	cols, err := legacyColumns(legacy, "usage")
	if err != nil {
		return 0, 0, err
	}
	if len(cols) == 0 {
		return 0, 0, nil
	}
	rows, err := legacy.Query(`SELECT ` + strings.Join([]string{
		legacyExpr(cols, "ts", "''"),
		legacyExpr(cols, "provider", "''"),
		legacyExpr(cols, "model", "''"),
		legacyExpr(cols, "endpoint", "''"),
		legacyExpr(cols, "user", "''"),
		legacyExpr(cols, "prompt_tokens", "0"),
		legacyExpr(cols, "completion_tokens", "0"),
		legacyExpr(cols, "thinking_tokens", "0"),
		legacyExpr(cols, "cached_tokens", "0"),
		legacyExpr(cols, "total_tokens", "0"),
		legacyExpr(cols, "cost_usd", "0"),
	}, ", ") + ` FROM usage`)
	if err != nil {
		return 0, 0, err
	}
	defer rows.Close()
	const insert = `INSERT INTO usage (ts, provider, model, endpoint, user, prompt_tokens,
		completion_tokens, thinking_tokens, cached_tokens, total_tokens, cost_usd, api_key_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
	var count int64
	for rows.Next() {
		var (
			ts, provider, model, endpoint, user string
			prompt, completion, thinking        int64
			cached, total                       int64
			cost                                float64
		)
		if err := rows.Scan(&ts, &provider, &model, &endpoint, &user,
			&prompt, &completion, &thinking, &cached, &total, &cost); err != nil {
			return 0, 0, err
		}
		if _, err := tx.Exec(insert, ts, provider, model, endpoint, user,
			prompt, completion, thinking, cached, total, cost, keyIDFor(keyIDs, user)); err != nil {
			return 0, 0, err
		}
		count++
	}
	return count, 0, rows.Err()
}

func importRequests(tx *sql.Tx, legacy *sql.DB, keyIDs map[string]int64) (int64, int64, error) {
	cols, err := legacyColumns(legacy, "request_stats")
	if err != nil {
		return 0, 0, err
	}
	if len(cols) == 0 {
		return 0, 0, nil
	}
	rows, err := legacy.Query(`SELECT ` + strings.Join([]string{
		legacyExpr(cols, "ts", "''"),
		legacyExpr(cols, "provider", "''"),
		legacyExpr(cols, "model", "''"),
		legacyExpr(cols, "status", "0"),
		legacyExpr(cols, "duration_ms", "0"),
		legacyExpr(cols, "id", "''"),
		legacyExpr(cols, "endpoint", "''"),
		legacyExpr(cols, "account", "''"),
		legacyExpr(cols, "user", "''"),
		legacyExpr(cols, "stream", "0"),
		legacyExpr(cols, "prompt_tokens", "0"),
		legacyExpr(cols, "completion_tokens", "0"),
		legacyExpr(cols, "thinking_tokens", "0"),
		legacyExpr(cols, "cached_tokens", "0"),
		legacyExpr(cols, "total_tokens", "0"),
		legacyExpr(cols, "request_bytes", "0"),
		legacyExpr(cols, "response_bytes", "0"),
		legacyExpr(cols, "cost_usd", "0"),
	}, ", ") + ` FROM request_stats`)
	if err != nil {
		return 0, 0, err
	}
	defer rows.Close()
	const insert = `INSERT INTO requests (id, ts, endpoint, provider, model, account, user,
		api_key_id, status, duration_ms, stream, prompt_tokens, cached_tokens,
		completion_tokens, thinking_tokens, total_tokens, cost_usd, request_bytes, response_bytes)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO NOTHING`
	var count, skipped int64
	for rows.Next() {
		var (
			ts, provider, model, id      string
			endpoint, account, user      string
			status, durationMs, stream   int64
			prompt, completion, thinking int64
			cached, total                int64
			requestBytes, responseBytes  int64
			cost                         float64
		)
		if err := rows.Scan(&ts, &provider, &model, &status, &durationMs, &id,
			&endpoint, &account, &user, &stream, &prompt, &completion, &thinking,
			&cached, &total, &requestBytes, &responseBytes, &cost); err != nil {
			return 0, 0, err
		}
		if id == "" {
			id = backend.UUID()
		}
		res, err := tx.Exec(insert, id, ts, endpoint, provider, model, account, user,
			keyIDFor(keyIDs, user), status, durationMs, stream, prompt, cached,
			completion, thinking, total, cost, requestBytes, responseBytes)
		if err != nil {
			return 0, 0, err
		}
		affected, err := res.RowsAffected()
		if err != nil {
			return 0, 0, err
		}
		if affected == 0 {
			skipped++
			continue
		}
		count++
	}
	return count, skipped, rows.Err()
}

func importCompression(tx *sql.Tx, legacy *sql.DB, _ map[string]int64) (int64, int64, error) {
	cols, err := legacyColumns(legacy, "compression")
	if err != nil {
		return 0, 0, err
	}
	if len(cols) == 0 {
		return 0, 0, nil
	}
	rows, err := legacy.Query(`SELECT ` + strings.Join([]string{
		legacyExpr(cols, "id", "NULL"),
		legacyExpr(cols, "ts", "''"),
		legacyExpr(cols, "endpoint", "''"),
		legacyExpr(cols, "tool_results", "0"),
		legacyExpr(cols, "compressed", "0"),
		legacyExpr(cols, "bytes_before", "0"),
		legacyExpr(cols, "bytes_after", "0"),
	}, ", ") + ` FROM compression`)
	if err != nil {
		return 0, 0, err
	}
	defer rows.Close()
	const insert = `INSERT INTO compression (id, ts, endpoint, tool_results, compressed, bytes_before, bytes_after)
		VALUES (?, ?, ?, ?, ?, ?, ?)`
	var count int64
	for rows.Next() {
		var (
			id                      sql.NullInt64
			ts, endpoint            string
			toolResults, compressed int64
			bytesBefore, bytesAfter int64
		)
		if err := rows.Scan(&id, &ts, &endpoint, &toolResults, &compressed, &bytesBefore, &bytesAfter); err != nil {
			return 0, 0, err
		}
		var idArg any
		if id.Valid {
			idArg = id.Int64
		}
		if _, err := tx.Exec(insert, idArg, ts, endpoint, toolResults, compressed, bytesBefore, bytesAfter); err != nil {
			return 0, 0, err
		}
		count++
	}
	return count, 0, rows.Err()
}

func importAudit(tx *sql.Tx, legacy *sql.DB, _ map[string]int64) (int64, int64, error) {
	cols, err := legacyColumns(legacy, "admin_audit")
	if err != nil {
		return 0, 0, err
	}
	if len(cols) == 0 {
		return 0, 0, nil
	}
	rows, err := legacy.Query(`SELECT ` + strings.Join([]string{
		legacyExpr(cols, "ts", "''"),
		legacyExpr(cols, "actor", "''"),
		legacyExpr(cols, "action", "''"),
		legacyExpr(cols, "target", "''"),
		legacyExpr(cols, "detail", "''"),
	}, ", ") + ` FROM admin_audit`)
	if err != nil {
		return 0, 0, err
	}
	defer rows.Close()
	const insert = `INSERT INTO admin_audit (ts, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)`
	var count int64
	for rows.Next() {
		var ts, actor, action, target, detail string
		if err := rows.Scan(&ts, &actor, &action, &target, &detail); err != nil {
			return 0, 0, err
		}
		if _, err := tx.Exec(insert, ts, actor, action, target, detail); err != nil {
			return 0, 0, err
		}
		count++
	}
	return count, 0, rows.Err()
}
