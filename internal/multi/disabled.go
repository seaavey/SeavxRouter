package multi

import (
	"bufio"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// CanonicalProviderName normalizes a provider name for disabled-state
// lookups: trimmed, lowercased, with the "cf" alias folded to its canonical
// "cloudflare".
func CanonicalProviderName(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	if name == "cf" {
		return "cloudflare"
	}
	return name
}

// DisabledProviderStore is the operator-state overlay behind provider
// disable/enable: which configured providers are taken out of rotation. It
// never defines which providers exist — that still comes from the configured
// engines and the accounts in auth.jsonc — so a provider with no recorded
// state reads as enabled.
//
// Disabled is called from the routing hot path (resolveNamed, HasModel,
// providerLists, Providers, Provider) and must serve from an in-memory
// snapshot only; implementations must never query storage per call.
type DisabledProviderStore interface {
	// Disabled reports the cached state for a provider name (canonicalized
	// by the store, so "cf" and "cloudflare" agree).
	Disabled(name string) bool
	// SetDisabled persists the toggle and refreshes the cache. providerType
	// ("builtin"/"custom", may be "") is snapshotted by database-backed
	// implementations; file-backed ones ignore it. On error the cached
	// state is left unchanged.
	SetDisabled(name, providerType string, disabled bool) error
	// Delete drops any recorded state for a provider, so a later re-added
	// provider starts enabled.
	Delete(name string) error
}

// StoredAccountsStore reports which providers still have stored credentials.
// It backs the deleted-provider guard in MultiBackend: deleting a provider
// from the panel must take it out of routing immediately, without a restart,
// even though its engine object keeps the old accounts in memory.
//
// The deleted set is read from storage on demand, so a login performed by
// another process (the CLI) revives the provider on the next routed request.
type StoredAccountsStore interface {
	// HasAccounts reports whether the provider (already canonicalized by the
	// caller) still has at least one stored account.
	HasAccounts(name string) bool
}

// FileDisabledProviders is the legacy-mode (-db off) DisabledProviderStore:
// one canonical provider name per line in disabled-providers.txt, next to
// the auth file, mirroring hidden-models.txt and custom-models.txt. The
// file is re-read when its mtime changes, so it can also be edited by hand,
// and rewritten atomically (0600) on every toggle.
type FileDisabledProviders struct {
	path    string
	mu      sync.Mutex
	ids     map[string]bool
	modTime time.Time
	loaded  bool
}

// NewFileDisabledProviders loads the disabled set from path. A missing file
// is not an error: it means every provider is enabled.
func NewFileDisabledProviders(path string) *FileDisabledProviders {
	f := &FileDisabledProviders{path: path}
	f.reload()
	return f
}

// Path reports the backing file.
func (f *FileDisabledProviders) Path() string { return f.path }

func (f *FileDisabledProviders) reload() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reloadLocked()
}

// reloadLocked re-reads the disabled list file; caller must hold f.mu.
func (f *FileDisabledProviders) reloadLocked() {
	f.loaded = true
	f.ids = nil

	info, err := os.Stat(f.path)
	if err != nil {
		return
	}
	f.modTime = info.ModTime()

	file, err := os.Open(f.path)
	if err != nil {
		return
	}
	defer file.Close()
	f.ids = map[string]bool{}
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if name := CanonicalProviderName(line); name != "" && !strings.ContainsAny(name, "/ \t") {
			f.ids[name] = true
		}
	}
	if err := scanner.Err(); err != nil {
		// A failed read (e.g. an over-long line) would leave a partial
		// disabled set behind; discard it like an unreadable file so a
		// broken side file can never take routing down.
		slog.Warn("cannot read disabled providers file, ignoring it", "path", f.path, "err", err)
		f.ids = nil
	}
}

// refresh re-reads the file when its mtime changed.
func (f *FileDisabledProviders) refresh() {
	if f == nil {
		return
	}
	// Stat under the lock, mirroring CustomModels.refresh: a Stat taken
	// before the lock can go stale while a concurrent SetDisabled saves,
	// and the "file missing" branch would then wipe persisted state.
	f.mu.Lock()
	defer f.mu.Unlock()
	info, err := os.Stat(f.path)
	if err != nil {
		if f.ids != nil {
			f.ids = nil
		}
		f.loaded = true
		return
	}
	stale := !f.loaded || !info.ModTime().Equal(f.modTime)
	if stale {
		f.reloadLocked()
	}
}

// Disabled reports whether the provider is currently disabled.
func (f *FileDisabledProviders) Disabled(name string) bool {
	if f == nil {
		return false
	}
	f.refresh()
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.ids[CanonicalProviderName(name)]
}

// HasAccounts reports whether the provider still has stored accounts. A
// provider without accounts is unknown to this file-backed store, so it is
// reported as present: legacy mode has no engine without auth.jsonc entries
// in the first place, and guessing "deleted" there would disable routing.
func (f *FileDisabledProviders) HasAccounts(string) bool {
	return true
}

// Names returns the disabled provider names, sorted.
func (f *FileDisabledProviders) Names() []string {
	if f == nil {
		return nil
	}
	f.refresh()
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, 0, len(f.ids))
	for name := range f.ids {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}

// SetDisabled records or clears a provider's disabled state and persists
// the list atomically. providerType is ignored: the file carries only the
// disabled set.
func (f *FileDisabledProviders) SetDisabled(name, _ string, disabled bool) error {
	name = CanonicalProviderName(name)
	if name == "" {
		return errors.New("provider name is empty")
	}
	f.refresh()
	// Serialize the whole snapshot-and-save cycle like CustomModels.Add:
	// two concurrent toggles must not snapshot the same set and drop each
	// other's change.
	f.mu.Lock()
	defer f.mu.Unlock()
	next := make(map[string]bool, len(f.ids)+1)
	for existing := range f.ids {
		next[existing] = true
	}
	if disabled {
		next[name] = true
	} else {
		delete(next, name)
	}
	ids := make([]string, 0, len(next))
	for existing := range next {
		ids = append(ids, existing)
	}
	if err := f.save(ids); err != nil {
		return err
	}
	f.ids = next
	// Same-mtime-tick guard: stamp the save time so the next refresh does
	// not reload a stale snapshot over the state just written.
	if info, err := os.Stat(f.path); err == nil {
		f.modTime = info.ModTime()
	}
	return nil
}

// Delete drops a provider's disabled state (used when a custom provider is
// deleted, so a later re-add starts enabled).
func (f *FileDisabledProviders) Delete(name string) error {
	name = CanonicalProviderName(name)
	f.refresh()
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.ids[name] {
		return nil
	}
	next := make(map[string]bool, len(f.ids))
	for existing := range f.ids {
		if existing != name {
			next[existing] = true
		}
	}
	ids := make([]string, 0, len(next))
	for existing := range next {
		ids = append(ids, existing)
	}
	if err := f.save(ids); err != nil {
		return err
	}
	f.ids = next
	if info, err := os.Stat(f.path); err == nil {
		f.modTime = info.ModTime()
	}
	return nil
}

func (f *FileDisabledProviders) save(ids []string) error {
	sort.Strings(ids)
	var b strings.Builder
	for _, id := range ids {
		b.WriteString(id)
		b.WriteByte('\n')
	}
	dir := filepath.Dir(f.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".disabled-providers-*.txt")
	if err != nil {
		return fmt.Errorf("creating disabled providers temp file: %w", err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.WriteString(b.String()); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, f.path)
}
