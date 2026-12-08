package multi

import (
	"log/slog"
	"sync"
	"time"

	"seavxrouter/internal/backend"
)

// comboBreaker short-circuits combo members that repeatedly fail with
// transient errors (TLS corruption, reset connections, upstream 5xx). Without
// it every request pays the same failed round trip before falling through.
type comboBreaker struct {
	mu    sync.Mutex
	state map[string]*breakerState
}

type breakerState struct {
	failures  int
	openUntil time.Time
}

// Tunables, overridden by tests.
var (
	comboBreakerThreshold = 2
	comboBreakerCooldown  = 5 * time.Minute
)

func (b *comboBreaker) allow(member string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	st := b.state[member]
	return st == nil || st.openUntil.IsZero() || !time.Now().Before(st.openUntil)
}

func (b *comboBreaker) fail(member string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.state == nil {
		b.state = map[string]*breakerState{}
	}
	st := b.state[member]
	if st == nil {
		st = &breakerState{}
		b.state[member] = st
	}
	st.failures++
	if st.failures >= comboBreakerThreshold {
		st.failures = 0
		st.openUntil = time.Now().Add(comboBreakerCooldown)
	}
}

func (b *comboBreaker) succeed(member string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.state, member)
}

// comboMembersToTry drops members whose breaker is open, unless that would
// leave nothing to try: a combo must never dead-end on its own cooldowns.
func (m *MultiBackend) comboMembersToTry(combo string, members []string) []string {
	kept := make([]string, 0, len(members))
	for _, member := range members {
		if m.breaker.allow(member) {
			kept = append(kept, member)
			continue
		}
		slog.Info("combo member cooling down; skipping", "combo", combo, "member", member)
		m.recordComboOutcome(combo, member, nil, true)
	}
	if len(kept) == 0 {
		return members
	}
	return kept
}

// noteComboResult feeds one member outcome to its breaker. Failures that say
// the member cannot serve right now (transport, upstream 5xx, quota, plan or
// auth rejections) count; request-specific ones (context limit or client
// rejections) do not, since another request may still succeed. Ambiguous
// rejections count too: an upstream 422 that cannot say whether the balance
// or the context was too large (e.g. "too large for the remaining trial
// balance or model context") will reject every request of the same shape,
// so without a cooldown each request pays that member's round trip before
// falling through — the cooldown still half-opens afterwards, so a member
// that recovers (or a smaller request) is served again.
func (m *MultiBackend) noteComboResult(combo, member string, err error) {
	m.recordComboOutcome(combo, member, err, false)
	if err == nil {
		m.breaker.succeed(member)
		return
	}
	switch backend.ClassifyError(err) {
	case backend.ErrorClassTemporary, backend.ErrorClassRateLimited, backend.ErrorClassCapacityExhausted, backend.ErrorClassProviderAuth, backend.ErrorClassProviderAccess, backend.ErrorClassAmbiguous:
		m.breaker.fail(member)
	}
}
