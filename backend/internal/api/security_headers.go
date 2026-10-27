package api

import (
	"net/http"
	"strings"
)

// securityHeaders protects token links before redirects, sessions, or CSRF checks run.
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Tile providers need a legitimate referrer. Origin-only excludes paths and query tokens,
		// including after the SPA navigates from a token page back to the map.
		w.Header().Set("Referrer-Policy", "strict-origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		authAPI := strings.HasPrefix(r.URL.Path, "/api/v1/auth/")
		if authAPI {
			w.Header().Set("Referrer-Policy", "no-referrer")
		}
		if authAPI || r.URL.Path == "/set-password" || r.URL.Path == "/verify-email" || r.URL.Path == "/reset" {
			w.Header().Set("Cache-Control", "no-store")
		}
		next.ServeHTTP(w, r)
	})
}
