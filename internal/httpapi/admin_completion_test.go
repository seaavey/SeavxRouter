package httpapi

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"seavxrouter/internal/auth"
)

func TestAdminPricingSetLiveOnlyThenPersisted(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	h := s.Handler()

	rec := doRequest(h, "POST", "/v1/admin/pricing", "admin", `{"key":"m","input":2,"output":6,"cached":0.5}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("set pricing = %d body %s", rec.Code, rec.Body.String())
	}
	var set struct {
		Key       string  `json:"key"`
		Input     float64 `json:"input"`
		Persisted bool    `json:"persisted"`
	}
	decodeBody(t, rec, &set)
	if set.Key != "m" || set.Input != 2 || set.Persisted {
		t.Fatalf("live-only override = %+v, want persisted=false", set)
	}

	rec = doRequest(h, "GET", "/v1/admin/pricing", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list pricing = %d body %s", rec.Code, rec.Body.String())
	}
	var list struct {
		Data []struct {
			Key    string  `json:"key"`
			Input  float64 `json:"input"`
			Output float64 `json:"output"`
		} `json:"data"`
	}
	decodeBody(t, rec, &list)
	found := false
	for _, e := range list.Data {
		if e.Key == "m" && e.Input == 2 && e.Output == 6 {
			found = true
		}
	}
	if !found {
		t.Fatalf("pricing list missing override: %+v", list.Data)
	}

	if rec := doRequest(h, "POST", "/v1/admin/pricing", "admin", `{"key":"m","input":-1}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("negative price = %d, want 400", rec.Code)
	}

	// With a pricing file configured the override persists there.
	pricingPath := filepath.Join(t.TempDir(), "pricing.json")
	s.pricingFile = pricingPath
	rec = doRequest(h, "POST", "/v1/admin/pricing", "admin", `{"key":"n","input":3,"output":9,"cached":1}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("set pricing persisted = %d body %s", rec.Code, rec.Body.String())
	}
	decodeBody(t, rec, &set)
	if !set.Persisted {
		t.Fatalf("persisted override = %+v, want persisted=true", set)
	}
	data, err := os.ReadFile(pricingPath)
	if err != nil {
		t.Fatalf("read pricing file: %v", err)
	}
	var file map[string]Price
	if err := json.Unmarshal(data, &file); err != nil {
		t.Fatalf("pricing file JSON: %v", err)
	}
	if file["n"].Input != 3 || file["n"].Output != 9 {
		t.Fatalf("pricing file = %+v, want n=3/9", file["n"])
	}
}

func TestAdminCompressionUpdate(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	h := s.Handler()

	rec := doRequest(h, "POST", "/v1/admin/compression", "admin", `{"enabled":false,"min_bytes":500}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("update compression = %d body %s", rec.Code, rec.Body.String())
	}
	var snap struct {
		Enabled  bool `json:"enabled"`
		MinBytes int  `json:"min_bytes"`
	}
	decodeBody(t, rec, &snap)
	if snap.Enabled || snap.MinBytes != 500 {
		t.Fatalf("snapshot = %+v, want enabled=false min_bytes=500", snap)
	}

	if rec := doRequest(h, "POST", "/v1/admin/compression", "admin", `{"min_savings":2}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid min_savings = %d, want 400", rec.Code)
	}
	if rec := doRequest(h, "POST", "/v1/admin/compression", "tenant", `{"enabled":true}`); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no-auth compression update = %d, want 401", rec.Code)
	}
}

func TestAdminAuditRecordedOnKeyCreate(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	h := s.Handler()

	if rec := doRequest(h, "POST", "/v1/keys", "admin", `{"name":"acme"}`); rec.Code != http.StatusCreated {
		t.Fatalf("create key = %d body %s", rec.Code, rec.Body.String())
	}
	rec := doRequest(h, "GET", "/v1/admin/audit", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("audit list = %d body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Data []AuditEntry `json:"data"`
	}
	decodeBody(t, rec, &resp)
	found := false
	for _, e := range resp.Data {
		if e.Action == "key.create" && e.Target == "acme" && e.Actor == "master" {
			found = true
		}
	}
	if !found {
		t.Fatalf("audit entries = %+v, want key.create/acme", resp.Data)
	}
}

func TestAdminDeleteProviderRemovesBuiltinAndCustom(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	h := s.Handler()
	authPath := filepath.Join(t.TempDir(), "auth.jsonc")
	content := `[{"provider":"antigravity","access_token":"a","refresh_token":"r"},{"provider":"myco","access_token":"secret","base_url":"https://example.com/v1"}]`
	if err := os.WriteFile(authPath, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	s.authStore = &auth.AuthStore{Path: authPath}

	// Built-in providers are deletable from the panel too: the operator
	// restores them with `seavxrouter login`.
	rec := doRequest(h, "DELETE", "/v1/admin/providers/antigravity", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete builtin = %d body %s, want 200", rec.Code, rec.Body.String())
	}
	data, err := os.ReadFile(authPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "antigravity") {
		t.Fatalf("auth file still has the deleted builtin: %s", data)
	}

	rec = doRequest(h, "DELETE", "/v1/admin/providers/myco", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete custom = %d body %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"restart_required":false`) {
		t.Fatalf("delete custom body = %s, want restart_required false", rec.Body.String())
	}
	if _, err := os.Stat(authPath); !os.IsNotExist(err) {
		t.Fatalf("auth file must be gone after the last account: %v", err)
	}

	if rec := doRequest(h, "DELETE", "/v1/admin/providers/myco", "admin", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("delete missing custom = %d, want 404", rec.Code)
	}
}

func TestAdminStatusConfigAndStorage(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	s.defaultModel = "codex/gpt-5"
	s.pricingFile = "/tmp/pricing.json"
	h := s.Handler()

	rec := doRequest(h, "GET", "/v1/admin/status", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body %s", rec.Code, rec.Body.String())
	}
	var status struct {
		Config struct {
			DefaultModel string `json:"default_model"`
			PricingFile  string `json:"pricing_file"`
			ListenAddr   string `json:"listen_addr"`
		} `json:"config"`
		Storage struct {
			LogRetention int `json:"log_retention"`
		} `json:"storage"`
	}
	decodeBody(t, rec, &status)
	if status.Config.DefaultModel != "codex/gpt-5" || status.Config.PricingFile != "/tmp/pricing.json" || status.Config.ListenAddr != "127.0.0.1:20128" {
		t.Fatalf("config = %+v", status.Config)
	}
	if status.Storage.LogRetention != logRetention {
		t.Fatalf("storage = %+v, want log_retention=%d", status.Storage, logRetention)
	}
}

func TestAdminStatusReportsUnifiedStorage(t *testing.T) {
	s, _, _, _, _ := newAdminServer(t)
	s.unifiedDB = true
	s.dbPath = filepath.Join(t.TempDir(), "seavx.db")
	if err := os.WriteFile(s.dbPath, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	h := s.Handler()
	rec := doRequest(h, "GET", "/v1/admin/status", "admin", "")
	var status struct {
		Storage struct {
			SeavxDBPath       string `json:"seavx_db_path"`
			SeavxDBBytes      int64  `json:"seavx_db_bytes"`
			MetadataRetention int    `json:"metadata_retention_days"`
			LogRetention      int    `json:"log_retention"`
		} `json:"storage"`
	}
	decodeBody(t, rec, &status)
	if status.Storage.SeavxDBPath != s.dbPath || status.Storage.SeavxDBBytes != 1 || status.Storage.MetadataRetention != 30 {
		t.Fatalf("storage = %+v", status.Storage)
	}
	if status.Storage.LogRetention != 0 {
		t.Fatalf("log_retention = %d in unified mode", status.Storage.LogRetention)
	}
}

func TestLogHistoryFiltersByUser(t *testing.T) {
	s, _, usage, _, _ := newAdminServer(t)
	h := s.Handler()
	for _, e := range []RequestLog{
		{ID: "a1", Provider: "p", Model: "m", User: "key:acme", Status: 200},
		{ID: "b1", Provider: "p", Model: "m", User: "key:globex", Status: 200},
	} {
		if err := usage.RecordLog(e); err != nil {
			t.Fatal(err)
		}
	}
	if err := usage.Flush(); err != nil {
		t.Fatal(err)
	}

	rec := doRequest(h, "GET", "/v1/logging/history?user=key:acme", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("history = %d body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Total int `json:"total"`
		Data  []struct {
			ID   string `json:"id"`
			User string `json:"user"`
		} `json:"data"`
	}
	decodeBody(t, rec, &resp)
	if resp.Total != 1 || len(resp.Data) != 1 || resp.Data[0].ID != "a1" {
		t.Fatalf("filtered history = %+v, want only a1", resp)
	}
}
