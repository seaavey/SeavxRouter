// Package webui serves the SeavxRouter admin SPA embedded in the binary.
// The frontend build output lives in web/dist below this package
// (vite.config.ts in web/ sets outDir to this folder); until the real
// build lands, web/dist holds a minimal placeholder page so
// `go build ./...` keeps working. Do not delete web/dist contents: a real
// frontend build replaces the placeholder.
package webui

import (
	"embed"
	"io/fs"
	"net/http"
	"strings"
)

//go:embed web/dist
var dist embed.FS

// Handler serves the admin panel under /admin/. GET /admin/ returns
// index.html; any other /admin/* path that is not a built asset falls back
// to index.html so client-side routing works. index.html is always served
// with Cache-Control: no-store so a new deploy is picked up immediately;
// built assets may be cached for an hour.
func Handler() http.Handler {
	sub, err := fs.Sub(dist, "web/dist")
	if err != nil {
		// Unreachable for a valid embed, but fail closed rather than panic.
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "admin panel unavailable", http.StatusNotFound)
		})
	}
	files := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rel := strings.TrimPrefix(r.URL.Path, "/admin")
		rel = strings.TrimPrefix(rel, "/")
		if rel == "" {
			serveIndex(w)
			return
		}
		if info, err := fs.Stat(sub, rel); err != nil || info.IsDir() {
			// Unknown path under /admin/: SPA fallback.
			serveIndex(w)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=3600")
		http.StripPrefix("/admin", files).ServeHTTP(w, r)
	})
}

func serveIndex(w http.ResponseWriter) {
	data, err := dist.ReadFile("web/dist/index.html")
	if err != nil {
		http.Error(w, "admin panel unavailable", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(data)
}
