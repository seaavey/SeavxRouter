package httpapi

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/multi"
)

// Operator state that used to live in side files next to auth.jsonc —
// combos.jsonc, hidden-models.txt, custom-models.txt and the -pricing
// override file — lives in seavx.db in unified mode, next to credentials,
// usage and tenant keys. Legacy mode (-db off) keeps the files exactly as
// before.
//
// The models.dev pricing cache deliberately stays a file: it is a
// disposable, TTL-refreshed copy of a public catalog (up to 32 MiB raw),
// not operator state. Keeping it out of seavx.db keeps backups and VACUUM
// small, and a corrupt cache can simply be deleted and refetched.
const (
	combosSchema = `CREATE TABLE IF NOT EXISTS combos (
	name       TEXT PRIMARY KEY,
	members    TEXT NOT NULL DEFAULT '[]',
	updated_at TEXT NOT NULL
)`

	hiddenModelsSchema = `CREATE TABLE IF NOT EXISTS hidden_models (
	id TEXT PRIMARY KEY
)`

	customModelsSchema = `CREATE TABLE IF NOT EXISTS custom_models (
	id TEXT PRIMARY KEY
)`

	pricingOverridesSchema = `CREATE TABLE IF NOT EXISTS pricing_overrides (
	key    TEXT PRIMARY KEY,
	input  REAL NOT NULL DEFAULT 0,
	output REAL NOT NULL DEFAULT 0,
	cached REAL NOT NULL DEFAULT 0
)`
)

// stateImportKey is the app_secrets row recording the one-time import of
// the legacy state files, per source, so panel deletions are never
// resurrected by a stale file on the next boot.
const stateImportKey = "state_import_v1"

type stateImportSource struct {
	Status string `json:"status"` // done | failed
	Path   string `json:"path"`
	Rows   int    `json:"rows,omitempty"`
	Error  string `json:"error,omitempty"`
}

type stateImportStatus struct {
	Combos  *stateImportSource `json:"combos,omitempty"`
	Hidden  *stateImportSource `json:"hidden,omitempty"`
	Custom  *stateImportSource `json:"custom,omitempty"`
	Pricing *stateImportSource `json:"pricing,omitempty"`
	DoneAt  string             `json:"done_at,omitempty"`
}

func (s *stateImportStatus) get(name string) *stateImportSource {
	switch name {
	case "combos":
		return s.Combos
	case "hidden":
		return s.Hidden
	case "custom":
		return s.Custom
	case "pricing":
		return s.Pricing
	}
	return nil
}

func (s *stateImportStatus) set(name string, src *stateImportSource) {
	switch name {
	case "combos":
		s.Combos = src
	case "hidden":
		s.Hidden = src
	case "custom":
		s.Custom = src
	case "pricing":
		s.Pricing = src
	}
}

// StateStore is the unified-mode operator state store: combos, hidden
// models, custom models and pricing overrides in seavx.db.
//
// Reads serve from an in-memory snapshot loaded at construction and
// refreshed after every write through this store, so the routing path
// (combo lookup, hidden check, custom-model check) never queries storage
// per request — the same contract as ProviderStore.Disabled. The panel
// and the router share this one store, so an admin write applies to the
// running server immediately, replacing the old mtime hot-reload.
type StateStore struct {
	db *DB

	mu      sync.RWMutex
	combos  map[string][]string
	hidden  map[string]bool
	prefix  []string
	custom  map[string]bool
	pricing map[string]Price
}

// NewStateStore loads the state snapshot from seavx.db. A failed load logs
// a warning and starts empty for that table: routing must not go down
// because a side table is unreadable.
func NewStateStore(d *DB) *StateStore {
	s := &StateStore{
		db:      d,
		combos:  map[string][]string{},
		hidden:  map[string]bool{},
		custom:  map[string]bool{},
		pricing: map[string]Price{},
	}
	s.reload()
	return s
}

// reload re-reads every state table into the snapshot.
func (s *StateStore) reload() {
	combos := map[string][]string{}
	if rows, err := s.db.Read().Query(`SELECT name, members FROM combos`); err != nil {
		slog.Warn("cannot load combos from seavx.db, treating table as empty", "err", err)
	} else {
		for rows.Next() {
			var name, raw string
			if err := rows.Scan(&name, &raw); err != nil {
				slog.Warn("cannot read combo row", "err", err)
				continue
			}
			var members []string
			if err := json.Unmarshal([]byte(raw), &members); err != nil {
				slog.Warn("cannot parse combo members, skipping combo", "combo", name, "err", err)
				continue
			}
			if len(members) > 0 {
				combos[name] = members
			}
		}
		rows.Close()
	}
	hidden := map[string]bool{}
	var prefix []string
	for _, id := range s.loadIDs(`SELECT id FROM hidden_models`, "hidden models") {
		if strings.HasSuffix(id, "/") {
			prefix = append(prefix, id)
		} else {
			hidden[id] = true
		}
	}
	custom := map[string]bool{}
	for _, id := range s.loadIDs(`SELECT id FROM custom_models`, "custom models") {
		custom[id] = true
	}
	pricing := map[string]Price{}
	if rows, err := s.db.Read().Query(`SELECT key, input, output, cached FROM pricing_overrides`); err != nil {
		slog.Warn("cannot load pricing overrides from seavx.db, treating table as empty", "err", err)
	} else {
		for rows.Next() {
			var key string
			var price Price
			if err := rows.Scan(&key, &price.Input, &price.Output, &price.Cached); err != nil {
				slog.Warn("cannot read pricing override row", "err", err)
				continue
			}
			pricing[key] = price
		}
		rows.Close()
	}
	s.mu.Lock()
	s.combos, s.hidden, s.prefix, s.custom, s.pricing = combos, hidden, prefix, custom, pricing
	s.mu.Unlock()
}

func (s *StateStore) loadIDs(query, what string) []string {
	rows, err := s.db.Read().Query(query)
	if err != nil {
		slog.Warn("cannot load "+what+" from seavx.db, treating table as empty", "err", err)
		return nil
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			slog.Warn("cannot read "+what+" row", "err", err)
			continue
		}
		out = append(out, id)
	}
	return out
}

// --- combos (multi.ComboStore + admin comboStore) ---

// Get returns the ordered members of one combo.
func (s *StateStore) Get(name string) ([]string, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	members := s.combos[name]
	if len(members) == 0 {
		return nil, false
	}
	return append([]string(nil), members...), true
}

// Names lists the defined combo names in sorted order.
func (s *StateStore) Names() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	names := make([]string, 0, len(s.combos))
	for name := range s.combos {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// Entries returns the whole combo table for the admin endpoints.
func (s *StateStore) Entries() (map[string][]string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make(map[string][]string, len(s.combos))
	for name, members := range s.combos {
		out[name] = append([]string(nil), members...)
	}
	return out, nil
}

// Save replaces the whole combo table in one transaction and refreshes
// the snapshot, so routing sees the panel's edit immediately.
func (s *StateStore) Save(entries map[string][]string) error {
	tx, err := s.db.Write().Begin()
	if err != nil {
		return fmt.Errorf("saving combos: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM combos`); err != nil {
		return fmt.Errorf("saving combos: %w", err)
	}
	now := time.Now().UTC().Format(usageTimestampLayout)
	for name, members := range entries {
		if len(members) == 0 {
			continue
		}
		raw, err := json.Marshal(members)
		if err != nil {
			return fmt.Errorf("saving combos: %w", err)
		}
		if _, err := tx.Exec(`INSERT INTO combos (name, members, updated_at) VALUES (?, ?, ?)`,
			name, string(raw), now); err != nil {
			return fmt.Errorf("saving combos: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("saving combos: %w", err)
	}
	s.reload()
	return nil
}

// Path reports no backing file: combos live in seavx.db.
func (s *StateStore) Path() string { return "" }

// Reload is a no-op kept for the admin comboStore contract: writes through
// this store refresh the snapshot themselves.
func (s *StateStore) Reload() {}

// --- hidden models (hiddenStore) ---

// Hidden reports whether a model ID is in the blocklist.
func (s *StateStore) Hidden(id string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.hidden[id] {
		return true
	}
	for _, p := range s.prefix {
		if strings.HasPrefix(id, p) {
			return true
		}
	}
	return false
}

// IDs returns the current blocklist contents (literal IDs plus prefixes).
func (s *StateStore) IDs() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]string, 0, len(s.hidden)+len(s.prefix))
	for id := range s.hidden {
		out = append(out, id)
	}
	out = append(out, s.prefix...)
	return out
}

// SaveHidden replaces the whole blocklist in one transaction and refreshes
// the snapshot, so hide/unhide applies to routing immediately.
func (s *StateStore) SaveHidden(ids []string) error {
	tx, err := s.db.Write().Begin()
	if err != nil {
		return fmt.Errorf("saving hidden models: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM hidden_models`); err != nil {
		return fmt.Errorf("saving hidden models: %w", err)
	}
	seen := map[string]bool{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		if _, err := tx.Exec(`INSERT INTO hidden_models (id) VALUES (?)`, id); err != nil {
			return fmt.Errorf("saving hidden models: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("saving hidden models: %w", err)
	}
	s.reload()
	return nil
}

// Configured reports the blocklist is usable (always true for the DB store).
func (s *StateStore) Configured() bool { return true }

// --- custom models (multi.CustomModelStore) ---

// Has reports whether a full model ID is registered as a custom model.
func (s *StateStore) Has(id string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.custom[id]
}

// CustomIDs returns the registered custom model IDs, sorted. It is named
// apart from IDs (the hidden blocklist) because one store serves both.
func (s *StateStore) CustomIDs() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]string, 0, len(s.custom))
	for id := range s.custom {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

// Add registers a custom model ID. It reports false when already present.
func (s *StateStore) Add(id string) (bool, error) {
	id, err := multi.ValidateCustomModelID(id)
	if err != nil {
		return false, err
	}
	res, err := s.db.Write().Exec(`INSERT INTO custom_models (id) VALUES (?) ON CONFLICT(id) DO NOTHING`, id)
	if err != nil {
		return false, fmt.Errorf("saving custom models: %w", err)
	}
	affected, _ := res.RowsAffected()
	s.reload()
	return affected > 0, nil
}

// Remove unregisters a custom model ID. It reports false when absent.
func (s *StateStore) Remove(id string) (bool, error) {
	id, err := multi.ValidateCustomModelID(id)
	if err != nil {
		return false, err
	}
	res, err := s.db.Write().Exec(`DELETE FROM custom_models WHERE id = ?`, id)
	if err != nil {
		return false, fmt.Errorf("saving custom models: %w", err)
	}
	affected, _ := res.RowsAffected()
	s.reload()
	return affected > 0, nil
}

// customModelStore adapts StateStore to multi.CustomModelStore, whose IDs
// method would collide with the hidden blocklist IDs on the same type.
type customModelStore struct{ s *StateStore }

func (c customModelStore) Has(id string) bool             { return c.s.Has(id) }
func (c customModelStore) IDs() []string                  { return c.s.CustomIDs() }
func (c customModelStore) Add(id string) (bool, error)    { return c.s.Add(id) }
func (c customModelStore) Remove(id string) (bool, error) { return c.s.Remove(id) }

// CustomModels returns the custom-model registry view of this store.
func (s *StateStore) CustomModels() multi.CustomModelStore { return customModelStore{s} }

// --- pricing overrides ---

// PricingOverrides returns the stored panel overrides by normalized key.
func (s *StateStore) PricingOverrides() map[string]Price {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make(map[string]Price, len(s.pricing))
	for k, v := range s.pricing {
		out[k] = v
	}
	return out
}

// SetPricingOverride persists one panel price override.
func (s *StateStore) SetPricingOverride(key string, price Price) error {
	key = normalizePriceKey(key)
	if _, err := s.db.Write().Exec(`INSERT INTO pricing_overrides (key, input, output, cached)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET input = excluded.input,
			output = excluded.output, cached = excluded.cached`,
		key, price.Input, price.Output, price.Cached); err != nil {
		return fmt.Errorf("saving pricing override: %w", err)
	}
	s.reload()
	return nil
}

// ApplyPricingOverrides merges the stored overrides over p and returns the
// result, mirroring Pricing.MergeFile for the old -pricing file.
func (s *StateStore) ApplyPricingOverrides(p *Pricing) *Pricing {
	overrides := s.PricingOverrides()
	if len(overrides) == 0 {
		return p
	}
	base := p
	if base == nil || len(base.prices) == 0 {
		base = DefaultPricing()
	}
	merged := make(map[string]Price, len(base.prices)+len(overrides))
	for k, v := range base.prices {
		merged[normalizePriceKey(k)] = v
	}
	for k, v := range overrides {
		merged[k] = v
	}
	return &Pricing{prices: merged, source: base.Source()}
}

// --- one-time file import ---

// StateImportSources names the legacy files to import at boot. Explicit
// marks a path the operator passed by flag (-combos, -pricing): an
// explicit path that differs from the recorded import source is imported
// again (merged), so the flag is never silently ignored. Default paths
// import once; afterwards seavx.db is the source of truth and editing the
// old file has no effect.
type StateImportSources struct {
	CombosPath     string
	CombosExplicit bool
	HiddenPath     string
	CustomPath     string
	PricingPath    string // empty = no -pricing flag given
}

// ImportStateFiles imports each legacy state file into seavx.db exactly
// once. Originals are left untouched as backups. A missing file records
// nothing, so a file that appears later still imports. A parse or write
// failure is recorded in the marker and logged, the file is kept, and the
// import retries on the next boot; it never stops the server booting and
// never deletes operator data.
func (s *StateStore) ImportStateFiles(src StateImportSources) {
	sources := []struct {
		name     string
		path     string
		explicit bool
		importFn func(path string) (int, error)
	}{
		{"combos", src.CombosPath, src.CombosExplicit, s.importCombosFile},
		{"hidden", src.HiddenPath, false, s.importHiddenFile},
		{"custom", src.CustomPath, false, s.importCustomFile},
		{"pricing", src.PricingPath, true, s.importPricingFile},
	}
	for _, source := range sources {
		if source.path == "" {
			continue
		}
		s.importStateSource(source.name, source.path, source.explicit, source.importFn)
	}
	s.reload()
}

func (s *StateStore) importStateSource(name, path string, explicit bool, importFn func(string) (int, error)) {
	marker := s.loadStateImportStatus()
	if prev := marker.get(name); prev != nil && prev.Status == "done" {
		if !explicit || prev.Path == path {
			return
		}
		// An explicit flag now points at a different file: import it too
		// (merged over current state) rather than ignoring the flag.
		slog.Info("importing explicitly configured state file over seavx.db",
			"source", name, "path", path, "previous", prev.Path)
	}
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		return // nothing to import; record nothing so a later file imports
	}
	rows, err := importFn(path)
	if err != nil {
		slog.Warn("cannot import legacy state file, keeping it for the next boot",
			"source", name, "path", path, "err", err)
		s.recordStateImport(name, &stateImportSource{Status: "failed", Path: path, Error: err.Error()})
		return
	}
	slog.Info("imported legacy state file into seavx.db; the file is now a stale backup",
		"source", name, "path", path, "rows", rows)
	s.recordStateImport(name, &stateImportSource{Status: "done", Path: path, Rows: rows})
}

func (s *StateStore) loadStateImportStatus() stateImportStatus {
	var raw string
	err := s.db.Read().QueryRow(`SELECT value FROM app_secrets WHERE key = ?`, stateImportKey).Scan(&raw)
	if err != nil {
		return stateImportStatus{}
	}
	var st stateImportStatus
	if err := json.Unmarshal([]byte(raw), &st); err != nil {
		slog.Warn("state import marker is invalid; treating import as not done", "err", err)
		return stateImportStatus{}
	}
	return st
}

func (s *StateStore) recordStateImport(name string, src *stateImportSource) {
	tx, err := s.db.Write().Begin()
	if err != nil {
		slog.Warn("cannot record state import", "source", name, "err", err)
		return
	}
	defer tx.Rollback()
	var raw string
	var st stateImportStatus
	err = tx.QueryRow(`SELECT value FROM app_secrets WHERE key = ?`, stateImportKey).Scan(&raw)
	if err == nil {
		_ = json.Unmarshal([]byte(raw), &st)
	} else if !errors.Is(err, sql.ErrNoRows) {
		slog.Warn("cannot read state import marker", "source", name, "err", err)
		return
	}
	st.set(name, src)
	st.DoneAt = time.Now().UTC().Format(usageTimestampLayout)
	encoded, err := json.Marshal(st)
	if err != nil {
		slog.Warn("cannot encode state import marker", "source", name, "err", err)
		return
	}
	if _, err := tx.Exec(`INSERT INTO app_secrets (key, value, created_at) VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		stateImportKey, string(encoded), st.DoneAt); err != nil {
		slog.Warn("cannot record state import", "source", name, "err", err)
		return
	}
	if err := tx.Commit(); err != nil {
		slog.Warn("cannot record state import", "source", name, "err", err)
	}
}

// importCombosFile merges combos.jsonc into the combos table; a combo
// already in the database keeps its database members unless the file
// defines the same name, in which case the file wins for that name (the
// first import into an empty table is therefore exact).
func (s *StateStore) importCombosFile(path string) (int, error) {
	entries, err := multi.LoadCombosFile(path)
	if err != nil {
		return 0, err
	}
	tx, err := s.db.Write().Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	now := time.Now().UTC().Format(usageTimestampLayout)
	for name, members := range entries {
		raw, err := json.Marshal(members)
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(`INSERT INTO combos (name, members, updated_at) VALUES (?, ?, ?)
			ON CONFLICT(name) DO UPDATE SET members = excluded.members,
				updated_at = excluded.updated_at`, name, string(raw), now); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return len(entries), nil
}

func (s *StateStore) importHiddenFile(path string) (int, error) {
	ids, err := readIDListFile(path, nil)
	if err != nil {
		return 0, err
	}
	return s.importIDs(`INSERT INTO hidden_models (id) VALUES (?) ON CONFLICT(id) DO NOTHING`, ids)
}

func (s *StateStore) importCustomFile(path string) (int, error) {
	ids, err := readIDListFile(path, func(id string) bool {
		_, err := multi.ValidateCustomModelID(id)
		return err == nil
	})
	if err != nil {
		return 0, err
	}
	return s.importIDs(`INSERT INTO custom_models (id) VALUES (?) ON CONFLICT(id) DO NOTHING`, ids)
}

func (s *StateStore) importIDs(query string, ids []string) (int, error) {
	tx, err := s.db.Write().Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	for _, id := range ids {
		if _, err := tx.Exec(query, id); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return len(ids), nil
}

// importPricingFile merges the -pricing JSON overrides into the table;
// file entries win per key.
func (s *StateStore) importPricingFile(path string) (int, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return 0, err
	}
	var entries map[string]Price
	if err := json.Unmarshal(data, &entries); err != nil {
		return 0, fmt.Errorf("parsing pricing JSON: %w", err)
	}
	tx, err := s.db.Write().Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	for key, price := range entries {
		if _, err := tx.Exec(`INSERT INTO pricing_overrides (key, input, output, cached)
			VALUES (?, ?, ?, ?)
			ON CONFLICT(key) DO UPDATE SET input = excluded.input,
				output = excluded.output, cached = excluded.cached`,
			normalizePriceKey(key), price.Input, price.Output, price.Cached); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return len(entries), nil
}

// readIDListFile parses a one-ID-per-line state file (hidden-models.txt,
// custom-models.txt): blank lines and #-comments are ignored, duplicates
// collapse, and keep (when non-nil) filters entries exactly like the
// legacy file reload did.
func readIDListFile(path string, keep func(string) bool) ([]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	seen := map[string]bool{}
	var out []string
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") || seen[line] {
			continue
		}
		if keep != nil && !keep(line) {
			continue
		}
		seen[line] = true
		out = append(out, line)
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	return out, nil
}
