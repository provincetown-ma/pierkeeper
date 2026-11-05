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
