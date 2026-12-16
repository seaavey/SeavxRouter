package httpapi

import (
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"seavxrouter/internal/backend"
	"seavxrouter/internal/multi"
)

func writeStateFile(t *testing.T, dir, name, body string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func newStateStoreDB(t *testing.T) (*DB, *StateStore, string) {
	t.Helper()
	dir := t.TempDir()
	db, err := OpenSeavxDB(filepath.Join(dir, "seavx.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db, NewStateStore(db), dir
}

func TestStateStoreImportsLegacyFilesOnce(t *testing.T) {
	_, store, dir := newStateStoreDB(t)
	combosPath := writeStateFile(t, dir, "combos.jsonc",
		"// combos\n{\"fast\": [\"runcrate/m\", \"groq/n\"]}\n")
	hiddenPath := writeStateFile(t, dir, "hidden-models.txt",
		"# comment\nruncrate/secret\nnvidia/\n\nruncrate/secret\n")
	customPath := writeStateFile(t, dir, "custom-models.txt",
		"runcrate/custom-1\nnot-a-model\n")
	pricingPath := writeStateFile(t, dir, "pricing.json",
		`{"claude-sonnet-4.5": {"input": 9, "output": 99, "cached": 0.9}}`)
	src := StateImportSources{
		CombosPath: combosPath, HiddenPath: hiddenPath,
		CustomPath: customPath, PricingPath: pricingPath,
	}
	store.ImportStateFiles(src)

	if members, ok := store.Get("fast"); !ok || !slices.Equal(members, []string{"runcrate/m", "groq/n"}) {
		t.Fatalf("combo fast = %v, %v", members, ok)
	}
	if !store.Hidden("runcrate/secret") || !store.Hidden("nvidia/anything") || store.Hidden("groq/n") {
		t.Fatalf("hidden = %v", store.IDs())
	}
	if ids := store.CustomIDs(); !slices.Equal(ids, []string{"runcrate/custom-1"}) {
		t.Fatalf("custom = %v", ids)
	}
	if price := store.PricingOverrides()["claude-sonnet-4-5"]; price.Input != 9 || price.Output != 99 {
		t.Fatalf("pricing override = %+v", price)
	}
	// Originals stay in place as backups.
	for _, path := range []string{combosPath, hiddenPath, customPath, pricingPath} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("legacy file %s must be kept: %v", path, err)
		}
	}

	// Panel-side deletions and edits survive a second boot: the marker
	// prevents the stale files from resurrecting anything.
	if err := store.Save(map[string][]string{}); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveHidden(nil); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Remove("runcrate/custom-1"); err != nil {
		t.Fatal(err)
	}
	if err := store.SetPricingOverride("claude-sonnet-4-5", Price{Input: 1}); err != nil {
		t.Fatal(err)
	}
	store.ImportStateFiles(src)
	if names := store.Names(); len(names) != 0 {
		t.Fatalf("combos resurrected on second boot: %v", names)
	}
	if ids := store.IDs(); len(ids) != 0 {
		t.Fatalf("hidden models resurrected on second boot: %v", ids)
	}
	if ids := store.CustomIDs(); len(ids) != 0 {
		t.Fatalf("custom models resurrected on second boot: %v", ids)
	}
	if price := store.PricingOverrides()["claude-sonnet-4-5"]; price.Input != 1 {
		t.Fatalf("pricing override overwritten on second boot: %+v", price)
	}
}

func TestStateStoreImportFailureRetriesAndKeepsFile(t *testing.T) {
	_, store, dir := newStateStoreDB(t)
	combosPath := writeStateFile(t, dir, "combos.jsonc", "{not json")
	src := StateImportSources{CombosPath: combosPath}
	store.ImportStateFiles(src)
	if names := store.Names(); len(names) != 0 {
		t.Fatalf("broken combos file imported something: %v", names)
	}
	if marker := store.loadStateImportStatus(); marker.Combos == nil || marker.Combos.Status != "failed" {
		t.Fatalf("marker = %+v, want failed combos", marker.Combos)
	}
	// Fixing the file lets the next boot import it.
	writeStateFile(t, dir, "combos.jsonc", `{"fast": ["runcrate/m"]}`)
	store.ImportStateFiles(src)
	if _, ok := store.Get("fast"); !ok {
		t.Fatal("fixed combos file did not import on retry")
	}
}

func TestStateStoreExplicitFileChangeReimports(t *testing.T) {
	_, store, dir := newStateStoreDB(t)
	first := writeStateFile(t, dir, "a.jsonc", `{"fast": ["runcrate/m"]}`)
	second := writeStateFile(t, dir, "b.jsonc", `{"slow": ["groq/n"]}`)
	store.ImportStateFiles(StateImportSources{CombosPath: first, CombosExplicit: true})
	// Same explicit path again: no re-import, panel state wins.
	if err := store.Save(map[string][]string{}); err != nil {
		t.Fatal(err)
	}
	store.ImportStateFiles(StateImportSources{CombosPath: first, CombosExplicit: true})
	if names := store.Names(); len(names) != 0 {
		t.Fatalf("same explicit file re-imported: %v", names)
	}
	// A different explicit path is honored, merged over current state.
	store.ImportStateFiles(StateImportSources{CombosPath: second, CombosExplicit: true})
	if _, ok := store.Get("slow"); !ok {
		t.Fatal("new explicit combos file was ignored")
	}
}

func TestStateStoreAbsentFileImportsWhenItAppears(t *testing.T) {
	_, store, dir := newStateStoreDB(t)
	hiddenPath := filepath.Join(dir, "hidden-models.txt")
	store.ImportStateFiles(StateImportSources{HiddenPath: hiddenPath})
	writeStateFile(t, dir, "hidden-models.txt", "runcrate/secret\n")
	store.ImportStateFiles(StateImportSources{HiddenPath: hiddenPath})
	if !store.Hidden("runcrate/secret") {
		t.Fatal("hidden file that appeared after first boot did not import")
	}
}

// TestAdminStateStoreParity drives the panel endpoints against the DB
// store and proves routing sees each write without a restart: combo
// create, model hide/unhide, custom model add, pricing override.
func TestAdminStateStoreParity(t *testing.T) {
	db, store, dir := newStateStoreDB(t)
	provider := &listedDefaultBackend{
		chatStub: chatStub{result: &backend.ChatResult{Content: "ok", FinishReason: "stop"}},
		models:   []backend.Model{{ID: "m", Name: "m"}, {ID: "n", Name: "n"}},
		def:      "m",
	}
	router := &multi.MultiBackend{
		Custom:       map[string]backend.BackendAPI{"runcrate": provider},
		Combos:       store,
		CustomModels: store.CustomModels(),
	}
	s := NewServer(router, "admin", nil,
		WithSeavxDB(filepath.Join(dir, "seavx.db")),
		WithStateStore(store),
	)
	h := s.Handler()
	_ = db

	rec := doRequest(h, "POST", "/v1/admin/combos", "admin",
		`{"name":"fast","models":["runcrate/m","runcrate/n"]}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create combo = %d %s", rec.Code, rec.Body.String())
	}
	if members, ok := router.Combos.Get("fast"); !ok || len(members) != 2 {
		t.Fatalf("routing does not see panel combo: %v %v", members, ok)
	}
	rec = doRequest(h, "GET", "/v1/admin/combos", "admin", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list combos = %d %s", rec.Code, rec.Body.String())
	}

	rec = doRequest(h, "POST", "/v1/admin/models", "admin",
		`{"action":"hide","id":"runcrate/m"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("hide = %d %s", rec.Code, rec.Body.String())
	}
	if !store.Hidden("runcrate/m") {
		t.Fatal("hide did not reach the store routing reads")
	}
	rec = doRequest(h, "POST", "/v1/admin/models", "admin",
		`{"action":"unhide","id":"runcrate/m"}`)
	if rec.Code != http.StatusOK || store.Hidden("runcrate/m") {
		t.Fatalf("unhide = %d %s hidden=%v", rec.Code, rec.Body.String(), store.Hidden("runcrate/m"))
	}

	rec = doRequest(h, "POST", "/v1/admin/models", "admin",
		`{"action":"add","id":"runcrate/custom-1"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("add custom = %d %s", rec.Code, rec.Body.String())
	}
	if !router.CustomModels.Has("runcrate/custom-1") {
		t.Fatal("custom model did not reach routing registry")
	}

	rec = doRequest(h, "POST", "/v1/admin/pricing", "admin",
		`{"key":"m","input":5,"output":50,"cached":0.5}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("set pricing = %d %s", rec.Code, rec.Body.String())
	}
	var priced struct {
		Persisted bool `json:"persisted"`
	}
	decodeBody(t, rec, &priced)
	if !priced.Persisted {
		t.Fatal("pricing override must persist in unified mode without a -pricing file")
	}
	// A fresh store over the same database (next boot) sees everything.
	reopened := NewStateStore(db)
	if _, ok := reopened.Get("fast"); !ok {
		t.Fatal("combo missing after reopen")
	}
	if !reopened.Has("runcrate/custom-1") {
		t.Fatal("custom model missing after reopen")
	}
	if price := reopened.PricingOverrides()["m"]; price.Input != 5 || price.Output != 50 {
		t.Fatalf("pricing override after reopen = %+v", price)
	}
	applied := reopened.ApplyPricingOverrides(DefaultPricing())
	if price, ok := applied.lookup("m"); !ok || price.Input != 5 {
		t.Fatalf("applied override = %+v %v", price, ok)
	}
}

// TestLegacyStateFilesStillWork pins -db off behavior: the file stores
// keep serving and persisting exactly as before the migration.
func TestLegacyStateFilesStillWork(t *testing.T) {
	s, _, _, hiddenPath, combosPath := newAdminServer(t)
	h := s.Handler()

	rec := doRequest(h, "POST", "/v1/admin/combos", "admin",
		`{"name":"fast","models":["runcrate/m"]}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("legacy create combo = %d %s", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(combosPath); err != nil {
		t.Fatalf("legacy combos file not written: %v", err)
	}
	rec = doRequest(h, "POST", "/v1/admin/models", "admin",
		`{"action":"hide","id":"runcrate/m"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("legacy hide = %d %s", rec.Code, rec.Body.String())
	}
	data, err := os.ReadFile(hiddenPath)
	if err != nil || string(data) != "runcrate/m\n" {
		t.Fatalf("legacy hidden file = %q, %v", data, err)
	}
}

// TestStateStoreProductionCopyMigration runs the boot migration against a
// copy of a real production seavx.db plus its hidden-models.txt. It is
// opt-in: set SEAVX_PROD_COPY_DIR to a directory holding both files. The
// originals are never opened; the database is copied first.
func TestStateStoreProductionCopyMigration(t *testing.T) {
	srcDir := os.Getenv("SEAVX_PROD_COPY_DIR")
	if srcDir == "" {
		t.Skip("SEAVX_PROD_COPY_DIR not set")
	}
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "seavx.db")
	raw, err := os.ReadFile(filepath.Join(srcDir, "seavx.db"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dbPath, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	hiddenPath := filepath.Join(srcDir, "hidden-models.txt")
	wantHidden, err := readIDListFile(hiddenPath, nil)
	if err != nil {
		t.Fatal(err)
	}

	db, err := OpenSeavxDB(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	usageTotals := func() (int64, int64, float64) {
		var requests, tokens int64
		var cost float64
		err := db.Read().QueryRow(
			`SELECT COUNT(*), COALESCE(SUM(total_tokens),0), COALESCE(SUM(cost_usd),0) FROM usage`).
			Scan(&requests, &tokens, &cost)
		if err != nil {
			t.Fatal(err)
		}
		return requests, tokens, cost
	}
	reqBefore, tokBefore, costBefore := usageTotals()

	store := NewStateStore(db)
	store.ImportStateFiles(StateImportSources{HiddenPath: hiddenPath})
	if got := len(store.IDs()); got != len(wantHidden) {
		t.Fatalf("hidden imported = %d, want %d from production file", got, len(wantHidden))
	}
	for _, id := range wantHidden {
		if !store.Hidden(id) && !hasHiddenPrefix(store, id) {
			t.Fatalf("hidden entry %q not effective after import", id)
		}
	}
	// Second boot import is a no-op and usage totals never move.
	store.ImportStateFiles(StateImportSources{HiddenPath: hiddenPath})
	if got := len(store.IDs()); got != len(wantHidden) {
		t.Fatalf("hidden after second import = %d, want %d", got, len(wantHidden))
	}
	reqAfter, tokAfter, costAfter := usageTotals()
	if reqBefore != reqAfter || tokBefore != tokAfter || costBefore != costAfter {
		t.Fatalf("usage totals moved: (%d,%d,%v) -> (%d,%d,%v)",
			reqBefore, tokBefore, costBefore, reqAfter, tokAfter, costAfter)
	}
	t.Logf("production copy: usage %d requests, %d tokens, $%.4f unchanged; hidden %d entries imported",
		reqAfter, tokAfter, costAfter, len(wantHidden))
}

func hasHiddenPrefix(s *StateStore, id string) bool {
	// Prefix entries ("provider/") are effective for their members, not
	// necessarily for the literal entry itself.
	return len(id) > 0 && id[len(id)-1] == '/' && s.Hidden(id+"probe-model")
}
