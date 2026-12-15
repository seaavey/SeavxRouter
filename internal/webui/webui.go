// Package webui serves the SeavxRouter admin SPA. The built panel is
// embedded in the binary (web/dist, rebuilt by `make web`), so a fresh
// install serves /admin/ with no extra files. Passing -webui-dir overrides
// the embedded copy with an on-disk build.
package webui

import (
	"bytes"
	"embed"
	"hash/fnv"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"time"
)

//go:embed all:web/dist
var embeddedDist embed.FS

// panelFS returns the filesystem the panel is served from: the override
// directory when set, otherwise the embedded build.
func panelFS(dir string) fs.FS {
	if dir != "" {
		return os.DirFS(dir)
	}
	fsys, err := fs.Sub(embeddedDist, "web/dist")
	if err != nil {
		return embeddedDist
	}
	return fsys
}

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

// rootIcons are the icon files the SPA build puts in the webui dir that are
// also served at the origin root: browsers and crawlers request
// /favicon.ico implicitly, and the manifest's icon srcs resolve relative to
// it. Anything else under /admin/ is not exposed at the root.
var rootIcons = map[string]bool{
	"favicon.ico":           true,
	"favicon.svg":           true,
	"icon.svg":              true,
	"icon-192.png":          true,
	"icon-512.png":          true,
	"icon-maskable-512.png": true,
	"apple-touch-icon.png":  true,
	// The manifest is linked from the SPA at the origin root, so its icon
	// srcs resolve there.
	"site.webmanifest": true,
}

// Handler serves the admin panel under /admin/. An empty dir serves the
// embedded build; a non-empty dir overrides it with an on-disk build.
func Handler(dir string) http.Handler {
	fsys := panelFS(dir)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rel := strings.TrimPrefix(r.URL.Path, "/admin")
		rel = strings.TrimPrefix(rel, "/")
		if rel == "" || rel == "index.html" {
			serveIndex(w, r, fsys)
			return
		}
		if info, err := fs.Stat(fsys, rel); err != nil || info.IsDir() {
			// Unknown path under /admin/: SPA fallback.
			serveIndex(w, r, fsys)
			return
		}
		serveFile(w, r, fsys, rel)
	})
}

// IconHandler serves the SPA's icons at the origin root (/favicon.ico and
// the manifest icon files). Browsers request /favicon.ico implicitly, and a
// manifest at the root resolves its icon srcs against the root, so these
// paths must work without the /admin/ prefix. Only files listed in rootIcons
// are exposed; anything else is a 404 (never the SPA HTML), and a missing
// file is a 404 too, so a broken icon stays visible.
func IconHandler(dir string) http.Handler {
	fsys := panelFS(dir)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		if !rootIcons[name] {
			http.NotFound(w, r)
			return
		}
		if _, err := fs.Stat(fsys, name); err != nil {
			http.NotFound(w, r)
			return
		}
		serveFile(w, r, fsys, name)
	})
}

// serveIndex serves index.html with no-store and a body-based ETag. no-store
// already prevents revalidation, but the ETag keeps 304s working for clients
// (or proxies) that choose to send If-None-Match anyway.
func serveIndex(w http.ResponseWriter, r *http.Request, fsys fs.FS) {
	body, err := fs.ReadFile(fsys, "index.html")
	if err != nil {
		http.Error(w, "admin panel not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("ETag", etag(body))
	http.ServeContent(w, r, "index.html", time.Time{}, bytes.NewReader(body))
}

// serveFile serves a file from the on-disk dir with the cache policy for its
// path. http.ServeContent handles Range, If-None-Match and If-Modified-Since,
// so a revalidating client gets a 304 with no body.
func serveFile(w http.ResponseWriter, r *http.Request, fsys fs.FS, rel string) {
	body, err := fs.ReadFile(fsys, rel)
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
