package httpapi

import (
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
)

// DB owns one write handle and one read handle over the same seavx.db file.
// Writes go through the single-connection write handle; panel and dashboard
// reads use the pooled read handle.
type DB struct {
	path  string
	write *sql.DB
	read  *sql.DB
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
func (d *DB) Close() error {
	readErr := d.read.Close()
	var busy, log, checkpointed int
	checkpointErr := d.write.QueryRow("PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &log, &checkpointed)
	writeErr := d.write.Close()
	return errors.Join(readErr, checkpointErr, writeErr)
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
