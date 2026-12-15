package httpapi

import (
	"database/sql"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"seavxrouter/internal/auth"
)

func TestAdminSetProviderDisabled(t *testing.T) {
	s, keys, usage, _, _ := newAdminServer(t)
	h := s.Handler()
	_, tenantKey, err := keys.Create("acme", 0, 0)
	if err != nil {
		t.Fatalf("Create tenant key: %v", err)
	}

	// Disable the only configured provider (custom runcrate).
	rec := doRequest(h, "PATCH", "/v1/admin/providers/runcrate", "admin", `{"disabled":true}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("disable status = %d body %s", rec.Code, rec.Body.String())
	}
	var disabledResp struct {
		Object   string `json:"object"`
		Name     string `json:"name"`
		Disabled bool   `json:"disabled"`
	}
	decodeBody(t, rec, &disabledResp)
	if disabledResp.Object != "admin_provider" || disabledResp.Name != "runcrate" || !disabledResp.Disabled {
		t.Fatalf("disable response = %+v", disabledResp)
	}

	// The provider's models leave the public catalog immediately.
	rec = doRequest(h, "GET", "/v1/models", "admin", "")
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "runcrate") {
		t.Fatalf("models after disable = %d body %s", rec.Code, rec.Body.String())
	}
	rec = doRequest(h, "GET", "/v1/models/runcrate/m", "admin", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("model lookup after disable = %d body %s", rec.Code, rec.Body.String())
	}
	rec = doRequest(h, "POST", "/v1/chat/completions", "admin",
		`{"model":"runcrate/m","messages":[{"role":"user","content":"hi"}]}`)
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "model_not_found") {
		t.Fatalf("chat after disable = %d body %s, want 404 model_not_found", rec.Code, rec.Body.String())
	}

	// The admin listing keeps the provider, flagged disabled, with its
	// accounts and default model intact but no catalog fetched.
	rec = doRequest(h, "GET", "/v1/admin/providers", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("admin providers = %d body %s", rec.Code, rec.Body.String())
	}
	var providersResp struct {
		Data []struct {
			Name         string `json:"name"`
			Models       int    `json:"models"`
			ModelsError  string `json:"models_error"`
			DefaultModel string `json:"default_model"`
			Accounts     []any  `json:"accounts"`
			Disabled     bool   `json:"disabled"`
		} `json:"data"`
	}
	decodeBody(t, rec, &providersResp)
	// Built-in providers are always listed too; find the custom one.
	var p struct {
		Name         string `json:"name"`
		Models       int    `json:"models"`
		ModelsError  string `json:"models_error"`
		DefaultModel string `json:"default_model"`
		Accounts     []any  `json:"accounts"`
		Disabled     bool   `json:"disabled"`
	}
	for _, entry := range providersResp.Data {
		if entry.Name == "runcrate" {
			p = entry
		}
	}
	if p.Name == "" {
		t.Fatalf("providers = %+v", providersResp.Data)
	}
	if !p.Disabled || p.Models != 0 || p.ModelsError != "" || p.DefaultModel != "m" || p.Accounts == nil {
		t.Fatalf("disabled provider entry = %+v", p)
	}

	// The toggle is idempotent, and tenant keys cannot flip it.
	if rec := doRequest(h, "PATCH", "/v1/admin/providers/runcrate", "admin", `{"disabled":true}`); rec.Code != http.StatusOK {
		t.Fatalf("repeat disable = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "PATCH", "/v1/admin/providers/runcrate", tenantKey, `{"disabled":false}`); rec.Code != http.StatusForbidden {
		t.Fatalf("tenant toggle = %d body %s, want 403", rec.Code, rec.Body.String())
	}

	// Audit records the disable with the master actor.
	entries, err := usage.QueryAudit(10)
	if err != nil {
		t.Fatalf("QueryAudit: %v", err)
	}
	foundAudit := false
	for _, e := range entries {
		if e.Action == "provider.disable" && e.Actor == "master" && e.Target == "runcrate" {
			foundAudit = true
		}
	}
	if !foundAudit {
		t.Fatalf("audit entries = %+v, want a provider.disable row", entries)
	}

	// Validation: unknown provider, missing field, non-boolean field.
	if rec := doRequest(h, "PATCH", "/v1/admin/providers/nope", "admin", `{"disabled":true}`); rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "provider_not_found") {
		t.Fatalf("unknown provider toggle = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "PATCH", "/v1/admin/providers/runcrate", "admin", `{}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("missing disabled field = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "PATCH", "/v1/admin/providers/runcrate", "admin", `{"disabled":"yes"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("non-boolean disabled = %d body %s", rec.Code, rec.Body.String())
	}

	// Re-enabling restores the catalog without a restart.
	rec = doRequest(h, "PATCH", "/v1/admin/providers/runcrate", "admin", `{"disabled":false}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("enable status = %d body %s", rec.Code, rec.Body.String())
	}
	decodeBody(t, rec, &disabledResp)
	if disabledResp.Disabled {
		t.Fatalf("enable response = %+v, want disabled false", disabledResp)
	}
	rec = doRequest(h, "GET", "/v1/models", "admin", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "runcrate/m") {
		t.Fatalf("models after enable = %d body %s", rec.Code, rec.Body.String())
	}
}

func TestAdminDeleteProviderForgetsDisabledState(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	authPath := filepath.Join(t.TempDir(), "auth.jsonc")
	s.authStore = &auth.AuthStore{Path: authPath}
	if err := s.authStore.Save([]*auth.Auth{{Provider: "runcrate", AccessToken: "sk-test"}}); err != nil {
		t.Fatalf("Save auth: %v", err)
	}
	h := s.Handler()

	if rec := doRequest(h, "PATCH", "/v1/admin/providers/runcrate", "admin", `{"disabled":true}`); rec.Code != http.StatusOK {
		t.Fatalf("disable = %d body %s", rec.Code, rec.Body.String())
	}
	if rec := doRequest(h, "DELETE", "/v1/admin/providers/runcrate", "admin", ""); rec.Code != http.StatusOK {
		t.Fatalf("delete = %d body %s", rec.Code, rec.Body.String())
	}
	// The backend stays loaded until restart, but its toggle state is gone.
	rec := doRequest(h, "GET", "/v1/admin/providers", "admin", "")
	var resp struct {
		Data []struct {
			Name     string `json:"name"`
			Disabled bool   `json:"disabled"`
		} `json:"data"`
	}
	decodeBody(t, rec, &resp)
	for _, entry := range resp.Data {
		if entry.Name == "runcrate" && entry.Disabled {
			t.Fatalf("providers after delete = %+v, want runcrate enabled again", resp.Data)
		}
	}
}

func TestDBDisabledProvidersLifecycle(t *testing.T) {
	db, err := OpenSeavxDB(filepath.Join(t.TempDir(), "seavx.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	store := NewProviderStore(db)

	if store.Disabled("codex") {
		t.Fatal("provider with no row must read as enabled")
	}
	if err := store.SetDisabled("codex", "builtin", true); err != nil {
		t.Fatal(err)
	}
	if !store.Disabled("codex") {
		t.Fatal("snapshot not updated after disable")
	}

	readRow := func(name string) (typ string, disabled int, disabledAt, updatedAt sql.NullString) {
		t.Helper()
		err := db.Read().QueryRow(
			`SELECT type, disabled, disabled_at, updated_at FROM providers WHERE name = ?`, name,
		).Scan(&typ, &disabled, &disabledAt, &updatedAt)
		if err != nil {
			t.Fatalf("read provider row %s: %v", name, err)
		}
		return typ, disabled, disabledAt, updatedAt
	}

	typ, disabled, disabledAt, _ := readRow("codex")
	if typ != "builtin" || disabled != 1 || !disabledAt.Valid || disabledAt.String == "" {
		t.Fatalf("row after disable = type %q disabled %d disabled_at %v", typ, disabled, disabledAt)
	}

	// The snapshot serves from memory: a direct DB flip does not leak in.
	if _, err := db.Write().Exec(`UPDATE providers SET disabled = 0 WHERE name = 'codex'`); err != nil {
		t.Fatal(err)
	}
	if !store.Disabled("codex") {
		t.Fatal("Disabled() must serve the cached snapshot, not query per call")
	}
	if _, err := db.Write().Exec(`UPDATE providers SET disabled = 1 WHERE name = 'codex'`); err != nil {
		t.Fatal(err)
	}

	// A repeated disable keeps the first disabled_at but refreshes updated_at.
	if _, err := db.Write().Exec(`UPDATE providers SET disabled_at = '2020-01-01T00:00:00Z', updated_at = '2020-01-01T00:00:00Z' WHERE name = 'codex'`); err != nil {
		t.Fatal(err)
	}
	if err := store.SetDisabled("codex", "builtin", true); err != nil {
		t.Fatal(err)
	}
	_, _, disabledAt, updatedAt := readRow("codex")
	if !disabledAt.Valid || disabledAt.String != "2020-01-01T00:00:00Z" {
		t.Fatalf("disabled_at = %v, want the first disable time preserved", disabledAt)
	}
	if !updatedAt.Valid || updatedAt.String == "2020-01-01T00:00:00Z" || updatedAt.String == "" {
		t.Fatalf("updated_at = %v, want refreshed on a repeated disable", updatedAt)
	}

	// Enabling flips the row but keeps it; disabled_at clears.
	if err := store.SetDisabled("codex", "builtin", false); err != nil {
		t.Fatal(err)
	}
	if store.Disabled("codex") {
		t.Fatal("snapshot still disabled after enable")
	}
	_, disabled, disabledAt, _ = readRow("codex")
	if disabled != 0 || disabledAt.Valid {
		t.Fatalf("row after enable = disabled %d disabled_at %v, want 0/NULL", disabled, disabledAt)
	}

	// The cf alias folds to the canonical cloudflare row.
	if err := store.SetDisabled("cf", "builtin", true); err != nil {
		t.Fatal(err)
	}
	if !store.Disabled("cloudflare") {
		t.Fatal("disabling cf must disable cloudflare")
	}
	var cloudflareRows int
	if err := db.Read().QueryRow(`SELECT COUNT(*) FROM providers WHERE name = 'cloudflare'`).Scan(&cloudflareRows); err != nil {
		t.Fatal(err)
	}
	if cloudflareRows != 1 {
		t.Fatalf("cloudflare rows = %d, want the canonical row only", cloudflareRows)
	}

	// Delete removes the row (custom provider deletion path).
	if err := store.Delete("cloudflare"); err != nil {
		t.Fatal(err)
	}
	if store.Disabled("cloudflare") {
		t.Fatal("deleted provider still disabled in snapshot")
	}
	var count int
	err = db.Read().QueryRow(`SELECT COUNT(*) FROM providers WHERE name = 'cloudflare'`).Scan(&count)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("cloudflare rows after delete = %d, want 0", count)
	}

	// A fresh store over the same DB sees the persisted state.
	reloaded := NewProviderStore(db)
	if reloaded.Disabled("cloudflare") {
		t.Fatal("reloaded store revived a deleted row")
	}
}
