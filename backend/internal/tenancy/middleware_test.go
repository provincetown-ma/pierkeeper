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
	h := Middleware(errResolver{ErrNoSuchMunicipality}, "")(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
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
	h := Middleware(errResolver{errors.New("db down")}, "")(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/provincetown/api/v1/map", nil))
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d", rec.Code)
	}
}

func TestMiddlewarePermanentRedirectsOnSlugAlias(t *testing.T) {
	ptown := &Tenant{Slug: "provincetown-ma", Name: "Provincetown"}
	r := NewPathResolver(&fakeSlugs{bySlug: map[string]*Tenant{"provincetown": ptown}}, 0)
	h := Middleware(r, "")(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("the handler must not run on a redirect")
	}))
	for _, tc := range []struct {
		method, target, wantLoc string
	}{
		{"GET", "/provincetown", "/provincetown-ma"},
		{"GET", "/provincetown/", "/provincetown-ma/"},
		{"GET", "/provincetown/some/path?x=1", "/provincetown-ma/some/path?x=1"},
		{"POST", "/provincetown/some/path?x=1", "/provincetown-ma/some/path?x=1"},
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.target, nil))
		if rec.Code != http.StatusPermanentRedirect {
			t.Fatalf("%s %s: status = %d, want 308", tc.method, tc.target, rec.Code)
		}
		if loc := rec.Header().Get("Location"); loc != tc.wantLoc {
			t.Fatalf("%s %s: Location = %q, want %q", tc.method, tc.target, loc, tc.wantLoc)
		}
	}
}
