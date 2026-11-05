package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// The request's public address is kept in the context.
// Strict handlers receive only the context. They use it to build absolute links to the caller.
// It holds the raw Host and the base URL: scheme, host and, in a town, "/<slug>".
// A link is the base plus a page path, nothing else.
type reqCtxKey struct{}

type reqInfo struct{ host, base string }

func withReq(ctx context.Context, host, base string) context.Context {
	return context.WithValue(ctx, reqCtxKey{}, reqInfo{host: host, base: base})
}

// hostFrom returns the raw request Host, with the port.
// Only the test sign-in host check and the browser-error log use it. Links use baseFrom.
func hostFrom(ctx context.Context) string {
	i, _ := ctx.Value(reqCtxKey{}).(reqInfo)
	return i.host
}

// baseFrom returns the base URL of the request.
// It is "https://harbormaster.boats/provincetown" in a town and "https://harbormaster.boats" at the root.
func baseFrom(ctx context.Context) string {
	i, _ := ctx.Value(reqCtxKey{}).(reqInfo)
	return i.base
}

// BaseMiddleware records the host and the base URL of the request.
// It runs after tenancy.Middleware, because the base carries the slug of the town.
func BaseMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		base := requestScheme(r) + "://" + r.Host
		if t, ok := tenancy.FromContext(r.Context()); ok {
			base += "/" + t.Slug
		}
		next.ServeHTTP(w, r.WithContext(withReq(r.Context(), r.Host, base)))
	})
}

// requestScheme returns "https" when the request used TLS.
// Railway ends TLS and sends X-Forwarded-Proto.
func requestScheme(r *http.Request) string {
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		return "https"
	}
	return "http"
}
