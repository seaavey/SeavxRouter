package auth

import "sync"

// AccountRotation is the account pool every provider engine repeats: a
// mutex-guarded slice of accounts kept fresh by an AccountCache, plus a
// round-robin cursor. Engines embed it and keep the rest of their state
// (catalog, HTTP client, quota) beside it.
//
//	type Engine struct {
//	    auth.AccountRotation
//	    ...
//	}
//
// The zero value is not usable: call Init from the engine constructor.
type AccountRotation struct {
	mu    sync.Mutex
	auths []*Auth
	cache AccountCache
	next  int
}

// Init prepares the rotation over an initial account list.
func (r *AccountRotation) Init(store AuthStore, provider string, auths []*Auth) {
	r.cache = NewAccountCache(store, provider)
	r.auths = auths
}

// Snapshot returns the current accounts after refreshing from storage. The
// slice is a copy; the *Auth pointers are shared, because quota state is keyed
// by them.
func (r *AccountRotation) Snapshot() []*Auth {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.auths = r.cache.Refresh(r.auths)
	return append([]*Auth(nil), r.auths...)
}

// Count refreshes and returns the number of accounts.
func (r *AccountRotation) Count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.auths = r.cache.Refresh(r.auths)
	return len(r.auths)
}

// Pick returns the next account in round-robin order. Callers loop over Count()
// first; an empty pool would otherwise panic like the engines always did.
func (r *AccountRotation) Pick() *Auth {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.auths = r.cache.Refresh(r.auths)
	a := r.auths[r.next%len(r.auths)]
	r.next++
	return a
}

// Current returns the pool as held, without refreshing from storage. Only use
// it while the rotation lock is already held (see WithLock).
func (r *AccountRotation) Current() []*Auth {
	return r.auths
}

// Replace swaps the pool after a login merged new credentials, without
// refreshing from storage first (the caller just wrote the merged list).
func (r *AccountRotation) Replace(auths []*Auth) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.auths = auths
}

// WithLock runs fn with the rotation mutex held, for engine code that touches
// shared token state (e.g. clearing an expiry after a 401).
func (r *AccountRotation) WithLock(fn func()) {
	r.mu.Lock()
	defer r.mu.Unlock()
	fn()
}
