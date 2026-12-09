package httpapi

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"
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
	db       *DB
	disabled map[string]bool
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
	if disabled {
		s.disabled[name] = true
	} else {
		delete(s.disabled, name)
	}
	return nil
}

// Delete removes the provider's row, which drops both its toggle state and its
// credentials, so a later re-add starts enabled and empty.
func (s *ProviderStore) Delete(name string) error {
	name = canonicalProviderName(name)
	if _, err := s.db.Write().Exec(`DELETE FROM providers WHERE name = ?`, name); err != nil {
		return fmt.Errorf("deleting provider state: %w", err)
	}
	delete(s.disabled, name)
	return nil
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

// ImportAuthFile copies the accounts in auth.jsonc into providers.accounts
// exactly once, guarded by an app_secrets marker. The file is never modified
// or deleted, so it stays a usable backup. A malformed file imports nothing and
// records no marker, leaving the retry to the next boot.
func (s *ProviderStore) ImportAuthFile(path string) error {
	if path == "" {
		return nil
	}
	var marker string
	err := s.db.Read().QueryRow(`SELECT value FROM app_secrets WHERE key = ?`, authImportKey).Scan(&marker)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("reading auth import marker: %w", err)
	}
	if err == nil {
		return nil
	}
	auths, err := (auth.AuthStore{Path: path}).Load()
	if errors.Is(err, os.ErrNotExist) {
		return s.markAuthImported(0)
	}
	if err != nil {
		slog.Warn("cannot import auth.jsonc accounts, leaving the marker unset", "path", path, "err", err)
		return nil
	}
	// Save merges by account identity, so a database that already holds some
	// of these accounts (a partial earlier run) keeps them deduplicated.
	if err := s.authStore.Save(auths); err != nil {
		return err
	}
	slog.Info("imported auth.jsonc accounts into providers", "path", path, "accounts", len(auths))
	return s.markAuthImported(len(auths))
}

func (s *ProviderStore) markAuthImported(accounts int) error {
	st := map[string]any{
		"done_at":  time.Now().UTC().Format(usageTimestampLayout),
		"accounts": accounts,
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
