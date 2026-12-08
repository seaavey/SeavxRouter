package httpapi

import (
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"seavxrouter/internal/backend"
	"seavxrouter/internal/multi"
)

func readHiddenLines(t *testing.T, path string) []string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read hidden file: %v", err)
	}
	lines := []string{}
	for _, line := range strings.Split(string(data), "\n") {
		if line = strings.TrimSpace(line); line != "" {
			lines = append(lines, line)
		}
	}
	return lines
}

type hideExceptResponse struct {
	Object      string   `json:"object"`
	Action      string   `json:"action"`
	HiddenCount int      `json:"hidden_count"`
	Kept        []string `json:"kept"`
}

func postHideExcept(t *testing.T, h http.Handler, body string) (*hideExceptResponse, int, string) {
	t.Helper()
	rec := doRequest(h, "POST", "/v1/admin/models", "admin", body)
	var resp hideExceptResponse
	if rec.Code == http.StatusOK {
		decodeBody(t, rec, &resp)
	}
	return &resp, rec.Code, rec.Body.String()
}

func findAuditDetail(t *testing.T, usage *UsageStore, action string) (string, bool) {
	t.Helper()
	entries, err := usage.QueryAudit(20)
	if err != nil {
		t.Fatalf("QueryAudit: %v", err)
	}
	for _, e := range entries {
		if e.Action == action {
			if e.Actor != "master" {
				t.Fatalf("audit %s actor = %q, want master", action, e.Actor)
			}
			return e.Detail, true
		}
	}
	return "", false
}

func TestAdminHideExceptKeepsOneModel(t *testing.T) {
	s, _, usage, hiddenPath, _ := newAdminServer(t)
	h := s.Handler()

	resp, code, body := postHideExcept(t, h, `{"action":"hide_except","ids":["runcrate/m"]}`)
	if code != http.StatusOK {
		t.Fatalf("hide_except status = %d body %s", code, body)
	}
	if resp.Object != "admin_model" || resp.Action != "hide_except" || resp.HiddenCount != 1 || !slices.Equal(resp.Kept, []string{"runcrate/m"}) {
		t.Fatalf("hide_except response = %+v", resp)
	}

	// Only the keeper stays in the public catalog; the other model is
	// written to the blocklist as an exact entry.
	rec := doRequest(h, "GET", "/v1/models", "admin", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"runcrate/m"`) || strings.Contains(rec.Body.String(), `"runcrate/n"`) {
		t.Fatalf("models after hide_except = %d body %s", rec.Code, rec.Body.String())
	}
	if lines := readHiddenLines(t, hiddenPath); !slices.Equal(lines, []string{"runcrate/n"}) {
		t.Fatalf("hidden file = %v, want [runcrate/n]", lines)
	}

	detail, found := findAuditDetail(t, usage, "model.hide_except")
	if !found || detail != "runcrate/m" {
		t.Fatalf("audit detail = %q found=%v, want runcrate/m", detail, found)
	}

	// Per-model unhide still works on a snapshot entry afterwards.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"unhide","id":"runcrate/n"}`); rec.Code != http.StatusOK {
		t.Fatalf("unhide snapshot entry = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); !strings.Contains(rec.Body.String(), `"runcrate/n"`) {
		t.Fatalf("unhidden model missing: %s", rec.Body.String())
	}
}

func TestAdminHideExceptProviderPrefixAndEmptyKeepList(t *testing.T) {
	s, _, usage, hiddenPath, _ := newAdminServer(t)
	h := s.Handler()

	// A provider-prefix keeper keeps every model of that provider.
	resp, code, body := postHideExcept(t, h, `{"action":"hide_except","ids":["runcrate/"]}`)
	if code != http.StatusOK {
		t.Fatalf("hide_except prefix status = %d body %s", code, body)
	}
	if resp.HiddenCount != 0 || !slices.Equal(resp.Kept, []string{"runcrate/"}) {
		t.Fatalf("hide_except prefix response = %+v", resp)
	}
	if lines := readHiddenLines(t, hiddenPath); len(lines) != 0 {
		t.Fatalf("hidden file = %v, want empty", lines)
	}

	// An explicit empty keep-list hides every known model.
	resp, code, body = postHideExcept(t, h, `{"action":"hide_except","ids":[]}`)
	if code != http.StatusOK {
		t.Fatalf("hide_except empty status = %d body %s", code, body)
	}
	if resp.HiddenCount != 2 || len(resp.Kept) != 0 {
		t.Fatalf("hide_except empty response = %+v", resp)
	}
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); strings.Contains(rec.Body.String(), "runcrate") {
		t.Fatalf("models after hide all = %s, want none", rec.Body.String())
	}
	detail, found := findAuditDetail(t, usage, "model.hide_except")
	if !found || detail != "(none)" {
		t.Fatalf("audit detail = %q found=%v, want (none)", detail, found)
	}

	// Running it again produces the same blocklist.
	before := readHiddenLines(t, hiddenPath)
	if _, code, body := postHideExcept(t, h, `{"action":"hide_except","ids":[]}`); code != http.StatusOK {
		t.Fatalf("hide_except repeat status = %d body %s", code, body)
	}
	if after := readHiddenLines(t, hiddenPath); !slices.Equal(before, after) {
		t.Fatalf("blocklist changed on rerun: %v -> %v", before, after)
	}
}

func TestAdminHideExceptValidation(t *testing.T) {
	s, _, _, hiddenPath, _ := newAdminServer(t)
	h := s.Handler()

	// Pre-seed one hidden model so "nothing written" is observable.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"hide","id":"runcrate/m"}`); rec.Code != http.StatusOK {
		t.Fatalf("seed hide = %d body %s", rec.Code, rec.Body.String())
	}
	before, err := os.ReadFile(hiddenPath)
	if err != nil {
		t.Fatalf("read hidden file: %v", err)
	}

	cases := []struct {
		name string
		body string
		code string
	}{
		{"missing ids", `{"action":"hide_except"}`, "invalid_request"},
		{"unknown model", `{"action":"hide_except","ids":["nope/x"]}`, "invalid_model_id"},
		{"unknown prefix", `{"action":"hide_except","ids":["nope/"]}`, "invalid_model_id"},
		{"blank keeper", `{"action":"hide_except","ids":["  "]}`, "invalid_model_id"},
		{"one bad keeper poisons all", `{"action":"hide_except","ids":["runcrate/m","nope/x"]}`, "invalid_model_id"},
	}
	for _, tc := range cases {
		rec := doRequest(h, "POST", "/v1/admin/models", "admin", tc.body)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), tc.code) {
			t.Fatalf("%s: status = %d body %s, want 400 %s", tc.name, rec.Code, rec.Body.String(), tc.code)
		}
		after, err := os.ReadFile(hiddenPath)
		if err != nil {
			t.Fatalf("read hidden file: %v", err)
		}
		if string(after) != string(before) {
			t.Fatalf("%s: blocklist written on failure: %q -> %q", tc.name, before, after)
		}
	}

	// Whitespace is trimmed and exact duplicates collapse; a keeper that
	// was hidden before the call ends up visible again.
	resp, code, body := postHideExcept(t, h, `{"action":"hide_except","ids":[" runcrate/m ","runcrate/m","runcrate/n"]}`)
	if code != http.StatusOK {
		t.Fatalf("hide_except normalized status = %d body %s", code, body)
	}
	if !slices.Equal(resp.Kept, []string{"runcrate/m", "runcrate/n"}) || resp.HiddenCount != 0 {
		t.Fatalf("normalized response = %+v", resp)
	}
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); !strings.Contains(rec.Body.String(), `"runcrate/m"`) {
		t.Fatalf("keeper must be unhidden implicitly: %s", rec.Body.String())
	}
}

func TestAdminHideExceptSnapshotIncludesHiddenAndCustom(t *testing.T) {
	s, _, _, hiddenPath, _ := newAdminServer(t)
	h := s.Handler()

	// Catalog after setup: runcrate/m, runcrate/n (discovered) plus the
	// custom registration. Pre-hide m and a prefix entry; the snapshot
	// must supersede both the prefix entry and the pre-hidden state.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"add","id":"runcrate/custom-1"}`); rec.Code != http.StatusOK {
		t.Fatalf("add custom = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"hide","id":"runcrate/m"}`); rec.Code != http.StatusOK {
		t.Fatalf("hide m = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"hide","id":"nvidia/"}`); rec.Code != http.StatusOK {
		t.Fatalf("hide prefix = %d body %s", rec.Code, rec.Body.String())
	}

	resp, code, body := postHideExcept(t, h, `{"action":"hide_except","ids":["runcrate/custom-1"]}`)
	if code != http.StatusOK {
		t.Fatalf("hide_except status = %d body %s", code, body)
	}
	if resp.HiddenCount != 2 {
		t.Fatalf("hidden_count = %d, want 2 (m and n)", resp.HiddenCount)
	}
	lines := readHiddenLines(t, hiddenPath)
	if !slices.Equal(lines, []string{"runcrate/m", "runcrate/n"}) {
		t.Fatalf("hidden file = %v, want the snapshot without the nvidia/ prefix entry", lines)
	}
	rec := doRequest(h, "GET", "/v1/models", "admin", "")
	if !strings.Contains(rec.Body.String(), `"runcrate/custom-1"`) || strings.Contains(rec.Body.String(), `"runcrate/m"`) {
		t.Fatalf("models after hide_except = %s", rec.Body.String())
	}
}

func newHideExceptCatalogServer(t *testing.T) (*Server, string) {
	t.Helper()
	dir := t.TempDir()
	hiddenPath := filepath.Join(dir, "hidden-models.txt")
	router := &multi.MultiBackend{
		Antigravity: &listedDefaultBackend{
			models: []backend.Model{{ID: "bare-a"}, {ID: "bare-b"}},
			def:    "bare-a",
		},
		Cloudflare: &listedDefaultBackend{
			models: []backend.Model{{ID: "cfx"}},
			def:    "cfx",
		},
		Custom: map[string]backend.BackendAPI{
			"runcrate": &listedDefaultBackend{
				models: []backend.Model{{ID: "m"}},
				def:    "m",
			},
		},
		Combos:       multi.NewCombos(filepath.Join(dir, "combos.jsonc")),
		CustomModels: multi.NewCustomModels(filepath.Join(dir, "custom-models.txt")),
		Disabled:     multi.NewFileDisabledProviders(filepath.Join(dir, "disabled-providers.txt")),
	}
	s := NewServer(router, "admin", newTestUsageStore(t),
		WithKeys(newTestKeyStore(t)),
		WithCombos(router.Combos),
		WithHiddenModelsFile(hiddenPath),
	)
	return s, hiddenPath
}

func TestAdminHideExceptPrefixMatchesOwnerNotRawID(t *testing.T) {
	s, hiddenPath := newHideExceptCatalogServer(t)
	h := s.Handler()

	// Antigravity serves bare IDs with no "antigravity/" prefix in the raw
	// ID string; the prefix keeper must still match via attributed owner.
	resp, code, body := postHideExcept(t, h, `{"action":"hide_except","ids":["antigravity/"]}`)
	if code != http.StatusOK {
		t.Fatalf("hide_except antigravity/ status = %d body %s", code, body)
	}
	if resp.HiddenCount != 2 || !slices.Equal(resp.Kept, []string{"antigravity/"}) {
		t.Fatalf("response = %+v, want hidden_count 2", resp)
	}
	rec := doRequest(h, "GET", "/v1/models", "admin", "")
	for _, id := range []string{`"bare-a"`, `"bare-b"`} {
		if !strings.Contains(rec.Body.String(), id) {
			t.Fatalf("bare model %s must stay visible: %s", id, rec.Body.String())
		}
	}
	for _, id := range []string{`"cloudflare/cfx"`, `"runcrate/m"`} {
		if strings.Contains(rec.Body.String(), id) {
			t.Fatalf("model %s must be hidden: %s", id, rec.Body.String())
		}
	}

	// "cf/" folds to the canonical cloudflare keeper.
	resp, code, body = postHideExcept(t, h, `{"action":"hide_except","ids":["cf/"]}`)
	if code != http.StatusOK {
		t.Fatalf("hide_except cf/ status = %d body %s", code, body)
	}
	if resp.HiddenCount != 3 || !slices.Equal(resp.Kept, []string{"cloudflare/"}) {
		t.Fatalf("response = %+v, want hidden_count 3 and canonical kept", resp)
	}
	if lines := readHiddenLines(t, hiddenPath); !slices.Equal(lines, []string{"bare-a", "bare-b", "runcrate/m"}) {
		t.Fatalf("hidden file = %v", lines)
	}
}

func TestAdminHideExceptDisabledProviderAbsentFromSnapshot(t *testing.T) {
	s, _, _, hiddenPath, _ := newAdminServer(t)
	h := s.Handler()

	if rec := doRequest(h, "PATCH", "/v1/admin/providers/runcrate", "admin", `{"disabled":true}`); rec.Code != http.StatusOK {
		t.Fatalf("disable = %d body %s", rec.Code, rec.Body.String())
	}

	// The disabled provider is out of the catalog, so nothing is in the
	// snapshot and a keeper naming one of its models is unknown.
	resp, code, body := postHideExcept(t, h, `{"action":"hide_except","ids":[]}`)
	if code != http.StatusOK || resp.HiddenCount != 0 {
		t.Fatalf("hide_except while disabled = %d %+v body %s", code, resp, body)
	}
	if _, code, _ := postHideExcept(t, h, `{"action":"hide_except","ids":["runcrate/m"]}`); code != http.StatusBadRequest {
		t.Fatalf("keeper of disabled provider = %d, want 400", code)
	}
	if lines := readHiddenLines(t, hiddenPath); len(lines) != 0 {
		t.Fatalf("hidden file = %v, want empty", lines)
	}

	// Re-enabling brings the models back visible: they were never written
	// into the blocklist snapshot.
	if rec := doRequest(h, "PATCH", "/v1/admin/providers/runcrate", "admin", `{"disabled":false}`); rec.Code != http.StatusOK {
		t.Fatalf("enable = %d body %s", rec.Code, rec.Body.String())
	}
	rec := doRequest(h, "GET", "/v1/models", "admin", "")
	if !strings.Contains(rec.Body.String(), `"runcrate/m"`) || !strings.Contains(rec.Body.String(), `"runcrate/n"`) {
		t.Fatalf("models after re-enable = %s, want both visible", rec.Body.String())
	}
}
