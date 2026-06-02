// Package webui serves the embedded, pre-built SPA. In development the SPA is served
// by Vite; in production these embedded assets are served by the Go server on the same
// origin as the API, so Host-based tenancy works for both.
package webui

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed all:public
var assets embed.FS

// Handler serves embedded static assets, falling back to index.html for client-side
// routes. Register it as chi's NotFound handler so /api/v1 routes always take
// precedence.
func Handler() http.Handler {
	sub, err := fs.Sub(assets, "public")
	if err != nil {
		panic(err)
	}
	index, err := fs.ReadFile(sub, "index.html")
	if err != nil {
		panic(err)
	}
	fileServer := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			if f, err := sub.Open(r.URL.Path[1:]); err == nil {
				_ = f.Close()
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		// SPA fallback: serve index.html for client-side routes.
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(index)
	})
}
