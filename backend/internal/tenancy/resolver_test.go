package tenancy

import (
	"context"
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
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
		{"empty first segment", "//x", nil, "//x", nil},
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

func TestPathResolverStripsRawPathWithThePath(t *testing.T) {
	ptown := &Tenant{ID: uuid.New(), Slug: "provincetown"}
	r := NewPathResolver(&fakeSlugs{bySlug: map[string]*Tenant{"provincetown": ptown}}, 0)
	req := httptest.NewRequest("GET", "http://harbor.app/provincetown/api/v1/files/a%2Fb", nil)
	if _, err := r.Resolve(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	if req.URL.Path != "/api/v1/files/a/b" || req.URL.RawPath != "/api/v1/files/a%2Fb" {
		t.Fatalf("path = %q, raw = %q", req.URL.Path, req.URL.RawPath)
	}
}

func TestPathResolverNeverLooksUpALongSegment(t *testing.T) {
	lookup := &fakeSlugs{bySlug: map[string]*Tenant{}}
	r := NewPathResolver(lookup, 0)
	req := httptest.NewRequest("GET", "http://harbor.app/"+strings.Repeat("a", maxSlugLen+1)+"/apply", nil)
	if _, err := r.Resolve(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	if lookup.calls != 0 {
		t.Fatalf("lookup called %d times for a long segment", lookup.calls)
	}
}

func TestPathResolverNeverCachesAnError(t *testing.T) {
	ptown := &Tenant{ID: uuid.New(), Slug: "provincetown"}
	lookup := &fakeSlugs{bySlug: map[string]*Tenant{"provincetown": ptown}, err: errors.New("boom")}
	r := NewPathResolver(lookup, time.Minute)
	req := httptest.NewRequest("GET", "http://harbor.app/provincetown/apply", nil)
	if _, err := r.Resolve(context.Background(), req); err == nil {
		t.Fatal("want the database error")
	}
	lookup.err = nil
	if got, err := r.Resolve(context.Background(), req); err != nil || got != ptown {
		t.Fatalf("got %v, err %v", got, err)
	}
	if lookup.calls != 2 {
		t.Fatalf("calls = %d, want 2", lookup.calls)
	}
}

func TestPathResolverBoundsItsCache(t *testing.T) {
	lookup := &fakeSlugs{bySlug: map[string]*Tenant{}}
	now := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC)
	r := NewPathResolver(lookup, time.Minute)
	r.now = func() time.Time { return now }
	resolve := func(i int) {
		req := httptest.NewRequest("GET", fmt.Sprintf("http://harbor.app/town-%d/apply", i), nil)
		if _, err := r.Resolve(context.Background(), req); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < maxCacheEntries+100; i++ {
		resolve(i)
	}
	t.Logf("len(cache) after the flood = %d", len(r.cache))
	if len(r.cache) > maxCacheEntries {
		t.Fatalf("cache holds %d entries, max %d", len(r.cache), maxCacheEntries)
	}
	now = now.Add(2 * time.Minute)
	resolve(99999)
	t.Logf("len(cache) after expiry = %d", len(r.cache))
	if len(r.cache) != 1 {
		t.Fatalf("cache holds %d entries, want 1", len(r.cache))
	}
}

func TestPagePath(t *testing.T) {
	for in, want := range map[string]string{
		"/provincetown/set-password": "/set-password",
		"/provincetown":              "/",
		"/set-password":              "/set-password",
		"/api/v1/auth/csrf":          "/api/v1/auth/csrf",
		"/Provincetown/x":            "/Provincetown/x",
		"/":                          "/",
	} {
		if got := PagePath(in); got != want {
			t.Errorf("PagePath(%q) = %q, want %q", in, got, want)
		}
	}
}
