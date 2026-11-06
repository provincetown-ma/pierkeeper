package tenancy

import (
	"context"
	"net/http"
	"strings"
)

// BaseURL is a town's public base, "https://<platform host>/<slug>", or the platform root when
// slug is empty. It is the rule for a link built with no request at hand (a webhook, a worker,
// an email sent later). A development host (localhost, *.localhost, 127.0.0.1) is plain http.
// A request handler uses the request's own base instead (BaseFromContext).
func BaseURL(platformHost, slug string) string {
	h := platformHost
	if i := strings.IndexByte(h, ':'); i >= 0 {
		h = h[:i]
	}
	scheme := "https"
	if h == "localhost" || h == "127.0.0.1" || strings.HasSuffix(h, ".localhost") {
		scheme = "http"
	}
	base := scheme + "://" + platformHost
	if slug != "" {
		base += "/" + slug
	}
	return base
}

// The request's public address is kept in the context beside the tenant.
// It holds the raw Host and the base URL: scheme, host and, in a town, "/<slug>".
// A link is the base plus a page path, nothing else.
type reqCtxKey struct{}

type reqInfo struct{ host, base string }

// requestBase is the base URL of a request: scheme, host and, in a town, "/<slug>".
// Railway ends TLS and sends X-Forwarded-Proto, so that header also means https.
func requestBase(r *http.Request, t *Tenant) string {
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	base := scheme + "://" + r.Host
	if t != nil && t.Slug != "" {
		base += "/" + t.Slug
	}
	return base
}

// WithRequest stores the raw host and the base URL in the context.
// Middleware calls it. Tests call it to give a handler a base.
func WithRequest(ctx context.Context, host, base string) context.Context {
	return context.WithValue(ctx, reqCtxKey{}, reqInfo{host: host, base: base})
}

// BaseFromContext returns the base URL of the request.
// It is "https://harbormaster.boats/provincetown" in a town and "https://harbormaster.boats" at
// the root. It is empty when Middleware did not run.
func BaseFromContext(ctx context.Context) string {
	i, _ := ctx.Value(reqCtxKey{}).(reqInfo)
	return i.base
}

// HostFromContext returns the raw request Host, with the port.
// Only host checks and logs use it. Links use BaseFromContext.
func HostFromContext(ctx context.Context) string {
	i, _ := ctx.Value(reqCtxKey{}).(reqInfo)
	return i.host
}
