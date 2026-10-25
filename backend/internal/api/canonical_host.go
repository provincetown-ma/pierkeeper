package api

import (
	"net/http"
	"strings"
)

// redirectToCanonicalHost sends requests that arrive at an alias host to the canonical one.
//
// Two hosts serving one apex is not merely untidy: session cookies are HOST-SCOPED, so a
// super-admin who signs in at www and follows a link to the bare domain is silently signed
// out, and back again. One apex, one cookie jar.
//
// aliases is a VALUE (empty ⇒ no redirects at all), never a branch on the environment's
// name, so a deployment that wants both hosts live simply sets nothing.
//
// The status code is chosen per method: 301 for GET/HEAD, which browsers and search engines
// cache as the canonical location, and 308 for everything else, because 301 lets a client
// rewrite a POST to a GET and drop the body. Nothing should be POSTing to the alias — the
// Postmark and Stripe webhooks are configured on the canonical host — but a redirect that
// can silently discard a webhook body is not worth the risk.
func redirectToCanonicalHost(canonical string, aliases []string) func(http.Handler) http.Handler {
	set := make(map[string]struct{}, len(aliases))
	for _, a := range aliases {
		if h := hostOnly(a); h != "" && h != hostOnly(canonical) {
			set[h] = struct{}{}
		}
	}
	return func(next http.Handler) http.Handler {
		if len(set) == 0 || hostOnly(canonical) == "" {
			return next // nothing configured: leave every host alone
		}
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if _, alias := set[hostOnly(r.Host)]; !alias {
				next.ServeHTTP(w, r)
				return
			}
			target := *r.URL
			target.Scheme, target.Host = "https", hostOnly(canonical)
			code := http.StatusPermanentRedirect // 308: keeps the method and body
			if r.Method == http.MethodGet || r.Method == http.MethodHead {
				code = http.StatusMovedPermanently // 301: the cacheable canonical signal
			}
			http.Redirect(w, r, target.String(), code) // #nosec G710 -- the host is the configured PLATFORM_HOST, not the request
		})
	}
}

// hostOnly strips any port and normalizes case, so "WWW.Example.com:443" matches "www.example.com".
func hostOnly(raw string) string {
	if i := strings.IndexByte(raw, ':'); i >= 0 {
		raw = raw[:i]
	}
	return strings.ToLower(strings.TrimSpace(raw))
}
