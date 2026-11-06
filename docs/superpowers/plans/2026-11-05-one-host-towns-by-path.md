# One host, towns by path — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve every municipality under one host at `/<slug>` (for example `harbormaster.boats/provincetown`), with one session and sign-in at the root, and remove the per-town hostnames and the cross-host handoff.

**Architecture:** A path resolver in `internal/tenancy` reads the first path segment, sets the tenant and strips the segment, so handlers, the API contract and the page routes stay as they are. The web app reads the same segment, mounts React Router with that base path and points the API client at `/<slug>/api/v1`. Links that leave the app build from a municipality base URL instead of a host. One migration drops `tenant_domains` and `auth_handoff_tokens`.

**Spec:** `docs/superpowers/specs/2026-11-05-one-host-towns-by-path-design.md`. Issue #263.

**Tech stack:** Go 1.2x, chi, sqlc, oapi-codegen, golang-migrate, PostGIS (tests), React 19, React Router 7, openapi-fetch, Vitest + RTL + MSW, Playwright (smoke).

**Rules that apply to every task** (AGENTS.md):
- Work on `staging` or a short-lived branch merged into `staging`. Stage your own paths by name. Never `git add -A`.
- Every change ships its tests in the same commit. Coverage never goes down.
- OpenAPI first, then `make generate`. SQL only in `backend/queries/`, then `sqlc generate`. A schema change is a migration, then `make schema` and commit `backend/internal/db/schema.sql`.
- Write in Simplified Technical English: short sentences, active voice.
- Before the push to `staging`: commit, run `scripts/check.sh` on the clean tree, then push. Never `--no-verify`.
- Backend tests need PostGIS: Docker, or `HARBOR_TEST_DATABASE_URL`. Run one package with `cd backend && go test ./internal/<pkg>/ -run <Name> -count=1`.
- Web tests: `pnpm --filter web exec vitest run <path>`. Type check: `pnpm --filter web exec tsc --noEmit -p .`.

**Phases:** 1 server resolution (tasks 1–7) · 2 data and contract (8–11) · 3 web (12–17) · 4 links that leave the app (18–19) · 5 previews, deployment, docs (20–22).

---

## Phase 1 — the server resolves the town from the path

### Task 1: the reserved first segments

**Files:**
- Create: `backend/internal/tenancy/reserved.go`
- Create: `backend/internal/tenancy/reserved_test.go`

- [ ] **Step 1: Write the failing test**

```go
// backend/internal/tenancy/reserved_test.go
package tenancy

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestIsReserved(t *testing.T) {
	for _, s := range []string{"api", "login", "admin", "assets", "og-image.png", "www"} {
		if !IsReserved(s) {
			t.Fatalf("%q must be reserved", s)
		}
	}
	for _, s := range []string{"provincetown", "wellfleet", "gloucester", ""} {
		if IsReserved(s) {
			t.Fatalf("%q must not be reserved", s)
		}
	}
}

// Every first segment of a web route is reserved, so a municipality's slug can never shadow a
// page. The test reads web/src/App.tsx as text, like web/src/map/oneMap.test.ts reads sources.
func TestEveryWebRouteFirstSegmentIsReserved(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "..", "..", "web", "src", "App.tsx"))
	if err != nil {
		t.Fatalf("read App.tsx: %v", err)
	}
	re := regexp.MustCompile(`path="/([^/"]+)`)
	seen := map[string]bool{}
	for _, m := range re.FindAllStringSubmatch(string(src), -1) {
		seg := m[1]
		if strings.HasPrefix(seg, ":") || seen[seg] {
			continue
		}
		seen[seg] = true
		if !IsReserved(seg) {
			t.Errorf("web route first segment %q is not in tenancy.Reserved", seg)
		}
	}
	if len(seen) == 0 {
		t.Fatal("no routes found in App.tsx; the regexp is wrong")
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/tenancy/ -run 'TestIsReserved|TestEveryWebRoute' -count=1`
Expected: FAIL, `undefined: IsReserved`.

- [ ] **Step 3: Write the reserved list**

```go
// backend/internal/tenancy/reserved.go
package tenancy

// Reserved lists every first path segment a municipality's slug may not use: the root pages,
// the server's own paths, and names kept for later. web/src/tenant/reserved.ts holds the same
// list for the browser; reserved_test.go and web/src/tenant/reserved.test.ts keep them equal.
var Reserved = []string{
	// the server
	"api", "assets", "fonts", "oidc", "og-image.png",
	// sign-in, at the root only
	"login", "register", "set-password", "reset", "verify-email",
	// the pages of a town and of the root
	"admin", "account", "applications", "permits", "invoices", "checkout",
	"available", "apply", "inventory", "waitlists",
	"municipalities", "platform", "compliance",
	// kept for later pages and for safety
	"www", "staging", "app", "harbor", "harbormaster", "harbors", "towns", "chart", "about",
	"help", "docs", "static", "new", "t", "product", "people", "insurance", "vessels",
	"messages", "payments", "accounting", "issue", "sell", "activity", "setup",
	"inventory-records",
}

var reserved = func() map[string]struct{} {
	m := make(map[string]struct{}, len(Reserved))
	for _, s := range Reserved {
		m[s] = struct{}{}
	}
	return m
}()

// IsReserved reports whether a first path segment belongs to the platform, not to a town.
func IsReserved(segment string) bool {
	_, ok := reserved[segment]
	return ok
}
```

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./internal/tenancy/ -run 'TestIsReserved|TestEveryWebRoute' -count=1`
Expected: PASS.

- [ ] **Step 5: The route table's first segments are reserved too**

`tenancy` cannot import `webui` (webui imports tenancy), so this check lives in
`backend/internal/webui/embed_test.go`:

```go
func TestEveryRouteTableFirstSegmentIsReserved(t *testing.T) {
	for _, rt := range routeTable {
		if first := rt.pattern[0]; !tenancy.IsReserved(first) {
			t.Errorf("routeTable entry %v: first segment %q is not reserved", rt.pattern, first)
		}
	}
}
```

Run: `cd backend && go test ./internal/webui/ -run TestEveryRouteTable -count=1` → PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/tenancy/reserved.go backend/internal/tenancy/reserved_test.go backend/internal/webui/embed_test.go
git commit -m "feat(tenancy): the reserved first path segments

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 2: the path resolver

> Built as commits 1a1800f and 3ac878e. The review added two bounds to the code below:
> `maxSlugLen = 80` (a longer first segment is never looked up) and `maxCacheEntries = 1024`
> (a full cache drops expired entries, then stores nothing new), and `RawPath` is stripped
> with the same segment instead of cleared. The tests cover both.

**Files:**
- Modify: `backend/internal/tenancy/resolver.go` (replace `HostResolver`)
- Modify: `backend/internal/tenancy/resolver_test.go` (replace the host tests)

- [ ] **Step 1: Write the failing tests**

Replace the whole file:

```go
// backend/internal/tenancy/resolver_test.go
package tenancy

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
)

type fakeSlugs struct {
	bySlug map[string]*Tenant
	calls  int
	err    error
}

func (f *fakeSlugs) TenantForSlug(_ context.Context, slug string) (*Tenant, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	return f.bySlug[slug], nil
}

func TestPathResolver(t *testing.T) {
	ptown := &Tenant{ID: uuid.New(), Slug: "provincetown", Name: "Provincetown"}
	lookup := &fakeSlugs{bySlug: map[string]*Tenant{"provincetown": ptown}}
	r := NewPathResolver(lookup, 0)

	cases := []struct {
		name, path string
		want       *Tenant
		wantPath   string
		wantErr    error
	}{
		{"town api", "/provincetown/api/v1/map", ptown, "/api/v1/map", nil},
		{"town page", "/provincetown/admin/harbor", ptown, "/admin/harbor", nil},
		{"bare town", "/provincetown", ptown, "/", nil},
		{"bare town with slash", "/provincetown/", ptown, "/", nil},
		{"root", "/", nil, "/", nil},
		{"root api", "/api/v1/health", nil, "/api/v1/health", nil},
		{"reserved page", "/login", nil, "/login", nil},
		{"unknown page", "/nowhere/apply", nil, "/nowhere/apply", nil},
		{"unknown api is 404", "/nowhere/api/v1/tenant", nil, "/nowhere/api/v1/tenant", ErrNoSuchMunicipality},
		{"not a slug", "/Provincetown/api/v1/map", nil, "/Provincetown/api/v1/map", nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "http://harbor.app"+c.path, nil)
			got, err := r.Resolve(context.Background(), req)
			if !errors.Is(err, c.wantErr) {
				t.Fatalf("err = %v, want %v", err, c.wantErr)
			}
			if got != c.want {
				t.Fatalf("tenant = %v, want %v", got, c.want)
			}
			if req.URL.Path != c.wantPath {
				t.Fatalf("path = %q, want %q", req.URL.Path, c.wantPath)
			}
		})
	}
}

func TestPathResolverNeverLooksUpAReservedSegment(t *testing.T) {
	lookup := &fakeSlugs{bySlug: map[string]*Tenant{}}
	r := NewPathResolver(lookup, 0)
	for _, p := range []string{"/login", "/api/v1/map", "/admin/municipalities", "/assets/x.js"} {
		req := httptest.NewRequest("GET", "http://harbor.app"+p, nil)
		if _, err := r.Resolve(context.Background(), req); err != nil {
			t.Fatal(err)
		}
	}
	if lookup.calls != 0 {
		t.Fatalf("lookup called %d times for reserved segments", lookup.calls)
	}
}

func TestPathResolverReportsADatabaseError(t *testing.T) {
	boom := errors.New("boom")
	r := NewPathResolver(&fakeSlugs{err: boom}, 0)
	req := httptest.NewRequest("GET", "http://harbor.app/provincetown/api/v1/map", nil)
	if _, err := r.Resolve(context.Background(), req); !errors.Is(err, boom) {
		t.Fatalf("err = %v, want the database error", err)
	}
}

func TestPathResolverCachesForTheDuration(t *testing.T) {
	ptown := &Tenant{ID: uuid.New(), Slug: "provincetown"}
	lookup := &fakeSlugs{bySlug: map[string]*Tenant{"provincetown": ptown}}
	now := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC)
	r := NewPathResolver(lookup, time.Minute)
	r.now = func() time.Time { return now }

	resolve := func(p string) {
		req := httptest.NewRequest("GET", "http://harbor.app"+p, nil)
		if _, err := r.Resolve(context.Background(), req); err != nil && !errors.Is(err, ErrNoSuchMunicipality) {
			t.Fatal(err)
		}
	}
	resolve("/provincetown/api/v1/map")
	resolve("/provincetown/apply")
	if lookup.calls != 1 {
		t.Fatalf("calls = %d, want 1 (cached)", lookup.calls)
	}
	// An unknown slug is cached too (negative cache).
	resolve("/nowhere/api/v1/map")
	resolve("/nowhere/api/v1/map")
	if lookup.calls != 2 {
		t.Fatalf("calls = %d, want 2", lookup.calls)
	}
	now = now.Add(61 * time.Second)
	resolve("/provincetown/apply")
	if lookup.calls != 3 {
		t.Fatalf("calls = %d, want 3 after the cache expired", lookup.calls)
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/tenancy/ -run TestPathResolver -count=1`
Expected: FAIL, `undefined: NewPathResolver`.

- [ ] **Step 3: Write the resolver**

Replace the whole of `backend/internal/tenancy/resolver.go`:

```go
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
```

Delete `HostResolver`, `HostLookup`, `NewHostResolver` and `hostname` (they were in this file).

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./internal/tenancy/ -count=1`
Expected: PASS. Other packages do not compile yet (they call `NewHostResolver`); task 3 fixes them.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/tenancy/resolver.go backend/internal/tenancy/resolver_test.go
git commit -m "feat(tenancy): resolve the town from the first path segment

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 3: the middleware answers 404 for an unknown town's API, and the lookup reads by slug

**Files:**
- Modify: `backend/internal/tenancy/middleware.go`
- Create: `backend/internal/tenancy/middleware_test.go`
- Modify: `backend/internal/api/server.go:102-119` (`Lookup`)
- Modify: `backend/cmd/server/main.go:222` (the resolver)
- Modify: every test that calls `tenancy.NewHostResolver`: `backend/internal/api/auth_e2e_test.go`, `map_e2e_test.go`, `reset_capture_integration_test.go`, `security_headers_test.go`, `server_test.go`, `stripe_webhook_e2e_test.go`

- [ ] **Step 1: Write the failing middleware test**

```go
// backend/internal/tenancy/middleware_test.go
package tenancy

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

type errResolver struct{ err error }

func (e errResolver) Resolve(context.Context, *http.Request) (*Tenant, error) { return nil, e.err }

func TestMiddlewareAnswers404JSONForAnUnknownTownAPI(t *testing.T) {
	h := Middleware(errResolver{ErrNoSuchMunicipality})(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("the handler must not run")
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/nowhere/api/v1/tenant", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content type = %q", ct)
	}
	if rec.Body.String() != `{"message":"No such municipality."}` {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestMiddlewareKeeps502ForAnyOtherError(t *testing.T) {
	h := Middleware(errResolver{errors.New("db down")})(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/provincetown/api/v1/map", nil))
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d", rec.Code)
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/tenancy/ -run TestMiddleware -count=1`
Expected: FAIL on the 404 case (today every error is 502).

- [ ] **Step 3: Change the middleware**

In `backend/internal/tenancy/middleware.go`, replace `Middleware`:

```go
// Middleware resolves the tenant once and stores it in context. It never rejects a page
// request; downstream RequireTenant guards tenant-only routes. The one refusal it writes
// itself is an API call under an unknown town, `/<unknown>/api/...` (ErrNoSuchMunicipality):
// 404 JSON, so the API never falls through to the SPA's HTML. tenancy cannot import api
// (import cycle), so it writes the ErrorResponse shape by hand.
func Middleware(r Resolver) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			t, err := r.Resolve(req.Context(), req)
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
			next.ServeHTTP(w, req.WithContext(WithTenant(req.Context(), t)))
		})
	}
}
```

Add `"errors"` to the imports.

- [ ] **Step 4: Change the lookup to read by slug**

In `backend/internal/api/server.go`, replace `TenantForHost`:

```go
// TenantForSlug is the PathResolver's lookup: a municipality by its slug, the first segment of
// its URLs. Unknown → (nil, nil); a database error surfaces so the middleware answers 502.
func (l *Lookup) TenantForSlug(ctx context.Context, slug string) (*tenancy.Tenant, error) {
	row, err := l.store.Queries().GetTenantBySlug(ctx, slug)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &tenancy.Tenant{
		ID:           row.ID,
		Slug:         row.Slug,
		Name:         row.Name,
		PrimaryColor: row.PrimaryColor,
		LogoURL:      row.LogoUrl,
	}, nil
}
```

In `backend/cmd/server/main.go` line 222:

```go
	resolver := tenancy.NewPathResolver(api.NewLookup(store), time.Minute)
```

- [ ] **Step 5: Point the tests at the new resolver**

In each of the six test files, replace `tenancy.NewHostResolver(api.NewLookup(store), "harbor.app")` with `tenancy.NewPathResolver(api.NewLookup(store), 0)`. The two tests with no database (`security_headers_test.go`, `reset_capture_integration_test.go`) must not pass `nil`: the resolver calls the lookup for any first segment that is not reserved, and a nil lookup panics. Add to `security_headers_test.go`:

```go
// noTowns is a lookup with no municipalities, for router tests that have no database.
type noTowns struct{}

func (noTowns) TenantForSlug(context.Context, string) (*tenancy.Tenant, error) { return nil, nil }
```

and use `tenancy.NewPathResolver(noTowns{}, 0)` in both files (they are in the same package).

Run: `cd backend && go vet ./... && go test ./internal/tenancy/ -count=1`
Expected: vet passes; the tenancy tests pass. The end-to-end tests still send host-based requests and fail until task 6.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/tenancy/middleware.go backend/internal/tenancy/middleware_test.go backend/internal/api/server.go backend/cmd/server/main.go backend/internal/api/auth_e2e_test.go backend/internal/api/map_e2e_test.go backend/internal/api/reset_capture_integration_test.go backend/internal/api/security_headers_test.go backend/internal/api/server_test.go backend/internal/api/stripe_webhook_e2e_test.go
git commit -m "feat(tenancy): 404 JSON for an unknown town's API; the lookup reads by slug

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 4: the request base in the context

**Files:**
- Modify: `backend/internal/api/httpctx.go`
- Create: `backend/internal/api/httpctx_test.go`
- Modify: `backend/internal/api/router.go:67-70` (middleware order)
- Modify: `backend/internal/tenancy/resolver.go` (export `PagePath`), `resolver_test.go`
- Modify: `backend/internal/api/security_headers.go`, `security_headers_test.go`

- [ ] **Step 1: Write the failing test**

```go
// backend/internal/api/httpctx_test.go
package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

func TestBaseMiddleware(t *testing.T) {
	var gotHost, gotBase string
	h := BaseMiddleware(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		gotHost, gotBase = hostFrom(r.Context()), baseFrom(r.Context())
	}))
	t.Run("root over http", func(t *testing.T) {
		r := httptest.NewRequest("GET", "http://harbor.app/login", nil)
		h.ServeHTTP(httptest.NewRecorder(), r)
		if gotHost != "harbor.app" || gotBase != "http://harbor.app" {
			t.Fatalf("host %q base %q", gotHost, gotBase)
		}
	})
	t.Run("town behind TLS termination", func(t *testing.T) {
		r := httptest.NewRequest("GET", "http://harbormaster.boats/api/v1/map", nil)
		r.Header.Set("X-Forwarded-Proto", "https")
		r = r.WithContext(tenancy.WithTenant(r.Context(), &tenancy.Tenant{Slug: "provincetown"}))
		h.ServeHTTP(httptest.NewRecorder(), r)
		if gotBase != "https://harbormaster.boats/provincetown" {
			t.Fatalf("base %q", gotBase)
		}
	})
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/api/ -run TestBaseMiddleware -count=1`
Expected: FAIL, `undefined: BaseMiddleware`.

- [ ] **Step 3: Write the middleware**

Replace `backend/internal/api/httpctx.go`:

```go
package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// The request's public address, stashed in context so strict handlers (which receive only
// ctx) can build absolute links back to the caller: the raw Host, and the BASE URL — scheme,
// host and, in a town, "/<slug>". A link is base + a page path, nothing else.
type reqCtxKey struct{}

type reqInfo struct{ host, base string }

func withReq(ctx context.Context, host, base string) context.Context {
	return context.WithValue(ctx, reqCtxKey{}, reqInfo{host: host, base: base})
}

// hostFrom returns the raw request Host (with port). Only the test sign-in's host check and
// the browser-error log use it; links use baseFrom.
func hostFrom(ctx context.Context) string {
	i, _ := ctx.Value(reqCtxKey{}).(reqInfo)
	return i.host
}

// baseFrom returns the request's base URL: "https://harbormaster.boats/provincetown" in a
// town, "https://harbormaster.boats" at the root.
func baseFrom(ctx context.Context) string {
	i, _ := ctx.Value(reqCtxKey{}).(reqInfo)
	return i.base
}

// BaseMiddleware records the request's host and base URL. It runs AFTER tenancy.Middleware,
// because the base carries the town's slug.
func BaseMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		base := requestScheme(r) + "://" + r.Host
		if t, ok := tenancy.FromContext(r.Context()); ok {
			base += "/" + t.Slug
		}
		next.ServeHTTP(w, r.WithContext(withReq(r.Context(), r.Host, base)))
	})
}

// requestScheme: Railway terminates TLS and forwards X-Forwarded-Proto.
func requestScheme(r *http.Request) string {
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		return "https"
	}
	return "http"
}
```

In `backend/internal/api/router.go`, remove the line `r.Use(HostMiddleware)` and add `r.Use(BaseMiddleware)` directly after `r.Use(tenancy.Middleware(resolver))`.

- [ ] **Step 3b: the security headers see the page path, not the town prefix**

`securityHeaders` (`backend/internal/api/security_headers.go`) runs FIRST in the chain on purpose: it protects token links before any redirect. So it sees `/provincetown/api/v1/auth/csrf` with the town still in front, and its prefix tests miss. Export one helper from `tenancy` and use it there.

In `backend/internal/tenancy/resolver.go`, pull the shape test out of `Resolve` into `townShaped(first string) bool` (not empty, not reserved, at most `maxSlugLen`, `slug.Valid`), use it in `Resolve`, and add:

```go
// PagePath returns the path without a leading segment that has the shape of a town. It does
// not look the segment up. Middleware that runs before the resolver uses it to test a page
// path: `/provincetown/set-password` and `/set-password` are the same page.
func PagePath(path string) string {
	first, rest := splitFirst(path)
	if townShaped(first) {
		return rest
	}
	return path
}
```

Test in `resolver_test.go` (`TestPagePath`): `/provincetown/set-password` → `/set-password`; `/provincetown` → `/`; `/set-password` unchanged; `/api/v1/auth/csrf` unchanged; `/Provincetown/x` unchanged.

In `security_headers.go`, set `p := tenancy.PagePath(r.URL.Path)` and test `authAPI` and the three token pages against `p`. In `security_headers_test.go` add rows: `{"town csrf token", "GET", "/provincetown/api/v1/auth/csrf", "harbor.example", 200, "no-referrer", "no-store"}` and `{"town password page", "GET", "/provincetown/set-password?token=secret", "harbor.example", 200, "strict-origin", "no-store"}` (the router in that test has no towns, so both answer the SPA page or the root API; the headers are what the rows check — confirm the status each row actually gets and write that number).

- [ ] **Step 4: Run the tests**

Run: `cd backend && go vet ./... && go test ./internal/api/ -run TestBaseMiddleware -count=1`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/api/httpctx.go backend/internal/api/httpctx_test.go backend/internal/api/router.go backend/internal/tenancy/resolver.go backend/internal/tenancy/resolver_test.go backend/internal/api/security_headers.go backend/internal/api/security_headers_test.go
git commit -m "feat(api): the request base URL in the context; security headers see the page path

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 5: every other host redirects to the platform host

**Files:**
- Modify: `backend/internal/api/canonical_host.go`
- Modify: `backend/internal/api/canonical_host_test.go`
- Modify: `backend/internal/api/router.go:23,59` (`NewRouter` signature)
- Modify: `backend/internal/config/config.go` (remove `CanonicalHostAliases`)
- Modify: `backend/cmd/server/main.go:223`
- Modify: `backend/internal/api/security_headers_test.go:15` and every other `NewRouter(` call in tests (`auth_e2e_test.go:162`, `reset_capture_integration_test.go:87`, `map_e2e_test.go:162`, `server_test.go:87`, `stripe_webhook_e2e_test.go:91`)

- [ ] **Step 1: Rewrite the test**

Replace `backend/internal/api/canonical_host_test.go`:

```go
package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRedirectToPlatformHost(t *testing.T) {
	reached := false
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reached = true
		w.WriteHeader(http.StatusOK)
	})
	serve := func(h http.Handler, method, target, host string) *httptest.ResponseRecorder {
		reached = false
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(method, target, nil)
		req.Host = host
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("no platform host configured leaves every host alone", func(t *testing.T) {
		h := redirectToPlatformHost("")(next)
		for _, host := range []string{"harbormaster.boats", "provincetown.harbormaster.boats", "anything.test"} {
			if rec := serve(h, http.MethodGet, "/", host); !reached || rec.Code != http.StatusOK {
				t.Fatalf("%s: want pass-through, got %d", host, rec.Code)
			}
		}
	})

	h := redirectToPlatformHost("harbormaster.boats")(next)

	t.Run("the platform host and development hosts pass", func(t *testing.T) {
		for _, host := range []string{"harbormaster.boats", "HarborMaster.boats:443", "localhost:8080", "provincetown.localhost:5173", "127.0.0.1:8080", "web.railway.internal"} {
			if rec := serve(h, http.MethodGet, "/provincetown/apply", host); !reached {
				t.Fatalf("%s must not be redirected, got %d", host, rec.Code)
			}
		}
	})

	t.Run("an old town host GET gets a 301 keeping path and query", func(t *testing.T) {
		rec := serve(h, http.MethodGet, "/apply/mooring-permit?ref=abc", "provincetown.harbormaster.boats")
		if reached || rec.Code != http.StatusMovedPermanently {
			t.Fatalf("reached=%v code=%d", reached, rec.Code)
		}
		if got := rec.Header().Get("Location"); got != "https://harbormaster.boats/apply/mooring-permit?ref=abc" {
			t.Fatalf("Location = %q", got)
		}
	})

	t.Run("a POST gets a 308", func(t *testing.T) {
		if rec := serve(h, http.MethodPost, "/api/v1/auth/login", "www.harbormaster.boats"); rec.Code != http.StatusPermanentRedirect {
			t.Fatalf("code = %d", rec.Code)
		}
	})

	t.Run("the health check passes on any host", func(t *testing.T) {
		if rec := serve(h, http.MethodGet, "/api/v1/health", "healthcheck.railway.app"); !reached || rec.Code != http.StatusOK {
			t.Fatalf("health: reached=%v code=%d", reached, rec.Code)
		}
	})
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/api/ -run TestRedirectToPlatformHost -count=1`
Expected: FAIL, `undefined: redirectToPlatformHost`.

- [ ] **Step 3: Write the redirect**

Replace the body of `backend/internal/api/canonical_host.go` (keep `hostOnly`):

```go
// redirectToPlatformHost sends every request that does not arrive at the platform host to it.
//
// There is ONE host: every town lives under a path of it, and the session cookie belongs to
// it. The old town subdomains still point at this server through the wildcard DNS records
// until Railway and DNS are cleaned up, so they redirect here, with the same path and query
// (old links need not survive: the product has not launched).
//
// Exempt: development hosts (localhost, *.localhost, 127.0.0.1, *.railway.internal) and the
// health check path, which Railway calls with its own Host header and must get 200.
//
// platformHost empty ⇒ no redirects (a value, never a branch on the environment's name).
// 301 for GET/HEAD (cacheable), 308 otherwise (keeps the method and body).
func redirectToPlatformHost(platformHost string) func(http.Handler) http.Handler {
	canonical := hostOnly(platformHost)
	return func(next http.Handler) http.Handler {
		if canonical == "" {
			return next
		}
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := hostOnly(r.Host)
			if h == canonical || isDevHost(h) || r.URL.Path == "/api/v1/health" {
				next.ServeHTTP(w, r)
				return
			}
			target := *r.URL
			target.Scheme, target.Host = "https", canonical
			code := http.StatusPermanentRedirect
			if r.Method == http.MethodGet || r.Method == http.MethodHead {
				code = http.StatusMovedPermanently
			}
			http.Redirect(w, r, target.String(), code) // #nosec G710 -- the host is the configured PLATFORM_HOST, not the request
		})
	}
}

func isDevHost(h string) bool {
	return h == "localhost" || h == "127.0.0.1" || strings.HasSuffix(h, ".localhost") || strings.HasSuffix(h, ".railway.internal")
}
```

- [ ] **Step 4: Change the router signature and the config**

`backend/internal/api/router.go` line 23: remove the last parameter, `canonicalAliases []string`, and rename `canonicalHost` to `platformHost`. Line 59: `r.Use(redirectToPlatformHost(platformHost))`.

`backend/internal/config/config.go`: delete the `CanonicalHostAliases` field (lines 36-39) and its `Load` line (107).

`backend/cmd/server/main.go` line 223: `handler := api.NewRouter(server, resolver, sessions, store, cfg.AllowedOrigins, cfg.EnvironmentBanner, cfg.PlatformHost)`.

In the six test files, drop the last argument of each `NewRouter(` call. In `security_headers_test.go` the call becomes `NewRouter(s, tenancy.NewPathResolver(noTowns{}, 0), sessions, nil, nil, "", "harbor.example")`; its "normal redirect" and "canonical token redirect" rows (host `www.harbor.example`) still expect 301.

- [ ] **Step 5: Run the tests**

Run: `cd backend && go vet ./... && go test ./internal/api/ -run 'TestRedirectToPlatformHost|TestSecurityHeaders' -count=1`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/api/canonical_host.go backend/internal/api/canonical_host_test.go backend/internal/api/router.go backend/internal/config/config.go backend/cmd/server/main.go backend/internal/api/security_headers_test.go backend/internal/api/auth_e2e_test.go backend/internal/api/reset_capture_integration_test.go backend/internal/api/map_e2e_test.go backend/internal/api/server_test.go backend/internal/api/stripe_webhook_e2e_test.go
git commit -m "feat(api): every other host redirects to the platform host

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 6: the end-to-end tests address a town by its path

The largest mechanical step. Today `client(t, host)` sets the URL's host; the tests name towns by host strings (`"provincetown.localhost"`, `"gloucester.localhost"`, `"harbor.app"` for the root). The tests' tenants have the slugs `ptown` and `glou` (auth env) or `ptown` and `gloucester` (isolation test). The `tenant_domains` inserts stay until task 8 drops the table.

**Files:**
- Modify: `backend/internal/api/auth_e2e_test.go:197-207` and `map_e2e_test.go:209-219` (the two `client` helpers)
- Modify: every `backend/internal/api/*_test.go` that names a host
- Modify: `backend/internal/api/server_test.go:91-125`

- [ ] **Step 1: Change the two client helpers**

In `auth_e2e_test.go` and `map_e2e_test.go`, the helper takes a town slug ("" for the root) and builds the base from the one host:

```go
// client routes all requests to the test server. `town` is a municipality's slug ("" for the
// platform root); every request goes to ONE host, http://harbor.app/<town>, as in production.
// Each client has its own cookie jar, so two clients are two browsers.
func (e *env) client(t *testing.T, town string) *client {
	jar, _ := cookiejar.New(nil)
	addr := e.addr
	hc := &http.Client{
		Jar: jar,
		Transport: &http.Transport{DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "tcp", addr)
		}},
	}
	base := "http://harbor.app"
	if town != "" {
		base += "/" + town
	}
	return &client{t: t, base: base, http: hc}
}
```

Do the same for `(e *mapEnv) client`.

- [ ] **Step 2: Rename the host strings to slugs, file by file**

A host string maps to the slug that OWNS it in that file, and the same host belongs to
different slugs in different files. Never run one blanket sed. For each test file, read its
`INSERT INTO tenants` and `INSERT INTO tenant_domains` statements (or the shared env it uses:
`setupAPI` in `auth_e2e_test.go` seeds `ptown` + `glou`; `setupMapAPI` in `map_e2e_test.go`
seeds `ptown`), then replace. The bindings today:

| Host string | Slug | Files |
|---|---|---|
| `"provincetown.localhost"` | `"ptown"` | every file (both shared envs) |
| `"gloucester.localhost"` | `"glou"` | `auth_e2e`, `cross_municipality_apply_e2e`, `vessel_conversations_e2e`, `vessel_photos_e2e` |
| `"gloucester.localhost"` | `"gloucester"` | `admin_navigation_e2e`, `permit_types_e2e`, `vessel_records_e2e` (confirm in the file) |
| `"gloucester.localhost"` | `"glouc"` | `insurance_extract_e2e` |
| `"empty.localhost"` | the slug of the empty tenant in `test_login_e2e_test.go:170` (read it) | `test_login_e2e` |
| `"other14.localhost"` | `"other14"` | `vessel_create_admin_e2e` |
| `"newport.localhost"` | removed in task 9 | `platform_e2e` |
| `"harbor.app"` and `"localhost"` as a client's town | `""` (the root) | every file; `admin_navigation_e2e_test.go:150` |

Before any sed, list every `"harbor.app"` so you know what it will touch:
`grep -n '"harbor\.app"' *_test.go`. Two uses are NOT a client's town and must keep their
value: the `config.TestLogin{... PlatformHost: "harbor.app" ...}` fixtures in
`test_login_handlers_test.go:25` and `test_login_e2e_test.go:24` (an empty platform host
fails `config.TestLogin.Validate` and the test sign-in never matches). Exclude those two files
from the `harbor.app` sed and edit their other `"harbor.app"` uses by hand. The rest are
client towns (`const apex = "harbor.app"` in 7 files, `host = "harbor.app"` and
`lockAt("harbor.app", …)` in `auth_e2e_test.go`) and correctly become `""`. The
`req.Host = "harbor.app"` lines in `server_test.go:91,121` and `stripe_webhook_e2e_test.go:100`
are deleted, not left as `req.Host = ""`.

Run the common replacement, then handle each exception by hand:

```bash
cd backend/internal/api
sed -i '' 's/"provincetown\.localhost"/"ptown"/g' *_test.go
for f in $(ls *_test.go | grep -v '^test_login_'); do sed -i '' 's/"harbor\.app"/""/g' "$f"; done
for f in auth_e2e_test.go cross_municipality_apply_e2e_test.go vessel_conversations_e2e_test.go vessel_photos_e2e_test.go; do sed -i '' 's/"gloucester\.localhost"/"glou"/g' "$f"; done
for f in admin_navigation_e2e_test.go permit_types_e2e_test.go vessel_records_e2e_test.go; do sed -i '' 's/"gloucester\.localhost"/"gloucester"/g' "$f"; done
sed -i '' 's/"gloucester\.localhost"/"glouc"/g' insurance_extract_e2e_test.go
sed -i '' 's/"other14\.localhost"/"other14"/g' vessel_create_admin_e2e_test.go
grep -n '\.localhost\|harbor\.app\|"localhost"' *_test.go
```

Read every line the last grep prints and fix it by hand. A request built with `httptest.NewRequest("GET", "http://provincetown.localhost/api/v1/tenant", nil)` plus `req.Host = ...` becomes `httptest.NewRequest("GET", "http://harbor.app/ptown/api/v1/tenant", nil)` with no `req.Host` line (`server_test.go`). `e.client(t, "localhost")` becomes `e.client(t, "")`. An email address such as `ops@harbor.app` keeps its text (the sed matched only a quoted whole string). Any assertion on a link such as `http://provincetown.localhost/reset` expects `http://harbor.app/ptown/reset` once task 18 lands; mark each with `// TODO(task 18)` and change it in task 18.

- [ ] **Step 3: Build and run the api package**

Run: `cd backend && go vet ./internal/api/ && go test ./internal/api/ -count=1 -timeout 30m 2>&1 | tail -40`
Expected: the suite compiles. Tests that depend on a host-based link or on the handoff still fail; list them. Every failure must be one of: a link assertion marked in step 2, a handoff test (`TestAuthHandoff*`, the handoff parts of `test_login_e2e_test.go`), or the platform console's domain assertions (`platform_e2e_test.go`). Anything else is a bug in this task: fix it now.

- [ ] **Step 4: Commit**

```bash
git add backend/internal/api/*_test.go
git commit -m "test(api): the end-to-end tests address a town by its path

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 7: the page head and the preview image use the town's base

**Files:**
- Modify: `backend/internal/webui/embed.go:61-67,192-214`
- Modify: `backend/internal/webui/embed_test.go`

- [ ] **Step 1: Change the tests**

In `embed_test.go`, `renderHead`'s second argument becomes the BASE (origin + `/<slug>` in a town). Update each call and expectation:

```go
func TestRenderHeadTenant(t *testing.T) {
	tn := &tenancy.Tenant{Name: "Provincetown", Slug: "provincetown"}
	out := string(renderHead([]byte(sampleIndex), "https://harbormaster.boats/provincetown", "/", tn, ""))
	// ... the title and description checks stay ...
	if !strings.Contains(out, `content="https://harbormaster.boats/provincetown/og-image.png"`) {
		t.Fatalf("og:image not under the town base: %s", out)
	}
}

func TestRenderHeadPerPathTenant(t *testing.T) {
	tn := &tenancy.Tenant{Name: "Provincetown", Slug: "provincetown"}
	out := string(renderHead([]byte(sampleIndex), "https://harbormaster.boats/provincetown", "/account/vessels", tn, ""))
	// ... the title and description checks stay ...
	if !strings.Contains(out, `content="https://harbormaster.boats/provincetown/account/vessels"`) {
		t.Fatalf("og:url not the deep link: %s", out)
	}
}
```

Change the other `renderHead` calls the same way (`TestRenderHeadApex` keeps the bare origin). Add one handler-level test:

```go
func TestHandlerServesTheTownOgImageUnderItsBase(t *testing.T) {
	h := Handler("")
	req := httptest.NewRequest("GET", "/og-image.png", nil) // the resolver already stripped "/provincetown"
	req = req.WithContext(tenancy.WithTenant(req.Context(), &tenancy.Tenant{Name: "Provincetown", Slug: "provincetown", PrimaryColor: "#0ea5e9"}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("code %d type %q", rec.Code, rec.Header().Get("Content-Type"))
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/webui/ -count=1`
Expected: FAIL on the og:image and og:url expectations.

- [ ] **Step 3: Change the handler**

In `Handler`, replace the SPA fallback lines:

```go
		// SPA fallback: serve index.html for client-side routes. The head is rewritten for this
		// request: tenancy.Middleware already resolved the town from the first path segment and
		// stripped it, so `r.URL.Path` is the page path and the base is origin + "/<slug>".
		tenant, _ := tenancy.FromContext(r.Context())
		base := requestOrigin(r)
		if tenant != nil {
			base += "/" + tenant.Slug
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(renderHead(index, base, r.URL.Path, tenant, banner)) // #nosec G705 -- renderHead HTML-escapes the base and the path (TestRenderHeadEscapesPathInOgURL)
```

In `renderHead`, rename the parameter `origin` to `base` and update its comment: "og:url → base+path; og:image → base/og-image.png". The body does not change otherwise. Update the package comment at the top: "served by the Go server on the same origin as the API, so path-based tenancy works for both".

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./internal/webui/ -count=1`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/webui/embed.go backend/internal/webui/embed_test.go
git commit -m "feat(webui): link previews under the town's base path

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

## Phase 2 — data, contract and the console

### Task 8: migration 0106 drops the domain and handoff tables

**Files:**
- Create: `backend/migrations/0106_one_host.up.sql`
- Create: `backend/migrations/0106_one_host.down.sql`
- Modify: `backend/internal/db/schema.sql` (via `make schema`)
- Delete: `backend/queries/handoff.sql`
- Modify: `backend/queries/tenants.sql` (remove `GetTenantByHostname`, `GetTenantPrimaryHost`)
- Modify: `backend/queries/platform.sql` (remove the join in `ListTenants`; remove `ListTenantDomains`, `AddTenantDomain`, `DeleteTenantDomain`, `ClearPrimaryDomains`, `SetPrimaryDomain`)
- Modify: `backend/queries/identities.sql:57-63` (`ListKnownMunicipalities`)
- Modify: `backend/internal/auth/service.go:355-385` (`MembershipRow`, `ListMemberships`)
- Delete: `backend/internal/auth/handoff.go`
- Create: `backend/internal/db/migrate_0106_test.go`
- Modify: the tests that insert into `tenant_domains`: `backend/internal/db/isolation_test.go:39-43`, `backend/internal/api/server_test.go`, `auth_e2e_test.go`, `cross_municipality_apply_e2e_test.go`, `vessel_create_admin_e2e_test.go`, `insurance_extract_e2e_test.go`, `vessel_photos_e2e_test.go`, `map_e2e_test.go`, `admin_navigation_e2e_test.go`, `test_login_e2e_test.go`, `vessel_records_e2e_test.go`, `permit_types_e2e_test.go`, `vessel_conversations_e2e_test.go` (find them with `grep -ln tenant_domains backend/internal/**/*_test.go`)

- [ ] **Step 1: Write the migration test**

```go
// backend/internal/db/migrate_0106_test.go
package db_test

import (
	"context"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// Migration 0106: identity_memberships() no longer joins tenant_domains (Postgres does not
// track that dependency, so the drop alone would leave a function that fails at runtime);
// then tenant_domains and auth_handoff_tokens are dropped. Down restores all three.
func TestMigration0106OneHost(t *testing.T) {
	ctx := context.Background()
	dsn := testutil.RequirePostgis(t)
	if err := db.RunMigrations(dsn); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	exists := func(table string) bool {
		var ok bool
		_ = pool.QueryRow(ctx, `SELECT to_regclass($1) IS NOT NULL`, table).Scan(&ok)
		return ok
	}
	if exists("tenant_domains") || exists("auth_handoff_tokens") {
		t.Fatal("the tables must be gone after 0106")
	}

	// The function works without the join and returns slug, not host.
	var tenant, identity string
	if err := pool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('m106','M') RETURNING id`).Scan(&tenant); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO identities (email,status) VALUES ('m106@x.io','active') RETURNING id`).Scan(&identity); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO users (tenant_id,identity_id,email,role) VALUES ($1,$2,'m106@x.io','user')`, tenant, identity); err != nil {
		t.Fatal(err)
	}
	var slug, role string
	if err := pool.QueryRow(ctx, `SELECT slug, role FROM identity_memberships($1)`, identity).Scan(&slug, &role); err != nil {
		t.Fatalf("identity_memberships: %v", err)
	}
	if slug != "m106" || role != "user" {
		t.Fatalf("got %s %s", slug, role)
	}

	// Down restores the tables and the old function shape.
	m := testutil.Migrator(t, dsn) // the helper the other migration tests use; see migrate_identity_test.go
	if err := m.Steps(-1); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("down: %v", err)
	}
	if !exists("tenant_domains") || !exists("auth_handoff_tokens") {
		t.Fatal("down must recreate the tables")
	}
	if _, err := pool.Exec(ctx, `SELECT host FROM identity_memberships($1)`, identity); err != nil {
		t.Fatalf("down must restore the host column: %v", err)
	}
	if err := m.Steps(1); err != nil {
		t.Fatalf("up again: %v", err)
	}
}
```

If `testutil.Migrator` does not exist, build the migrator the way `TestMigration0051IdentityMembershipsFn` does (`migrate.New` with the embedded source and the DSN) and reuse that code.

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/db/ -run TestMigration0106 -count=1`
Expected: FAIL: the tables still exist.

- [ ] **Step 3: Write the migration**

```sql
-- 0106_one_host.up.sql
-- One host, towns by path (docs/superpowers/specs/2026-11-05-one-host-towns-by-path-design.md).
-- 1. identity_memberships() stops joining tenant_domains and returns the slug only. Postgres
--    does not track the dependency of a LANGUAGE sql function body, so this MUST run before
--    the drop, or GET /auth/memberships fails at runtime.
DROP FUNCTION IF EXISTS identity_memberships(uuid);
CREATE FUNCTION identity_memberships(p_identity_id uuid)
RETURNS TABLE (tenant_id uuid, slug text, name text, role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.tenant_id, t.slug, t.name, u.role
  FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE u.identity_id = p_identity_id AND u.status = 'active'
  ORDER BY t.name;
$$;
REVOKE ALL ON FUNCTION identity_memberships(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity_memberships(uuid) TO harbor_app;

-- 2. A town's address is its slug under the one host. Hostnames are gone.
DROP TABLE IF EXISTS tenant_domains;

-- 3. One host, one session cookie: no cross-host handoff.
DROP TABLE IF EXISTS auth_handoff_tokens;
```

```sql
-- 0106_one_host.down.sql
CREATE TABLE tenant_domains (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  hostname   text NOT NULL UNIQUE,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_tenant_domains_tenant_id ON tenant_domains (tenant_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_domains TO harbor_app;

CREATE TABLE auth_handoff_tokens (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash            text NOT NULL UNIQUE,
  identity_id           uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  expires_at            timestamptz NOT NULL,
  used_at               timestamptz,
  test_login_grant      text NOT NULL DEFAULT '',
  test_login_expires_at timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_handoff_tokens_identity_idx ON auth_handoff_tokens (identity_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON auth_handoff_tokens TO harbor_app;

DROP FUNCTION IF EXISTS identity_memberships(uuid);
CREATE FUNCTION identity_memberships(p_identity_id uuid)
RETURNS TABLE (tenant_id uuid, slug text, name text, role text, host text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.tenant_id, t.slug, t.name, u.role, d.hostname
  FROM users u
  JOIN tenants t ON t.id = u.tenant_id
  JOIN tenant_domains d ON d.tenant_id = t.id AND d.is_primary
  WHERE u.identity_id = p_identity_id AND u.status = 'active'
  ORDER BY t.name;
$$;
REVOKE ALL ON FUNCTION identity_memberships(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity_memberships(uuid) TO harbor_app;
```

Compare the constraint names with `backend/internal/db/schema.sql` lines 163-177 and 1176-1185 before you commit: the down migration must recreate exactly `tenant_domains_hostname_key`, `tenant_domains_pkey`, `tenant_domains_tenant_id_fkey`, `idx_tenant_domains_tenant_id`, `auth_handoff_tokens_token_hash_key`, `auth_handoff_tokens_identity_idx` and the two FKs. Postgres names an inline `UNIQUE`/`PRIMARY KEY`/`REFERENCES` the same way, so the names match.

- [ ] **Step 4: Remove the queries and the handoff code**

- Delete `backend/queries/handoff.sql` and `backend/internal/auth/handoff.go`.
- `backend/queries/tenants.sql`: delete `GetTenantByHostname` and `GetTenantPrimaryHost`.
- `backend/queries/platform.sql`: `ListTenants` becomes

```sql
-- name: ListTenants :many
SELECT id, slug, name, primary_color, logo_url, created_at
FROM tenants
ORDER BY created_at DESC;
```

  and delete `ListTenantDomains`, `AddTenantDomain`, `DeleteTenantDomain`, `ClearPrimaryDomains`, `SetPrimaryDomain`.
- `backend/queries/identities.sql`:

```sql
-- name: ListKnownMunicipalities :many
-- Public directory for the root chooser's empty state: every municipality, by slug. Non-RLS.
SELECT name, slug FROM tenants ORDER BY name;
```

- `backend/internal/auth/service.go`: `MembershipRow` loses `Host`; `ListMemberships` selects `tenant_id, slug, name, role` and scans four columns. Delete `TenantHost` (task 18 adds `TenantBase`). `brandForHost` reads `GetTenantByHostname`, which this task deletes: make it return `email.DefaultBrand` with a `// TODO(task 18)` comment until task 18 replaces it with the brand by tenant id.

Run: `cd backend && sqlc generate && go build ./... 2>&1 | head -30`
Expected: build errors only in the code that used the deleted functions (`auth_chooser_handlers.go`, `platform/service.go`, `platform_handlers.go`, `applications/email.go`, `messaging/service.go`, `admin_handlers.go`, `previewdb`, `test_login_handlers.go`'s accept route). Task 9 fixes the handlers and the platform service; task 10 fixes previewdb; task 18 fixes the link builders. Until then, keep the build green by making the minimum change at each site: replace a `GetTenantPrimaryHost` call with `""` and a `// TODO(task 18)` comment, and comment nothing out.

- [ ] **Step 5: Remove the `tenant_domains` inserts from the tests**

In each test file from the list, delete the `INSERT INTO tenant_domains ...` statement (and only that statement). In `server_test.go` the seed becomes one `INSERT INTO tenants`. In `isolation_test.go` delete lines 39-43. In `backend/internal/db/migrate_feature_integration_test.go:84`, delete the two rows that expect `auth_handoff_tokens.test_login_grant` and `test_login_expires_at` to exist after the full migration set. `migrate_identity_test.go` and `migrate_test_login_handoff_test.go` step to fixed versions below 0106 and stay as they are.

- [ ] **Step 6: Regenerate the schema file and run the db tests**

Run: `cd backend && cd .. && make schema && cd backend && go test ./internal/db/ -count=1 -timeout 20m`
Expected: `wrote backend/internal/db/schema.sql`; PASS, including `TestMigration0106OneHost` and `TestMigration0051IdentityMembershipsFn` (it steps only up to 0051, so the table still exists there).

- [ ] **Step 7: Commit**

This commit is an intermediate one: the `api` package does not build until task 9 removes the handoff handlers, and the link builders carry `TODO(task 18)` stubs. Only the final push is gated. Include every file step 4 touched.

```bash
git add backend/migrations/0106_one_host.up.sql backend/migrations/0106_one_host.down.sql backend/internal/db/schema.sql backend/internal/db/migrate_0106_test.go backend/internal/db/migrate_feature_integration_test.go backend/queries backend/internal/db/gen backend/internal/auth/service.go backend/internal/applications/email.go backend/internal/messaging/service.go backend/internal/api/admin_handlers.go backend/internal/db/isolation_test.go backend/internal/api/*_test.go
git rm backend/queries/handoff.sql backend/internal/auth/handoff.go
git commit -m "feat(db): drop tenant_domains and the handoff tokens; memberships by slug

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 9: the contract, the chooser endpoints and the platform console's server side

**Files:**
- Modify: `openapi/openapi.yaml`
- Modify: `backend/internal/api/gen.go`, `packages/core/src/generated/*` (via `make generate`)
- Modify: `backend/internal/api/auth_chooser_handlers.go`
- Modify: `backend/internal/api/router.go:100-103` (remove the handoff routes)
- Modify: `backend/internal/api/platform_handlers.go`
- Modify: `backend/internal/platform/service.go`
- Modify: `backend/internal/api/platform_e2e_test.go`, `auth_e2e_test.go` (handoff tests), `test_login_e2e_test.go` (handoff parts), `security_headers_test.go` (the "handoff refusal" row)
- Create: `backend/internal/platform/service_test.go` (or extend an existing one) for the reserved slug

- [ ] **Step 1: Change the contract**

In `openapi/openapi.yaml`:
- Delete the path `/auth/handoff` and the schemas `HandoffRequest`, `HandoffResponse`.
- Delete the paths `/admin/tenants/{id}/domains` and `/admin/tenants/{id}/domains/{domainId}` and `/admin/tenants/{id}/domains/{domainId}/primary`, and the schemas `TenantDomain`, `AddDomainRequest`.
- `Membership`: `required: [tenantId, slug, name, role]`; delete `host`.
- `KnownMunicipality`: `required: [name, slug]`; `slug: { type: string, description: "the town's address under the platform host: /<slug>" }` instead of `host`.
- `Municipality` and `MunicipalityDetail`: delete `domains` from `required` and `properties`.
- `CreateMunicipalityRequest`: delete `hostname`; add to the `slug` description: "lowercase letters, digits and hyphens; not a reserved word (the address of the town, /<slug>)".
- Add a comment near the top, under `servers`, in words: "A town's API lives under `/<slug>/api/v1`; the server strips the segment. The paths below are the stripped paths."

Run: `make generate && cd backend && go build ./... 2>&1 | head`
Expected: build errors in the handlers below.

- [ ] **Step 2: The chooser handlers**

`backend/internal/api/auth_chooser_handlers.go`: delete `CreateHandoff` and `handleAuthAccept`, and the `time` and `tenancy` imports if now unused. `GetMemberships` builds `Membership{TenantId, Slug, Name, Role}`. `ListKnownMunicipalities` builds `KnownMunicipality{Name: r.Name, Slug: r.Slug}`.

`backend/internal/api/router.go`: delete the lines `r.Post("/auth/handoff", si.CreateHandoff)` and `r.Get("/auth/accept", server.handleAuthAccept)` and fix the comment above them ("Root chooser: the identity's municipalities and the public directory").

- [ ] **Step 3: The platform service and handlers**

`backend/internal/platform/service.go`: delete `ErrInvalidHostname`, `hostnameRe`, `Domains`, `AddDomain`, `RemoveDomain`, `SetPrimaryDomain`; `CreateParams` loses `Hostname`; `Create` refuses a reserved slug:

```go
	sl := strings.ToLower(strings.TrimSpace(p.Slug))
	if !slug.Valid(sl) || tenancy.IsReserved(sl) {
		return gen.Tenant{}, ErrInvalidSlug
	}
```

and its audit detail drops `"hostname"`. `List` returns the new `ListTenants` rows.

`backend/internal/api/platform_handlers.go`: delete `AddTenantDomain`, `DeleteTenantDomain`, `SetPrimaryTenantDomain`; `buildDetail` and `ListTenants` drop `Domains`; `CreateTenant` drops `Hostname` and the `ErrInvalidHostname` case; the 400 for `ErrInvalidSlug` returns `CreateTenant400JSONResponse{Message: "Use lowercase letters, digits and hyphens. This name is reserved or invalid.", Field: fieldPtr("slug")}` if the contract's 400 carries an `ErrorResponse` (check the path's responses; add `content: ErrorResponse` to the 400 if it does not, in step 1).

- [ ] **Step 4: The tests**

- `platform_e2e_test.go`: the create body drops `hostname`; the `Domains` fields and their assertions go; add a sub-test: creating `"slug", "login"` answers 400.
- `auth_e2e_test.go`: delete the handoff tests (search `handoff`); keep the memberships test and assert `slug` instead of `host`.
- `test_login_e2e_test.go`: delete the handoff and `/auth/accept` steps (lines 208-250 region); the test-login grant now lives in the one session, so assert that a client signed in through test login at `/ptown/api/v1/auth/test-login/select` is signed in at `/glou/api/v1/auth/me` too (one cookie, the membership per town).
- `security_headers_test.go`: delete the "handoff refusal" row.

Run: `cd backend && go vet ./... && go test ./internal/api/ -run 'TestPlatformConsole|TestAuth|TestTestLogin|TestSecurityHeaders' -count=1 -timeout 20m`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add openapi/openapi.yaml backend/internal/api/gen.go packages/core/src/generated backend/internal/api/auth_chooser_handlers.go backend/internal/api/router.go backend/internal/api/platform_handlers.go backend/internal/platform backend/internal/api/platform_e2e_test.go backend/internal/api/auth_e2e_test.go backend/internal/api/test_login_e2e_test.go backend/internal/api/security_headers_test.go
git commit -m "feat(api): towns by slug in the contract; no domains, no handoff

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 10: the demo seed and the PR preview

**Files:**
- Modify: `backend/seed/seed.sql`
- Modify: `backend/internal/previewdb/previewdb.go`
- Modify: `backend/internal/previewdb/previewdb_test.go`, `seed_integration_test.go`
- Modify: `backend/cmd/server/main.go` (the preview override)

- [ ] **Step 1: The seed**

Also `backend/seed/prod_ptown.sql` (the production Provincetown seed named in `docs/architecture/deployment.md`): delete its `INSERT INTO tenant_domains` statement and the `:'host'` variable it uses, and update the usage comment at the top of the file. Its slug stays as production has it.

In `backend/seed/seed.sql`: change `'ptown'` to `'provincetown'` everywhere (9 places: the tenants insert and the `WHERE slug='ptown'` clauses), and delete the two `INSERT INTO tenant_domains` statements (lines 7-13).

Run: `grep -c "ptown\|tenant_domains" backend/seed/seed.sql`
Expected: `0`.

- [ ] **Step 2: The preview seed**

In `previewdb.go`: delete `DefaultTenantSlug`, the `PublicDomain` and `TenantSlug` fields, their two `ConfigFromEnv` lines, the `slug` resolution in `Seed`, the `ensureDomain` call and function, and `hostRe`/`slugRe` if nothing else uses them. Update the package comment: a preview serves its demo towns at `/provincetown` and `/gloucester` on its own host. `cmd/migrate/main.go:43` calls `previewdb.Seed(ctx, previewdb.ConfigFromEnv())` and compiles unchanged.

In `seed_integration_test.go`: drop `PublicDomain` from the config; the slugs assertion becomes `"gloucester,provincetown"`; delete the "preview host" assertion (lines 53-58) and every `ptown` becomes `provincetown`; in `TestSeedRefusesBadState` delete the "bad domain" case. In `previewdb_test.go` delete any test of `PublicDomain`/`ensureDomain`.

- [ ] **Step 3: The server takes its host from the preview**

In `backend/cmd/server/main.go`, move the preview block (today at lines 114-117) to directly after `cfg := config.Load()` and extend it:

```go
	// A PR review environment inherits staging's variables. It is reached on its own generated
	// host, so that host is its platform host (the one host every link and redirect names); its
	// banner names the preview; and it never deletes from the shared bucket.
	if env := os.Getenv("RAILWAY_ENVIRONMENT_NAME"); previewdb.IsPreview(env) {
		if d := strings.ToLower(strings.TrimSpace(os.Getenv("RAILWAY_PUBLIC_DOMAIN"))); d != "" {
			cfg.PlatformHost = d
			cfg.TestLogin.PlatformHost = d
		}
		cfg.StorageDeleteDisabled = true
		cfg.EnvironmentBanner = previewdb.Banner(env)
	}
```

It must run before anything reads `cfg.PlatformHost` (the compliance service, the OpenID issuer, the router, and the `tenantBase` function task 18 adds).

- [ ] **Step 4: Run the tests**

Run: `cd backend && go vet ./... && go test ./internal/previewdb/ -count=1 -timeout 20m`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/seed/seed.sql backend/internal/previewdb backend/cmd/server/main.go
git commit -m "feat(preview): the demo town is /provincetown; a preview's host is its platform host

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 11: the backend suite is green

> Run on 2026-11-06 at 1a7b04e: 33 packages pass. Five `internal/api` tests fail, all on emails that
> lost their town link through the Task 8 stubs (`tenantHost` returns ""): `TestActionItemsE2E`,
> `TestCheckoutE2E`, `TestMessagingE2E`, `TestVesselConversationsE2E`, `TestVesselPhotosE2E`.
> Task 18 owns them: it is not done until these five pass.

- [ ] **Step 1: Run the whole backend suite**

Run: `cd backend && go test ./... -count=1 -timeout 30m 2>&1 | grep -v '^ok' | head -60`
Expected: the only failures are the link assertions marked `TODO(task 18)`. Anything else: fix it now, in the task it belongs to.

- [ ] **Step 2: Commit any fix**

One commit per fixed area, with the message naming the task.

---

## Phase 3 — the web app

### Task 12: the town from the path, the base path, and the API base

**The test context, decided here.** The web tests keep running INSIDE a town, as they do
today: `web/vitest.config.ts` gives jsdom the URL `http://provincetown.localhost/`, and every
page test gets `defaultTenant` from `GET /tenant`. The admin navigation treats a null tenant as
"not a tenant admin" (`web/src/nav/AdminNav.tsx:70`), so moving the tests to the root would
change what they test. The jsdom URL becomes `http://localhost/provincetown/`, so the app
reads the town from the path as in production; the MSW base in `web/src/test/server.ts` is
built from the same `basePath`, so every existing handler keeps matching. The 38 tests that
pass `{ apex: true }` to `renderWithProviders` get the root context through a `slug` prop on
`TenantThemeProvider` (`null` = the root), instead of the 404 they relied on.

**Files:**
- Create: `web/src/tenant/reserved.ts`
- Create: `web/src/tenant/base.ts`
- Create: `web/src/tenant/base.test.ts`
- Create: `web/src/tenant/reserved.test.ts`
- Create: `web/src/lib/appBase.ts`
- Create: `web/src/lib/appBase.test.ts`
- Create: `web/src/tenant/NoSuchMunicipality.tsx`
- Modify: `web/src/auth/csrf.ts:7`
- Modify: `web/src/tenant/TenantThemeProvider.tsx`
- Modify: `web/src/main.tsx`
- Modify: `web/vite.config.ts`
- Modify: `web/vitest.config.ts:13` (the jsdom URL)
- Modify: `web/src/test/server.ts:13-15` (the MSW base)
- Modify: `web/src/test/renderWithProviders.tsx` (the `apex` option)

- [ ] **Step 1: Write the failing tests**

```ts
// web/src/tenant/base.test.ts
import { describe, it, expect } from "vitest";
import { tenantSlugFromPath, basePathFor } from "./base";

describe("tenantSlugFromPath", () => {
  it("reads the first segment when it is a town", () => {
    expect(tenantSlugFromPath("/provincetown")).toBe("provincetown");
    expect(tenantSlugFromPath("/provincetown/")).toBe("provincetown");
    expect(tenantSlugFromPath("/provincetown/admin/harbor")).toBe("provincetown");
    expect(tenantSlugFromPath("/well-fleet/apply")).toBe("well-fleet");
  });
  it("is null at the root and on a reserved page", () => {
    for (const p of ["/", "", "/login", "/admin/municipalities", "/api/v1/map", "/assets/x.js"]) {
      expect(tenantSlugFromPath(p)).toBeNull();
    }
  });
  it("is null when the segment is not a slug", () => {
    expect(tenantSlugFromPath("/Provincetown")).toBeNull();
    expect(tenantSlugFromPath("/a%20b")).toBeNull();
  });
  it("builds the base path", () => {
    expect(basePathFor("/provincetown/apply")).toBe("/provincetown");
    expect(basePathFor("/login")).toBe("");
  });
});
```

```ts
// web/src/tenant/reserved.test.ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { RESERVED } from "./reserved";

// The browser's list must equal the server's (backend/internal/tenancy/reserved.go). The test
// reads the Go file as text, like map/oneMap.test.ts reads sources.
describe("reserved first segments", () => {
  it("equals the Go list", () => {
    const go = readFileSync(new URL("../../../backend/internal/tenancy/reserved.go", import.meta.url), "utf8");
    const body = go.slice(go.indexOf("var Reserved = []string{"), go.indexOf("}", go.indexOf("var Reserved = []string{")));
    const fromGo = [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
    expect([...RESERVED].sort()).toEqual(fromGo);
  });
});
```

```ts
// web/src/lib/appBase.test.ts
import { describe, it, expect } from "vitest";
import { appBase, apiPath, apiUrl, absoluteUrl } from "./appBase";

const sources = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const app = () =>
  Object.entries(sources)
    .map(([p, t]) => [p.replace(/^\/src\//, ""), t] as const)
    .filter(([p]) => !/\.test\.tsx?$/.test(p) && !p.startsWith("test/"));

// The ONLY files that may read window.location.origin.
const ORIGIN_ALLOWED = new Set(["lib/appBase.ts", "lib/errorReporter.ts"]);
// The ONLY files that may spell "/api/v1": the builders, the two API clients, and the error
// reporter (it reports to the root on purpose). Everything else goes through apiPath/apiUrl,
// so a link, an image or a fetch in a town never lands on the root API (RequireTenant → 404).
const API_LITERAL_ALLOWED = new Set(["lib/appBase.ts", "lib/errorReporter.ts", "auth/csrf.ts", "tenant/TenantThemeProvider.tsx"]);

describe("appBase", () => {
  it("is the origin plus the town's base path (jsdom runs at /provincetown/)", () => {
    expect(appBase()).toBe(`${window.location.origin}/provincetown`);
    expect(apiPath("/documents/x")).toBe("/provincetown/api/v1/documents/x");
    expect(apiUrl("/map/depth-tiles/1/2/3.png")).toBe(`${window.location.origin}/provincetown/api/v1/map/depth-tiles/1/2/3.png`);
    expect(absoluteUrl("/provincetown/api/v1/me/photo")).toBe(`${window.location.origin}/provincetown/api/v1/me/photo`);
  });
  it("is the only place that reads window.location.origin", () => {
    const bad = app().filter(([p, t]) => /window\.location\.origin/.test(t) && !ORIGIN_ALLOWED.has(p)).map(([p]) => p);
    expect(bad).toEqual([]);
  });
  it("is the only place that spells /api/v1", () => {
    const bad = app().filter(([p, t]) => /["'`]\/api\/v1/.test(t) && !API_LITERAL_ALLOWED.has(p)).map(([p]) => p);
    expect(bad).toEqual([]);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter web exec vitest run src/tenant src/lib/appBase.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Write the modules**

```ts
// web/src/tenant/reserved.ts
// The first path segments a town's slug may never use. The server owns the same list in
// backend/internal/tenancy/reserved.go; reserved.test.ts keeps the two equal.
export const RESERVED = new Set<string>([
  "api", "assets", "fonts", "oidc", "og-image.png",
  "login", "register", "set-password", "reset", "verify-email",
  "admin", "account", "applications", "permits", "invoices", "checkout",
  "available", "apply", "inventory", "waitlists",
  "municipalities", "platform", "compliance",
  "www", "staging", "app", "harbor", "harbormaster", "harbors", "towns", "chart", "about",
  "help", "docs", "static", "new", "t", "product", "people", "insurance", "vessels",
  "messages", "payments", "accounting", "issue", "sell", "activity", "setup",
  "inventory-records",
]);
```

```ts
// web/src/tenant/base.ts
import { RESERVED } from "./reserved";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// tenantSlugFromPath reads the town from the first path segment: "/provincetown/apply" →
// "provincetown". Null at the root, on a reserved page, or when the segment is not a slug.
// The server resolves the same segment (backend/internal/tenancy/resolver.go).
export function tenantSlugFromPath(pathname: string): string | null {
  const seg = pathname.split("/")[1] ?? "";
  if (!seg || RESERVED.has(seg) || !SLUG.test(seg)) return null;
  return seg;
}

// basePathFor is "" at the root and "/<slug>" in a town.
export function basePathFor(pathname: string): string {
  const slug = tenantSlugFromPath(pathname);
  return slug ? `/${slug}` : "";
}

// The town of THIS page, read once when the app loads. The router's base path and the API
// client's base are built from it, so a change of town is a document load, never a client
// navigation (the chooser and the sign-in page use window.location for that).
export const tenantSlug: string | null = typeof window === "undefined" ? null : tenantSlugFromPath(window.location.pathname);
export const basePath: string = tenantSlug ? `/${tenantSlug}` : "";
```

```ts
// web/src/lib/appBase.ts
import { basePath } from "../tenant/base";

// The ONE place that knows where this town's app and API live (appBase.test.ts guards it):
//   appBase()      "https://harbormaster.boats/provincetown" (the origin alone at the root)
//   apiPath(p)     "/provincetown/api/v1" + p   — a relative API path for an href, an <img src>
//                  or a fetch helper that resolves against the document
//   apiUrl(p)      the absolute form of apiPath(p) — for a MapLibre tile template
//   absoluteUrl(p) the origin + an app-relative path (a path that already carries the town)
// A raw fetch, an upload, a tile, a download link or a copied link always carries the town,
// so it never lands on the root API, where RequireTenant answers 404.
export function appBase(): string {
  return window.location.origin + basePath;
}

export function apiPath(path: string): string {
  return `${basePath}/api/v1${path}`;
}

export function apiUrl(path: string): string {
  return window.location.origin + apiPath(path);
}

export function absoluteUrl(appRelativePath: string): string {
  return window.location.origin + appRelativePath;
}
```

`web/src/auth/csrf.ts` line 7: `export const api = createApiClient(\`${basePath}/api/v1\`);` with `import { basePath } from "../tenant/base";`.

`web/src/tenant/TenantThemeProvider.tsx`:

```tsx
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createApiClient, type Tenant } from "@harbor/core";
import { basePath, tenantSlug } from "./base";
import { NoSuchMunicipality } from "./NoSuchMunicipality";

// The town's API base: "/provincetown/api/v1" in a town, "/api/v1" at the root. The Vite dev
// proxy forwards both shapes to the backend.
const api = createApiClient(`${basePath}/api/v1`);

const TenantCtx = createContext<Tenant | null>(null);

export function useTenant() {
  return useContext(TenantCtx);
}

// TenantThemeProvider loads the town named by the first path segment. At the root there is
// no town and no request. An unknown slug (the server answers 404) shows one page: there is
// no such municipality. `slug` defaults to the page's town; the test harness passes null for
// the root context (renderWithProviders { apex: true }).
export function TenantThemeProvider({ children, slug = tenantSlug }: { children: ReactNode; slug?: string | null }) {
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">(slug ? "loading" : "ready");

  useEffect(() => {
    if (!slug) return;
    api.GET("/tenant").then(({ data, response }) => {
      if (data) {
        setTenant(data);
        document.documentElement.style.setProperty("--brand", data.theme.primaryColor);
        setState("ready");
      } else {
        setState(response.status === 404 ? "missing" : "ready");
      }
    });
  }, []);

  if (state === "loading") return null;
  if (state === "missing") return <NoSuchMunicipality slug={slug ?? ""} />;
  return <TenantCtx value={tenant}>{children}</TenantCtx>;
}
```

The test harness:

- `web/vitest.config.ts:13`: `environmentOptions: { jsdom: { url: "http://localhost/provincetown/" } }`, with the comment "the app reads the town from the first path segment, as in production".
- `web/src/test/server.ts:13-15`: `import { basePath } from "../tenant/base";` and ``const API = `${typeof window !== "undefined" ? window.location.origin : "http://localhost"}${basePath}/api/v1`;`` so every handler matches the town's API. `apexTenantHandler` stays (a 404 from `/tenant` now means "no such municipality"; one test uses it for that).
- `web/src/test/renderWithProviders.tsx`: `<TenantThemeProvider slug={opts.apex ? null : undefined}>`, and drop the `server.use(apexTenantHandler)` line, so an apex test runs in the root context exactly as the root does.
- `web/src/test/setup.ts` keeps its relative-URL shim; it resolves against the origin, and the clients now send paths that carry the town.

```tsx
// web/src/tenant/NoSuchMunicipality.tsx
import { usePageTitle } from "../usePageTitle";

// The page for an address whose first segment is not a town: harbormaster.boats/nowhere.
// A plain link: the root is outside this page's router base.
export function NoSuchMunicipality({ slug }: { slug: string }) {
  usePageTitle("No such municipality");
  return (
    <main className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="text-xl font-semibold text-slate-800">No such municipality</h1>
      <p className="mt-2 text-sm text-slate-500">
        There is no town at <code>/{slug}</code> on HarborMaster.
      </p>
      <a href="/" className="mt-6 inline-block underline">
        Go to the HarborMaster home page
      </a>
    </main>
  );
}
```

Check that `usePageTitle` works with no tenant context (it does at the apex today; if it calls `useTenant`, the default context value is `null`).

`web/src/main.tsx`: `<BrowserRouter basename={basePath || "/"}>` with `import { basePath } from "./tenant/base";`.

`web/vite.config.ts`: add a second proxy rule for the town shape:

```ts
    proxy: {
      "/api": { target: "http://localhost:8080", changeOrigin: false },
      // A town's API: /provincetown/api/v1/... — the backend strips the town.
      "^/[a-z0-9-]+/api/": { target: "http://localhost:8080", changeOrigin: false },
    },
```

- [ ] **Step 4: Run the tests and the type check**

Run: `pnpm --filter web exec vitest run src/tenant src/lib/appBase.test.ts && pnpm --filter web exec tsc --noEmit -p .`
Expected: the new tests PASS except the two guards in `appBase.test.ts` (they list the files task 17 fixes); the type check passes.

Then run the whole suite once: `pnpm --filter web exec vitest run`. Expected: the existing page tests pass in the town context. A test that fails here names a page that read the tenant in a way the path change broke: fix the page, not the test.

- [ ] **Step 5: Commit**

```bash
git add web/src/tenant/reserved.ts web/src/tenant/base.ts web/src/tenant/base.test.ts web/src/tenant/reserved.test.ts web/src/lib/appBase.ts web/src/lib/appBase.test.ts web/src/tenant/NoSuchMunicipality.tsx web/src/tenant/TenantThemeProvider.tsx web/src/auth/csrf.ts web/src/main.tsx web/vite.config.ts web/vitest.config.ts web/src/test/server.ts web/src/test/renderWithProviders.tsx
git commit -m "feat(web): the town from the path; the router and the API under its base

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 13: an app test that mounts in a town

**Files:**
- Create: `web/src/App.town.test.tsx`

- [ ] **Step 1: Write the test**

```tsx
// web/src/App.town.test.tsx
import { describe, it, expect, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router";
import { server, apexTenantHandler, defaultTenant } from "./test/server";
import { basePath } from "./tenant/base";
import { TenantThemeProvider } from "./tenant/TenantThemeProvider";
import App from "./App";

// jsdom runs at http://localhost/provincetown/ (vitest.config.ts): the town comes from the
// first path segment, the API base is /provincetown/api/v1 (test/server.ts registers every
// handler there), and the brand is the town's.
describe("the app in a town", () => {
  afterEach(() => window.history.pushState({}, "", "/provincetown/"));

  it("mounts under the town's base path and reads the town's API", async () => {
    expect(basePath).toBe("/provincetown");
    window.history.pushState({}, "", "/provincetown/admin/harbor");
    render(
      <BrowserRouter basename={basePath}>
        <App />
      </BrowserRouter>,
    );
    // AdminHarbor's <h1> is "Manage harbor" (its page title is "Harbor settings").
    expect(await screen.findByRole("heading", { name: /manage harbor/i })).toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue("--brand")).toBe(defaultTenant.theme.primaryColor);
    expect(document.title).toContain(defaultTenant.name);
  });

  it("shows No such municipality when the server does not know the town", async () => {
    server.use(apexTenantHandler); // GET /tenant → 404
    render(
      <TenantThemeProvider slug="nowhere">
        <div>never shown</div>
      </TenantThemeProvider>,
    );
    expect(await screen.findByRole("heading", { name: /no such municipality/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /home page/i })).toHaveAttribute("href", "/");
    expect(screen.queryByText("never shown")).toBeNull();
  });
});
```

- [ ] **Step 2: Run it**

Run: `pnpm --filter web exec vitest run src/App.town.test.tsx`
Expected: PASS. The default handlers in `test/server.ts` serve a signed-in tenant admin, `/map` and `/admin/sonar-survey`; `AdminHarbor` also reads `/admin/harbors`, `/admin/depth-survey`, `/admin/sonar-survey/job` and `/admin/harbor/users` on mount, so expect to add those four handlers against `${API}` (empty lists and "no survey" answers are enough). The catch-all answers 500 and names any other missing one.

- [ ] **Step 3: Commit**

```bash
git add web/src/App.town.test.tsx
git commit -m "test(web): the app mounts in a town from the path

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 14: sign-in at the root only

**Files:**
- Modify: `web/src/auth/guards.tsx:11-17`
- Modify: `web/src/auth/safeNext.ts` (add `goNext`)
- Create: `web/src/auth/safeNext.test.ts` (extend if it exists)
- Modify: `web/src/pages/Login.tsx`, `Register.tsx`, `SetPassword.tsx` (the navigation after success)
- Modify: `web/src/App.tsx` (the five auth routes in a town)
- Modify: `web/src/auth/csrf.ts` (add `apiFor`)
- Modify: `web/src/auth/AuthProvider.tsx:111-115` (`testLogin` takes a town)
- Modify: `web/src/auth/TestLoginPicker.tsx` (a `town` prop)
- Modify: `web/src/pages/Login.test.tsx`, `web/src/auth/guards.test.tsx` (create if missing)

- [ ] **Step 1: Write the failing tests**

```ts
// web/src/auth/safeNext.test.ts (add)
import { describe, it, expect, vi } from "vitest";
import { safeNext, leavesRootRouter } from "./safeNext";

describe("leavesRootRouter", () => {
  it("is true for a town path and false for a root page", () => {
    expect(leavesRootRouter("/provincetown/admin")).toBe(true);
    expect(leavesRootRouter("/admin/municipalities")).toBe(false);
    expect(leavesRootRouter("/")).toBe(false);
  });
});
```

```tsx
// web/src/auth/guards.test.tsx (the new case)
it("sends a signed-out visitor in a town to the ROOT sign-in, with the town in next", async () => {
  // jsdom does not navigate; capture the target as ChooseMunicipality.test.tsx does.
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign, pathname: "/provincetown/admin/harbor", search: "" });
  vi.resetModules();
  const { RequireAdmin } = await import("./guards");
  // ... render RequireAdmin with a signed-out /auth/me (401) inside the providers at route "/admin/harbor" ...
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/login?next=%2Fprovincetown%2Fadmin%2Fharbor"));
  vi.unstubAllGlobals();
});
```

In `Login.test.tsx`, add: after a successful sign-in with `?next=/provincetown/admin`, the page calls `window.location.assign("/provincetown/admin")`; with `?next=/admin/municipalities` it navigates in the router (the existing assertion style).

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter web exec vitest run src/auth`
Expected: FAIL (`leavesRootRouter` undefined; the guard navigates in the router).

- [ ] **Step 3: Write the code**

`web/src/auth/safeNext.ts`:

```ts
import type { NavigateFunction } from "react-router";
import { tenantSlugFromPath } from "../tenant/base";

export function safeNext(raw: string | null): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
}

// leavesRootRouter: a `next` that names a town is outside the root router's base path.
export function leavesRootRouter(next: string): boolean {
  return tenantSlugFromPath(next) !== null;
}

// goNext lands the person on `next` after sign-in: a town path is a document load (the app
// mounts again under the town's base); a root page is a client navigation.
export function goNext(nav: NavigateFunction, next: string): void {
  if (leavesRootRouter(next)) window.location.assign(next);
  else nav(next);
}
```

`web/src/auth/guards.tsx`: `loginRedirect` builds `next` from the DOCUMENT path, which carries the town, and leaves the town for the root sign-in:

```tsx
import { basePath } from "../tenant/base";

// loginRedirect sends a signed-out visitor to the ROOT sign-in (/login lives only there),
// keeping where they were headed in ?next=. In a town, `next` carries the town ("/provincetown/
// admin/harbor") and the move is a document load: the sign-in page is outside this router's
// base path. At the root it is a client navigation.
function loginRedirect(location: Location) {
  const next = encodeURIComponent(basePath + location.pathname + location.search);
  if (basePath) return <LeaveForRootLogin href={`/login?next=${next}`} />;
  return <Navigate to={`/login?next=${next}`} replace />;
}

function LeaveForRootLogin({ href }: { href: string }) {
  useEffect(() => {
    window.location.assign(href);
  }, [href]);
  return <Loading />;
}
```

`web/src/pages/Login.tsx`: replace both `nav(next)` with `goNext(nav, next)`; delete the `handoff=invalid` effect and its comment. `Register.tsx` and `SetPassword.tsx`: the same replacement where they navigate to `next` (search `nav(next)` / `navigate(next)`).

`web/src/App.tsx`: in a town, the five auth routes leave for the root with the query kept (a set-password link keeps its token) and `next` set to the town:

```tsx
// In a town, sign-in lives at the root: /provincetown/login → /login?next=/provincetown. The
// query survives (a set-password link carries its token).
function ToRootAuth({ page }: { page: string }) {
  const { search } = useLocation();
  useEffect(() => {
    const q = new URLSearchParams(search);
    if (!q.has("next")) q.set("next", basePath + "/");
    window.location.assign(`/${page}?${q.toString()}`);
  }, [page, search]);
  return null;
}
// ...
<Route path="/login" element={tenant ? <ToRootAuth page="login" /> : <Login />} />
<Route path="/register" element={tenant ? <ToRootAuth page="register" /> : <Register />} />
<Route path="/set-password" element={tenant ? <ToRootAuth page="set-password" /> : <SetPassword />} />
<Route path="/reset" element={tenant ? <ToRootAuth page="reset" /> : <RequestReset />} />
<Route path="/verify-email" element={tenant ? <ToRootAuth page="verify-email" /> : <VerifyEmail />} />
```

`tenant` is `useTenant()` inside the routed component (`App` already reads it in `Root`; lift the routes into a component that can call the hook, or read `tenantSlug` from `tenant/base.ts`, which is simpler and equivalent: `tenantSlug ? <ToRootAuth .../> : <Login />`).

The test sign-in in a town: `web/src/auth/csrf.ts` exports `apiFor(town)`:

```ts
// apiFor returns the API client for ONE town, with the same CSRF middleware as `api`. The
// root sign-in page uses it for the test sign-in picker when `next` names a town: the picker
// lists that town's accounts, and the selection is audited against that town.
const perTown = new Map<string, ReturnType<typeof createApiClient>>();
export function apiFor(town: string | null) {
  if (!town) return api;
  let c = perTown.get(town);
  if (!c) {
    c = createApiClient(`/${town}/api/v1`);
    c.use(middleware);
    perTown.set(town, c);
  }
  return c;
}
```

where `middleware` is the object passed to `api.use({...})` today, lifted into a `const`. `AuthProvider.testLogin(identityId, town?: string | null)` posts through `apiFor(town ?? null)`. `TestLoginPicker` takes `town?: string | null`, loads `/auth/test-login/users` through `apiFor(town)`, and passes `town` to `testLogin`. `Login.tsx` passes `town={tenantSlugFromPath(next)}`.

- [ ] **Step 4: Run the tests and the type check**

Run: `pnpm --filter web exec vitest run src/auth src/pages/Login.test.tsx src/pages/SetPassword.test.tsx && pnpm --filter web exec tsc --noEmit -p .`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/auth web/src/pages/Login.tsx web/src/pages/Register.tsx web/src/pages/SetPassword.tsx web/src/App.tsx
git commit -m "feat(web): sign in at the root only; a town hands over with next

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 15: the chooser links to a town; no handoff

**Files:**
- Modify: `web/src/pages/ChooseMunicipality.tsx`
- Modify: `web/src/pages/ChooseMunicipality.test.tsx`
- Modify: `web/src/auth/AuthProvider.tsx` (`Membership`, delete `handoff`)

- [ ] **Step 1: Change the test**

In `ChooseMunicipality.test.tsx`: the memberships fixtures drop `host`; the handoff handler and the `/auth/accept` expectations go. New expectations: with two memberships the page shows one link per town with `href="/ptown"` and `href="/glou"`; with one membership it calls `window.location.assign("/ptown")` (keep the existing `assign` capture); the empty state lists `{ name: "Provincetown", slug: "provincetown" }` with `href="/provincetown"`.

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm --filter web exec vitest run src/pages/ChooseMunicipality.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Change the page and the provider**

`AuthProvider.tsx`: `Membership` loses `host`; delete `handoff` from the state type, the implementation and the context value. `ChooseMunicipality.tsx`: `KnownMunicipality = { name: string; slug: string }`; `enter(slug)` is `window.location.assign("/" + slug)` (a town is a new document: the app mounts again under its base path); the membership card is `<a href={`/${m.slug}`}>` with the subtitle `/{m.slug} · Harbormaster|Boater`; the directory card is `<a href={`/${k.slug}`}>`. Update the top comment: one host, one session, a plain link per town.

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter web exec vitest run src/pages/ChooseMunicipality.test.tsx src/auth && pnpm --filter web exec tsc --noEmit -p .`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/pages/ChooseMunicipality.tsx web/src/pages/ChooseMunicipality.test.tsx web/src/auth/AuthProvider.tsx
git commit -m "feat(web): the chooser links to each town; the handoff is gone

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 16: the platform console without domains

**Files:**
- Modify: `web/src/pages/Municipalities.tsx`, `Municipalities.test.tsx`
- Modify: `web/src/pages/Municipality.tsx`
- Modify: `web/src/test/server.ts` fixtures that carry `domains`

- [ ] **Step 1: Change the tests**

`Municipalities.test.tsx`: the fixtures drop `domains`; the create request body has no `hostname`; the 409 message becomes "That slug is already in use."; the 400 shows the field error on the slug ("This name is reserved or invalid."); the list shows each town's address as a link `href="/provincetown"` with the text `harbormaster.boats/provincetown`-style: render `${window.location.host}/${m.slug}` (host, not origin: the guard allows `window.location.host`).

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm --filter web exec vitest run src/pages/Municipalities.test.tsx`

- [ ] **Step 3: Change the pages**

`Municipalities.tsx`: delete the `hostname` state, its validation, its field and its place in the error order; the slug field's placeholder is `provincetown`; map the 400 to the slug field. The list row shows the address link. `Municipality.tsx`: delete the `newHost` state, `addDomain`, `makePrimary`, `removeDomain`, `HOST_RE` and the "Domains" section; add one line under the name: "Address: `<a href={`/${m.slug}`}>{host}/{m.slug}</a>`". Fix the `server.ts` fixtures.

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter web exec vitest run src/pages/Municipalities.test.tsx src/pages/Municipality && pnpm --filter web exec tsc --noEmit -p .`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/pages/Municipalities.tsx web/src/pages/Municipalities.test.tsx web/src/pages/Municipality.tsx web/src/test/server.ts
git commit -m "feat(console): a town's address is its slug; no domains

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 17: every raw URL builds from the town's base

Two kinds of site. (a) The ones that read `window.location.origin`: the tile templates, the
raw fetch helpers, the uploads, the copy-link button. (b) The ones that spell a bare
`/api/v1/...` as an `href`, an `<img src>` or a helper argument: in a town they resolve against
the document to the ROOT API, where `RequireTenant` answers 404. Both move onto `lib/appBase.ts`;
the two guards in `appBase.test.ts` prove nothing is left.

**Files (a):**
- Modify: `web/src/map/harborLayers.ts:87,106` → `apiUrl("/map/depth-tiles/{z}/{x}/{y}.png")`, `apiUrl("/map/sonar-tiles/{z}/{x}/{y}.png")`
- Modify: `web/src/lib/postForm.ts:19`, `web/src/lib/uploadForm.ts:21` → `absoluteUrl(path)` (the callers now pass a path that carries the town, see below)
- Modify: `web/src/ui/DocumentField.tsx:67,103` → `apiUrl(...)`; `web/src/people/PersonPhotoPicker.tsx:14` → `apiUrl("/me/photo")`; `web/src/pages/AdminHarbor.tsx:373,421` → `apiUrl("/admin/depth-survey")`, `apiUrl("/admin/sonar-survey")`; `web/src/compliance/EvidencePage.tsx:117` → `apiUrl("/admin/compliance/evidence")`
- Modify: `web/src/inventory/InventoryNodePanel.tsx:284` → `` `${appBase()}${path}` `` (a page path under the town)

**Files (b):**
- Modify: `web/src/ui/DocumentField.tsx:123` → `href={apiPath(\`/documents/${id}\`)}`
- Modify: `web/src/record/RecordDetails.tsx:143` → `apiPath(asAdmin ? "/admin/documents/" : "/documents/")`
- Modify: `web/src/people/InsuranceSummary.tsx:28` → `apiPath(...)`
- Modify: `web/src/compliance/EvidencePage.tsx:69` → `href={apiPath(\`/admin/compliance/evidence/${ev.id}/file\`)}`
- Modify: `web/src/account/PolicyForm.tsx:191` → `apiPath(\`/documents/${documentId}\`)`
- Modify: `web/src/vessels/photoUrl.ts:5`, `web/src/vessels/uploadPhoto.ts:25,48`, `web/src/vessels/uploadPhotoDraft.ts:30` → `apiPath(...)`
- Modify: `web/src/people/PersonAvatar.tsx:9`, `web/src/people/PersonPhotoPicker.tsx:51`, `web/src/account/certificate.ts:15` → `apiPath(...)`
- Modify: `web/src/auth/csrf.ts:72` → `.startsWith(apiPath("/admin/inventory"))` (the `inventory-updated` event must still fire in a town)
- Modify: `web/src/pages/AdminHarbor.tsx:353`: the comment quotes `"/api/v1"`; the literal guard matches comments too, so reword it ("same-origin, through apiUrl, credentials included")
- Modify: `web/src/map/HarborMap.test.tsx` (or the test that checks the tile URL)
- Unchanged: `web/src/lib/errorReporter.test.tsx:13` builds its own base from the bare origin, which still matches the reporter's root endpoint

- [ ] **Step 1: Make the changes**

Import `apiPath`, `apiUrl`, `appBase`, `absoluteUrl` from `../lib/appBase` (adjust the relative path per file). Do not change `lib/errorReporter.ts`: it reports to the root endpoint on purpose.

- [ ] **Step 2: Add a tile assertion**

In the map test that records sources (search `depth-tiles` under `web/src/map/*.test.tsx`), assert the depth source's tile URL equals `` `${window.location.origin}/provincetown/api/v1/map/depth-tiles/{z}/{x}/{y}.png` ``: jsdom is in the town, and the tile carries it.

- [ ] **Step 3: Run the guards and the suite**

Run: `pnpm --filter web exec vitest run src/lib/appBase.test.ts src/map && pnpm --filter web exec tsc --noEmit -p .`
Expected: both guards pass (no `window.location.origin` and no `/api/v1` literal outside the allowed files); the map tests pass.

- [ ] **Step 4: Run the whole web suite**

Run: `pnpm --filter web exec vitest run --coverage`
Expected: PASS, floors met.

- [ ] **Step 5: Commit**

```bash
git add web/src/map/harborLayers.ts web/src/lib/postForm.ts web/src/lib/uploadForm.ts web/src/ui/DocumentField.tsx web/src/people web/src/pages/AdminHarbor.tsx web/src/compliance/EvidencePage.tsx web/src/inventory/InventoryNodePanel.tsx web/src/record/RecordDetails.tsx web/src/account/PolicyForm.tsx web/src/account/certificate.ts web/src/vessels/photoUrl.ts web/src/vessels/uploadPhoto.ts web/src/vessels/uploadPhotoDraft.ts web/src/auth/csrf.ts web/src/map/*.test.tsx
git commit -m "feat(web): every raw URL and API path carries the town

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

## Phase 4 — links that leave the app

### Task 18: a municipality base URL; the auth and application links

> Review note (tasks 4 and 7): the request-based base rule now exists twice, in
> `api.BaseMiddleware` + `requestScheme` (`internal/api/httpctx.go`) and in `webui.pageBase` +
> `requestOrigin` (`internal/webui/embed.go`), and `webOrigin` holds a third, host-based rule.
> This task leaves ONE: `tenancy.Middleware` computes the base (scheme from TLS or
> `X-Forwarded-Proto`, the Host, then `/<slug>` for a town) and stores it beside the tenant;
> `tenancy.BaseFromContext(ctx)` reads it. `api.baseFrom` becomes a thin call to it,
> `api.BaseMiddleware`, `api.requestScheme`, `webui.pageBase` and `webui.requestOrigin` go
> away (the webui handler reads `tenancy.BaseFromContext`), and `webOrigin` is deleted as
> planned. `tenancy.BaseURL(platformHost, slug)` stays for links built with no request.
> Guard an empty slug (never add a trailing slash). Keep `TestBaseMiddleware`'s cases as
> tests of the tenancy middleware.

**Files:**
- Create: `backend/internal/tenancy/baseurl.go`, `baseurl_test.go`
- Modify: `backend/internal/auth/service.go` (`LinkBuilder`, `NewService`, `email`, `brandForHost`, `Register`, `RequestSetPassword`, `ClaimLink`, `ResendVerification`, `TenantBase`)
- Modify: `backend/internal/applications/service.go:110-137,158,636-650` and `email.go:38-147`, plus every file that calls `s.resetLink(` or `s.tenantHost(` (26 sites: `grep -rn "resetLink\|tenantHost(" backend/internal/applications/*.go`)
- Modify: `backend/internal/messaging/service.go` (constructor, line 367, line 441)
- Modify: `backend/internal/api/admin_handlers.go:12-35`, `auth_handlers.go:72,145,155`, `application_handlers.go` (8 sites), `checkout_handlers.go:56`, `invoice_handlers.go` (3), `issue_handlers.go:62`, `sales_handlers.go` (2), `shop_handlers.go:119`, `waitlist_handlers.go:88`, `finance_handlers.go:183-196` (delete `webOrigin`)
- Modify: `backend/cmd/server/main.go` (the link builder, `auth.NewService`, `applications.NewService`, `messaging.NewService`)
- Modify: every test that constructs these services (9 files with `applications.NewService(`, the `auth.NewService(` and `messaging.NewService(` sites), and the link assertions marked `TODO(task 18)`

- [ ] **Step 1: Write the failing test for the base URL**

```go
// backend/internal/tenancy/baseurl_test.go
package tenancy

import "testing"

func TestBaseURL(t *testing.T) {
	cases := []struct{ host, slug, want string }{
		{"harbormaster.boats", "provincetown", "https://harbormaster.boats/provincetown"},
		{"harbormaster.boats", "", "https://harbormaster.boats"},
		{"staging.harbormaster.boats", "wellfleet", "https://staging.harbormaster.boats/wellfleet"},
		{"localhost:8080", "provincetown", "http://localhost:8080/provincetown"},
		{"web-pr-12.up.railway.app", "provincetown", "https://web-pr-12.up.railway.app/provincetown"},
	}
	for _, c := range cases {
		if got := BaseURL(c.host, c.slug); got != c.want {
			t.Errorf("BaseURL(%q,%q) = %q, want %q", c.host, c.slug, got, c.want)
		}
	}
}
```

- [ ] **Step 2: Write `BaseURL`**

```go
// backend/internal/tenancy/baseurl.go
package tenancy

import "strings"

// BaseURL is a municipality's public base, "https://<platform host>/<slug>", or the platform
// root when slug is empty. The ONE rule for a link built with no request at hand (a webhook, a
// worker, an email sent later). A development host (localhost, *.localhost, 127.0.0.1) is
// plain http. A request handler uses the request's own base instead (api.baseFrom).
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
```

Run: `cd backend && go test ./internal/tenancy/ -run TestBaseURL -count=1` → PASS.

- [ ] **Step 3: The auth service takes a base, not a host**

In `backend/internal/auth/service.go`:

```go
// LinkBuilder builds an absolute URL for an email link from a BASE URL (scheme, host and, in a
// town, "/<slug>"), a page path and the raw token, e.g.
// https://harbormaster.boats/provincetown/set-password?token=RAW
type LinkBuilder func(base, path, rawToken string) string

type Service struct {
	store      *db.Store
	mailer     Mailer
	link       LinkBuilder
	tenantBase func(slug string) string // a town's base with no request at hand
	invalidate func(identityID uuid.UUID) error
	now        func() time.Time
}

func NewService(store *db.Store, mailer Mailer, link LinkBuilder, tenantBase func(slug string) string) *Service
```

- Rename the `host` parameter to `base` in `Register`, `RequestSetPassword`, `ClaimLink`, `ResendVerification` and `email`.
- `email(ctx, tenantID *uuid.UUID, base, to, kind, rawToken string)`: the brand comes from the tenant id when given (`GetTenantByID`), else `email.DefaultBrand`. `Register` passes `&tenantID`; the two root flows pass `nil`. Delete `brandForHost`.
- Add:

```go
// TenantBase returns a town's public base URL for a link built with no request at hand (a
// super-admin inviting an admin from the console, a worker's email).
func (s *Service) TenantBase(ctx context.Context, tenantID uuid.UUID) (string, error) {
	t, err := s.store.Queries().GetTenantByID(ctx, tenantID)
	if err != nil {
		return "", err
	}
	return s.tenantBase(t.Slug), nil
}
```

- [ ] **Step 4: The applications service**

`backend/internal/applications/service.go`: the `resetLink` field and constructor parameter become `tenantBase func(slug string) string`; `SubmitInput.Host` becomes `Base string // the request base, for the email links`. In `email.go`:

```go
// The email links are the base plus a page path. `base` is the request's base in a handler
// (api.baseFrom) or tenantBase(ctx, tenantID) when no request is at hand.
func resetLink(base string) string                        { return base + "/reset" }
func permitLink(base string, id uuid.UUID) string          { return base + "/permits/" + id.String() }
func applicationsLink(base string) string                  { return base + "/applications" }
func invoiceLink(base string, id uuid.UUID) string         { return base + "/invoices/" + id.String() }
func adminRecordLink(base string, id uuid.UUID) string     { return base + "/admin/permits/" + id.String() }
func adminInvoiceLink(base string, id uuid.UUID) string    { return base + "/admin/invoices/" + id.String() }

// tenantBase is the base for a link when no request base is known (a webhook, a worker).
func (s *Service) tenantBase(ctx context.Context, tenantID uuid.UUID) string {
	t, err := s.store.Queries().GetTenantByID(ctx, tenantID)
	if err != nil {
		return ""
	}
	return s.baseFor(t.Slug)
}
```

(`applicationLink` keeps its nil-id branch.) Rename the struct field to `baseFor` to avoid the clash with the method. Update the 26 call sites: `s.resetLink(host)` → `resetLink(base)`, `s.tenantHost(ctx, tid)` → `s.tenantBase(ctx, tid)`, and every parameter named `host` that carries a link base becomes `base`.

- [ ] **Step 5: Messaging, the handlers and main**

- `messaging.NewService(store, mailer, baseFor func(slug string) string)`; line 367 reads `t.Slug` from the `GetTenantByID` row it already has and sets `base := s.baseFor(t.Slug)`; line 441 becomes `URL: base + "/account/messages/" + id.String()`.
- `admin_handlers.go` `targetTenant` returns the base: `baseFrom(ctx)` for a tenant admin, `s.auth.TenantBase(ctx, tid)` for a super-admin.
- Every handler site in the list replaces `hostFrom(ctx)` with `baseFrom(ctx)`, and `webOrigin(hostFrom(ctx))` with `baseFrom(ctx)`. Delete `webOrigin`. `test_login_handlers.go:41` and `client_errors.go:103` keep `hostFrom`.
- `cmd/server/main.go`:

```go
	tenantBase := func(slug string) string { return tenancy.BaseURL(cfg.PlatformHost, slug) }
	link := func(base, path, rawToken string) string {
		return base + path + "?token=" + url.QueryEscape(rawToken)
	}
	authsvc := auth.NewService(store, mailer, link, tenantBase)
	// ...
	appsvc := applications.NewService(store, mailer, tenantBase, billing.NewService(store))
	// ...
	messagingsvc := messaging.NewService(store, mailer, tenantBase)
```

  Delete the `scheme` variable if nothing else uses it (the compliance service builds `scheme+"://"+cfg.PlatformHost`; replace that with `tenancy.BaseURL(cfg.PlatformHost, "")`).

- [ ] **Step 6: The tests**

- Every test constructor: `auth.NewService(store, auth.LogMailer{}, func(base, path, raw string) string { return base + path }, func(slug string) string { return "http://harbor.app/" + slug })`; `applications.NewService(store, mail, func(slug string) string { return "http://harbor.app/" + slug }, billing.NewService(store))`; `messaging.NewService(store, mail, func(slug string) string { return "http://harbor.app/" + slug })`.
- The assertions marked `TODO(task 18)`: a link now reads `http://harbor.app/ptown/...`. Remove the markers.
- Add one assertion in `auth_e2e_test.go`'s register flow: the verification email's link starts with `http://harbor.app/ptown/verify-email?token=`.

Run: `cd backend && go vet ./... && go test ./... -count=1 -timeout 30m 2>&1 | grep -v '^ok'`
Expected: nothing but the coverage lines; no FAIL. `grep -rn "TODO(task 18)" backend` prints nothing.

- [ ] **Step 7: Commit**

```bash
git add backend/internal/tenancy/baseurl.go backend/internal/tenancy/baseurl_test.go backend/internal/auth backend/internal/applications backend/internal/messaging backend/internal/api backend/cmd/server/main.go
git commit -m "feat(links): every link that leaves the app builds from the town's base URL

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 19: the whole check passes

- [ ] **Step 1: Run the gate on the clean tree**

Run: `git status --short` (must be empty) then `scripts/check.sh`
Expected: every step passes: generated code is current, `go vet`, the backend suite and its floor, the type checks, the web suite and its floors, the build, and the coverage of the changed lines.

- [ ] **Step 2: Fix what fails, in its task's area, with a test, and run the gate again.**

---

## Phase 5 — previews, smoke, deployment and docs

### Task 20: the smoke tests and the workflow

**Files:**
- Modify: `e2e/playwright.config.ts:5` (the comment)
- Modify: `.github/workflows/smoke.yml:43-49`

- [ ] **Step 1: Change the URLs**

`smoke.yml`: `tenant=https://harbormaster.boats/provincetown; apex=https://harbormaster.boats` for production; `tenant=https://staging.harbormaster.boats/provincetown; apex=https://staging.harbormaster.boats` for staging; for a preview, `tenant="$DEPLOY_URL/provincetown"; apex="$DEPLOY_URL"` (after the `https://` fix-up). The config comment: `SMOKE_TENANT_URL  a municipality's address, e.g. https://staging.harbormaster.boats/provincetown`.

Playwright resolves `page.goto("/apply")` against the ORIGIN of `baseURL`, not its path, so with a town `baseURL` a leading-slash path lands on the root site. In `e2e/tests/public.spec.ts` and `signed-in.spec.ts`, build every town address from the variable: `const town = process.env.SMOKE_TENANT_URL!;` then `page.goto(town)`, `page.goto(\`${town}/apply\`)`, `request.get(\`${town}/api/v1/health\`)`. The sign-in page lives at the root: `page.goto(\`${apex}/login\`)` where the apex is known, else `test.skip`.

- [ ] **Step 2: Commit**

```bash
git add e2e/playwright.config.ts e2e/tests/public.spec.ts .github/workflows/smoke.yml
git commit -m "ci(smoke): the town is a path under the platform host

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 21: the documents

> Update the design system too (convention 22): `docs/design-system/README.md` (~18, "Each municipality is a tenant on its own hostname") and `docs/design-system/information-architecture.md` (~25, "Each municipality has its own host"), plus a line on the console's municipality page (an Address line, no Domains section) and the chooser (a plain link per town) if those pages are described there.
> In `docs/architecture/development.md` (testing), say: web tests run in two Vitest projects, `town` (jsdom at `/provincetown/`) and `root` (jsdom at `/`); a test of a root page (platform console, compliance, chooser, landing) goes in `ROOT_TESTS` in `web/vitest.config.ts`.
> Also sweep the code comments that still describe host tenancy (from the Task 9 review): `openapi/openapi.yaml` (the `getMemberships` summary says "apex chooser"; line ~96 "tenant host = tenant user; apex = super-admin"), `backend/internal/api/router.go` (~79 "realm derived from the host", ~98 "NOT tenant host", ~345 "Super-admin (apex) only"), `backend/internal/auth/session.go` (~32 "host-scoped: a tenant's cookie is never sent to another host"; isolation now comes from the membership check), and `backend/internal/db/db.go` (~23, ~27 "tenants/tenant_domains lookups"). Change the reserved-slug message in `platform_handlers.go` to "This slug is reserved or invalid." and its test, so the message and the field agree.

**Files:**
- Modify: `AGENTS.md` (the opening paragraph: "Each tenant is a municipality served under a path of the one host, `harbormaster.boats/provincetown`"; "Working environment": the staging examples; convention 4; "Where everything else is" is unchanged)
- Modify: `docs/architecture/conventions.md:18-20` (convention 4: "The tenant comes from the resolved URL path only, never from a client id, header or body. `tenancy.PathResolver` reads the first segment once; handlers use `tenancy.FromContext` and MUST NOT read the `Host` header or the URL path.")
- Modify: `docs/architecture/overview.md` (the tenancy mechanics: the resolver, the reserved list, the request base; drop `tenant_domains` from the non-RLS list; drop `*.localhost`)
- Modify: `docs/architecture/auth.md` (one session across towns; the chooser links; delete the handoff paragraphs; the test sign-in picker's town from `next`; the email brand by tenant id)
- Modify: `docs/architecture/deployment.md` (the staging and production domains: one custom domain each, no wildcard; the preview's platform host from `RAILWAY_PUBLIC_DOMAIN`; delete `PREVIEW_TENANT_SLUG`, `CANONICAL_HOST_ALIASES` and the preview host paragraph; note that Railway's generated `*.up.railway.app` host now redirects to the custom domain on staging and production, except `/api/v1/health`, so nobody tests on it; the release steps below)
- Modify: `docs/architecture/development.md` and `README.md` (local URLs `http://localhost:5173/provincetown` and `/gloucester`; `ALLOWED_ORIGINS=http://localhost:5173`; the seed note)
- Modify: `docs/architecture/platform-console.md` (no domains; the address is the slug; reserved slugs)
- Modify: `docs/architecture/maps.md` (the tile URLs go through `lib/appBase.ts`)
- Modify: `docs/superpowers/specs/2026-11-05-one-host-towns-by-path-design.md` (status: built, with the commit)

- [ ] **Step 1: Make the edits.** Write new text in Simplified Technical English. Do not rewrite old text only to change its style.

- [ ] **Step 2: Check the links**

Run: `grep -rn "provincetown\.\(staging\.\)\?harbormaster\.boats\|\.localhost:5173\|tenant_domains\|CANONICAL_HOST_ALIASES\|PREVIEW_TENANT_SLUG\|handoff" AGENTS.md README.md docs/architecture docs/process | grep -v "superpowers"`
Expected: only historical notes (dated paragraphs that describe the past) remain. Each current instruction names the path shape.

- [ ] **Step 3: Commit**

```bash
git add AGENTS.md README.md docs/architecture docs/superpowers/specs/2026-11-05-one-host-towns-by-path-design.md
git commit -m "docs: one host, towns by path

Refs #263

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 22: push to staging, validate, and the release steps

- [ ] **Step 1: Fetch, rebase if needed, run the gate, push**

```bash
git fetch origin
git rebase origin/staging          # only when origin/staging moved; then run the gate again
scripts/check.sh
git push origin HEAD:staging       # from the branch; or `git push origin staging` when on it
```

- [ ] **Step 2: Validate on staging** (after the deploy)

| Check | Expect |
|---|---|
| `https://staging.harbormaster.boats/provincetown` | the harbor map on Provincetown's waters, Provincetown's brand color |
| `https://staging.harbormaster.boats/wellfleet` | Wellfleet's map and brand |
| `https://staging.harbormaster.boats/nowhere` | "No such municipality" with a link to the home page |
| `curl -si https://staging.harbormaster.boats/nowhere/api/v1/tenant` | `404`, JSON `{"message":"No such municipality."}` |
| `curl -si https://provincetown.staging.harbormaster.boats/apply` | `301` to `https://staging.harbormaster.boats/apply` |
| `/provincetown/admin/harbor` signed out | lands on `/login?next=/provincetown/admin/harbor`; after sign-in, back on the town's admin page |
| sign in once, open `/provincetown/account` then `/wellfleet/account` | signed in on both, with each town's own membership |
| the test sign-in at `/login?next=/provincetown/admin` | lists Provincetown's accounts |
| an email from an apply on `/provincetown/apply` | its links start with `https://staging.harbormaster.boats/provincetown/` |
| a link preview of `/provincetown/apply` (curl the HTML) | `og:url` = that address, title "Apply for a permit · Provincetown Harbor" |
| the console: create a municipality with slug `login` | refused with the slug field error |
| `scripts/check.sh` record | the pre-push hook accepted the commit |

- [ ] **Step 3: Move the board**

Move issue #263 to **in review** with a comment that names the commit. Remove its `P1` label.

- [ ] **Step 4: Production steps, listed in the promotion pull request**

0. Before the promotion, save the production hostnames: `SELECT tenant_id, hostname, is_primary FROM tenant_domains;` (keep the output with the pull request). Migration 0106 drops that table; its down migration recreates it empty. A rollback by redeploying the previous image therefore also needs the down migration and a re-insert of those rows, or every town request fails. During the deploy, once 0106 commits, the old instance cannot resolve hosts until the new one is healthy; deploy at a quiet hour.
1. Promote `staging` to `master` (fast-forward; `docs/process/git-and-release.md`).
2. Confirm `https://harbormaster.boats/provincetown` serves and `https://provincetown.harbormaster.boats/` answers `301` to `https://harbormaster.boats/`.
3. In Railway, remove the custom domains `*.harbormaster.boats`, `*.staging.harbormaster.boats` and every per-town domain from the web services. Keep `harbormaster.boats` and `staging.harbormaster.boats`.
4. In DNS, remove the wildcard records.
5. Remove `CANONICAL_HOST_ALIASES` and `PREVIEW_TENANT_SLUG` from the Railway variables.
6. Postmark's webhook and the Stripe webhooks already point at the root: no change.

---

## Done when

- Every task's commit is on `staging` with the gate's record.
- The staging table above passes.
- Issue #263 is in **in review** with the commit named, and awaits verification against its acceptance criteria by a session that did not build it.
