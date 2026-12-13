package backend

import (
	"sync"
	"time"

	"seavxrouter/internal/auth"
)

// QuotaTracker is the per-account quota bookkeeping every provider engine
// repeats: it remembers which accounts recently hit a quota error and exposes a
// snapshot for GET /v1/quota.
//
// Embed it in an engine and keep the mutex private to the tracker so the
// provider cannot bypass it:
//
//	type Engine struct {
//	    backend.QuotaTracker
//	    ...
//	}
//
// The zero value is ready to use.
type QuotaTracker struct {
	mu  sync.Mutex
	err map[*auth.Auth]time.Time
}

// Track records the outcome of one request for one account: nil clears the
// account, a quota-class error stamps it with now, anything else is ignored.
func (q *QuotaTracker) Track(a *auth.Auth, err error) {
	if a == nil {
		return
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if err == nil {
		delete(q.err, a)
		return
	}
	if !IsQuotaError(err) {
		return
	}
	if q.err == nil {
		q.err = map[*auth.Auth]time.Time{}
	}
	q.err[a] = time.Now()
}

// Clear drops any recorded rejection for one account, e.g. after a
// re-authentication made the old quota state meaningless.
func (q *QuotaTracker) Clear(a *auth.Auth) {
	q.mu.Lock()
	defer q.mu.Unlock()
	delete(q.err, a)
}

// Limited copies the accounts currently marked as quota-limited. The copy is
// safe to read while other requests keep updating the tracker.
func (q *QuotaTracker) Limited() map[*auth.Auth]time.Time {
	q.mu.Lock()
	defer q.mu.Unlock()
	limited := make(map[*auth.Auth]time.Time, len(q.err))
	for a, t := range q.err {
		limited[a] = t
	}
	return limited
}

// Since reports how long ago a was marked limited and whether it is marked at
// all. Providers with their own cooldown window use it to decide whether to
// skip an account.
func (q *QuotaTracker) Since(a *auth.Auth) (time.Duration, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	t, ok := q.err[a]
	if !ok {
		return 0, false
	}
	return time.Since(t), true
}

// ProviderQuota builds the GET /v1/quota payload for one provider: every live
// account with its availability, optionally enriched per account by fill.
func (q *QuotaTracker) ProviderQuota(provider, defaultModel string, auths []*auth.Auth, fill func(*auth.Auth, *auth.AccountQuota)) auth.ProviderQuota {
	limited := q.Limited()
	out := auth.ProviderQuota{
		Provider:     provider,
		DefaultModel: defaultModel,
		Accounts:     make([]auth.AccountQuota, 0, len(auths)),
	}
	for _, a := range auths {
		ac := auth.AccountStatus(provider, a, limited)
		if fill != nil {
			fill(a, &ac)
		}
		out.Accounts = append(out.Accounts, ac)
	}
	return out
}
