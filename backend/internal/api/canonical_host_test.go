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

	t.Run("a HEAD gets a 301", func(t *testing.T) {
		if rec := serve(h, http.MethodHead, "/apply", "www.harbormaster.boats"); reached || rec.Code != http.StatusMovedPermanently {
			t.Fatalf("reached=%v code=%d", reached, rec.Code)
		}
	})

	t.Run("the health exemption is an exact path", func(t *testing.T) {
		if rec := serve(h, http.MethodGet, "/api/v1/healthz", "healthcheck.railway.app"); reached || rec.Code != http.StatusMovedPermanently {
			t.Fatalf("healthz: reached=%v code=%d", reached, rec.Code)
		}
	})

	t.Run("the health exemption is a path, not a host", func(t *testing.T) {
		if rec := serve(h, http.MethodGet, "/apply", "healthcheck.railway.app"); reached || rec.Code != http.StatusMovedPermanently {
			t.Fatalf("apply: reached=%v code=%d", reached, rec.Code)
		}
	})

	t.Run("a configured host with a port and mixed case matches", func(t *testing.T) {
		h2 := redirectToPlatformHost("HarborMaster.boats:443")(next)
		if rec := serve(h2, http.MethodGet, "/", "harbormaster.boats"); !reached || rec.Code != http.StatusOK {
			t.Fatalf("reached=%v code=%d", reached, rec.Code)
		}
	})

	t.Run("a webhook on an old host is not redirected", func(t *testing.T) {
		for _, path := range []string{"/api/v1/webhooks/stripe", "/api/v1/webhooks/stripe-v2", "/api/v1/webhooks/postmark"} {
			if rec := serve(h, http.MethodPost, path, "www.harbormaster.boats"); !reached || rec.Code != http.StatusOK {
				t.Fatalf("%s: reached=%v code=%d", path, reached, rec.Code)
			}
		}
	})

	t.Run("the OIDC issuer answers on an old host", func(t *testing.T) {
		for _, path := range []string{"/oidc/.well-known/openid-configuration", "/oidc/jwks.json"} {
			if rec := serve(h, http.MethodGet, path, "www.harbormaster.boats"); !reached || rec.Code != http.StatusOK {
				t.Fatalf("%s: reached=%v code=%d", path, reached, rec.Code)
			}
		}
	})

	t.Run("the path exemptions are prefixes with a slash", func(t *testing.T) {
		for _, path := range []string{"/api/v1/webhooks", "/oidc", "/oidcx/jwks.json", "/provincetown/api/v1/webhooks/stripe"} {
			if rec := serve(h, http.MethodGet, path, "www.harbormaster.boats"); reached || rec.Code != http.StatusMovedPermanently {
				t.Fatalf("%s: reached=%v code=%d", path, reached, rec.Code)
			}
		}
	})

	t.Run("the health check passes on any host", func(t *testing.T) {
		if rec := serve(h, http.MethodGet, "/api/v1/health", "healthcheck.railway.app"); !reached || rec.Code != http.StatusOK {
			t.Fatalf("health: reached=%v code=%d", reached, rec.Code)
		}
	})
}
