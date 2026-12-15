package httpapi

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Application settings live as rows in app_secrets: small, typed values that
// change how a running deployment behaves and belong to the same seavx.db the
// rest of the state uses. They are distinct from credentials: nothing here is
// secret, the table is just the existing key/value store.
const (
	// SettingRequireKeys gates tenant key management. "true" (the default)
	// keeps /v1/keys behind a master key; "false" is the explicit opt-in for
	// a trusted, loopback-only deployment.
	SettingRequireKeys = "require_keys"
)

// ErrSettingNotFound reports a missing app_secrets row.
var ErrSettingNotFound = errors.New("setting not found")

// GetSetting returns the stored value and whether the row exists.
func (d *DB) GetSetting(key string) (string, bool, error) {
	var value string
	err := d.read.QueryRow(`SELECT value FROM app_secrets WHERE key = ?`, key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("reading setting %q: %w", key, err)
	}
	return value, true, nil
}

// SetSetting upserts one setting row.
func (d *DB) SetSetting(key, value string) error {
	_, err := d.write.Exec(
		`INSERT INTO app_secrets (key, value, created_at) VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		key, value, time.Now().UTC().Format(usageTimestampLayout),
	)
	if err != nil {
		return fmt.Errorf("writing setting %q: %w", key, err)
	}
	return nil
}

// DeleteSetting removes one setting row. A missing row is not an error.
func (d *DB) DeleteSetting(key string) error {
	if _, err := d.write.Exec(`DELETE FROM app_secrets WHERE key = ?`, key); err != nil {
		return fmt.Errorf("deleting setting %q: %w", key, err)
	}
	return nil
}

// RequireKeys reports whether tenant key management still needs a master key.
// A missing row means the safe default: required.
func (d *DB) RequireKeys() (bool, error) {
	value, ok, err := d.GetSetting(SettingRequireKeys)
	if err != nil || !ok {
		return true, err
	}
	return !isFalsey(value), nil
}

// SetRequireKeys persists the flag.
func (d *DB) SetRequireKeys(required bool) error {
	value := "true"
	if !required {
		value = "false"
	}
	return d.SetSetting(SettingRequireKeys, value)
}

// isFalsey reads the boolean spellings a hand-edited database might contain;
// anything else keeps the safe interpretation.
func isFalsey(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "false", "0", "off", "no":
		return true
	}
	return false
}
