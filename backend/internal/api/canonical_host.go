package api

import (
	"log"
	"net/http"
	"strings"
)

// redirectToPlatformHost sends every request that does not arrive at the platform host to it.
//
// There is ONE host. Every town lives under a path of it.
// The session cookie belongs to that host.
// The old town subdomains still point at this server through wildcard DNS records.
// They redirect here, with the same path and query.
// Old links need not survive: the product has not launched.
//
// Exempt: development hosts (localhost, *.localhost, 127.0.0.1, *.railway.internal).
// Also exempt: the health check path. Railway calls it with its own Host header.
// It must get 200.
//
// An empty platformHost means no redirects.
// It is a value, never a branch on the name of the environment.
// The code is 301 for GET and HEAD (cacheable).
// The code is 308 for other methods (keeps the method and body).
func redirectToPlatformHost(platformHost string) func(http.Handler) http.Handler {
	canonical := hostOnly(platformHost)
	return func(next http.Handler) http.Handler {
		if canonical == "" {
			return next
		}
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := hostOnly(r.Host)
			// Railway's health check path is set in its dashboard, not in this repository;
			// keep them equal.
			if h == canonical || isExemptHost(h) || r.URL.Path == "/api/v1/health" {
				next.ServeHTTP(w, r)
				return
			}
			target := *r.URL
			target.Scheme, target.Host = "https", canonical
			code := http.StatusPermanentRedirect
			if r.Method == http.MethodGet || r.Method == http.MethodHead {
				code = http.StatusMovedPermanently
			} else {
				// A browser never sends a POST to an old host. This is a configuration fault,
				// for example a webhook that points at an old host. Those callers do not
				// follow redirects, so the failure is silent without this line.
				log.Printf("api: redirect %s %s on host %q to %s", r.Method, r.URL.Path, r.Host, canonical)
			}
			http.Redirect(w, r, target.String(), code) // #nosec G710 -- the host is the configured PLATFORM_HOST, not the request
		})
	}
}

// isExemptHost: a development host, or Railway's private network (an operator's call from
// another service).
func isExemptHost(h string) bool {
	return h == "localhost" || h == "127.0.0.1" || strings.HasSuffix(h, ".localhost") ||
		strings.HasSuffix(h, ".railway.internal")
}

// hostOnly strips any port and normalizes case, so "WWW.Example.com:443" matches "www.example.com".
func hostOnly(raw string) string {
	if i := strings.IndexByte(raw, ':'); i >= 0 {
		raw = raw[:i]
	}
	return strings.ToLower(strings.TrimSpace(raw))
}
