package tenancy

import (
	"context"
	"net/http"
	"strings"
)

// Resolver maps a request to a tenant, or (nil,nil) for platform context.
type Resolver interface {
	Resolve(ctx context.Context, r *http.Request) (*Tenant, error)
}

// HostLookup abstracts the DB lookup so the resolver is unit-testable.
type HostLookup interface {
	TenantForHost(ctx context.Context, host string) (*Tenant, error)
}

type HostResolver struct {
	lookup       HostLookup
	platformHost string
}

func NewHostResolver(lookup HostLookup, platformHost string) *HostResolver {
	return &HostResolver{lookup: lookup, platformHost: platformHost}
}

func hostname(raw string) string {
	if i := strings.IndexByte(raw, ':'); i >= 0 {
		raw = raw[:i]
	}
	return strings.ToLower(strings.TrimSpace(raw))
}

func (h *HostResolver) Resolve(ctx context.Context, r *http.Request) (*Tenant, error) {
	host := hostname(r.Host)
	if host == "" || host == hostname(h.platformHost) {
		return nil, nil // platform context
	}
	return h.lookup.TenantForHost(ctx, host)
}
