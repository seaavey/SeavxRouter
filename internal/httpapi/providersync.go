package httpapi

import (
	"errors"
	"log/slog"
	"os"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/multi"
	"seavxrouter/internal/providers/upstream"
)

// ProviderSync keeps MultiBackend's custom provider engines in step with the
// accounts in storage. It is what makes a provider added after boot (from the
// admin panel or `seavxrouter provider add` in another process) usable without
// restarting the server.
//
// Sync runs on the routing path through MultiBackend.CustomSync, so an
// unchanged store costs one stat (plus the -wal sibling in unified mode) and
// no query.
type ProviderSync struct {
	mu           sync.Mutex
	store        auth.AuthStore
	backend      *multi.MultiBackend
	defaultModel string

	loaded bool
	seen   providerStoreStamp
	// bases records the endpoint of every engine currently registered, so a
	// provider whose base URL changed (delete + re-add) is rebuilt while one
	// whose accounts merely grew is left to the engine's AccountCache.
	bases map[string]string
}

// providerStoreStamp is the storage-change signal: file mtime/size plus the
// SQLite WAL sibling, because a WAL write can leave the main file untouched.
type providerStoreStamp struct {
	modTime time.Time
	size    int64
	walTime time.Time
	walSize int64
}

// NewProviderSync prepares the reconciler for one account store and backend.
func NewProviderSync(store auth.AuthStore, backend *multi.MultiBackend, defaultModel string) *ProviderSync {
	return &ProviderSync{
		store:        store,
		backend:      backend,
		defaultModel: defaultModel,
		bases:        map[string]string{},
	}
}

// Remember records an engine wired at boot, so the first Sync does not rebuild
// it just to learn its base URL.
func (s *ProviderSync) Remember(name, baseURL string) {
	if s == nil || name == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.bases[name] = strings.TrimRight(baseURL, "/")
}

// Invalidate forces the next Sync to re-read storage. In-process writes call
// it because a fast save can leave the stat stamp unchanged.
func (s *ProviderSync) Invalidate() {
	if s == nil {
		return
	}
	s.mu.Lock()
	s.loaded = false
	s.mu.Unlock()
}

func (s *ProviderSync) stamp() providerStoreStamp {
	var out providerStoreStamp
	if s.store.Path == "" {
		return out
	}
	st, err := os.Stat(s.store.Path)
	if err != nil {
		return out
	}
	out.modTime, out.size = st.ModTime(), st.Size()
	if s.store.DB != nil {
		if wal, err := os.Stat(s.store.Path + "-wal"); err == nil {
			out.walTime, out.walSize = wal.ModTime(), wal.Size()
		}
	}
	return out
}

// Sync reconciles the custom engines with storage. It returns an error when
// the accounts could not be read or an engine could not be built; routing
// keeps the previous engines and retries on the next request.
func (s *ProviderSync) Sync() error {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	stamp := s.stamp()
	// Without a path there is no change signal, so every call re-reads.
	if s.loaded && s.store.Path != "" && stamp == s.seen {
		return nil
	}
	auths, err := s.store.Load()
	if err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, auth.ErrNoAccounts) {
		// Do not record the stamp: a transient read error must be retried.
		return err
	}
	s.loaded, s.seen = true, stamp
	return s.reconcile(auths)
}

// reconcile makes the registered engines match the stored custom providers.
// A provider is custom when its account carries a base URL and its name is
// not a built-in.
func (s *ProviderSync) reconcile(auths []*auth.Auth) error {
	stored := map[string]string{}
	for _, a := range auths {
		if a == nil {
			continue
		}
		name := multi.CanonicalProviderName(a.Provider)
		base := strings.TrimRight(strings.TrimSpace(a.BaseURL), "/")
		if name == "" || base == "" || builtinProviderNames[name] {
			continue
		}
		if prev, ok := stored[name]; ok && prev != base {
			slog.Warn("custom provider accounts disagree on base URL; keeping the first",
				"provider", name, "base_url", prev, "other", base)
			continue
		}
		stored[name] = base
	}

	// Providers deleted while the server ran leave the map as soon as their
	// accounts are gone, so a later re-add starts from a fresh engine.
	for name := range s.bases {
		if _, ok := stored[name]; ok {
			continue
		}
		s.backend.RemoveCustomProvider(name)
		delete(s.bases, name)
	}

	var errs []error
	for name, base := range stored {
		if s.bases[name] == base {
			continue
		}
		accounts := make([]*auth.Auth, 0, 2)
		for _, a := range auths {
			if a != nil && multi.CanonicalProviderName(a.Provider) == name &&
				strings.TrimRight(strings.TrimSpace(a.BaseURL), "/") == base {
				accounts = append(accounts, a)
			}
		}
		engine, err := upstream.NewEngine(name, base, s.store, accounts)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		engine.DefaultModel = s.defaultModel
		s.backend.RegisterCustomProvider(name, engine)
		s.bases[name] = base
		slog.Info("custom provider active", "provider", name, "base_url", base)
	}
	return errors.Join(errs...)
}
