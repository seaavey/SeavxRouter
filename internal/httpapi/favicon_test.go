package httpapi

import (
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
)

func TestFaviconCandidates(t *testing.T) {
	target, _ := url.Parse("https://inference.caffeine.ai/v1")
	got := faviconCandidates(target)
	if len(got) == 0 {
		t.Fatal("expected candidates")
	}
	if got[0] != "https://inference.caffeine.ai/favicon.ico" {
		t.Fatalf("first candidate = %q", got[0])
	}
	want := "https://caffeine.ai/favicon.ico"
	found := false
	for _, c := range got {
		if c == want {
			found = true
		}
	}
	if !found {
		t.Fatalf("missing registrable-domain candidate %q in %v", want, got)
	}
}

func TestFaviconCandidatesStripsAPIHost(t *testing.T) {
	target, _ := url.Parse("https://api.cantrustai.xyz/v1")
	got := faviconCandidates(target)
	if got[0] != "https://cantrustai.xyz/favicon.ico" {
		t.Fatalf("first candidate = %q", got[0])
	}
	for _, c := range got {
		if c == "https://api.cantrustai.xyz/favicon.ico" {
			t.Fatalf("api. host should be stripped: %v", got)
		}
	}
}

func TestRegistrableDomain(t *testing.T) {
	cases := map[string]string{
		"caffeine.ai":           "caffeine.ai",
		"inference.caffeine.ai": "caffeine.ai",
		"a.b.example.dev":       "example.dev",
		"192.168.1.10":          "192.168.1.10",
		"localhost":             "localhost",
	}
	for in, want := range cases {
		if got := registrableDomain(in); got != want {
			t.Errorf("registrableDomain(%q) = %q, want %q", in, got, want)
		}
	}
}

// roundTripFunc lets the proxy talk to a fake hostname while the test serves
// the responses locally: every request is rewritten to the test server.
type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func newTestProxy(t *testing.T, handler http.Handler) (*faviconProxy, *[]string) {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	var mu sync.Mutex
	var paths []string
	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		mu.Lock()
		paths = append(paths, r.URL.Host+r.URL.Path)
		mu.Unlock()
		// Keep the fake hostname visible to the handler, but dial the local
		// test server.
		req := r.Clone(r.Context())
		req.Header.Set("X-Test-Host", r.URL.Hostname())
		req.URL.Scheme = "http"
		req.URL.Host = strings.TrimPrefix(srv.URL, "http://")
		req.Host = strings.TrimPrefix(srv.URL, "http://")
		return http.DefaultTransport.RoundTrip(req)
	})}
	return &faviconProxy{client: client, sem: make(chan struct{}, faviconMaxConcurrent), cache: make(map[string]faviconEntry)}, &paths
}

func TestFaviconProxyFallsBackToBaseDomain(t *testing.T) {
	p, paths := newTestProxy(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Only the base domain serves an icon, in a non-standard folder; the
		// API subdomain 404s every path like the real inference.caffeine.ai.
		if r.Header.Get("X-Test-Host") == "caffeine.ai" && r.URL.Path == "/favicons/favicon.svg" {
			w.Header().Set("Content-Type", "image/svg+xml")
			_, _ = io.WriteString(w, "<svg/>")
			return
		}
		http.NotFound(w, r)
	}))

	icon, ctype, ok := p.icon(t.Context(), "http://inference.caffeine.ai/v1")
	if !ok {
		t.Fatalf("expected icon, probed %v", *paths)
	}
	if string(icon) != "<svg/>" || ctype != "image/svg+xml" {
		t.Fatalf("icon=%q ctype=%q", icon, ctype)
	}

	// The API subdomain is probed first and 404s; the base domain succeeds.
	var sawSubdomain, sawBase bool
	for _, hit := range *paths {
		if strings.HasPrefix(hit, "inference.caffeine.ai/") {
			sawSubdomain = true
		}
		if strings.HasPrefix(hit, "caffeine.ai/") {
			sawBase = true
		}
	}
	if !sawSubdomain || !sawBase {
		t.Fatalf("expected both hosts probed, got %v", *paths)
	}
}

func TestFaviconProxyCachesNegativeResult(t *testing.T) {
	p, paths := newTestProxy(t, http.NotFoundHandler())
	if _, _, ok := p.icon(t.Context(), "http://empty.example.dev/v1"); ok {
		t.Fatal("expected no icon from 404-only server")
	}
	first := len(*paths)
	if first == 0 {
		t.Fatal("expected at least one probe")
	}
	if _, _, ok := p.icon(t.Context(), "http://empty.example.dev/v1"); ok {
		t.Fatal("cached negative result should stay negative")
	}
	if len(*paths) != first {
		t.Fatalf("second lookup hit the network: %d -> %d probes", first, len(*paths))
	}
}

func TestFaviconProxyRejectsNonImage(t *testing.T) {
	p, _ := newTestProxy(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// SPA fallback pages answer 200 with HTML for every path.
		w.Header().Set("Content-Type", "text/html")
		_, _ = io.WriteString(w, "<html></html>")
	}))
	if _, _, ok := p.icon(t.Context(), "http://spa.example.dev/v1"); ok {
		t.Fatal("HTML must not be treated as an icon")
	}
}

// The favicon proxy is a server-side fetch, so its dialer must refuse
// loopback, private and link-local addresses. The test server listens on
// loopback, which makes it the perfect blocked destination: with an
// unguarded dialer this call would connect.
func TestSafeDialContextRefusesNonPublicHosts(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)
	addr := strings.TrimPrefix(srv.URL, "http://")

	conn, err := safeDialContext(&net.Dialer{})(t.Context(), "tcp", addr)
	if err == nil {
		conn.Close()
		t.Fatalf("dialing %s must be refused", addr)
	}
	if !strings.Contains(err.Error(), "non-public") {
		t.Fatalf("error = %v, want a non-public refusal", err)
	}
}

func TestBlockedFaviconIP(t *testing.T) {
	blocked := []string{"127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "169.254.169.254", "::1", "::", "fe80::1"}
	for _, raw := range blocked {
		if !blockedFaviconIP(net.ParseIP(raw)) {
			t.Errorf("blockedFaviconIP(%s) = false, want true", raw)
		}
	}
	for _, raw := range []string{"8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"} {
		if blockedFaviconIP(net.ParseIP(raw)) {
			t.Errorf("blockedFaviconIP(%s) = true, want false", raw)
		}
	}
}

func TestHandleAdminFaviconRequiresURL(t *testing.T) {
	s := &Server{favicons: newFaviconProxy()}
	rec := httptest.NewRecorder()
	s.handleAdminFavicon(rec, httptest.NewRequest(http.MethodGet, "/v1/admin/favicon", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
}
