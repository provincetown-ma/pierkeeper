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
