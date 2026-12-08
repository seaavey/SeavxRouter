package compress

import "testing"

func TestEngineLiveOptionUpdates(t *testing.T) {
	e := New(Options{Enabled: true, MinBytes: 2000, MinSavings: 0.2})
	e.SetEnabled(false)
	e.SetMinBytes(500)
	e.SetMinSavings(0.5)
	snap := e.Snapshot()
	if snap.Enabled || snap.MinBytes != 500 || snap.MinSavings != 0.5 {
		t.Fatalf("snapshot = %+v, want disabled/500/0.5", snap)
	}
	// Invalid values are ignored instead of corrupting live options.
	e.SetMinBytes(0)
	e.SetMinSavings(2)
	snap = e.Snapshot()
	if snap.MinBytes != 500 || snap.MinSavings != 0.5 {
		t.Fatalf("invalid update changed options: %+v", snap)
	}
	if e.Enabled() {
		t.Fatal("Enabled() = true after SetEnabled(false)")
	}
}
