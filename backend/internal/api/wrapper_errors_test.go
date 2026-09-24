package api_test

import (
	"strings"
	"testing"
)

// A body that cannot bind to the contract type is rejected by the GENERATED wrapper,
// not by our handler — that path used to answer with unparseable plain text and log
// nothing, which is how a staging failure became undiagnosable. It must now answer with
// the same JSON ErrorResponse envelope as every deliberate refusal.
func TestMalformedBodyReturnsReadableError(t *testing.T) {
	e := setupMapAPI(t)
	admin := e.client(t, "provincetown.localhost")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// priceCents must be an integer; a string cannot bind.
	r := admin.post("/api/v1/admin/permit-types", obj(
		"name", "Broken", "glCodeId", glCodeID(t, admin, "9000-TEST"),
		"priceCents", "not-a-number", "billingPeriod", "one_time", "spatialMode", "none",
	))
	if r.StatusCode != 400 {
		t.Fatalf("malformed body: want 400, got %d", r.StatusCode)
	}
	if ct := r.Header.Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Fatalf("error body must be JSON so the UI can read it, got %q", ct)
	}
	var body struct {
		Message string `json:"message"`
	}
	decode(t, r, &body)
	if body.Message == "" {
		t.Fatal("a refusal must say what was wrong")
	}
}
