package api_test

import (
	"testing"
)

// A refused mutation must leave a trace. Two outages were invisible because nothing
// recorded that a request had been refused, making "the save did nothing" impossible to
// tell apart from "the request never arrived". The correlation id is the seam automatic
// error reporting will hang off, so it has to reach the client too.
func TestRefusedMutationCarriesACorrelationID(t *testing.T) {
	e := setupMapAPI(t)
	c := e.client(t, "provincetown.localhost")

	// Unauthenticated mutation → refused by the admin guard.
	r := c.post("/api/v1/admin/permit-types", obj("name", "Nope"))
	if r.StatusCode < 400 {
		t.Fatalf("expected a refusal, got %d", r.StatusCode)
	}
	if r.Header.Get("X-Request-Id") == "" {
		t.Fatal("a refusal must carry X-Request-Id so it can be correlated with the server log")
	}

	// A successful request carries one too — a report may be about a wrong result, not
	// only an error.
	ok := c.get("/api/v1/health")
	if ok.Header.Get("X-Request-Id") == "" {
		t.Fatal("successful responses should carry X-Request-Id as well")
	}
}
