package api_test

import (
	"io"
	"strconv"
	"testing"
)

// pointCoords pulls lng/lat out of a GeoJSON Point object (as returned by utm6348ToGeoJSON).
func pointCoords(t *testing.T, gj map[string]any) (lng, lat float64) {
	t.Helper()
	coords, ok := gj["coordinates"].([]any)
	if !ok || len(coords) < 2 {
		t.Fatalf("pointCoords: bad GeoJSON %+v", gj)
	}
	lng, _ = coords[0].(float64)
	lat, _ = coords[1].(float64)
	return lng, lat
}

// TestDepthAtE2E drives GET /map/depth-at?lng=&lat=: with no survey an in-coverage point is
// 200 + depthM null; after ingesting a survey, an in-coverage deep point returns the conservative
// low-water depth (~4.55 m), an off-coverage point returns null; the apex (no tenant) is 404.
func TestDepthAtE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	const apex = "harbor.app"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// An in-coverage point in the deep fill area (4326), computed from the raster's CRS so it
	// matches exactly what the query reverses. (Survey extent: 402000..402010, 4655590..4655600.)
	deep := utm6348ToGeoJSON(t, e.superPool, 402008, 4655592)
	dlng, dlat := pointCoords(t, deep)
	depthURL := func(lng, lat float64) string {
		return "/api/v1/map/depth-at?" + queryLngLat(lng, lat)
	}

	type depthAt struct {
		DepthM *float64 `json:"depthM"`
	}

	// --- BEFORE ingest: in-coverage point → 200 + depthM null (no survey) ---
	pub := e.client(t, ptown)
	var before depthAt
	br := pub.get(depthURL(dlng, dlat))
	if br.StatusCode != 200 {
		body, _ := io.ReadAll(br.Body)
		t.Fatalf("pre-ingest depth-at: want 200, got %d (%s)", br.StatusCode, body)
	}
	decode(t, br, &before)
	if before.DepthM != nil {
		t.Fatalf("pre-ingest depthM: want null (no survey), got %v", *before.DepthM)
	}

	// --- ingest a survey GeoTIFF (deep fill -6.0 m, shallow block -2.0 m near the origin) ---
	tif := buildDepthGeoTIFF(t, e.superPool, 20, 20, 402000, 4655600, 0.5, -6.0, 6348,
		&struct {
			x0, y0, nx, ny int
			val            float64
		}{x0: 2, y0: 2, nx: 4, ny: 4, val: -2.0})
	if r := postMultipart(admin, "/api/v1/admin/depth-survey", tif, map[string]string{
		"name": "Survey A", "verticalDatum": "NAVD88", "lowWaterOffsetM": "-1.45",
	}); r.StatusCode != 200 {
		body, _ := io.ReadAll(r.Body)
		t.Fatalf("upload survey: want 200, got %d (%s)", r.StatusCode, body)
	}

	// --- AFTER ingest: the deep in-coverage point → depthM ≈ -1.45 - (-6.0) = 4.55 ---
	var got depthAt
	gr := pub.get(depthURL(dlng, dlat))
	if gr.StatusCode != 200 {
		body, _ := io.ReadAll(gr.Body)
		t.Fatalf("depth-at in-coverage: want 200, got %d (%s)", gr.StatusCode, body)
	}
	decode(t, gr, &got)
	if got.DepthM == nil {
		t.Fatalf("in-coverage depthM: want ~4.55, got nil")
	}
	// ±0.2 m absorbs the UTM↔4326 round-trip landing in an adjacent raster cell; the fill is a
	// flat -6.0, so that reprojection slop is the only error source (don't tighten without
	// accounting for it). The band still catches a sign/unit/offset error (those shift by ≥1 m).
	if d := *got.DepthM - 4.55; d > 0.2 || d < -0.2 {
		t.Fatalf("in-coverage depthM: want ~4.55 (±0.2), got %v", *got.DepthM)
	}

	// --- off-coverage point → 200 + depthM null ---
	off := utm6348ToGeoJSON(t, e.superPool, 403500, 4655592)
	olng, olat := pointCoords(t, off)
	var offRes depthAt
	or := pub.get(depthURL(olng, olat))
	if or.StatusCode != 200 {
		body, _ := io.ReadAll(or.Body)
		t.Fatalf("off-coverage depth-at: want 200, got %d (%s)", or.StatusCode, body)
	}
	decode(t, or, &offRes)
	if offRes.DepthM != nil {
		t.Fatalf("off-coverage depthM: want null, got %v", *offRes.DepthM)
	}

	// --- apex (no tenant) → 404 ---
	if r := e.client(t, apex).get(depthURL(dlng, dlat)); r.StatusCode != 404 {
		t.Fatalf("apex depth-at: want 404, got %d", r.StatusCode)
	}
}

// queryLngLat formats a lng/lat query string (full precision) for the depth-at endpoint.
func queryLngLat(lng, lat float64) string {
	return "lng=" + strconv.FormatFloat(lng, 'f', -1, 64) + "&lat=" + strconv.FormatFloat(lat, 'f', -1, 64)
}
