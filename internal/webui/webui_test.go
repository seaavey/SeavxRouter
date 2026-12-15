package webui

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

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

func request(t *testing.T, dir, path string, hdr http.Header) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	for k, v := range hdr {
		req.Header[k] = v
	}
	rec := httptest.NewRecorder()
	Handler(dir).ServeHTTP(rec, req)
	return rec
}

func TestIndexIsNoStore(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, dir, "index.html", "<html></html>")
	rec := request(t, dir, "/admin/", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
	if rec.Header().Get("ETag") == "" {
		t.Fatal("index.html missing ETag")
	}
}

func TestHashedAssetIsImmutable(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, dir, "index.html", "<html></html>")
	writeTestFile(t, dir, "assets/index-xyz.js", "console.log('hi');")
	asset := "index-xyz.js"
	rec := request(t, dir, "/admin/assets/"+asset, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	cc := rec.Header().Get("Cache-Control")
	if !strings.Contains(cc, "immutable") || !strings.Contains(cc, "max-age=31536000") {
		t.Fatalf("Cache-Control = %q, want immutable max-age=31536000", cc)
	}
	if rec.Header().Get("ETag") == "" {
		t.Fatal("asset missing ETag")
	}
}

func TestAssetConditionalRequestIs304(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, dir, "index.html", "<html></html>")
	writeTestFile(t, dir, "assets/index-xyz.js", "console.log('hi');")
	asset := "index-xyz.js"

	first := request(t, dir, "/admin/assets/"+asset, nil)
	tag := first.Header().Get("ETag")
	if tag == "" {
		t.Fatal("first response missing ETag")
	}

	second := request(t, dir, "/admin/assets/"+asset, http.Header{"If-None-Match": {tag}})
	if second.Code != http.StatusNotModified {
		t.Fatalf("status = %d, want 304", second.Code)
	}
	if second.Body.Len() != 0 {
		t.Fatalf("304 body should be empty, got %d bytes", second.Body.Len())
	}
}

func TestStaticFileOneDayCache(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, dir, "index.html", "<html></html>")
	if err := os.MkdirAll(filepath.Join(dir, "providers"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, dir, "providers/opencode.png", "PNG")
	rec := request(t, dir, "/admin/providers/opencode.png", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	cc := rec.Header().Get("Cache-Control")
	if strings.Contains(cc, "immutable") || !strings.Contains(cc, "max-age=86400") {
		t.Fatalf("Cache-Control = %q, want max-age=86400 without immutable", cc)
	}
}

func TestSPAFallbackIsNoStore(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, dir, "index.html", "<html></html>")
	rec := request(t, dir, "/admin/some/client/route", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
}

func TestFaviconServedAtOriginRoot(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, dir, "index.html", "<html></html>")
	writeTestFile(t, dir, "favicon.ico", "ICO")
	rec := httptest.NewRecorder()
	IconHandler(dir).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/favicon.ico", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Content-Type"); !strings.Contains(got, "image") {
		t.Fatalf("Content-Type = %q, want an image type", got)
	}
	if body := rec.Body.String(); body != "ICO" {
		t.Fatalf("body = %q, want the favicon bytes", body)
	}
}

func TestManifestServedAtOriginRoot(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, dir, "site.webmanifest", `{"icons":[{"src":"icon-192.png"}]}`)
	rec := httptest.NewRecorder()
	IconHandler(dir).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/site.webmanifest", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "icon-192.png") {
		t.Fatalf("body = %q, want the manifest", rec.Body.String())
	}
}

func TestRootIconHandlerRejectsOtherFiles(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, dir, "index.html", "<html></html>")
	writeTestFile(t, dir, "providers/opencode.png", "PNG")
	for _, path := range []string{"/index.html", "/providers/opencode.png", "/assets/index-xyz.js"} {
		rec := httptest.NewRecorder()
		IconHandler(dir).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s: status = %d, want 404 (only icon files are exposed at the root)", path, rec.Code)
		}
	}
}

func TestFaviconMissingIs404NotIndex(t *testing.T) {
	dir := t.TempDir()
	writeTestFile(t, dir, "index.html", "<html></html>")
	rec := httptest.NewRecorder()
	IconHandler(dir).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/favicon.ico", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "<html>") {
		t.Fatal("missing favicon must not fall back to index.html")
	}
}

func TestFaviconEmbeddedDirServesIcon(t *testing.T) {
	rec := httptest.NewRecorder()
	IconHandler("").ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/favicon.ico", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 from embedded panel", rec.Code)
	}
}

func TestEmptyDirReturns404(t *testing.T) {
	dir := t.TempDir()
	rec := request(t, dir, "/admin/", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404 for empty dir", rec.Code)
	}
}

func TestMissingIndexReturns404(t *testing.T) {
	dir := t.TempDir()
	rec := request(t, dir, "/admin/", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404 when index.html missing", rec.Code)
	}
}

func TestEmbeddedPanelServedWithoutDir(t *testing.T) {
	rec := request(t, "", "/admin/", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("embedded panel status = %d, want 200", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "<") {
		t.Fatal("embedded panel body is not HTML")
	}
}
