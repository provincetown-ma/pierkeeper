package tenancy

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/slug"
)

// Resolver maps a request to a tenant, or (nil,nil) for platform context.
type Resolver interface {
	Resolve(ctx context.Context, r *http.Request) (*Tenant, error)
}

// ErrNoSuchMunicipality says the first path segment is not a town, and the request asked the
// API (`/<unknown>/api/...`). Middleware answers it with 404 JSON. The API never answers HTML.
var ErrNoSuchMunicipality = errors.New("no such municipality")

// SlugLookup abstracts the DB lookup so the resolver is unit-testable.
type SlugLookup interface {
	TenantForSlug(ctx context.Context, slug string) (*Tenant, error)
}

// PathResolver resolves the town from the FIRST path segment, `/<slug>/...`, and strips the
// segment from the request path, so everything downstream routes as it did on a town host:
// `/provincetown/api/v1/map` routes as `/api/v1/map`, `/provincetown` as `/`. It is the ONLY
// code that reads the slug from the URL (convention #4). A reserved segment (reserved.go) is
// never looked up. Lookups are cached for `ttl` per slug, with a negative cache for unknown
// segments, because the resolver runs on every request. ttl 0 turns the cache off (tests).
type PathResolver struct {
	lookup SlugLookup
	ttl    time.Duration
	now    func() time.Time

	mu    sync.Mutex
	cache map[string]cacheEntry
}

type cacheEntry struct {
	tenant *Tenant
	until  time.Time
}

func NewPathResolver(lookup SlugLookup, ttl time.Duration) *PathResolver {
	return &PathResolver{lookup: lookup, ttl: ttl, now: time.Now, cache: map[string]cacheEntry{}}
}

// splitFirst returns the first path segment and the rest of the path with a leading slash.
// "/provincetown/api/v1/map" → ("provincetown", "/api/v1/map"); "/provincetown" → ("provincetown", "/").
func splitFirst(path string) (first, rest string) {
	p := strings.TrimPrefix(path, "/")
	if i := strings.IndexByte(p, '/'); i >= 0 {
		return p[:i], p[i:]
	}
	return p, "/"
}

func (p *PathResolver) Resolve(ctx context.Context, r *http.Request) (*Tenant, error) {
	first, rest := splitFirst(r.URL.Path)
	if first == "" || IsReserved(first) || !slug.Valid(first) {
		return nil, nil // platform context
	}
	t, err := p.cached(ctx, first)
	if err != nil {
		return nil, err
	}
	if t == nil {
		if next, _ := splitFirst(rest); next == "api" {
			return nil, ErrNoSuchMunicipality
		}
		return nil, nil // an unknown page path: the SPA decides what to show
	}
	r.URL.Path = rest
	r.URL.RawPath = "" // Go re-encodes from Path; no route needs an encoded slash
	return t, nil
}

func (p *PathResolver) cached(ctx context.Context, s string) (*Tenant, error) {
	if p.ttl <= 0 {
		return p.lookup.TenantForSlug(ctx, s)
	}
	now := p.now()
	p.mu.Lock()
	if e, ok := p.cache[s]; ok && now.Before(e.until) {
		p.mu.Unlock()
		return e.tenant, nil
	}
	p.mu.Unlock()
	t, err := p.lookup.TenantForSlug(ctx, s)
	if err != nil {
		return nil, err // never cache an error
	}
	p.mu.Lock()
	p.cache[s] = cacheEntry{tenant: t, until: now.Add(p.ttl)}
	p.mu.Unlock()
	return t, nil
}
