package api

import (
	"context"

	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// tenancy.Middleware keeps the request's public address in the context.
// Strict handlers receive only the context. They use it to build absolute links to the caller.

// hostFrom returns the raw request Host, with the port.
// Only the test sign-in host check and the browser-error log use it. Links use baseFrom.
func hostFrom(ctx context.Context) string { return tenancy.HostFromContext(ctx) }

// baseFrom returns the base URL for links that leave the app (emails, Stripe return URLs).
// It is "https://harbormaster.boats/provincetown" in a town and "https://harbormaster.boats" at the root.
// It comes from the configured platform host, never from the request's Host header.
func baseFrom(ctx context.Context) string { return tenancy.LinkBaseFromContext(ctx) }
