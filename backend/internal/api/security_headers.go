package api

import (
	"net/http"
	"strings"
)

// securityHeaders protects token links before redirects, sessions, or CSRF checks run.
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if strings.HasPrefix(r.URL.Path, "/api/v1/auth/") || r.URL.Path == "/set-password" || r.URL.Path == "/verify-email" {
			w.Header().Set("Cache-Control", "no-store")
		}
		next.ServeHTTP(w, r)
	})
}
