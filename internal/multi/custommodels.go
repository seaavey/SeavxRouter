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
	"unicode"
)

// CustomModels is the operator-maintained registry of model IDs that a
// provider's upstream catalog does not list but its chat endpoint still
// serves. Each line is a full public ID ("provider/bare-model"); the bare
// part may itself contain slashes for providers whose upstream IDs do.
// The file is re-read when its mtime changes, mirroring hidden-models.txt,
// so entries can also be edited by hand without restarting the server.
type CustomModels struct {
	path    string
	mu      sync.Mutex
	ids     map[string]bool
	modTime time.Time
	loaded  bool
}

// NewCustomModels loads the registry from path. A missing file is not an
// error: it means no custom models are registered.
func NewCustomModels(path string) *CustomModels {
	c := &CustomModels{path: path}
	c.reload()
	return c
}

// Path reports the backing file.
func (c *CustomModels) Path() string { return c.path }

func (c *CustomModels) reload() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.reloadLocked()
}

// reloadLocked re-reads the registry file; caller must hold c.mu.
func (c *CustomModels) reloadLocked() {
	c.loaded = true
	c.ids = nil

	info, err := os.Stat(c.path)
	if err != nil {
		return
	}
	c.modTime = info.ModTime()

	f, err := os.Open(c.path)
	if err != nil {
		return
	}
	defer f.Close()
	c.ids = map[string]bool{}
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if _, err := ValidateCustomModelID(line); err == nil {
			c.ids[line] = true
		}
	}
	if err := scanner.Err(); err != nil {
		// A failed read (e.g. an over-long line) would leave a partial
		// registry behind; discard it like an unreadable file.
		slog.Warn("cannot read custom models file, ignoring it", "path", c.path, "err", err)
		c.ids = nil
	}
}

// refresh re-reads the file when its mtime changed.
func (c *CustomModels) refresh() {
	if c == nil {
		return
	}
	// Stat under the lock: a Stat taken before the lock can go stale while
	// a concurrent Add saves, and the "file missing" branch below would
	// then wipe in-memory IDs that were already persisted.
	c.mu.Lock()
	defer c.mu.Unlock()
	info, err := os.Stat(c.path)
	if err != nil {
		if c.ids != nil {
			c.ids = nil
		}
		c.loaded = true
		return
	}
	stale := !c.loaded || !info.ModTime().Equal(c.modTime)
	if stale {
		c.reloadLocked()
	}
}

// Has reports whether a full model ID is registered as a custom model.
func (c *CustomModels) Has(id string) bool {
	if c == nil {
		return false
	}
	c.refresh()
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.ids[id]
}

// IDs returns the registered full model IDs, sorted.
func (c *CustomModels) IDs() []string {
	if c == nil {
		return nil
	}
	c.refresh()
	c.mu.Lock()
	defer c.mu.Unlock()
	out := make([]string, 0, len(c.ids))
	for id := range c.ids {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

// Add registers a full model ID and persists the registry atomically.
// It reports false when the ID was already registered.
func (c *CustomModels) Add(id string) (bool, error) {
	id, err := ValidateCustomModelID(id)
	if err != nil {
		return false, err
	}
	c.refresh()
	// Serialize the whole snapshot-and-save cycle: two concurrent Adds
	// would otherwise both snapshot the same set and the second save
	// would silently drop the first ID. The lock is held across the file
	// write; the in-memory set is updated directly afterwards instead of
	// reloading (reload would deadlock under the lock, and the file now
	// holds exactly this list).
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.ids == nil {
		c.ids = map[string]bool{}
	}
	if c.ids[id] {
		return false, nil
	}
	ids := make([]string, 0, len(c.ids)+1)
	for existing := range c.ids {
		ids = append(ids, existing)
	}
	ids = append(ids, id)
	if err := c.save(ids); err != nil {
		return false, err
	}
	c.ids[id] = true
	return true, nil
}

// Remove unregisters a full model ID and persists the registry atomically.
// It reports false when the ID was not registered.
func (c *CustomModels) Remove(id string) (bool, error) {
	id, err := ValidateCustomModelID(id)
	if err != nil {
		return false, err
	}
	c.refresh()
	// Same serialization as Add: the snapshot-and-save cycle must hold the
	// lock, or two concurrent writes would silently drop each other's entry.
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.ids == nil || !c.ids[id] {
		return false, nil
	}
	ids := make([]string, 0, len(c.ids)-1)
	for existing := range c.ids {
		if existing != id {
			ids = append(ids, existing)
		}
	}
	if err := c.save(ids); err != nil {
		return false, err
	}
	delete(c.ids, id)
	return true, nil
}

func (c *CustomModels) save(ids []string) error {
	sort.Strings(ids)
	var b strings.Builder
	for _, id := range ids {
		b.WriteString(id)
		b.WriteByte('\n')
	}
	dir := filepath.Dir(c.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".custom-models-*.txt")
	if err != nil {
		return err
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
	return os.Rename(name, c.path)
}

// ValidateCustomModelID checks a full public model ID ("provider/bare") for
// the custom-model registry and returns it trimmed. The provider segment
// selects the backend that will serve the model; "combo" is reserved for
// combo/<name> IDs and is rejected.
func ValidateCustomModelID(raw string) (string, error) {
	id := strings.TrimSpace(raw)
	provider, bare, ok := strings.Cut(id, "/")
	if !ok || provider == "" || bare == "" {
		return "", fmt.Errorf("model id %q harus berbentuk provider/model", raw)
	}
	if provider == strings.TrimSuffix(ComboPrefix, "/") {
		return "", fmt.Errorf("model id %q memakai prefix %q yang dicadangkan untuk combo", raw, ComboPrefix)
	}
	if len(id) > 256 {
		return "", errors.New("model id terlalu panjang (maks 256 karakter)")
	}
	if strings.IndexFunc(id, unicode.IsSpace) >= 0 || strings.ContainsAny(id, "\r\n") {
		return "", fmt.Errorf("model id %q tidak boleh mengandung spasi", raw)
	}
	if strings.HasPrefix(bare, "/") || strings.HasSuffix(id, "/") {
		return "", fmt.Errorf("model id %q tidak valid", raw)
	}
	return id, nil
}
