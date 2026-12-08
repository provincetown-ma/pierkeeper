package api_test

import (
	"testing"
)

// /health must exercise the dependencies the app cannot serve without. A hardcoded "ok"
// let a total PostGIS outage look green for hours while every map and permit read 500'd,
// so this asserts the check actually reaches the database and PostGIS.
func TestHealthChecksDependencies(t *testing.T) {
	e := setupMapAPI(t)
	c := e.client(t, "ptown")

	// The check has a deadline of 3 seconds. The first query of a new database can take longer
	// when the test server is under load, so a 503 gets more attempts. A stack that is not
	// healthy stays 503 and fails here.
	r := c.get("/api/v1/health")
	for attempt := 0; r.StatusCode == 503 && attempt < 5; attempt++ {
		r.Body.Close()
		r = c.get("/api/v1/health")
	}
	if r.StatusCode != 200 {
		t.Fatalf("healthy stack: want 200, got %d", r.StatusCode)
	}
	var body struct {
		Status   string `json:"status"`
		Database *bool  `json:"database"`
		Postgis  *bool  `json:"postgis"`
	}
	decode(t, r, &body)
	if body.Status != "ok" {
		t.Fatalf("status = %q, want ok", body.Status)
	}
	// The point of the change: these must be REPORTED, not assumed. A check that never
	// names what it verified can silently stop verifying it.
	if body.Database == nil || !*body.Database {
		t.Fatalf("database check missing or false: %+v", body)
	}
	if body.Postgis == nil || !*body.Postgis {
		t.Fatalf("postgis check missing or false: %+v", body)
	}
}
