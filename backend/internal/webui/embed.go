// Package webui serves the embedded, pre-built SPA. In development the SPA is served
// by Vite; in production these embedded assets are served by the Go server on the same
// origin as the API, so Host-based tenancy works for both.
package webui

import (
	"bytes"
	"embed"
	"html"
	"io/fs"
	"net/http"
	"strings"

	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

//go:embed all:public
var assets embed.FS

// Default link-preview strings — these appear verbatim in index.html's <title> + the
// Open Graph / Twitter tags, so a single replace updates them all together.
const (
	defaultTitle = "HarborMaster — municipal harbor and mooring management"
	defaultDesc  = "Find, apply for, and manage moorings and permits for your municipality."
	defaultBase  = "https://www.harbormaster.boats"
)

// Handler serves embedded static assets, falling back to index.html for client-side
// routes. Register it as chi's NotFound handler so /api/v1 routes always take
// precedence. The index.html head is rewritten per request (renderHead) so link
// previews are absolute and municipality-branded.
func Handler() http.Handler {
	sub, err := fs.Sub(assets, "public")
	if err != nil {
		panic(err)
	}
	index, err := fs.ReadFile(sub, "index.html")
	if err != nil {
		panic(err)
	}
	ogStatic, _ := fs.ReadFile(sub, "og-image.png") // default card (apex / fallback)
	fileServer := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Link-preview image: branded per municipality on a tenant host, else the
		// static default. Served dynamically so og:image={origin}/og-image.png works.
		if r.URL.Path == "/og-image.png" {
			tenant, _ := tenancy.FromContext(r.Context())
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Cache-Control", "public, max-age=3600")
			_, _ = w.Write(ogImageFor(tenant, ogStatic))
			return
		}
		if r.URL.Path != "/" {
			if f, err := sub.Open(r.URL.Path[1:]); err == nil {
				_ = f.Close()
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		// SPA fallback: serve index.html for client-side routes, head rewritten for
		// this host (the tenant was resolved by tenancy.Middleware upstream).
		tenant, _ := tenancy.FromContext(r.Context())
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(renderHead(index, requestOrigin(r), tenant))
	})
}

// renderHead makes og:url/og:image absolute for this origin and, on a municipality host,
// swaps the title + description so a shared link reads as e.g. "Provincetown Harbor — …".
func renderHead(index []byte, origin string, tenant *tenancy.Tenant) []byte {
	out := bytes.ReplaceAll(index, []byte(defaultBase), []byte(origin))
	if tenant != nil && tenant.Name != "" {
		title := html.EscapeString(tenant.Name + " Harbor — moorings & permits")
		desc := html.EscapeString("Find, apply for, and manage moorings and permits in " + tenant.Name + ".")
		out = bytes.ReplaceAll(out, []byte(defaultTitle), []byte(title))
		out = bytes.ReplaceAll(out, []byte(defaultDesc), []byte(desc))
	}
	return out
}

// requestOrigin reconstructs the public origin (scheme://host); Railway terminates TLS
// and forwards X-Forwarded-Proto.
func requestOrigin(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}
