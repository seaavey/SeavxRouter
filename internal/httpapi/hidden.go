package httpapi

import (
	"bufio"
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
	"seavxrouter/internal/completions"
	"seavxrouter/internal/multi"
)

// hiddenModelsFile returns the path of the hidden-model list, next to the
// credentials file so one config directory holds all operator state.
func hiddenModelsFile(authPath string) string {
	dir := filepath.Dir(authPath)
	if authPath == "" {
		dir = filepath.Dir(defaultAuthPath())
	}
	return filepath.Join(dir, "hidden-models.txt")
}

func defaultAuthPath() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return "auth.jsonc"
	}
	return filepath.Join(home, ".seavx", "auth.jsonc")
}

// hiddenStore is the blocklist the server reads and the admin endpoints
// write: the legacy hidden-models.txt file, or seavx.db in unified mode
// (StateStore). Hidden runs on the routing path and must be cheap.
type hiddenStore interface {
	Hidden(id string) bool
	IDs() []string
	Path() string
	SaveHidden(ids []string) error
	Configured() bool
}

// HiddenModels is an operator-maintained blocklist of model IDs that must not
// appear in /v1/models. Entries are literal IDs or "prefix/" wildcards; blank
// lines and #-comments are ignored. The file is re-read when its mtime changes,
// so the list can be edited without restarting the server.
type HiddenModels struct {
	path    string
	mu      sync.Mutex
	ids     map[string]bool
	prefix  []string
	modTime time.Time
	loaded  bool
}

// NewHiddenModels loads the blocklist from path. A missing file is not an
// error: it means nothing is hidden.
func NewHiddenModels(path string) *HiddenModels {
	h := &HiddenModels{path: path}
	h.reload()
	return h
}

// Path reports the backing file so handlers can surface it in errors.
func (h *HiddenModels) Path() string { return h.path }

func (h *HiddenModels) reload() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.loaded = true
	h.ids = nil
	h.prefix = nil

	info, err := os.Stat(h.path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return
		}
		return
	}
	h.modTime = info.ModTime()

	f, err := os.Open(h.path)
	if err != nil {
		return
	}
	defer f.Close()
	h.ids = map[string]bool{}
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if strings.HasSuffix(line, "/") {
			// "nvidia/" hides every model that provider serves.
			h.prefix = append(h.prefix, line)
			continue
		}
		h.ids[line] = true
	}
	if err := scanner.Err(); err != nil {
		// A failed read (e.g. an over-long line) would leave a partial
		// blocklist behind; discard it like an unreadable file.
		slog.Warn("cannot read hidden models file, ignoring it", "path", h.path, "err", err)
		h.ids = nil
		h.prefix = nil
	}
}

// refresh re-reads the file when its mtime changed.
func (h *HiddenModels) refresh() {
	if h == nil {
		return
	}
	info, err := os.Stat(h.path)
	if err != nil {
		h.mu.Lock()
		if h.ids != nil || h.prefix != nil {
			h.ids, h.prefix = nil, nil
		}
		h.mu.Unlock()
		return
	}
	h.mu.Lock()
	stale := !h.loaded || !info.ModTime().Equal(h.modTime)
	h.mu.Unlock()
	if stale {
		h.reload()
	}
}

// Hidden reports whether a model ID is in the blocklist.
func (h *HiddenModels) Hidden(id string) bool {
	if h == nil {
		return false
	}
	h.refresh()
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.ids[id] {
		return true
	}
	for _, p := range h.prefix {
		if strings.HasPrefix(id, p) {
			return true
		}
	}
	return false
}

// IDs returns the current blocklist contents (literal IDs plus prefixes) for
// diagnostics.
func (h *HiddenModels) IDs() []string {
	if h == nil {
		return nil
	}
	h.refresh()
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make([]string, 0, len(h.ids)+len(h.prefix))
	for id := range h.ids {
		out = append(out, id)
	}
	out = append(out, h.prefix...)
	return out
}

// SaveHidden replaces the blocklist file with ids (sorted, one per line)
// and reloads it so the change applies immediately. Legacy mode only;
// unified mode writes seavx.db through StateStore.SaveHidden.
func (h *HiddenModels) SaveHidden(ids []string) error {
	sorted := append([]string(nil), ids...)
	sort.Strings(sorted)
	var b strings.Builder
	for _, id := range sorted {
		b.WriteString(id)
		b.WriteByte('\n')
	}
	if err := writeFileAtomic(h.path, []byte(b.String()), 0o600); err != nil {
		return err
	}
	// Force the reload: the mtime check alone can miss a save that lands
	// in the same mtime tick as the previous write.
	h.reload()
	return nil
}

// Configured reports whether a blocklist file path was given.
func (h *HiddenModels) Configured() bool { return h != nil && h.path != "" }

// hiddenBackend wraps a backend and filters its model catalog. Everything else
// passes through untouched, so routing, failover and quota are unaffected.
type hiddenBackend struct {
	backend.BackendAPI
	hidden hiddenStore
}

// WithHiddenModels wraps b so hidden models disappear from Models() and are
// rejected by HasModel, so a hidden ID can be neither discovered nor requested.
func WithHiddenModels(b backend.BackendAPI, h hiddenStore) backend.BackendAPI {
	if b == nil || h == nil {
		return b
	}
	return &hiddenBackend{BackendAPI: b, hidden: h}
}

func (h *hiddenBackend) Models(ctx context.Context) ([]backend.Model, error) {
	models, err := h.BackendAPI.Models(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]backend.Model, 0, len(models))
	for _, m := range models {
		if h.hidden.Hidden(m.ID) {
			continue
		}
		out = append(out, m)
	}
	return out, nil
}

func (h *hiddenBackend) HasModel(ctx context.Context, id string) bool {
	if h.hidden.Hidden(id) {
		return false
	}
	return h.BackendAPI.HasModel(ctx, id)
}

// ResolveDefault delegates to context-aware resolvers and falls back only to
// models that remain visible through the hidden-model filter.
func (h *hiddenBackend) ResolveDefault(ctx context.Context) (string, []backend.Model, error) {
	defaultModel := ""
	var models []backend.Model
	if resolver, ok := h.BackendAPI.(backend.DefaultModelResolver); ok {
		var err error
		defaultModel, models, err = resolver.ResolveDefault(ctx)
		if err != nil {
			return "", nil, err
		}
		visible := make([]backend.Model, 0, len(models))
		for _, model := range models {
			if !h.hidden.Hidden(model.ID) {
				visible = append(visible, model)
			}
		}
		models = visible
		if defaultModel != "" && !h.hidden.Hidden(defaultModel) {
			return defaultModel, models, nil
		}
	} else {
		var err error
		models, err = h.Models(ctx)
		if err != nil {
			return "", nil, err
		}
		defaultModel = h.BackendAPI.Default()
	}
	if len(models) == 0 {
		return "", nil, errors.New("no models available")
	}
	for _, model := range models {
		if model.ID == defaultModel {
			return model.ID, models, nil
		}
	}
	return models[0].ID, models, nil
}

// Provider preserves provider attribution: embedding the BackendAPI interface
// does not promote Provider, and without this the HTTP layer falls back to the
// default owner for every model.
func (h *hiddenBackend) Provider(ctx context.Context, model string) string {
	if pn, ok := h.BackendAPI.(completions.ProviderNamer); ok {
		return pn.Provider(ctx, model)
	}
	return ""
}

// Quota preserves per-account quota reporting: Quota() is not part of
// backend.BackendAPI, so embedding alone would hide it from /v1/quota.
func (h *hiddenBackend) Quota() []auth.ProviderQuota {
	if qr, ok := h.BackendAPI.(quotaReporter); ok {
		return qr.Quota()
	}
	return []auth.ProviderQuota{}
}

// Providers preserves provider enumeration: Providers() is not part of
// backend.BackendAPI, so embedding alone would hide it from
// /v1/admin/providers.
func (h *hiddenBackend) Providers() []multi.ProviderEntry {
	if pl, ok := h.BackendAPI.(providerLister); ok {
		return pl.Providers()
	}
	return nil
}

// ComboStats delegates combo outcome counters to the wrapped backend.
func (h *hiddenBackend) ComboStats() []multi.ComboMemberStats {
	if cs, ok := h.BackendAPI.(interface {
		ComboStats() []multi.ComboMemberStats
	}); ok {
		return cs.ComboStats()
	}
	return nil
}

// AddCustomModel delegates custom-model registration to the wrapped backend
// (multi.MultiBackend), keeping the method reachable through this wrapper.
func (h *hiddenBackend) AddCustomModel(id string) (bool, error) {
	if a, ok := h.BackendAPI.(customModelAdder); ok {
		return a.AddCustomModel(id)
	}
	return false, errors.New("custom models are not configured on this server")
}

// RemoveCustomModel delegates custom-model removal to the wrapped backend
// (multi.MultiBackend), keeping the method reachable through this wrapper.
func (h *hiddenBackend) RemoveCustomModel(id string) (bool, error) {
	if a, ok := h.BackendAPI.(customModelAdder); ok {
		return a.RemoveCustomModel(id)
	}
	return false, errors.New("custom models are not configured on this server")
}

// CustomModelIDs delegates the custom-model listing likewise.
func (h *hiddenBackend) CustomModelIDs() []string {
	if a, ok := h.BackendAPI.(customModelAdder); ok {
		return a.CustomModelIDs()
	}
	return nil
}

// SetProviderDisabled delegates the provider toggle to the wrapped
// backend (multi.MultiBackend), keeping it reachable through this wrapper.
func (h *hiddenBackend) SetProviderDisabled(name, providerType string, disabled bool) error {
	if d, ok := h.BackendAPI.(providerDisabler); ok {
		return d.SetProviderDisabled(name, providerType, disabled)
	}
	return errors.New("provider toggles are not configured on this server")
}

// IsProviderDisabled delegates the disabled-state lookup likewise.
func (h *hiddenBackend) IsProviderDisabled(name string) bool {
	if d, ok := h.BackendAPI.(providerDisabler); ok {
		return d.IsProviderDisabled(name)
	}
	return false
}

// ForgetDisabledProvider delegates dropping toggle state likewise. A
// backend without toggle support has nothing to forget.
func (h *hiddenBackend) ForgetDisabledProvider(name string) error {
	if d, ok := h.BackendAPI.(providerDisabler); ok {
		return d.ForgetDisabledProvider(name)
	}
	return nil
}
