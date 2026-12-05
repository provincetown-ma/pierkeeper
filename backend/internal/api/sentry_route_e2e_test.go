package api_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// TEMPORARY with sentrycheck.go: the router mounts the Sentry test route only when
// SENTRY_TEST_ERROR=true, and the route answers 500 through the full middleware chain.
func TestSentryTestRouteThroughTheRouter(t *testing.T) {
	t.Setenv("SENTRY_TEST_ERROR", "true")
	e := setupAPI(t)
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/sentry-test-error", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500; body %s", rec.Code, rec.Body.String())
	}
}
