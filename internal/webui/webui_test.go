package webui

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func request(t *testing.T, path string, hdr http.Header) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	for k, v := range hdr {
		req.Header[k] = v
	}
	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, req)
	return rec
}

func TestIndexIsNoStore(t *testing.T) {
	rec := request(t, "/admin/", nil)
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
	sub, err := fs.Sub(dist, "web/dist")
	if err != nil {
		t.Fatal(err)
	}
	entries, err := fs.ReadDir(sub, "assets")
	if err != nil || len(entries) == 0 {
		t.Fatalf("no built assets: %v", err)
	}
	asset := entries[0].Name()
	rec := request(t, "/admin/assets/"+asset, nil)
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
	sub, err := fs.Sub(dist, "web/dist")
	if err != nil {
		t.Fatal(err)
	}
	entries, err := fs.ReadDir(sub, "assets")
	if err != nil || len(entries) == 0 {
		t.Fatalf("no built assets: %v", err)
	}
	asset := entries[0].Name()

	first := request(t, "/admin/assets/"+asset, nil)
	tag := first.Header().Get("ETag")
	if tag == "" {
		t.Fatal("first response missing ETag")
	}

	second := request(t, "/admin/assets/"+asset, http.Header{"If-None-Match": {tag}})
	if second.Code != http.StatusNotModified {
		t.Fatalf("status = %d, want 304", second.Code)
	}
	if second.Body.Len() != 0 {
		t.Fatalf("304 body should be empty, got %d bytes", second.Body.Len())
	}
}

func TestStaticFileOneDayCache(t *testing.T) {
	sub, err := fs.Sub(dist, "web/dist")
	if err != nil {
		t.Fatal(err)
	}
	entries, err := fs.ReadDir(sub, "providers")
	if err != nil || len(entries) == 0 {
		t.Skip("no providers/ files in build")
	}
	rec := request(t, "/admin/providers/"+entries[0].Name(), nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	cc := rec.Header().Get("Cache-Control")
	if strings.Contains(cc, "immutable") || !strings.Contains(cc, "max-age=86400") {
		t.Fatalf("Cache-Control = %q, want max-age=86400 without immutable", cc)
	}
}

func TestSPAFallbackIsNoStore(t *testing.T) {
	rec := request(t, "/admin/some/client/route", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
}
