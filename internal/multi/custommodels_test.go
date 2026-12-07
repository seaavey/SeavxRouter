package multi

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"seavxrouter/internal/backend"
)

func TestValidateCustomModelID(t *testing.T) {
	valid := map[string]string{
		"runcrate/gpt-custom":            "runcrate/gpt-custom",
		"nvidia/deepseek-ai/deepseek-v3": "nvidia/deepseek-ai/deepseek-v3",
		"  qoder/my-model  ":             "qoder/my-model",
	}
	for raw, want := range valid {
		got, err := ValidateCustomModelID(raw)
		if err != nil || got != want {
			t.Fatalf("ValidateCustomModelID(%q) = %q, %v; want %q", raw, got, err, want)
		}
	}
	for _, raw := range []string{"", "no-slash", "/bare", "provider/", "combo/fast", "a b/c", "provider//x"} {
		if _, err := ValidateCustomModelID(raw); err == nil {
			t.Fatalf("ValidateCustomModelID(%q) unexpectedly valid", raw)
		}
	}
}

func TestCustomModelsAddPersistsAndReloads(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "custom-models.txt")
	c := NewCustomModels(path)
	if c.Has("runcrate/custom-1") {
		t.Fatal("missing registry must not report models")
	}
	added, err := c.Add("runcrate/custom-1")
	if err != nil || !added {
		t.Fatalf("Add = %v, %v; want true, nil", added, err)
	}
	added, err = c.Add("runcrate/custom-1")
	if err != nil || added {
		t.Fatalf("duplicate Add = %v, %v; want false, nil", added, err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("registry file not written: %v", err)
	}

	reloaded := NewCustomModels(path)
	if !reloaded.Has("runcrate/custom-1") {
		t.Fatal("reloaded registry lost the custom model")
	}
	if ids := reloaded.IDs(); !slices.Equal(ids, []string{"runcrate/custom-1"}) {
		t.Fatalf("IDs = %v", ids)
	}
}

func TestCustomModelRoutingBypassesCatalog(t *testing.T) {
	ctx := context.Background()
	fake := &fakeBackend{models: map[string]bool{"m": true}}
	m := &MultiBackend{
		Custom:       map[string]backend.BackendAPI{"runcrate": fake},
		CustomModels: NewCustomModels(filepath.Join(t.TempDir(), "custom-models.txt")),
	}
	if _, err := m.AddCustomModel("runcrate/custom-1"); err != nil {
		t.Fatal(err)
	}

	models, err := m.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, mo := range models {
		ids = append(ids, mo.ID)
	}
	if !slices.Contains(ids, "runcrate/m") || !slices.Contains(ids, "runcrate/custom-1") {
		t.Fatalf("Models = %v, want discovered and custom entries", ids)
	}
	if !m.HasModel(ctx, "runcrate/custom-1") {
		t.Fatal("HasModel must accept a registered custom model")
	}
	if _, err := m.Complete(ctx, "runcrate/custom-1", "hi"); err != nil {
		t.Fatalf("Complete custom model: %v", err)
	}
	if fake.lastModel != "custom-1" {
		t.Fatalf("backend received model %q, want bare custom-1", fake.lastModel)
	}
}
