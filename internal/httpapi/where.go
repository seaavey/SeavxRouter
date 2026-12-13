package httpapi

import (
	"strings"
	"time"
)

// whereBuilder accumulates SQL conditions and their arguments so the filter
// functions (usageWhere, logStatsWhere, logHistoryWhere) stop re-implementing
// the same conds/args loop. The zero value is ready to use.
type whereBuilder struct {
	conds []string
	args  []any
}

// Add appends one condition with its arguments. An empty cond is ignored so
// callers can pass an optional filter straight through.
func (w *whereBuilder) Add(cond string, args ...any) {
	if cond == "" {
		return
	}
	w.conds = append(w.conds, cond)
	w.args = append(w.args, args...)
}

// Where returns " WHERE c1 AND c2..." plus the arguments, or an empty string
// and the (always empty) args when nothing was added.
func (w *whereBuilder) Where() (string, []any) {
	if len(w.conds) == 0 {
		return "", w.args
	}
	return " WHERE " + strings.Join(w.conds, " AND "), w.args
}

// addTimeRange adds the ts >= start / ts <= end conditions shared by every
// filter, formatted with the usage timestamp layout.
func (w *whereBuilder) addTimeRange(start, end *time.Time) {
	if start != nil {
		w.Add("ts >= ?", start.UTC().Format(usageTimestampLayout))
	}
	if end != nil {
		w.Add("ts <= ?", end.UTC().Format(usageTimestampLayout))
	}
}
