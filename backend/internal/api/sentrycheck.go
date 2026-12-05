package api

import (
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"time"
)

// TEMPORARY (December 5, 2026): the check that a server error reaches Sentry. A second PR
// removes this file and its route after the check on staging.
//
// GET /api/v1/sentry-test-error exists only when SENTRY_TEST_ERROR=true. It logs one error
// at the Error level, which makes a Sentry issue (internal/errorreport), and answers 500.
// Hand-mounted: it is not part of the API contract.

func sentryTestErrorEnabled() bool { return os.Getenv("SENTRY_TEST_ERROR") == "true" }

func handleSentryTestError(w http.ResponseWriter, r *http.Request) {
	err := fmt.Errorf("Sentry test error %d", time.Now().Unix())
	slog.ErrorContext(r.Context(), "sentry-test: server error", "err", err)
	writeAPIError(w, http.StatusInternalServerError, err.Error())
}
