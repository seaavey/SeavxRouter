package auth

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// This file is the database-backed half of AuthStore: in unified mode the
// accounts live in the seavx.db providers table (accounts JSON column) instead
// of auth.jsonc. The SQL is kept here, but the table layout is owned by
// internal/httpapi (providersSchema): one row per provider, accounts as a JSON
// array, with the operator toggle columns alongside.

const providerTimestampLayout = "2006-01-02T15:04:05.000Z"

// loadDB returns every stored account across providers.
func (s AuthStore) loadDB() ([]*Auth, error) {
	rows, err := s.ReadDB.Query(`SELECT accounts FROM providers ORDER BY name`)
	if err != nil {
		return nil, fmt.Errorf("reading provider accounts: %w", err)
	}
	defer rows.Close()
	var auths []*Auth
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var providerAuths []*Auth
		if raw == "" || raw == "[]" {
			continue
		}
		if err := json.Unmarshal([]byte(raw), &providerAuths); err != nil {
			return nil, fmt.Errorf("decoding provider accounts: %w", err)
		}
		auths = append(auths, providerAuths...)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := normalizeAuths(auths); err != nil {
		return nil, err
	}
	if len(auths) == 0 {
		return nil, ErrNoAccounts
	}
	return auths, nil
}

// ErrNoAccounts is reported when seavx.db holds no provider accounts, so the
// server prints the same "run seavxrouter login" hint as an empty auth.jsonc.
// Callers that treat "nothing stored yet" as empty (rather than an error)
// match it with errors.Is alongside os.ErrNotExist.
var ErrNoAccounts = errors.New("seavx.db contains no provider accounts")

// saveDB merges auths into each provider's row, mirroring the file store's
// merge semantics (an existing account is replaced in place, a new one is
// appended).
func (s AuthStore) saveDB(auths []*Auth) error {
	byProvider := map[string][]*Auth{}
	order := []string{}
	for _, a := range auths {
		name := canonicalProvider(a.Provider)
		if _, seen := byProvider[name]; !seen {
			order = append(order, name)
		}
		byProvider[name] = append(byProvider[name], a)
	}
	for _, name := range order {
		current, err := s.accountsDB(name)
		if err != nil {
			return err
		}
		if err := s.writeAccountsDB(name, mergeAuths(current, byProvider[name])); err != nil {
			return err
		}
	}
	return nil
}

// removeProviderDB deletes one provider's whole row (accounts and toggle
// state) and reports how many accounts it held.
func (s AuthStore) removeProviderDB(provider string) (int, error) {
	name := canonicalProvider(provider)
	current, err := s.accountsDB(name)
	if err != nil {
		return 0, err
	}
	if len(current) == 0 {
		return 0, nil
	}
	if _, err := s.DB.Exec(`DELETE FROM providers WHERE name = ?`, name); err != nil {
		return 0, fmt.Errorf("removing provider accounts: %w", err)
	}
	return len(current), nil
}

// accountsDB reads one provider's stored accounts.
func (s AuthStore) accountsDB(name string) ([]*Auth, error) {
	var raw string
	err := s.ReadDB.QueryRow(`SELECT accounts FROM providers WHERE name = ?`, name).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) || raw == "" {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading accounts for %s: %w", name, err)
	}
	var auths []*Auth
	if err := json.Unmarshal([]byte(raw), &auths); err != nil {
		return nil, fmt.Errorf("decoding accounts for %s: %w", name, err)
	}
	return auths, nil
}

// writeAccountsDB replaces one provider's stored accounts, creating its row
// when needed.
func (s AuthStore) writeAccountsDB(name string, auths []*Auth) error {
	if auths == nil {
		auths = []*Auth{}
	}
	raw, err := json.Marshal(auths)
	if err != nil {
		return err
	}
	now := time.Now().UTC().Format(providerTimestampLayout)
	_, err = s.DB.Exec(`INSERT INTO providers (name, accounts, updated_at, updated_by)
		VALUES (?, ?, ?, 'master')
		ON CONFLICT(name) DO UPDATE SET
			accounts = excluded.accounts,
			updated_at = excluded.updated_at,
			updated_by = excluded.updated_by`,
		name, string(raw), now)
	if err != nil {
		return fmt.Errorf("saving accounts for %s: %w", name, err)
	}
	return nil
}

// mergeAuths merges incoming into current, replacing a matching account in
// place and appending new ones.
func mergeAuths(current, incoming []*Auth) []*Auth {
	merged := append([]*Auth{}, current...)
	for _, a := range incoming {
		found := false
		for i, cur := range merged {
			if sameAccount(cur, a) {
				merged[i] = a
				found = true
				break
			}
		}
		if !found {
			merged = append(merged, a)
		}
	}
	return merged
}

// canonicalProvider folds the "cf" alias to "cloudflare" and lowercases.
func canonicalProvider(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	if name == "cf" {
		return "cloudflare"
	}
	return name
}
