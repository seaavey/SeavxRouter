package httpapi

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/auth"
)

// providersSchema is the single source of truth for providers in unified mode:
// one row per provider, holding the operator toggle (disabled columns) and the
// provider's stored accounts (accounts JSON). A row created by a toggle may
// have no accounts; a provider whose accounts were imported from auth.jsonc
// has accounts but may never have been toggled.
//
// This table is deliberately not the provider registry: built-in engines exist
// because main.go wires them, and a row only records credentials and operator
// state.
const providersSchema = `CREATE TABLE IF NOT EXISTS providers (
	name        TEXT PRIMARY KEY,
	type        TEXT NOT NULL DEFAULT '',
	disabled    INTEGER NOT NULL DEFAULT 0,
	disabled_at TEXT,
	updated_at  TEXT NOT NULL,
	updated_by  TEXT NOT NULL DEFAULT '',
	accounts    TEXT NOT NULL DEFAULT '[]'
)`

// authImportKey is the app_secrets row that records the one-time import of
// auth.jsonc accounts into providers.accounts, so an operator who deletes a
// provider is not surprised by its accounts coming back on the next boot.
const authImportKey = "auth_import_v1"

// ensureProvidersAccountsColumn adds providers.accounts to databases created
// before credentials moved into the table. ALTER TABLE fails on a table that
// already has the column, so the pragma decides first.
func ensureProvidersAccountsColumn(db *sql.DB) error {
	rows, err := db.Query(`SELECT name FROM pragma_table_info('providers')`)
	if err != nil {
		return fmt.Errorf("reading providers columns: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return err
		}
		if name == "accounts" {
			return nil
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if _, err := db.Exec(`ALTER TABLE providers ADD COLUMN accounts TEXT NOT NULL DEFAULT '[]'`); err != nil {
		return fmt.Errorf("adding providers.accounts: %w", err)
	}
	return nil
}

// ProviderStore is the unified-mode provider state store: the operator
// enable/disable toggle (read on the routing hot path) plus the stored accounts
// that replaced auth.jsonc.
//
// Disabled is called from the routing hot path and must serve from the
// in-memory snapshot only; implementations never query storage per call.
type ProviderStore struct {
	db *DB
	// disabledMu guards the disabled snapshot: Disabled reads it on the
	// routing hot path while the admin endpoints mutate it.
	disabledMu sync.RWMutex
	disabled   map[string]bool
	// accountsMu guards the stored-account set read by the routing guard.
	// The set is refreshed from storage on every read, so a delete (or a
	// login from another process) applies to the running server at once.
	accountsMu sync.Mutex
	accounts   map[string]int
	accountsAt time.Time
	accountsSz int64
	accountsWL time.Time
	accountsWS int64
	// authStore is the credential half (the accounts JSON column), shared with
	// the admin provider endpoints and the CLI so there is exactly one writer.
	authStore auth.AuthStore
}

// NewProviderStore loads the disabled snapshot from seavx.db. A failed initial
// load logs a warning and treats every provider as enabled: routing must not go
// down because a side table is unreadable.
func NewProviderStore(d *DB) *ProviderStore {
	s := &ProviderStore{
		db:        d,
		disabled:  map[string]bool{},
		authStore: auth.AuthStore{DB: d.Write(), ReadDB: d.Read()},
	}
	rows, err := d.Read().Query(`SELECT name FROM providers WHERE disabled != 0`)
	if err != nil {
		slog.Warn("cannot load disabled providers, treating all providers as enabled", "err", err)
		return s
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			slog.Warn("cannot read disabled provider row", "err", err)
			continue
		}
		s.disabled[canonicalProviderName(name)] = true
	}
	if err := rows.Err(); err != nil {
		slog.Warn("cannot load disabled providers, treating all providers as enabled", "err", err)
	}
	return s
}

// Disabled reports the cached state for a canonical provider name. It never
// queries storage: engine calls reach it on every routed request.
func (s *ProviderStore) Disabled(name string) bool {
	s.disabledMu.RLock()
	defer s.disabledMu.RUnlock()
	return s.disabled[canonicalProviderName(name)]
}

// SetDisabled persists the toggle and refreshes the cache. disabled_at records
// the first disable time and is not refreshed by a repeated disable; it clears
// on enable. updated_at/updated_by refresh on every change.
func (s *ProviderStore) SetDisabled(name, providerType string, disabled bool) error {
	name = canonicalProviderName(name)
	if name == "" {
		return errors.New("provider name is empty")
	}
	now := time.Now().UTC().Format(usageTimestampLayout)
	var err error
	if disabled {
		_, err = s.db.Write().Exec(`INSERT INTO providers (name, type, disabled, disabled_at, updated_at, updated_by)
			VALUES (?, ?, 1, ?, ?, 'master')
			ON CONFLICT(name) DO UPDATE SET
				type = CASE WHEN excluded.type != '' THEN excluded.type ELSE providers.type END,
				disabled = 1,
				disabled_at = COALESCE(providers.disabled_at, excluded.disabled_at),
				updated_at = excluded.updated_at,
				updated_by = excluded.updated_by`,
			name, providerType, now, now)
	} else {
		_, err = s.db.Write().Exec(`INSERT INTO providers (name, type, disabled, disabled_at, updated_at, updated_by)
			VALUES (?, ?, 0, NULL, ?, 'master')
			ON CONFLICT(name) DO UPDATE SET
				type = CASE WHEN excluded.type != '' THEN excluded.type ELSE providers.type END,
				disabled = 0,
				disabled_at = NULL,
				updated_at = excluded.updated_at,
				updated_by = excluded.updated_by`,
			name, providerType, now)
	}
	if err != nil {
		return fmt.Errorf("setting provider disabled state: %w", err)
	}
	s.disabledMu.Lock()
	if disabled {
		s.disabled[name] = true
	} else {
		delete(s.disabled, name)
	}
	s.disabledMu.Unlock()
	return nil
}

// Delete removes the provider's row, which drops both its toggle state and its
// credentials, so a later re-add starts enabled and empty.
func (s *ProviderStore) Delete(name string) error {
	name = canonicalProviderName(name)
	if _, err := s.db.Write().Exec(`DELETE FROM providers WHERE name = ?`, name); err != nil {
		return fmt.Errorf("deleting provider state: %w", err)
	}
	s.disabledMu.Lock()
	delete(s.disabled, name)
	s.disabledMu.Unlock()
	// The row is gone, so the next HasAccounts read must not trust the
	// snapshot taken before this write.
	s.InvalidateAccounts()
	return nil
}

// InvalidateAccounts forces the next HasAccounts read to reload the stored
// account counts. Writes performed in-process call it because a fast SQLite
// write can leave the main file's stat unchanged and a same-size WAL update
// can do the same for the -wal sibling.
func (s *ProviderStore) InvalidateAccounts() {
	s.accountsMu.Lock()
	s.accountsAt = time.Time{}
	s.accountsMu.Unlock()
}

// HasAccounts reports whether the provider still has at least one stored
// account (multi.StoredAccountsStore). Routing calls it per request, so it
// serves from a snapshot that is only re-read when seavx.db changed, like
// auth.AccountCache. SQLite may not bump the main file's mtime between two
// fast writes, so a delete or login performed in-process also invalidates the
// snapshot explicitly.
func (s *ProviderStore) HasAccounts(name string) bool {
	s.accountsMu.Lock()
	defer s.accountsMu.Unlock()
	st, err := os.Stat(s.db.Path())
	if err != nil {
		return true // an unreadable database must not stop routing
	}
	wal, _ := os.Stat(s.db.Path() + "-wal")
	var walTime time.Time
	var walSize int64
	if wal != nil {
		walTime, walSize = wal.ModTime(), wal.Size()
	}
	if s.accounts == nil || !st.ModTime().Equal(s.accountsAt) || st.Size() != s.accountsSz ||
		!walTime.Equal(s.accountsWL) || walSize != s.accountsWS {
		s.accounts = s.loadAccountCounts()
		s.accountsAt, s.accountsSz, s.accountsWL, s.accountsWS = st.ModTime(), st.Size(), walTime, walSize
	}
	return s.accounts[canonicalProviderName(name)] > 0
}

// loadAccountCounts reads the stored account count per provider. A query
// failure returns nil, which HasAccounts reads as "still configured": routing
// must not go down because a side table is unreadable.
func (s *ProviderStore) loadAccountCounts() map[string]int {
	rows, err := s.db.Read().Query(`SELECT name, accounts FROM providers`)
	if err != nil {
		slog.Warn("cannot read stored provider accounts, treating every provider as configured", "err", err)
		return nil
	}
	defer rows.Close()
	counts := map[string]int{}
	for rows.Next() {
		var name, raw string
		if err := rows.Scan(&name, &raw); err != nil {
			slog.Warn("cannot read stored provider account row", "err", err)
			return nil
		}
		var auths []*auth.Auth
		if strings.TrimSpace(raw) == "" || raw == "[]" {
			continue
		}
		if err := json.Unmarshal([]byte(raw), &auths); err != nil {
			slog.Warn("cannot decode stored provider accounts", "provider", name, "err", err)
			return nil
		}
		for _, a := range auths {
			// Soft-deleted accounts stay stored as a backup but do not
			// keep the provider in routing.
			if a != nil && !a.Deleted() {
				counts[canonicalProviderName(name)]++
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil
	}
	return counts
}

// AuthStore returns the credential store over this provider table, for callers
// (the CLI, admin handlers) that only need Load/Save/RemoveProvider.
func (s *ProviderStore) AuthStore() auth.AuthStore {
	return s.authStore
}

// Accounts returns every stored account across providers, used once at boot to
// build the engines. A database with no provider accounts reports
// auth.ErrNoAccounts so the caller prints the same login hint as an empty
// auth.jsonc.
func (s *ProviderStore) Accounts() ([]*auth.Auth, error) {
	return s.authStore.Load()
}

// ImportAuthFile copies the accounts in auth.jsonc into providers.accounts and
// then deletes the file: the database becomes the only credential store.
// A malformed file imports nothing and is kept, so the next boot can retry.
//
// The guard is a content fingerprint stored in the app_secrets row
// auth_import_v1, not the mere presence of a marker. A marker that only says
// "done" (written by an older build, or after booting without the file) would
// otherwise lock out a file that appears later, which is exactly how an
// operator's accounts could sit unimported forever.
//
// The file is only removed after every account was saved, so a failed save
// keeps it in place. Deleting it prevents the stale-copy trap: an operator
// editing auth.jsonc afterwards would change nothing, because unified mode no
// longer reads it.
func (s *ProviderStore) ImportAuthFile(path string) error {
	if path == "" {
		return nil
	}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		// Nothing to import. Record nothing: a later file must still import.
		return nil
	}
	if err != nil {
		slog.Warn("cannot read auth.jsonc, leaving it for the next boot", "path", path, "err", err)
		return nil
	}
	sum := sha256.Sum256(raw)
	fingerprint := hex.EncodeToString(sum[:])
	if s.authImportDone(fingerprint) {
		return nil
	}
	auths, err := (auth.AuthStore{Path: path}).Load()
	if err != nil {
		slog.Warn("cannot parse auth.jsonc accounts, keeping the file for the next boot", "path", path, "err", err)
		return nil
	}
	// Save merges by account identity, so a database that already holds some
	// of these accounts (a partial earlier run) keeps them deduplicated.
	if err := s.authStore.Save(auths); err != nil {
		return err
	}
	// Accounts just arrived, so routing must stop treating their providers
	// as deleted before the next request.
	s.accountsMu.Lock()
	s.accountsAt = time.Time{}
	s.accountsMu.Unlock()
	slog.Info("imported auth.jsonc accounts into providers", "path", path, "accounts", len(auths))
	if err := s.markAuthImported(len(auths), fingerprint); err != nil {
		return err
	}
	// The database now owns these accounts, so the file is deleted instead of
	// left behind as a stale copy: editing it afterwards would have no effect
	// and would only mislead an operator into thinking it is still the store.
	// Every account was saved above, so losing the file costs nothing.
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		slog.Warn("cannot remove auth.jsonc after import; it is now a stale backup", "path", path, "err", err)
		return nil
	}
	slog.Info("removed auth.jsonc after import; credentials now live in seavx.db", "path", path)
	return nil
}

// authImportDone reports whether this exact file content was already imported.
// A missing marker, an unparsable one, or one without a fingerprint (an older
// build) all re-open the import, so a stuck marker cannot block the accounts.
func (s *ProviderStore) authImportDone(fingerprint string) bool {
	var raw string
	if err := s.db.Read().QueryRow(`SELECT value FROM app_secrets WHERE key = ?`, authImportKey).Scan(&raw); err != nil {
		return false
	}
	var st struct {
		Fingerprint string `json:"fingerprint"`
	}
	if err := json.Unmarshal([]byte(raw), &st); err != nil {
		return false
	}
	return st.Fingerprint != "" && st.Fingerprint == fingerprint
}

func (s *ProviderStore) markAuthImported(accounts int, fingerprint string) error {
	st := map[string]any{
		"done_at":     time.Now().UTC().Format(usageTimestampLayout),
		"accounts":    accounts,
		"fingerprint": fingerprint,
	}
	raw, err := json.Marshal(st)
	if err != nil {
		return err
	}
	_, err = s.db.Write().Exec(`INSERT INTO app_secrets (key, value, created_at) VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		authImportKey, string(raw), time.Now().UTC().Format(usageTimestampLayout))
	if err != nil {
		return fmt.Errorf("saving auth import marker: %w", err)
	}
	return nil
}

// canonicalProviderName normalizes a provider name for provider-table lookups:
// trimmed, lowercased, with "cf" folded to "cloudflare".
func canonicalProviderName(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	if name == "cf" {
		return "cloudflare"
	}
	return name
}
