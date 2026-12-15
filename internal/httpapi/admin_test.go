package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"seavxrouter/internal/backend"
	"seavxrouter/internal/multi"
)

func newAdminServer(t *testing.T) (*Server, *KeyStore, *UsageStore, string, string) {
	t.Helper()
	dir := t.TempDir()
	hiddenPath := filepath.Join(dir, "hidden-models.txt")
	combosPath := filepath.Join(dir, "combos.jsonc")
	keys := newTestKeyStore(t)
	usage := newTestUsageStore(t)
	provider := &listedDefaultBackend{
		chatStub: chatStub{result: &backend.ChatResult{Content: "ok", FinishReason: "stop"}},
		models:   []backend.Model{{ID: "m", Name: "m"}, {ID: "n", Name: "n"}},
		def:      "m",
	}
	router := &multi.MultiBackend{
		Custom:       map[string]backend.BackendAPI{"runcrate": provider},
		Combos:       multi.NewCombos(combosPath),
		CustomModels: multi.NewCustomModels(filepath.Join(dir, "custom-models.txt")),
		Disabled:     multi.NewFileDisabledProviders(filepath.Join(dir, "disabled-providers.txt")),
	}
	s := NewServer(router, "admin", usage,
		WithKeys(keys),
		WithCombos(router.Combos),
		WithHiddenModelsFile(hiddenPath),
		WithListenAddr("127.0.0.1:20128"),
	)
	return s, keys, usage, hiddenPath, combosPath
}

func decodeBody(t *testing.T, rec *httptest.ResponseRecorder, v any) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
		t.Fatalf("decode %s: %v", rec.Body.String(), err)
	}
}

func TestAdminStatus(t *testing.T) {
	s, keys, _, _, _ := newAdminServer(t)
	h := s.Handler()
	_, tenantKey, err := keys.Create("acme", 0, 0)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}

	rec := doRequest(h, "GET", "/v1/admin/status", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("master status = %d body %s", rec.Code, rec.Body.String())
	}
	var status struct {
		Object      string `json:"object"`
		Version     string `json:"version"`
		Uptime      int64  `json:"uptime_seconds"`
		ListenAddr  string `json:"listen_addr"`
		UsageDB     bool   `json:"usage_db"`
		KeysDB      bool   `json:"keys_db"`
		AuthEnabled bool   `json:"auth_enabled"`
		Providers   int    `json:"providers"`
		Accounts    int    `json:"accounts"`
		Models      int    `json:"models"`
		Combos      int    `json:"combos"`
	}
	decodeBody(t, rec, &status)
	if status.Object != "admin_status" || status.Version == "" || status.ListenAddr != "127.0.0.1:20128" {
		t.Fatalf("status = %+v", status)
	}
	if !status.UsageDB || !status.KeysDB {
		t.Fatalf("status dbs usage=%v keys=%v", status.UsageDB, status.KeysDB)
	}
	if !status.AuthEnabled {
		t.Fatalf("status auth_enabled = %v, want true for master-key server", status.AuthEnabled)
	}
	if status.Providers != 1 || status.Models != 2 || status.Combos != 0 {
		t.Fatalf("status providers=%d models=%d combos=%d", status.Providers, status.Models, status.Combos)
	}
	if status.Uptime < 0 {
		t.Fatalf("uptime = %d", status.Uptime)
	}

	if rec := doRequest(h, "GET", "/v1/admin/status", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no auth status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/admin/status", tenantKey, ""); rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "admin_key_required") {
		t.Fatalf("tenant status = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestAdminProviders(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	h := s.Handler()

	rec := doRequest(h, "GET", "/v1/admin/providers", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("providers status = %d body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Object string `json:"object"`
		Data   []struct {
			Name         string `json:"name"`
			Type         string `json:"type"`
			AuthType     string `json:"auth_type"`
			Accounts     []any  `json:"accounts"`
			DefaultModel string `json:"default_model"`
			Models       int    `json:"models"`
		} `json:"data"`
	}
	decodeBody(t, rec, &resp)
	// The configured custom provider plus every built-in, which must
	// be listed even with no accounts so a fresh router shows them.
	if resp.Object != "admin_providers" || len(resp.Data) != 1+len(builtinProviders) {
		t.Fatalf("providers = %+v", resp)
	}
	p := resp.Data[0]
	if p.Name != "runcrate" || p.Type != "custom" || p.Models != 2 || p.DefaultModel != "m" {
		t.Fatalf("provider = %+v", p)
	}
	if p.Accounts == nil {
		t.Fatalf("accounts must be an empty array, not null")
	}
	for _, want := range builtinProviders {
		found := false
		for _, got := range resp.Data {
			if got.Name != want.name {
				continue
			}
			found = true
			if got.Type != "builtin" || got.AuthType != want.authType || got.Accounts == nil || len(got.Accounts) != 0 {
				t.Fatalf("builtin %s = %+v", want.name, got)
			}
		}
		if !found {
			t.Fatalf("builtin %s missing from %+v", want.name, resp.Data)
		}
	}
	if rec := doRequest(h, "GET", "/v1/admin/providers", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no auth providers = %d", rec.Code)
	}
}

func TestAdminCombos(t *testing.T) {
	s, _, _, _, combosPath := newAdminServer(t)
	h := s.Handler()

	rec := doRequest(h, "POST", "/v1/admin/combos", "admin", `{"name":"Fast","models":["m","n"]}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create status = %d body %s", rec.Code, rec.Body.String())
	}
	var created struct {
		Name   string   `json:"name"`
		ID     string   `json:"id"`
		Models []string `json:"models"`
	}
	decodeBody(t, rec, &created)
	if created.Name != "fast" || created.ID != "combo/fast" || len(created.Models) != 2 {
		t.Fatalf("created = %+v", created)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("create Cache-Control = %q", got)
	}

	// Overwrite returns 200; bad names, empty models and combo members 400.
	if rec := doRequest(h, "POST", "/v1/admin/combos", "admin", `{"name":"fast","models":["n"]}`); rec.Code != http.StatusOK {
		t.Fatalf("overwrite status = %d body %s", rec.Code, rec.Body.String())
	}
	for _, body := range []string{
		`{"name":"1bad","models":["m"]}`,
		`{"name":"ok","models":[]}`,
		`{"name":"ok","models":["combo/fast"]}`,
		`{"name":"ok","models":["m"]`, // bad JSON
	} {
		if rec := doRequest(h, "POST", "/v1/admin/combos", "admin", body); rec.Code != http.StatusBadRequest {
			t.Fatalf("body %s: status = %d body %s", body, rec.Code, rec.Body.String())
		}
	}

	rec = doRequest(h, "GET", "/v1/admin/combos", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list status = %d body %s", rec.Code, rec.Body.String())
	}
	var list struct {
		Data []struct {
			Name   string   `json:"name"`
			Models []string `json:"models"`
		} `json:"data"`
	}
	decodeBody(t, rec, &list)
	if len(list.Data) != 1 || list.Data[0].Name != "fast" || len(list.Data[0].Models) != 1 {
		t.Fatalf("list = %+v", list)
	}
	data, err := os.ReadFile(combosPath)
	if err != nil || !strings.Contains(string(data), `"fast"`) {
		t.Fatalf("combos file = %q, %v", data, err)
	}

	if rec := doRequest(h, "DELETE", "/v1/admin/combos/nope", "admin", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("missing delete status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "DELETE", "/v1/admin/combos/fast", "admin", ""); rec.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/admin/combos", "admin", ""); !strings.Contains(rec.Body.String(), `"data":[]`) {
		t.Fatalf("list after delete = %s", rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/admin/combos", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no auth combos = %d", rec.Code)
	}
}

func TestAdminUpdateCombo(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	h := s.Handler()

	if rec := doRequest(h, "POST", "/v1/admin/combos", "admin", `{"name":"fast","models":["m","n"]}`); rec.Code != http.StatusCreated {
		t.Fatalf("create status = %d body %s", rec.Code, rec.Body.String())
	}

	// models-only: replaces the member list (order is priority).
	rec := doRequest(h, "PATCH", "/v1/admin/combos/fast", "admin", `{"models":["n","m"]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("update models status = %d body %s", rec.Code, rec.Body.String())
	}
	var updated struct {
		Name   string   `json:"name"`
		ID     string   `json:"id"`
		Models []string `json:"models"`
	}
	decodeBody(t, rec, &updated)
	if updated.Name != "fast" || updated.ID != "combo/fast" || len(updated.Models) != 2 || updated.Models[0] != "n" {
		t.Fatalf("updated = %+v", updated)
	}

	// rename + models in one call; the old name disappears from the list.
	rec = doRequest(h, "PATCH", "/v1/admin/combos/fast", "admin", `{"name":"Coding","models":["m"]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("rename status = %d body %s", rec.Code, rec.Body.String())
	}
	decodeBody(t, rec, &updated)
	if updated.Name != "coding" || updated.ID != "combo/coding" || len(updated.Models) != 1 {
		t.Fatalf("renamed = %+v", updated)
	}
	rec = doRequest(h, "GET", "/v1/admin/combos", "admin", "")
	if body := rec.Body.String(); strings.Contains(body, `"fast"`) || !strings.Contains(body, `"coding"`) {
		t.Fatalf("list after rename = %s", body)
	}

	if rec := doRequest(h, "POST", "/v1/admin/combos", "admin", `{"name":"other","models":["m"]}`); rec.Code != http.StatusCreated {
		t.Fatalf("create other status = %d body %s", rec.Code, rec.Body.String())
	}
	for _, tc := range []struct {
		path, body string
		code       int
	}{
		{"/v1/admin/combos/coding", `{"name":"other"}`, http.StatusConflict},
		{"/v1/admin/combos/nope", `{"models":["m"]}`, http.StatusNotFound},
		{"/v1/admin/combos/coding", `{}`, http.StatusBadRequest},
		{"/v1/admin/combos/coding", `{"name":"1bad"}`, http.StatusBadRequest},
		{"/v1/admin/combos/coding", `{"models":[]}`, http.StatusBadRequest},
		{"/v1/admin/combos/coding", `{"models":["combo/other"]}`, http.StatusBadRequest},
		{"/v1/admin/combos/coding", `{"models":["m"]`, http.StatusBadRequest},
	} {
		if rec := doRequest(h, "PATCH", tc.path, "admin", tc.body); rec.Code != tc.code {
			t.Fatalf("PATCH %s %s: status = %d body %s (want %d)", tc.path, tc.body, rec.Code, rec.Body.String(), tc.code)
		}
	}
	if rec := doRequest(h, "PATCH", "/v1/admin/combos/coding", "", `{"models":["m"]}`); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no auth update = %d", rec.Code)
	}
}

func TestAdminCombosUnavailable(t *testing.T) {
	s := NewServer(&chatStub{result: &backend.ChatResult{Content: "ok"}},
		"admin", newTestUsageStore(t),
		WithHiddenModelsFile(filepath.Join(t.TempDir(), "hidden-models.txt")),
	)
	h := s.Handler()
	if rec := doRequest(h, "GET", "/v1/admin/combos", "admin", ""); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("combos without store status = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestAdminCombosConcurrentWrites(t *testing.T) {
	s, _, _, _, combosPath := newAdminServer(t)
	h := s.Handler()

	// N parallel creates with distinct names must all survive: without
	// serialization each handler reads the same file content and the last
	// save wins, silently dropping the others.
	const n = 16
	var wg sync.WaitGroup
	errs := make([]error, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			body := fmt.Sprintf(`{"name":"c%02d","models":["m"]}`, i)
			if rec := doRequest(h, "POST", "/v1/admin/combos", "admin", body); rec.Code != http.StatusCreated {
				errs[i] = fmt.Errorf("create c%02d status = %d body %s", i, rec.Code, rec.Body.String())
			}
		}(i)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if got := comboNames(t, h); len(got) != n {
		t.Fatalf("after %d parallel creates, combos = %v", n, got)
	}

	// A parallel create/delete mix must not lose updates either: create 8
	// new combos while deleting 8 of the ones just made. The final table
	// must be exactly the 8 new combos plus the 8 untouched ones.
	errs = make([]error, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if i%2 == 0 {
				body := fmt.Sprintf(`{"name":"d%02d","models":["n"]}`, i)
				if rec := doRequest(h, "POST", "/v1/admin/combos", "admin", body); rec.Code != http.StatusCreated {
					errs[i] = fmt.Errorf("create d%02d status = %d body %s", i, rec.Code, rec.Body.String())
				}
			} else {
				if rec := doRequest(h, "DELETE", fmt.Sprintf("/v1/admin/combos/c%02d", i-1), "admin", ""); rec.Code != http.StatusNoContent {
					errs[i] = fmt.Errorf("delete c%02d status = %d body %s", i-1, rec.Code, rec.Body.String())
				}
			}
		}(i)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	want := map[string]bool{}
	for i := 0; i < n; i++ {
		if i%2 == 0 {
			want[fmt.Sprintf("d%02d", i)] = true
		} else {
			want[fmt.Sprintf("c%02d", i)] = true
		}
	}
	if got := comboNames(t, h); !equalNames(got, want) {
		t.Fatalf("after create/delete mix, combos = %v, want %v", got, want)
	}
	data, err := os.ReadFile(combosPath)
	if err != nil {
		t.Fatalf("read combos file: %v", err)
	}
	for name := range want {
		if !strings.Contains(string(data), `"`+name+`"`) {
			t.Fatalf("combos file missing %q: %s", name, data)
		}
	}

	// Parallel PATCH updates of distinct combos must all land: without
	// serialization each handler reads the same file content and the last
	// save wins, dropping the others' member lists.
	names := comboNames(t, h)
	errs = make([]error, len(names))
	for i, name := range names {
		wg.Add(1)
		go func(i int, name string) {
			defer wg.Done()
			body := fmt.Sprintf(`{"models":["p%02d"]}`, i)
			if rec := doRequest(h, "PATCH", "/v1/admin/combos/"+name, "admin", body); rec.Code != http.StatusOK {
				errs[i] = fmt.Errorf("patch %s status = %d body %s", name, rec.Code, rec.Body.String())
			}
		}(i, name)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	gotModels := comboModels(t, h)
	for i, name := range names {
		if want := []string{fmt.Sprintf("p%02d", i)}; !slices.Equal(gotModels[name], want) {
			t.Fatalf("after parallel PATCH, combo %q models = %v, want %v", name, gotModels[name], want)
		}
	}
}

// comboNames lists combo names via GET /v1/admin/combos.
func comboNames(t *testing.T, h http.Handler) []string {
	t.Helper()
	rec := doRequest(h, "GET", "/v1/admin/combos", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list status = %d body %s", rec.Code, rec.Body.String())
	}
	var list struct {
		Data []struct {
			Name string `json:"name"`
		} `json:"data"`
	}
	decodeBody(t, rec, &list)
	names := make([]string, 0, len(list.Data))
	for _, c := range list.Data {
		names = append(names, c.Name)
	}
	return names
}

// comboModels lists combo member lists via GET /v1/admin/combos.
func comboModels(t *testing.T, h http.Handler) map[string][]string {
	t.Helper()
	rec := doRequest(h, "GET", "/v1/admin/combos", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list status = %d body %s", rec.Code, rec.Body.String())
	}
	var list struct {
		Data []struct {
			Name   string   `json:"name"`
			Models []string `json:"models"`
		} `json:"data"`
	}
	decodeBody(t, rec, &list)
	out := make(map[string][]string, len(list.Data))
	for _, c := range list.Data {
		out[c.Name] = c.Models
	}
	return out
}

func equalNames(got []string, want map[string]bool) bool {
	if len(got) != len(want) {
		return false
	}
	for _, name := range got {
		if !want[name] {
			return false
		}
	}
	return true
}

func TestAdminModelsConcurrentWrites(t *testing.T) {
	s, _, _, hiddenPath, _ := newAdminServer(t)
	h := s.Handler()

	// Parallel hides of distinct models must all land in the blocklist:
	// without serialization each handler reads the same list and the last
	// save wins, dropping the other's entry.
	var wg sync.WaitGroup
	for _, id := range []string{"runcrate/m", "runcrate/n"} {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			body := fmt.Sprintf(`{"action":"hide","id":%q}`, id)
			if rec := doRequest(h, "POST", "/v1/admin/models", "admin", body); rec.Code != http.StatusOK {
				t.Errorf("hide %s status = %d body %s", id, rec.Code, rec.Body.String())
			}
		}(id)
	}
	wg.Wait()
	data, err := os.ReadFile(hiddenPath)
	if err != nil {
		t.Fatalf("read hidden file: %v", err)
	}
	for _, id := range []string{"runcrate/m", "runcrate/n"} {
		if !strings.Contains(string(data), id) {
			t.Fatalf("hidden file missing %q: %q", id, data)
		}
	}
	if rec := doRequest(h, "GET", "/v1/admin/models", "admin", ""); !strings.Contains(rec.Body.String(), `"hidden":["runcrate/m","runcrate/n"]`) {
		t.Fatalf("hidden list = %s", rec.Body.String())
	}
}

func TestAdminModels(t *testing.T) {
	s, _, _, hiddenPath, _ := newAdminServer(t)
	h := s.Handler()

	rec := doRequest(h, "GET", "/v1/admin/models", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("models status = %d body %s", rec.Code, rec.Body.String())
	}
	var list struct {
		Object string `json:"object"`
		Data   []struct {
			ID      string `json:"id"`
			Hidden  bool   `json:"hidden"`
			OwnedBy string `json:"owned_by"`
		} `json:"data"`
		Hidden []string `json:"hidden"`
	}
	decodeBody(t, rec, &list)
	if list.Object != "admin_models" || len(list.Data) != 2 || len(list.Hidden) != 0 {
		t.Fatalf("list = %+v", list)
	}
	for _, m := range list.Data {
		if m.Hidden {
			t.Fatalf("model %q must start visible", m.ID)
		}
	}

	// Hide one model (catalog IDs carry the provider prefix): it disappears
	// from /v1/models and shows hidden=true.
	rec = doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"hide","id":"runcrate/m"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("hide status = %d body %s", rec.Code, rec.Body.String())
	}
	var acted struct {
		Object string `json:"object"`
		ID     string `json:"id"`
		Hidden bool   `json:"hidden"`
	}
	decodeBody(t, rec, &acted)
	if acted.Object != "admin_model" || acted.ID != "runcrate/m" || !acted.Hidden {
		t.Fatalf("hide = %+v", acted)
	}
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); strings.Contains(rec.Body.String(), `"id":"runcrate/m"`) {
		t.Fatalf("hidden model still listed: %s", rec.Body.String())
	}
	data, err := os.ReadFile(hiddenPath)
	if err != nil || strings.TrimSpace(string(data)) != "runcrate/m" {
		t.Fatalf("hidden file = %q, %v", data, err)
	}

	// Hide is idempotent; list action mirrors GET; unknown action 400.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"hide","id":"runcrate/m"}`); rec.Code != http.StatusOK {
		t.Fatalf("re-hide status = %d body %s", rec.Code, rec.Body.String())
	}
	rec = doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"list"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("list action status = %d body %s", rec.Code, rec.Body.String())
	}
	decodeBody(t, rec, &list)
	if len(list.Data) != 2 || len(list.Hidden) != 1 || list.Hidden[0] != "runcrate/m" {
		t.Fatalf("list action = %+v", list)
	}
	for _, m := range list.Data {
		if m.ID == "runcrate/m" && !m.Hidden {
			t.Fatalf("model runcrate/m must be hidden in list")
		}
		if m.ID == "runcrate/m" && m.OwnedBy != "runcrate" {
			t.Fatalf("hidden model runcrate/m owned_by = %q, want runcrate", m.OwnedBy)
		}
	}
	for _, body := range []string{
		`{"action":"explode","id":"runcrate/m"}`,
		`{"action":"hide"}`,
		`{"action":"hide","id":"runcrate/m"`,
	} {
		if rec := doRequest(h, "POST", "/v1/admin/models", "admin", body); rec.Code != http.StatusBadRequest {
			t.Fatalf("body %s: status = %d body %s", body, rec.Code, rec.Body.String())
		}
	}

	// Unhide restores the model; unhiding a visible model is 404.
	rec = doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"unhide","id":"runcrate/m"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("unhide status = %d body %s", rec.Code, rec.Body.String())
	}
	decodeBody(t, rec, &acted)
	if acted.Hidden {
		t.Fatalf("unhide = %+v", acted)
	}
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); !strings.Contains(rec.Body.String(), `"id":"runcrate/m"`) {
		t.Fatalf("unhidden model missing: %s", rec.Body.String())
	}
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"unhide","id":"runcrate/m"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("re-unhide status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/admin/models", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no auth models = %d", rec.Code)
	}
}

func TestAdminModelsPrefix(t *testing.T) {
	s, _, _, hiddenPath, _ := newAdminServer(t)
	h := s.Handler()

	// A "prefix/" entry hides every model under it without adding an exact
	// entry per model; unhide of a covered model leaves it hidden.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"hide","id":"nvidia/"}`); rec.Code != http.StatusOK {
		t.Fatalf("hide prefix status = %d body %s", rec.Code, rec.Body.String())
	}
	rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"hide","id":"nvidia/x"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("hide covered status = %d body %s", rec.Code, rec.Body.String())
	}
	var acted struct {
		Hidden bool `json:"hidden"`
	}
	decodeBody(t, rec, &acted)
	if !acted.Hidden {
		t.Fatalf("covered model must report hidden")
	}
	data, err := os.ReadFile(hiddenPath)
	if err != nil || strings.Contains(string(data), "nvidia/x") {
		t.Fatalf("covered model must not add an exact entry: %q, %v", data, err)
	}
	rec = doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"unhide","id":"nvidia/x"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("unhide covered status = %d body %s", rec.Code, rec.Body.String())
	}
	decodeBody(t, rec, &acted)
	if !acted.Hidden {
		t.Fatalf("covered model must stay hidden until the prefix is removed")
	}
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"unhide","id":"nvidia/"}`); rec.Code != http.StatusOK {
		t.Fatalf("unhide prefix status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/admin/models", "admin", ""); !strings.Contains(rec.Body.String(), `"hidden":[]`) {
		t.Fatalf("hidden list after prefix removal = %s", rec.Body.String())
	}
}

func TestAdminAddCustomModel(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	h := s.Handler()

	// Register a model the runcrate catalog does not list.
	rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"add","id":"runcrate/custom-1"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("add custom status = %d body %s", rec.Code, rec.Body.String())
	}
	var acted struct {
		Object string `json:"object"`
		ID     string `json:"id"`
		Hidden bool   `json:"hidden"`
		Custom bool   `json:"custom"`
	}
	decodeBody(t, rec, &acted)
	if acted.ID != "runcrate/custom-1" || !acted.Custom || acted.Hidden {
		t.Fatalf("add custom response = %+v", acted)
	}

	// It appears in the public catalog and in the admin list as custom.
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"runcrate/custom-1"`) {
		t.Fatalf("custom model missing from /v1/models: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/admin/models", "admin", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"id":"runcrate/custom-1"`) || !strings.Contains(rec.Body.String(), `"custom":true`) {
		t.Fatalf("custom model missing from admin list: %d %s", rec.Code, rec.Body.String())
	}

	// Re-adding is idempotent; discovered and unknown-provider IDs refuse.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"add","id":"runcrate/custom-1"}`); rec.Code != http.StatusOK {
		t.Fatalf("re-add custom status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"add","id":"runcrate/m"}`); rec.Code != http.StatusConflict {
		t.Fatalf("add discovered model status = %d body %s, want 409", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"add","id":"nope/x"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("add unknown provider status = %d body %s, want 400", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"add","id":"no-slash"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("add invalid id status = %d body %s, want 400", rec.Code, rec.Body.String())
	}

	// Hiding a custom model removes it from the public catalog again, while
	// the admin list keeps it flagged custom + hidden.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"hide","id":"runcrate/custom-1"}`); rec.Code != http.StatusOK {
		t.Fatalf("hide custom status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); strings.Contains(rec.Body.String(), `"runcrate/custom-1"`) {
		t.Fatalf("hidden custom model still in /v1/models: %s", rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/v1/admin/models", "admin", ""); !strings.Contains(rec.Body.String(), `"id":"runcrate/custom-1"`) || !strings.Contains(rec.Body.String(), `"custom":true`) {
		t.Fatalf("hidden custom model missing from admin list: %s", rec.Body.String())
	}
}

func TestAdminRemoveCustomModel(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	h := s.Handler()

	// Removing a model that was never registered is a 404.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"remove","id":"runcrate/custom-1"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("remove missing status = %d body %s, want 404", rec.Code, rec.Body.String())
	}
	// Invalid IDs refuse.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"remove","id":"no-slash"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("remove invalid id status = %d body %s, want 400", rec.Code, rec.Body.String())
	}

	// Add, then remove: it disappears from the public catalog, and a
	// second remove is a 404 again.
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"add","id":"runcrate/custom-1"}`); rec.Code != http.StatusOK {
		t.Fatalf("add custom status = %d body %s", rec.Code, rec.Body.String())
	}
	rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"remove","id":"runcrate/custom-1"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("remove custom status = %d body %s", rec.Code, rec.Body.String())
	}
	var acted struct {
		Object  string `json:"object"`
		ID      string `json:"id"`
		Removed bool   `json:"removed"`
	}
	decodeBody(t, rec, &acted)
	if acted.ID != "runcrate/custom-1" || !acted.Removed {
		t.Fatalf("remove custom response = %+v", acted)
	}
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); strings.Contains(rec.Body.String(), `"runcrate/custom-1"`) {
		t.Fatalf("removed custom model still in /v1/models: %s", rec.Body.String())
	}
	if rec := doRequest(h, "POST", "/v1/admin/models", "admin", `{"action":"remove","id":"runcrate/custom-1"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("re-remove custom status = %d body %s, want 404", rec.Code, rec.Body.String())
	}
}

func TestWebUI(t *testing.T) {
	// Build a server with a temp dir as the webui root so /admin/ is mounted
	// from on-disk files instead of an embedded binary.
	dir := t.TempDir()
	writeTestFile(t, dir, "index.html", `<!DOCTYPE html><html><head><title>Seavx - Dashboard</title></head><body><div id="root"></div></body></html>`)

	keys := newTestKeyStore(t)
	usage := newTestUsageStore(t)
	provider := &listedDefaultBackend{
		chatStub: chatStub{result: &backend.ChatResult{Content: "ok", FinishReason: "stop"}},
		models:   []backend.Model{{ID: "m", Name: "m"}, {ID: "n", Name: "n"}},
		def:      "m",
	}
	router := &multi.MultiBackend{
		Custom:       map[string]backend.BackendAPI{"runcrate": provider},
		Combos:       multi.NewCombos(filepath.Join(dir, "combos.jsonc")),
		CustomModels: multi.NewCustomModels(filepath.Join(dir, "custom-models.txt")),
		Disabled:     multi.NewFileDisabledProviders(filepath.Join(dir, "disabled-providers.txt")),
	}
	s := NewServer(router, "admin", usage,
		WithKeys(keys),
		WithWebUI(dir),
		WithListenAddr("127.0.0.1:20128"),
	)
	h := s.Handler()

	// The bare root redirects to the canonical /admin/ mount (the SPA
	// router uses basepath /admin); the panel itself is served there.
	if rec := doRequest(h, "GET", "/", "", ""); rec.Code != http.StatusFound || rec.Header().Get("Location") != "/admin/" {
		t.Fatalf("GET / status = %d location = %q", rec.Code, rec.Header().Get("Location"))
	}
	for _, path := range []string{"/admin/", "/admin/dashboard"} {
		rec := doRequest(h, "GET", path, "", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s status = %d body %s", path, rec.Code, rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
			t.Fatalf("GET %s Content-Type = %q", path, ct)
		}
		if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
			t.Fatalf("GET %s Cache-Control = %q", path, cc)
		}
		if !strings.Contains(rec.Body.String(), "Seavx - Dashboard") || !strings.Contains(rec.Body.String(), `id="root"`) {
			t.Fatalf("GET %s body missing admin SPA markers: %s", path, rec.Body.String())
		}
	}
	if rec := doRequest(h, "GET", "/admin", "", ""); rec.Code != http.StatusFound || rec.Header().Get("Location") != "/admin/" {
		t.Fatalf("GET /admin status = %d location = %q", rec.Code, rec.Header().Get("Location"))
	}
	// Existing routes keep working next to the SPA.
	if rec := doRequest(h, "GET", "/v1/models", "admin", ""); rec.Code != http.StatusOK {
		t.Fatalf("models status = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "GET", "/healthz", "", ""); rec.Code != http.StatusOK {
		t.Fatalf("healthz status = %d", rec.Code)
	}
}

// writeTestFile is a local helper for TestWebUI (writes into dir, creating
// parent dirs as needed).
func writeTestFile(t *testing.T, dir, name, content string) {
	t.Helper()
	target := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}
