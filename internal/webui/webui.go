// Package webui serves the SeavxRouter admin SPA embedded in the binary.
// The frontend build output lives in web/dist below this package
// (vite.config.ts in web/ sets outDir to this folder); until the real
// build lands, web/dist holds a minimal placeholder page so
// `go build ./...` keeps working. Do not delete web/dist contents: a real
// frontend build replaces the placeholder.
package webui

import (
	"bytes"
	"embed"
	"hash/fnv"
	"io/fs"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"
)

//go:embed web/dist
var dist embed.FS

const (
	// assetsPrefix holds Vite's content-hashed output (index-<hash>.js/.css).
	// Their names change on every build, so they can be cached forever.
	assetsPrefix = "assets/"
	// hashedAssetMaxAge is one year; paired with immutable, browsers will not
	// revalidate a hashed asset until the URL changes.
	hashedAssetMaxAge = 365 * 24 * time.Hour
	// staticMaxAge applies to stable-name files (providers/*.png, favicons,
	// etc.). A day balances freshness after an image swap with fewer requests.
	staticMaxAge = 24 * time.Hour
)

// Handler serves the admin panel under /admin/. GET /admin/ returns
// index.html; any other /admin/* path that is not a built asset falls back
// to index.html so client-side routing works.
//
// Cache policy:
//   - index.html: Cache-Control: no-store, so a new deploy is picked up on the
//     very next navigation (it references the new hashed assets).
//   - /admin/assets/*: public, max-age=1y, immutable — names are content-hashed.
//   - other static files: public, max-age=1d.
//
// Every response carries an ETag so conditional requests (If-None-Match) get
// a 304 Not Modified instead of the full body.
func Handler() http.Handler {
	sub, err := fs.Sub(dist, "web/dist")
	if err != nil {
		// Unreachable for a valid embed, but fail closed rather than panic.
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "admin panel unavailable", http.StatusNotFound)
		})
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rel := strings.TrimPrefix(r.URL.Path, "/admin")
		rel = strings.TrimPrefix(rel, "/")
		if rel == "" || rel == "index.html" {
			serveIndex(w, r, sub)
			return
		}
		if info, err := fs.Stat(sub, rel); err != nil || info.IsDir() {
			// Unknown path under /admin/: SPA fallback.
			serveIndex(w, r, sub)
			return
		}
		serveFile(w, r, sub, rel)
	})
}

// serveIndex serves index.html with no-store and a body-based ETag. no-store
// already prevents revalidation, but the ETag keeps 304s working for clients
// (or proxies) that choose to send If-None-Match anyway.
func serveIndex(w http.ResponseWriter, r *http.Request, sub fs.FS) {
	body, err := fs.ReadFile(sub, "index.html")
	if err != nil {
		http.Error(w, "admin panel unavailable", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("ETag", etag(body))
	http.ServeContent(w, r, "index.html", time.Time{}, bytes.NewReader(body))
}

// serveFile serves an embedded file with the cache policy for its path.
// http.ServeContent handles Range, If-None-Match and If-Modified-Since, so a
// revalidating client gets a 304 with no body.
func serveFile(w http.ResponseWriter, r *http.Request, sub fs.FS, rel string) {
	body, err := fs.ReadFile(sub, rel)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if strings.HasPrefix(rel, assetsPrefix) {
		w.Header().Set("Cache-Control", "public, max-age="+strconv.Itoa(int(hashedAssetMaxAge.Seconds()))+", immutable")
	} else {
		w.Header().Set("Cache-Control", "public, max-age="+strconv.Itoa(int(staticMaxAge.Seconds())))
	}
	w.Header().Set("ETag", etag(body))
	http.ServeContent(w, r, path.Base(rel), time.Time{}, bytes.NewReader(body))
}

// etag returns a weak ETag derived from a hash of the content.
func etag(data []byte) string {
	h := fnv.New64a()
	_, _ = h.Write(data)
	return `W/"` + strconv.FormatUint(h.Sum64(), 16) + `"`
}
