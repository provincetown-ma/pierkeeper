package api_test

import (
	"context"
	"io"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// ingestJob mirrors the IngestJob response shape for the async sonar upload.
type ingestJob struct {
	ID           string `json:"id"`
	Kind         string `json:"kind"`
	Status       string `json:"status"`
	WindowsTotal int    `json:"windowsTotal"`
	WindowsDone  int    `json:"windowsDone"`
	Error        string `json:"error"`
}

// waitSonarJob polls GET /admin/sonar-survey/job until the latest job reaches a terminal status
// (succeeded/failed), returning it. The shared worker (started by setupMapAPI) drains the queue.
func waitSonarJob(t *testing.T, admin *client) ingestJob {
	t.Helper()
	for i := 0; i < 120; i++ {
		var j ingestJob
		decode(t, admin.get("/api/v1/admin/sonar-survey/job"), &j)
		if j.Status == "succeeded" || j.Status == "failed" {
			return j
		}
		time.Sleep(250 * time.Millisecond)
	}
	t.Fatal("sonar ingest job did not finish within 30s")
	return ingestJob{}
}

// buildSonarGeoTIFF renders a small 3-band 8BUI RGB GeoTIFF in the DB (superuser, GDAL drivers
// available) and returns its bytes — the sonar analog of buildDepthGeoTIFF. w×h cells of `pixel`
// m anchored at (originX,originY) in `srid`, bands filled (r,g,b) with NODATA 0.
func buildSonarGeoTIFF(t *testing.T, pool *pgxpool.Pool, w, h int, originX, originY, pixel float64, srid, r, g, b int) []byte {
	t.Helper()
	rast := `ST_AddBand(ST_AddBand(ST_AddBand(
	           ST_MakeEmptyRaster($1::int,$2::int,$3::float8,$4::float8,$5::float8,-$5::float8,0,0,$6::int),
	           '8BUI'::text,$7::float8,0),'8BUI'::text,$8::float8,0),'8BUI'::text,$9::float8,0)`
	var out []byte
	if err := pool.QueryRow(context.Background(), "SELECT ST_AsGDALRaster("+rast+",'GTiff')",
		w, h, originX, originY, pixel, srid, float64(r), float64(g), float64(b)).Scan(&out); err != nil {
		t.Fatalf("build sonar GeoTIFF: %v", err)
	}
	if len(out) == 0 {
		t.Fatal("build sonar GeoTIFF: empty bytes")
	}
	return out
}

// TestSonarSurveyAndTilesE2E drives the sonar imagery slice end-to-end: the admin uploads an RGB
// GeoTIFF (multipart), GET returns it, GET /map reports hasSonarSurvey, a covering public tile
// renders 200 image/png, a far tile is 204, the apex is 404, non-admin verbs are 403, a
// geographic-CRS raster is 400, and DELETE cascades + clears the cache (the covering tile → 204).
func TestSonarSurveyAndTilesE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	const apex = "harbor.app"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	tif := buildSonarGeoTIFF(t, e.superPool, 40, 40, 402000, 4655600, 0.5, 6348, 200, 120, 60)

	type sonarSurvey struct {
		ID         string         `json:"id"`
		Name       string         `json:"name"`
		SourceSrid int            `json:"sourceSrid"`
		Extent     map[string]any `json:"extentGeoJson"`
	}

	// --- upload (admin) → 202 + a pending ingest job (async, windowed) ---
	var job ingestJob
	r := postMultipart(admin, "/api/v1/admin/sonar-survey", tif, map[string]string{"name": "Sonar A"})
	if r.StatusCode != 202 {
		body, _ := io.ReadAll(r.Body)
		t.Fatalf("upload: want 202, got %d (%s)", r.StatusCode, body)
	}
	decode(t, r, &job)
	if job.ID == "" || job.Kind != "sonar" {
		t.Fatalf("upload job: %+v", job)
	}

	// --- the background worker ingests it; poll the job to succeeded ---
	if done := waitSonarJob(t, admin); done.Status != "succeeded" {
		t.Fatalf("ingest job: want succeeded, got %q (%s)", done.Status, done.Error)
	}

	// --- GET (admin) returns the now-active survey ---
	var got sonarSurvey
	decode(t, admin.get("/api/v1/admin/sonar-survey"), &got)
	if got.ID == "" || got.SourceSrid != 6348 || got.Name != "Sonar A" {
		t.Fatalf("GET survey: %+v", got)
	}
	if got.Extent == nil {
		t.Fatalf("extentGeoJson should be a GeoJSON object, got nil")
	}

	// --- GET /map reports hasSonarSurvey ---
	hasSonar := func(c *client) bool {
		var m struct {
			Settings struct {
				HasSonarSurvey bool `json:"hasSonarSurvey"`
			} `json:"settings"`
		}
		decode(t, c.get("/api/v1/map"), &m)
		return m.Settings.HasSonarSurvey
	}
	if !hasSonar(admin) {
		t.Fatal("map settings hasSonarSurvey: want true after upload, got false")
	}

	// --- covering public tile → 200 image/png ---
	var clng, clat float64
	// Union ONE overview level (ST_Union can't combine the pyramid's different-resolution levels).
	if err := e.superPool.QueryRow(ctx,
		`SELECT ST_X(c), ST_Y(c) FROM (
		   SELECT ST_Transform(ST_Centroid(ST_Envelope(ST_Union(rast))),4326) c
		   FROM sonar_raster_tiles WHERE tenant_id=$1 AND overview=1) t`, e.tenantID).Scan(&clng, &clat); err != nil {
		t.Fatalf("centroid: %v", err)
	}
	const z = 16
	tx, ty := tileForLngLatDepth(clng, clat, z)
	tileURL := func(z, x, y int) string {
		return "/api/v1/map/sonar-tiles/" + itoaDepth(z) + "/" + itoaDepth(x) + "/" + itoaDepth(y) + ".png"
	}

	pub := e.client(t, ptown)
	tr := pub.get(tileURL(z, tx, ty))
	if tr.StatusCode != 200 {
		body, _ := io.ReadAll(tr.Body)
		t.Fatalf("covering tile: want 200, got %d (%s)", tr.StatusCode, body)
	}
	if ct := tr.Header.Get("Content-Type"); ct != "image/png" {
		t.Fatalf("covering tile Content-Type = %q, want image/png", ct)
	}
	png, _ := io.ReadAll(tr.Body)
	tr.Body.Close()
	wantSig := []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}
	if len(png) < len(wantSig) {
		t.Fatalf("tile PNG too short: %d bytes", len(png))
	}
	for i, b := range wantSig {
		if png[i] != b {
			t.Fatalf("tile PNG signature byte %d = %#x, want %#x", i, png[i], b)
		}
	}

	// --- far tile → 204; apex → 404 ---
	if r := pub.get(tileURL(z, tx+50, ty+50)); r.StatusCode != 204 {
		t.Fatalf("far tile: want 204, got %d", r.StatusCode)
	}
	if r := e.client(t, apex).get(tileURL(z, tx, ty)); r.StatusCode != 404 {
		t.Fatalf("apex tile: want 404, got %d", r.StatusCode)
	}

	// --- non-admin → 403 on GET + POST ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "boater-sonar@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	if r := user.get("/api/v1/admin/sonar-survey"); r.StatusCode != 403 {
		t.Fatalf("non-admin GET: want 403, got %d", r.StatusCode)
	}
	if r := postMultipart(user, "/api/v1/admin/sonar-survey", tif, map[string]string{"name": "x"}); r.StatusCode != 403 {
		t.Fatalf("non-admin upload: want 403, got %d", r.StatusCode)
	}

	// --- geographic-CRS raster: upload is accepted (202, async) but the worker fails the job ---
	// (validation moved off the HTTP request into the windowed worker); the prior active survey
	// is untouched, so the good survey below still deletes cleanly.
	geoTif := buildSonarGeoTIFF(t, e.superPool, 10, 10, -70.18, 41.05, 0.0001, 4326, 200, 120, 60)
	if r := postMultipart(admin, "/api/v1/admin/sonar-survey", geoTif, map[string]string{"name": "bad"}); r.StatusCode != 202 {
		t.Fatalf("geographic-CRS upload: want 202, got %d", r.StatusCode)
	}
	if done := waitSonarJob(t, admin); done.Status != "failed" || done.Error == "" {
		t.Fatalf("geographic-CRS ingest job: want failed+error, got %q (%s)", done.Status, done.Error)
	}
	if r := admin.get("/api/v1/admin/sonar-survey"); r.StatusCode != 200 {
		t.Fatalf("after failed ingest, prior survey should remain: got %d", r.StatusCode)
	}

	// --- DELETE (admin) → 204, cascades + clears cache: GET → 404, hasSonarSurvey false, tile → 204 ---
	if dr := deleteReq(admin, "/api/v1/admin/sonar-survey"); dr.StatusCode != 204 {
		t.Fatalf("DELETE: want 204, got %d", dr.StatusCode)
	}
	if r := admin.get("/api/v1/admin/sonar-survey"); r.StatusCode != 404 {
		t.Fatalf("GET after delete: want 404, got %d", r.StatusCode)
	}
	if hasSonar(admin) {
		t.Fatal("map settings hasSonarSurvey: want false after delete, got true")
	}
	if r := pub.get(tileURL(z, tx, ty)); r.StatusCode != 204 {
		t.Fatalf("after delete, covering tile: want 204 (cache cleared), got %d", r.StatusCode)
	}
}
