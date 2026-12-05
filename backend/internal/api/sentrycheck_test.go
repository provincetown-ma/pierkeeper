package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSentryTestErrorIsOffByDefault(t *testing.T) {
	t.Setenv("SENTRY_TEST_ERROR", "")
	if sentryTestErrorEnabled() {
		t.Fatal("the test route is on without SENTRY_TEST_ERROR=true")
	}
	t.Setenv("SENTRY_TEST_ERROR", "true")
	if !sentryTestErrorEnabled() {
		t.Fatal("the test route is off with SENTRY_TEST_ERROR=true")
	}
}

func TestSentryTestErrorAnswers500(t *testing.T) {
	rec := httptest.NewRecorder()
	handleSentryTestError(rec, httptest.NewRequest(http.MethodGet, "/api/v1/sentry-test-error", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	var body ErrorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || !strings.HasPrefix(body.Message, "Sentry test error ") {
		t.Fatalf("body = %q (%v)", rec.Body.String(), err)
	}
}
