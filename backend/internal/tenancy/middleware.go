package tenancy

import "net/http"

// Middleware resolves the tenant once and stores it in context. It never rejects;
// downstream RequireTenant guards tenant-only routes.
func Middleware(r Resolver) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			t, err := r.Resolve(req.Context(), req)
			if err != nil {
				http.Error(w, "tenant resolution failed", http.StatusBadGateway)
				return
			}
			next.ServeHTTP(w, req.WithContext(WithTenant(req.Context(), t)))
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
