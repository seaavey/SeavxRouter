// Package auth stores provider credentials and shared account metadata.
package auth

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Auth is one stored provider account.
type Auth struct {
	Provider     string    `json:"provider,omitempty"`
	AccessToken  string    `json:"access_token"`
	RefreshToken string    `json:"refresh_token"`
	Expiry       time.Time `json:"expiry"`
	ProjectID    string    `json:"project_id,omitempty"`
	AccountID    string    `json:"account_id,omitempty"`
	Tier         string    `json:"tier,omitempty"`
	Email        string    `json:"email,omitempty"`
	Region       string    `json:"region,omitempty"`
	ClientID     string    `json:"client_id,omitempty"`
	ClientSecret string    `json:"client_secret,omitempty"`
	ProfileARN   string    `json:"profile_arn,omitempty"`
	// BaseURL marks a custom OpenAI-compatible provider: the endpoint the
	// bearer key talks to. Empty for built-in providers.
	BaseURL string `json:"base_url,omitempty"`
	// DeletedAt marks a soft-deleted account. The entry stays stored as a
	// backup but every Load skips it, so it never reaches an engine, a
	// provider count, or routing. Nil means active.
	DeletedAt *time.Time `json:"deleted_at,omitempty"`
}

// Deleted reports whether the account was soft-deleted from the panel.
func (a *Auth) Deleted() bool {
	return a != nil && a.DeletedAt != nil
}

// Identity is the stable handle the admin panel uses to target this account,
// for example to delete it. It follows sameAccount's identity order and never
// contains a secret: an email, an upstream account ID, or a short hash of the
// token that identifies the account.
func (a *Auth) Identity() string {
	if a == nil {
		return ""
	}
	switch {
	case a.Email != "":
		return "email:" + strings.ToLower(a.Email)
	case a.AccountID != "":
		return "account:" + a.AccountID
	case a.AccessToken != "":
		return "key:" + fingerprint(a.AccessToken)
	case a.RefreshToken != "":
		return "refresh:" + fingerprint(a.RefreshToken)
	}
	return ""
}

// fingerprint is the short, non-reversible token hash used in labels and
// identities, so distinct keys stay distinguishable without exposing them.
func fingerprint(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])[:8]
}

// AccountSelector names one stored account for an admin action. ID is the
// Identity handle the panel showed; Email and AccountID are fallbacks for
// rows that predate IDs or whose token rotated between listing and action.
type AccountSelector struct {
	ID        string `json:"id,omitempty"`
	Email     string `json:"email,omitempty"`
	AccountID string `json:"account_id,omitempty"`
}

// Empty reports whether the selector names nothing.
func (sel AccountSelector) Empty() bool {
	return sel.ID == "" && sel.Email == "" && sel.AccountID == ""
}

// Matches reports whether a is the account sel names.
func (a *Auth) Matches(sel AccountSelector) bool {
	if a == nil || a.Deleted() {
		return false
	}
	if sel.ID != "" && a.Identity() == sel.ID {
		return true
	}
	if sel.Email != "" && strings.EqualFold(a.Email, sel.Email) {
		return true
	}
	return sel.AccountID != "" && a.AccountID == sel.AccountID
}

// Label identifies the account for request logs: email when the provider
// reports one, else the upstream account ID, else a short fingerprint of the
// API key so distinct keys stay distinguishable without exposing the secret.
func (a *Auth) Label() string {
	switch {
	case a.Email != "":
		return a.Email
	case a.AccountID != "":
		return a.AccountID
	case a.AccessToken != "":
		return "key:" + fingerprint(a.AccessToken)
	}
	return ""
}

// AuthStore reads and writes provider accounts. With DB/ReadDB set (unified
// mode) accounts live in the seavx.db providers table; otherwise they live in
// the JSONC credentials file at Path (legacy mode).
type AuthStore struct {
	Path string
	// DB is the single-connection write handle and ReadDB the pooled read
	// handle over seavx.db. Both set selects the database-backed store.
	DB     *sql.DB
	ReadDB *sql.DB
}

// dbMode reports whether accounts live in seavx.db.
func (s AuthStore) dbMode() bool { return s.DB != nil }

// DefaultPath returns ~/.seavx/auth.jsonc.
func DefaultPath() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return "auth.jsonc"
	}
	return filepath.Join(home, ".seavx", "auth.jsonc")
}

// Load parses the stored accounts, accepting both the legacy single-object
// JSONC form and the current array form (or the providers table in db mode).
// Soft-deleted entries stay in storage as a backup but are never returned.
func (s AuthStore) Load() ([]*Auth, error) {
	if s.dbMode() {
		return s.loadDB()
	}
	auths, err := s.loadFile()
	if err != nil {
		return nil, err
	}
	auths = activeAuths(auths)
	if err := normalizeAuths(auths); err != nil {
		return nil, fmt.Errorf("%s: %w", s.Path, err)
	}
	if len(auths) == 0 {
		return nil, ErrNoAccounts
	}
	return auths, nil
}

// loadFile reads every stored entry, soft-deleted ones included, so writers
// can preserve the backup while readers filter it.
func (s AuthStore) loadFile() ([]*Auth, error) {
	data, err := os.ReadFile(s.Path)
	if err != nil {
		return nil, err
	}
	clean := bytes.TrimSpace(StripJSONC(data))
	var auths []*Auth
	if len(clean) > 0 && clean[0] == '[' {
		err = json.Unmarshal(clean, &auths)
	} else {
		var a Auth
		err = json.Unmarshal(clean, &a)
		auths = []*Auth{&a}
	}
	if err != nil {
		return nil, fmt.Errorf("parse %s: %w", s.Path, err)
	}
	return auths, nil
}

// activeAuths drops soft-deleted entries. The stored copies stay untouched so
// the backup survives later saves.
func activeAuths(auths []*Auth) []*Auth {
	out := make([]*Auth, 0, len(auths))
	for _, a := range auths {
		if a != nil && !a.Deleted() {
			out = append(out, a)
		}
	}
	return out
}

// normalizeAuths fills the default provider and rejects accounts missing the
// token their provider needs. Shared by the file and database loads.
func normalizeAuths(auths []*Auth) error {
	for _, a := range auths {
		if a.Provider == "" {
			a.Provider = "antigravity"
		}
		// Bearer-only providers hold a long-lived API key and never refresh;
		// the rest rotate tokens through a refresh_token. Custom providers
		// carry their base URL and also authenticate with a bare key.
		if a.RefreshToken == "" && refreshTokenProviders[a.Provider] {
			return errors.New("an account has no refresh_token; run login again")
		}
	}
	return nil
}

// refreshTokenProviders lists built-in providers whose credentials must be
// refreshable. Unknown provider entries are retained so an unsupported or
// future provider cannot prevent the configured providers from starting.
var refreshTokenProviders = map[string]bool{
	"antigravity": true,
	"claude":      true,
	"codex":       true,
	"kiro":        true,
}

var storeMu sync.Mutex

// Save merges with the accounts already on disk so an engine holding only one
// provider's accounts never drops the others.
func (s AuthStore) Save(auths []*Auth) error {
	storeMu.Lock()
	defer storeMu.Unlock()
	var err error
	if s.dbMode() {
		err = s.saveDB(auths)
	} else {
		err = s.saveFile(auths)
	}
	if err == nil {
		bumpStoreGeneration()
	}
	return err
}

// saveFile merges auths into the credentials file, matching accounts by
// identity and preserving soft-deleted backups of every other entry.
func (s AuthStore) saveFile(auths []*Auth) error {
	var existing []*Auth
	if _, err := os.Stat(s.Path); err == nil {
		var err error
		existing, err = s.loadFile()
		if err != nil {
			return fmt.Errorf("refusing to overwrite unreadable %s: %w", s.Path, err)
		}
	}
	merged := make([]*Auth, 0, len(existing)+len(auths))
	for _, old := range existing {
		replacement := old
		for _, a := range auths {
			if sameAccount(old, a) {
				replacement = a
				break
			}
		}
		merged = append(merged, replacement)
	}
	for _, a := range auths {
		found := false
		for _, old := range existing {
			if sameAccount(old, a) {
				found = true
				break
			}
		}
		if !found {
			merged = append(merged, a)
		}
	}
	if err := os.MkdirAll(filepath.Dir(s.Path), 0o700); err != nil {
		return err
	}
	return s.write(merged)
}

// write replaces the credentials file with exactly the accounts given.
func (s AuthStore) write(auths []*Auth) error {
	data, err := json.MarshalIndent(auths, "", "  ")
	if err != nil {
		return err
	}
	out := append([]byte("// SeavxRouter credentials. Keep this file private.\n"), data...)
	out = append(out, '\n')
	return os.WriteFile(s.Path, out, 0o600)
}

// RemoveProvider deletes every stored account for provider, soft-deleted
// backups included, and reports how many entries were removed. Removing the
// last account deletes the file so a later Save starts from a clean slate.
func (s AuthStore) RemoveProvider(provider string) (int, error) {
	storeMu.Lock()
	defer storeMu.Unlock()
	provider = canonicalProvider(provider)
	var removed int
	var err error
	if s.dbMode() {
		removed, err = s.removeProviderDB(provider)
	} else {
		removed, err = s.removeProviderFile(provider)
	}
	if err == nil && removed > 0 {
		bumpStoreGeneration()
	}
	return removed, err
}

func (s AuthStore) removeProviderFile(provider string) (int, error) {
	all, err := s.loadFile()
	if os.IsNotExist(err) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	kept := make([]*Auth, 0, len(all))
	removed := 0
	for _, a := range all {
		if a != nil && canonicalProvider(a.Provider) == provider {
			removed++
			continue
		}
		kept = append(kept, a)
	}
	if removed == 0 {
		return 0, nil
	}
	if len(kept) == 0 {
		if err := os.Remove(s.Path); err != nil && !os.IsNotExist(err) {
			return removed, err
		}
		return removed, nil
	}
	return removed, s.write(kept)
}

// DeleteAccount soft-deletes the stored accounts of provider that sel names:
// the entries keep their stored row with deleted_at set (a restorable backup)
// while every Load skips them. It reports how many accounts were marked.
func (s AuthStore) DeleteAccount(provider string, sel AccountSelector) (int, error) {
	storeMu.Lock()
	defer storeMu.Unlock()
	provider = canonicalProvider(provider)
	now := time.Now().UTC()
	var removed int
	var err error
	if s.dbMode() {
		removed, err = s.deleteAccountDB(provider, sel, now)
	} else {
		removed, err = s.deleteAccountFile(provider, sel, now)
	}
	if err == nil && removed > 0 {
		bumpStoreGeneration()
	}
	return removed, err
}

func (s AuthStore) deleteAccountFile(provider string, sel AccountSelector, now time.Time) (int, error) {
	all, err := s.loadFile()
	if os.IsNotExist(err) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	removed := 0
	for _, a := range all {
		if a == nil || canonicalProvider(a.Provider) != provider || !a.Matches(sel) {
			continue
		}
		t := now
		a.DeletedAt = &t
		removed++
	}
	if removed == 0 {
		return 0, nil
	}
	return removed, s.write(all)
}

// SameAccount reports whether two entries describe the same stored account:
// equal provider plus a stable identity (email, kiro subject, or the token for
// bearer-only providers). It is exported so the database-backed store merges
// accounts with exactly the file store's rules.
func SameAccount(a, b *Auth) bool {
	return sameAccount(a, b)
}

func sameAccount(a, b *Auth) bool {
	if providerName(a) != providerName(b) {
		return false
	}
	if a.Email != "" && b.Email != "" {
		return strings.EqualFold(a.Email, b.Email)
	}
	// Kiro and Claude refresh tokens rotate on every use, so accounts are
	// keyed by the stable upstream account ID (AWS subject, Claude account
	// UUID) instead.
	if (a.Provider == "kiro" || a.Provider == "claude") && a.AccountID != "" && b.AccountID != "" {
		return a.AccountID == b.AccountID
	}
	// An account without a refresh token is bearer-style (an API key, a
	// custom provider key, or a WorkBuddy-like token): its access token
	// identifies it. Comparing refresh tokens there would make every key of
	// such a provider look like the same account.
	if a.BaseURL != "" || b.BaseURL != "" || a.RefreshToken == "" || b.RefreshToken == "" {
		if a.AccessToken == "" || a.AccessToken != b.AccessToken {
			return false
		}
		// Cloudflare serves many accounts from one token; the account ID
		// tells them apart.
		if a.Provider == "cloudflare" && a.AccountID != "" && b.AccountID != "" {
			return a.AccountID == b.AccountID
		}
		return true
	}
	return a.RefreshToken == b.RefreshToken
}

// providerName canonicalizes an entry's provider, defaulting the legacy empty
// value to antigravity the way normalizeAuths does.
func providerName(a *Auth) string {
	if a.Provider == "" {
		return "antigravity"
	}
	return canonicalProvider(a.Provider)
}

// StripJSONC removes // and /* */ comments that are outside JSON strings.
func StripJSONC(src []byte) []byte {
	var out []byte
	inStr, esc := false, false
	for i := 0; i < len(src); i++ {
		c := src[i]
		if inStr {
			out = append(out, c)
			if esc {
				esc = false
			} else if c == '\\' {
				esc = true
			} else if c == '"' {
				inStr = false
			}
			continue
		}
		switch {
		case c == '"':
			inStr = true
			out = append(out, c)
		case c == '/' && i+1 < len(src) && src[i+1] == '/':
			for i < len(src) && src[i] != '\n' {
				i++
			}
		case c == '/' && i+1 < len(src) && src[i+1] == '*':
			i += 2
			for i+1 < len(src) && !(src[i] == '*' && src[i+1] == '/') {
				i++
			}
			i++
		default:
			out = append(out, c)
		}
	}
	return out
}
