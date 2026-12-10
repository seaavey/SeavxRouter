package httpapi

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"seavxrouter/internal/multi"
)

// TestAdminComboNeverHideable locks the rule that combo/<name> IDs cannot be
// hidden: not through the per-model hide action, not through hide_except, and
// unhide is refused too so the state is never written either way.
func TestAdminComboNeverHideable(t *testing.T) {
	s, _, _, hiddenPath, combosPath := newAdminServer(t)
	h := s.Handler()

	// One real combo in the table, next to the two provider models.
	if err := multi.SaveCombosFile(combosPath, map[string][]string{"fast": {"m", "n"}}); err != nil {
		t.Fatalf("SaveCombosFile: %v", err)
	}
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); !strings.Contains(rec.Body.String(), `"combo/fast"`) {
		t.Fatalf("combo missing from catalog: %s", rec.Body.String())
	}

	for _, action := range []string{"hide", "unhide"} {
		rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"`+action+`","id":"combo/fast"}`)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s combo status = %d, want 400; body %s", action, rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "combo_not_hideable") {
			t.Fatalf("%s combo error = %s, want combo_not_hideable", action, rec.Body.String())
		}
	}

	// hide_except keeps the combo even when it is not a keeper.
	if _, code, body := postHideExcept(t, h, `{"action":"hide_except","ids":["runcrate/m"]}`); code != http.StatusOK {
		t.Fatalf("hide_except status = %d body %s", code, body)
	}
	if lines := readHiddenLines(t, hiddenPath); slices.Contains(lines, "combo/fast") {
		t.Fatalf("hide_except wrote the combo into the blocklist: %v", lines)
	}
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); !strings.Contains(rec.Body.String(), `"combo/fast"`) {
		t.Fatalf("combo disappeared after hide_except: %s", rec.Body.String())
	}
}
