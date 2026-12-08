package multi

import (
	"sort"
	"time"
)

// ComboMemberStats is one combo member's outcome counters since process
// start. They reset on restart by design: they answer "how is this combo
// behaving right now", not billing questions (the usage ledger owns those).
type ComboMemberStats struct {
	Combo     string `json:"combo"`
	Member    string `json:"member"`
	Attempts  int64  `json:"attempts"`
	Successes int64  `json:"successes"`
	Failures  int64  `json:"failures"`
	Skipped   int64  `json:"skipped"`
	LastError string `json:"last_error,omitempty"`
	LastAt    string `json:"last_at,omitempty"`
}

// recordComboOutcome folds one member attempt (or breaker skip) into the
// counters. err == nil with skipped=false is a success.
func (m *MultiBackend) recordComboOutcome(combo, member string, err error, skipped bool) {
	m.comboStatsMu.Lock()
	defer m.comboStatsMu.Unlock()
	if m.comboStats == nil {
		m.comboStats = map[string]*ComboMemberStats{}
	}
	key := combo + "\x00" + member
	st := m.comboStats[key]
	if st == nil {
		st = &ComboMemberStats{Combo: comboName(combo), Member: member}
		m.comboStats[key] = st
	}
	st.LastAt = time.Now().UTC().Format(time.RFC3339)
	switch {
	case skipped:
		st.Skipped++
	case err == nil:
		st.Attempts++
		st.Successes++
	default:
		st.Attempts++
		st.Failures++
		st.LastError = err.Error()
	}
}

// ComboStats returns a sorted snapshot of every recorded member outcome.
func (m *MultiBackend) ComboStats() []ComboMemberStats {
	m.comboStatsMu.Lock()
	defer m.comboStatsMu.Unlock()
	out := make([]ComboMemberStats, 0, len(m.comboStats))
	for _, st := range m.comboStats {
		out = append(out, *st)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Combo != out[j].Combo {
			return out[i].Combo < out[j].Combo
		}
		return out[i].Member < out[j].Member
	})
	return out
}
