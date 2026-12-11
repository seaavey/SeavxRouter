package httpapi

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// faviconCacheTTL is how long a resolved provider icon (including a negative
// result) is reused before the upstream is asked again. Provider sites rarely
// change their favicon, and a day keeps the panel from re-probing on reload.
const faviconCacheTTL = 24 * time.Hour

// faviconMaxBytes caps a fetched icon; real favicons are a few KB, and a
// mislabelled HTML error page must never be buffered in full.
const faviconMaxBytes = 256 << 10

// faviconTimeout bounds one upstream attempt, and faviconOverallTimeout bounds
// the whole probe across candidate URLs.
const (
	faviconTimeout        = 4 * time.Second
	faviconOverallTimeout = 8 * time.Second
)

// faviconEntry is one cached lookup result. icon == nil with an empty
// contentType means "no icon found"; that negative result is cached too so a
// site without a favicon is not re-probed on every page load.
type faviconEntry struct {
	icon        []byte
	contentType string
	expires     time.Time
}

// faviconProxy resolves provider icons server-side (GET /v1/admin/favicon).
// The admin panel points <img> here instead of at third-party sites, so the
// browser never reports cross-origin 404s or CORS errors and the panel works
// even when the provider site sends no CORS headers.
type faviconProxy struct {
	client *http.Client
	// sem caps concurrent upstream fetches (faviconMaxConcurrent).
	sem   chan struct{}
	mu    sync.Mutex
	cache map[string]faviconEntry
}

// faviconMaxConcurrent bounds the upstream fetches running at once. Without
// it, distinct uncached URLs each hold a goroutine and a connection for up to
// faviconOverallTimeout, so a caller can pile them up faster than they drain.
const faviconMaxConcurrent = 8

func newFaviconProxy() *faviconProxy {
	return &faviconProxy{
		// DialContext re-checks the resolved address, which closes the
		// DNS-rebinding gap left by checking the hostname up front:
		// a public name that resolves to loopback never gets a connection.
		client: &http.Client{
			Timeout: faviconTimeout,
			Transport: &http.Transport{
				DialContext: safeDialContext(&net.Dialer{Timeout: faviconTimeout}),
			},
		},
		sem:   make(chan struct{}, faviconMaxConcurrent),
		cache: make(map[string]faviconEntry),
	}
}

// blockedFaviconIP reports whether an address must never be fetched: loopback,
// private, link-local (cloud metadata lives at 169.254.169.254), multicast and
// the unspecified address are all server-side only.
func blockedFaviconIP(ip net.IP) bool {
	return ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified()
}

// safeDialContext dials only public addresses. The host is resolved here, so
// the exact IP that passed the check is the one connected to.
func safeDialContext(d *net.Dialer) func(ctx context.Context, network, addr string) (net.Conn, error) {
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}
		ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
		if err != nil {
			return nil, err
		}
		for _, ip := range ips {
			if blockedFaviconIP(ip.IP) {
				return nil, fmt.Errorf("favicon: refusing to connect to non-public address %s", ip.IP)
			}
		}
		if len(ips) == 0 {
			return nil, fmt.Errorf("favicon: %s did not resolve", host)
		}
		return d.DialContext(ctx, network, net.JoinHostPort(ips[0].IP.String(), port))
	}
}

// faviconCandidates lists the URLs probed for one base URL, in order: the API
// host with common favicon locations, then the registrable domain (the API
// subdomain often has no icon of its own), again with common locations.
func faviconCandidates(baseURL *url.URL) []string {
	host := strings.ToLower(baseURL.Hostname())
	primary := strings.TrimPrefix(strings.TrimPrefix(host, "api."), "www.")
	if primary == "" {
		return nil
	}
	hosts := []string{primary}
	if base := registrableDomain(primary); base != primary {
		hosts = append(hosts, base)
	}
	paths := []string{"/favicon.ico", "/favicon.png", "/favicon.svg", "/favicons/favicon.svg", "/favicons/apple-touch-icon.png"}
	out := make([]string, 0, len(hosts)*len(paths))
	for _, h := range hosts {
		for _, p := range paths {
			out = append(out, baseURL.Scheme+"://"+h+p)
		}
	}
	return out
}

// registrableDomain reduces a hostname to its site domain, stripping one
// generic subdomain: inference.caffeine.ai -> caffeine.ai. Hosts with two or
// fewer labels are returned unchanged; IP addresses are never reduced (a
// dotted quad has four labels but no registrable domain).
func registrableDomain(host string) string {
	if net.ParseIP(host) != nil {
		return host
	}
	parts := strings.Split(host, ".")
	if len(parts) <= 2 {
		return host
	}
	return strings.Join(parts[len(parts)-2:], ".")
}

// icon returns the cached or freshly fetched icon for raw ("the provider's
// base_url"). ok is false when no candidate served an image.
func (p *faviconProxy) icon(ctx context.Context, raw string) (data []byte, contentType string, ok bool) {
	key := strings.TrimSpace(raw)
	p.mu.Lock()
	entry, hit := p.cache[key]
	p.mu.Unlock()
	if hit && time.Now().Before(entry.expires) {
		return entry.icon, entry.contentType, entry.icon != nil
	}

	target, err := url.Parse(key)
	if err != nil || (target.Scheme != "http" && target.Scheme != "https") {
		return nil, "", false
	}
	ctx, cancel := context.WithTimeout(ctx, faviconOverallTimeout)
	defer cancel()
	// Wait for a fetch slot; a cancelled request stops waiting instead of
	// queuing forever behind slow upstreams. A nil sem (hand-built proxy in
	// tests) means no limit.
	if p.sem != nil {
		select {
		case p.sem <- struct{}{}:
			defer func() { <-p.sem }()
		case <-ctx.Done():
			return nil, "", false
		}
	}

	var icon []byte
	var ctype string
	for _, candidate := range faviconCandidates(target) {
		icon, ctype = p.fetch(ctx, candidate)
		if icon != nil {
			break
		}
	}

	p.mu.Lock()
	p.cache[key] = faviconEntry{icon: icon, contentType: ctype, expires: time.Now().Add(faviconCacheTTL)}
	p.mu.Unlock()
	return icon, ctype, icon != nil
}

// fetch downloads one candidate URL and returns nil unless it is a usable
// image. favicon.ico is usually served as image/x-icon, which browsers render
// fine, so the check is "image/*" rather than a fixed allow-list.
func (p *faviconProxy) fetch(ctx context.Context, target string) ([]byte, string) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, ""
	}
	// Some hosts refuse requests without a browser-like agent.
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; seavxrouter-favicon/1.0)")
	req.Header.Set("Accept", "image/*")
	resp, err := p.client.Do(req)
	if err != nil {
		return nil, ""
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, ""
	}
	ctype := resp.Header.Get("Content-Type")
	if !strings.HasPrefix(ctype, "image/") {
		return nil, ""
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, faviconMaxBytes))
	if err != nil || len(body) == 0 {
		return nil, ""
	}
	return body, ctype
}

// handleAdminFavicon serves GET /v1/admin/favicon?url=<base_url>. It requires
// the master key like the other admin routes; the panel sends it because all
// panels requests do.
func (s *Server) handleAdminFavicon(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("url")
	if raw == "" {
		writeError(w, &apiError{http.StatusBadRequest, "url parameter required", "invalid_request_error", "missing_url"})
		return
	}
	icon, ctype, ok := s.favicons.icon(r.Context(), raw)
	if !ok {
		http.Error(w, "favicon not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(icon)
}
