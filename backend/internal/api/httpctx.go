package api

import (
	"context"
	"net/http"
)

// Request host is stashed in context so strict handlers (which receive only ctx)
// can build absolute email links that point back at the caller's host.
type hostCtxKey struct{}

func withHost(ctx context.Context, host string) context.Context {
	return context.WithValue(ctx, hostCtxKey{}, host)
}

func hostFrom(ctx context.Context) string {
	h, _ := ctx.Value(hostCtxKey{}).(string)
	return h
}

// HostMiddleware records the raw request Host (with port) in the request context.
func HostMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r.WithContext(withHost(r.Context(), r.Host)))
	})
}
