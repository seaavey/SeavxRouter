package auth

import (
	"os"
	"time"
)

// AccountCache follows one provider's accounts in the credentials file so
// accounts added or removed while the server runs (for example through
// "seavxrouter login") take effect without a restart. Refresh must be called
// with the owning engine's lock held: the returned list may reuse *Auth
// pointers that engine quota state is keyed by.
type AccountCache struct {
	store    AuthStore
	provider string

	modTime time.Time
	size    int64
	walTime time.Time
	walSize int64
}

// NewAccountCache prepares a cache for one provider. The first Refresh always
// reloads, so accounts written between the initial store.Load and engine
// construction are not lost.
func NewAccountCache(store AuthStore, provider string) AccountCache {
	return AccountCache{store: store, provider: provider}
}

// Refresh returns the provider's accounts as currently stored. Entries whose
// credentials match a current entry keep its *Auth pointer; entries with
// rotated or replaced credentials come from storage; added accounts are
// appended and deleted ones dropped. Unreadable or unchanged storage leaves
// current untouched.
func (c *AccountCache) Refresh(current []*Auth) []*Auth {
	if c.store.dbMode() {
		return c.refreshDB(current)
	}
	st, err := os.Stat(c.store.Path)
	if err != nil || (st.ModTime().Equal(c.modTime) && st.Size() == c.size) {
		return current
	}
	all, err := c.store.Load()
	if err != nil {
		return current
	}
	c.modTime, c.size = st.ModTime(), st.Size()
	return c.reconcile(current, filterProvider(all, c.provider))
}

// refreshDB is Refresh for unified mode: the seavx.db file (and its WAL
// sibling) changing is the signal to re-read this provider's row.
func (c *AccountCache) refreshDB(current []*Auth) []*Auth {
	if !c.dbChanged() {
		return current
	}
	fresh, err := c.store.accountsDB(canonicalProvider(c.provider))
	if err != nil {
		return current
	}
	return c.reconcile(current, fresh)
}

// dbChanged reports whether seavx.db changed since the last refresh and
// records the new stats. A WAL write can leave the main file untouched, so the
// -wal sibling is tracked too.
func (c *AccountCache) dbChanged() bool {
	st, err := os.Stat(c.store.Path)
	if err != nil {
		return false
	}
	wal, _ := os.Stat(c.store.Path + "-wal")
	var walTime time.Time
	var walSize int64
	if wal != nil {
		walTime, walSize = wal.ModTime(), wal.Size()
	}
	unchanged := st.ModTime().Equal(c.modTime) && st.Size() == c.size &&
		walTime.Equal(c.walTime) && walSize == c.walSize
	c.modTime, c.size, c.walTime, c.walSize = st.ModTime(), st.Size(), walTime, walSize
	return !unchanged
}

// filterProvider keeps one provider's accounts.
func filterProvider(all []*Auth, provider string) []*Auth {
	fresh := make([]*Auth, 0, len(all))
	for _, a := range all {
		if a.Provider == provider {
			fresh = append(fresh, a)
		}
	}
	return fresh
}

// reconcile merges fresh accounts into current, preserving pointers for
// accounts whose credentials did not change.
func (c *AccountCache) reconcile(current, fresh []*Auth) []*Auth {
	if len(fresh) == 0 {
		return current
	}
	next := make([]*Auth, 0, len(fresh))
	for _, f := range fresh {
		merged := f
		for _, cur := range current {
			if sameAccount(cur, f) && sameCredentials(cur, f) {
				merged = cur
				break
			}
		}
		next = append(next, merged)
	}
	return next
}

// sameCredentials reports whether two entries for the same account carry
// identical tokens, so in-memory state keyed by the current pointer stays
// valid. Expiry uses Equal so a monotonic reading does not count as a change.
func sameCredentials(a, b *Auth) bool {
	return a.AccessToken == b.AccessToken &&
		a.RefreshToken == b.RefreshToken &&
		a.AccountID == b.AccountID &&
		a.ProjectID == b.ProjectID &&
		a.BaseURL == b.BaseURL &&
		a.Expiry.Equal(b.Expiry)
}
