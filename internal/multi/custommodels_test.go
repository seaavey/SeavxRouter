package multi

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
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

func TestCustomModelsRemove(t *testing.T) {
	path := filepath.Join(t.TempDir(), "custom-models.txt")
	c := NewCustomModels(path)
	for _, id := range []string{"runcrate/custom-1", "runcrate/custom-2", "runcrate/custom-3"} {
		if added, err := c.Add(id); err != nil || !added {
			t.Fatalf("Add(%q) = %v, %v", id, added, err)
		}
	}

	removed, err := c.Remove("runcrate/custom-2")
	if err != nil || !removed {
		t.Fatalf("Remove = %v, %v; want true, nil", removed, err)
	}
	// Removing the same ID again reports not-registered instead of failing.
	removed, err = c.Remove("runcrate/custom-2")
	if err != nil || removed {
		t.Fatalf("duplicate Remove = %v, %v; want false, nil", removed, err)
	}
	if ids := c.IDs(); !slices.Equal(ids, []string{"runcrate/custom-1", "runcrate/custom-3"}) {
		t.Fatalf("IDs = %v", ids)
	}
	// The removal survived a reload from disk.
	reloaded := NewCustomModels(path)
	if ids := reloaded.IDs(); !slices.Equal(ids, []string{"runcrate/custom-1", "runcrate/custom-3"}) {
		t.Fatalf("reloaded IDs = %v", ids)
	}
}

func TestCustomModelsDiscardsPartialReadOnScanError(t *testing.T) {
	path := filepath.Join(t.TempDir(), "custom-models.txt")
	// The over-long second line exceeds bufio.Scanner's token limit, so
	// the read fails midway; the valid first line must be discarded too.
	body := "runcrate/custom-1\nruncrate/" + strings.Repeat("x", 70_000) + "\n"
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	c := NewCustomModels(path)
	if ids := c.IDs(); len(ids) != 0 {
		t.Fatalf("IDs = %v, want [] after a failed read", ids)
	}
}

func TestCustomModelsRemoveConcurrent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "custom-models.txt")
	c := NewCustomModels(path)
	const n = 16
	for i := 0; i < n; i++ {
		if _, err := c.Add(fmt.Sprintf("runcrate/custom-%02d", i)); err != nil {
			t.Fatal(err)
		}
	}

	var wg sync.WaitGroup
	errs := make([]error, n)
	removed := make([]bool, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			removed[i], errs[i] = c.Remove(fmt.Sprintf("runcrate/custom-%02d", i))
		}(i)
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("Remove %d: %v", i, err)
		}
		if !removed[i] {
			t.Fatalf("Remove %d reported not-registered", i)
		}
	}
	if ids := c.IDs(); len(ids) != 0 {
		t.Fatalf("after %d parallel Removes, IDs = %v, want []", n, ids)
	}
	reloaded := NewCustomModels(path)
	if ids := reloaded.IDs(); len(ids) != 0 {
		t.Fatalf("reloaded IDs = %v, want []", ids)
	}
}

func TestCustomModelsAddConcurrent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "custom-models.txt")
	c := NewCustomModels(path)

	// N parallel Adds of distinct IDs must all survive: without
	// serialization each Add snapshots the same file content and the last
	// save wins, silently dropping the others.
	const n = 16
	var wg sync.WaitGroup
	errs := make([]error, n)
	added := make([]bool, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			var err error
			added[i], err = c.Add(fmt.Sprintf("runcrate/custom-%02d", i))
			if err != nil {
				errs[i] = err
			}
		}(i)
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("Add %d: %v", i, err)
		}
		if !added[i] {
			t.Fatalf("Add %d reported already-registered", i)
		}
	}
	want := make([]string, 0, n)
	for i := 0; i < n; i++ {
		want = append(want, fmt.Sprintf("runcrate/custom-%02d", i))
	}
	if ids := c.IDs(); !slices.Equal(ids, want) {
		t.Fatalf("after %d parallel Adds, IDs = %v, want %v", n, ids, want)
	}
	reloaded := NewCustomModels(path)
	if ids := reloaded.IDs(); !slices.Equal(ids, want) {
		t.Fatalf("reloaded IDs = %v, want %v", ids, want)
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
