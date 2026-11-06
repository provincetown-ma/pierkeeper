package tenancy

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBaseURL(t *testing.T) {
	cases := []struct{ host, slug, want string }{
		{"harbormaster.boats", "provincetown", "https://harbormaster.boats/provincetown"},
		{"harbormaster.boats", "", "https://harbormaster.boats"},
		{"staging.harbormaster.boats", "wellfleet", "https://staging.harbormaster.boats/wellfleet"},
		{"localhost:8080", "provincetown", "http://localhost:8080/provincetown"},
		{"127.0.0.1:8080", "", "http://127.0.0.1:8080"},
		{"harbor.localhost", "ptown", "http://harbor.localhost/ptown"},
		{"web-pr-12.up.railway.app", "provincetown", "https://web-pr-12.up.railway.app/provincetown"},
	}
	for _, c := range cases {
		if got := BaseURL(c.host, c.slug); got != c.want {
			t.Errorf("BaseURL(%q, %q) = %q, want %q", c.host, c.slug, got, c.want)
		}
	}
}

type fixedResolver struct{ t *Tenant }

func (f fixedResolver) Resolve(context.Context, *http.Request) (*Tenant, error) { return f.t, nil }

func TestMiddlewareStoresTheRequestBase(t *testing.T) {
	var gotHost, gotBase string
	capture := http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		gotHost, gotBase = HostFromContext(r.Context()), BaseFromContext(r.Context())
	})
	t.Run("root over http", func(t *testing.T) {
		r := httptest.NewRequest("GET", "http://harbor.app/login", nil)
		Middleware(fixedResolver{nil}, "")(capture).ServeHTTP(httptest.NewRecorder(), r)
		if gotHost != "harbor.app" || gotBase != "http://harbor.app" {
			t.Fatalf("host %q base %q", gotHost, gotBase)
		}
	})
	t.Run("town behind TLS termination", func(t *testing.T) {
		r := httptest.NewRequest("GET", "http://harbormaster.boats/provincetown/api/v1/map", nil)
		r.Header.Set("X-Forwarded-Proto", "https")
		Middleware(fixedResolver{&Tenant{Slug: "provincetown"}}, "")(capture).ServeHTTP(httptest.NewRecorder(), r)
		if gotHost != "harbormaster.boats" || gotBase != "https://harbormaster.boats/provincetown" {
			t.Fatalf("host %q base %q", gotHost, gotBase)
		}
	})
}

func TestMiddlewareLinkBaseIgnoresTheRequestHost(t *testing.T) {
	var gotBase, gotLink string
	capture := http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		gotBase, gotLink = BaseFromContext(r.Context()), LinkBaseFromContext(r.Context())
	})
	t.Run("a forged host in a town", func(t *testing.T) {
		r := httptest.NewRequest("POST", "http://evil.localhost/provincetown/api/v1/auth/request-password-reset", nil)
		r.Header.Set("X-Forwarded-Proto", "https")
		Middleware(fixedResolver{&Tenant{Slug: "provincetown"}}, "harbormaster.boats")(capture).ServeHTTP(httptest.NewRecorder(), r)
		if gotBase != "https://evil.localhost/provincetown" || gotLink != "https://harbormaster.boats/provincetown" {
			t.Fatalf("base %q link %q", gotBase, gotLink)
		}
	})
	t.Run("the root", func(t *testing.T) {
		r := httptest.NewRequest("GET", "http://evil.localhost/login", nil)
		Middleware(fixedResolver{nil}, "harbormaster.boats")(capture).ServeHTTP(httptest.NewRecorder(), r)
		if gotLink != "https://harbormaster.boats" {
			t.Fatalf("link %q", gotLink)
		}
	})
	t.Run("no platform host gives the request base", func(t *testing.T) {
		r := httptest.NewRequest("GET", "http://harbor.app/login", nil)
		Middleware(fixedResolver{nil}, "")(capture).ServeHTTP(httptest.NewRecorder(), r)
		if gotLink != "http://harbor.app" {
			t.Fatalf("link %q", gotLink)
		}
	})
}
