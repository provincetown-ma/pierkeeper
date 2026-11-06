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

// The request's public address is kept in the context beside the tenant. It holds three values:
//   - host: the raw Host of the request.
//   - base: the request base, built from the request's Host and X-Forwarded-Proto.
//   - linkBase: the base for links that leave the app, built from the configured platform host.
//
// A caller controls the Host and X-Forwarded-Proto headers. An emailed link that used them could
// send a token to a host of the caller's choice. So an emailed link always uses linkBase.
type reqCtxKey struct{}

type reqInfo struct{ host, base, linkBase string }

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

// WithRequest stores the raw host, the request base and the link base in the context.
// Middleware calls it. Tests call it to give a handler a base.
func WithRequest(ctx context.Context, host, base, linkBase string) context.Context {
	return context.WithValue(ctx, reqCtxKey{}, reqInfo{host: host, base: base, linkBase: linkBase})
}

// linkBaseFor is the base for links that leave the app. It comes from the configured platform
// host, never from the request. With no platform host (some tests), it is the request base.
func linkBaseFor(platformHost, requestBase string, t *Tenant) string {
	if platformHost == "" {
		return requestBase
	}
	slug := ""
	if t != nil {
		slug = t.Slug
	}
	return BaseURL(platformHost, slug)
}

// BaseFromContext returns the request base, built from the request's own Host.
// It is "https://harbormaster.boats/provincetown" in a town and "https://harbormaster.boats" at
// the root. It is empty when Middleware did not run. Only the page head (og:url, og:image) uses
// it. A link that carries a token uses LinkBaseFromContext.
func BaseFromContext(ctx context.Context) string {
	i, _ := ctx.Value(reqCtxKey{}).(reqInfo)
	return i.base
}

// LinkBaseFromContext returns the base for links that leave the app (emails, Stripe return
// URLs). It is built from the configured platform host and the town's slug, so a forged Host
// header cannot change it. It is empty when Middleware did not run.
func LinkBaseFromContext(ctx context.Context) string {
	i, _ := ctx.Value(reqCtxKey{}).(reqInfo)
	return i.linkBase
}

// HostFromContext returns the raw request Host, with the port.
// Only host checks and logs use it. Links use BaseFromContext.
func HostFromContext(ctx context.Context) string {
	i, _ := ctx.Value(reqCtxKey{}).(reqInfo)
	return i.host
}
