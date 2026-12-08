package tenancy

import (
	"errors"
	"net/http"
)

// Middleware resolves the tenant once and stores it in context, with the request's host and
// base URL (BaseFromContext). platformHost is the configured PLATFORM_HOST. Links that leave the
// app use it (LinkBaseFromContext). When it is empty, the link base is the request base. It never rejects a page
// request; downstream RequireTenant guards tenant-only routes. It writes one refusal itself:
// an API call under an unknown town, `/<unknown>/api/...` (ErrNoSuchMunicipality), gets 404
// JSON, so the API never falls through to the SPA's HTML. tenancy cannot import api (an
// import cycle), so it writes the ErrorResponse shape by hand.
func Middleware(r Resolver, platformHost string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			t, err := r.Resolve(req.Context(), req)
			var redir *SlugRedirectError
			if errors.As(err, &redir) {
				http.Redirect(w, req, redir.Location, http.StatusPermanentRedirect)
				return
			}
			if errors.Is(err, ErrNoSuchMunicipality) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusNotFound)
				_, _ = w.Write([]byte(`{"message":"No such municipality."}`))
				return
			}
			if err != nil {
				http.Error(w, "tenant resolution failed", http.StatusBadGateway)
				return
			}
			// The request base carries the slug of the town, so it is computed after the resolve.
			base := requestBase(req, t)
			ctx := WithRequest(WithTenant(req.Context(), t), req.Host, base, linkBaseFor(platformHost, base, t))
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	}
}

// RequireTenant returns 404 in platform context (do not reveal tenant-only routes).
func RequireTenant(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if _, ok := FromContext(req.Context()); !ok {
			http.NotFound(w, req)
			return
		}
		next.ServeHTTP(w, req)
	})
}
