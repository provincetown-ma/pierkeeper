package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRedirectToCanonicalHost(t *testing.T) {
	reached := false
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reached = true
		w.WriteHeader(http.StatusOK)
	})

	t.Run("no aliases configured leaves every host alone", func(t *testing.T) {
		h := redirectToCanonicalHost("harbormaster.boats", nil)(next)
		for _, host := range []string{"harbormaster.boats", "www.harbormaster.boats", "anything.test"} {
			reached = false
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.Host = host
			h.ServeHTTP(rec, req)
			if !reached || rec.Code != http.StatusOK {
				t.Fatalf("%s: want pass-through, got %d", host, rec.Code)
			}
		}
	})

	h := redirectToCanonicalHost("harbormaster.boats", []string{"www.harbormaster.boats"})(next)

	t.Run("the canonical host and a municipality are untouched", func(t *testing.T) {
		for _, host := range []string{"harbormaster.boats", "provincetown.harbormaster.boats"} {
			reached = false
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/admin/municipalities", nil)
			req.Host = host
			h.ServeHTTP(rec, req)
			if !reached {
				t.Fatalf("%s must not be redirected, got %d", host, rec.Code)
			}
		}
	})

	t.Run("an alias GET gets a cacheable 301 keeping path and query", func(t *testing.T) {
		reached = false
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/apply/mooring-permit?ref=abc", nil)
		req.Host = "www.harbormaster.boats"
		h.ServeHTTP(rec, req)
		if reached {
			t.Fatal("an alias must not reach the app")
		}
		if rec.Code != http.StatusMovedPermanently {
			t.Fatalf("GET should be 301, got %d", rec.Code)
		}
		if got := rec.Header().Get("Location"); got != "https://harbormaster.boats/apply/mooring-permit?ref=abc" {
			t.Fatalf("Location = %q", got)
		}
	})

	t.Run("a non-GET alias gets 308 so the method and body survive", func(t *testing.T) {
		// 301 lets a client rewrite POST to GET and drop the body. Nothing should POST to
		// the alias, but a redirect that can silently discard a webhook body is not worth it.
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/stripe", nil)
		req.Host = "www.harbormaster.boats"
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusPermanentRedirect {
			t.Fatalf("POST should be 308, got %d", rec.Code)
		}
	})

	t.Run("matching ignores case and port", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Host = "WWW.Harbormaster.Boats:443"
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusMovedPermanently {
			t.Fatalf("want 301 for a cased/ported alias, got %d", rec.Code)
		}
	})

	t.Run("an alias equal to the canonical host is ignored, never a loop", func(t *testing.T) {
		loop := redirectToCanonicalHost("harbormaster.boats", []string{"harbormaster.boats"})(next)
		reached = false
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Host = "harbormaster.boats"
		loop.ServeHTTP(rec, req)
		if !reached {
			t.Fatalf("self-redirect must be dropped, got %d", rec.Code)
		}
	})
}
