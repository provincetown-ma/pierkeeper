package api_test

import (
	"io"
	"testing"
)

// TestSurveyLayerE2E drives the admin survey-layer endpoints: import a GeoJSON FeatureCollection
// (eelgrass), read it back, and confirm /map carries it; a bad kind → 400; non-admin → 403.
func TestSurveyLayerE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	fc := obj(
		"type", "FeatureCollection",
		"features", []any{
			obj(
				"type", "Feature",
				"properties", obj("density", "dense"),
				"geometry", obj("type", "LineString", "coordinates", []any{
					[]any{-70.180, 42.040}, []any{-70.181, 42.041},
				}),
			),
		},
	)

	// --- import (admin) → 200 + {kind, featureCount} ---
	var res struct {
		Kind         string `json:"kind"`
		FeatureCount int    `json:"featureCount"`
	}
	r := admin.post("/api/v1/admin/survey-layer/eelgrass", fc)
	if r.StatusCode != 200 {
		body, _ := io.ReadAll(r.Body)
		t.Fatalf("import eelgrass: want 200, got %d (%s)", r.StatusCode, body)
	}
	decode(t, r, &res)
	if res.Kind != "eelgrass" || res.FeatureCount != 1 {
		t.Fatalf("import result = %+v, want {eelgrass,1}", res)
	}

	// --- GET (admin) returns the FeatureCollection ---
	var got struct {
		Type     string `json:"type"`
		Features []struct {
			Properties map[string]any `json:"properties"`
		} `json:"features"`
	}
	decode(t, admin.get("/api/v1/admin/survey-layer/eelgrass"), &got)
	if len(got.Features) != 1 || got.Features[0].Properties["density"] != "dense" {
		t.Fatalf("GET eelgrass = %+v, want 1 feature density=dense", got)
	}

	// --- /map carries eelgrass ---
	var m struct {
		Eelgrass struct {
			Features []any `json:"features"`
		} `json:"eelgrass"`
	}
	decode(t, admin.get("/api/v1/map"), &m)
	if len(m.Eelgrass.Features) != 1 {
		t.Fatalf("/map eelgrass features = %d, want 1", len(m.Eelgrass.Features))
	}

	// --- bad kind → 400 ---
	if r := admin.post("/api/v1/admin/survey-layer/weed", fc); r.StatusCode != 400 {
		t.Fatalf("bad kind import: want 400, got %d", r.StatusCode)
	}
	if r := admin.get("/api/v1/admin/survey-layer/weed"); r.StatusCode != 400 {
		t.Fatalf("bad kind GET: want 400, got %d", r.StatusCode)
	}

	// --- non-admin → 403 ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "boater-survey@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	if r := user.post("/api/v1/admin/survey-layer/eelgrass", fc); r.StatusCode != 403 {
		t.Fatalf("non-admin import: want 403, got %d", r.StatusCode)
	}
	if r := user.get("/api/v1/admin/survey-layer/eelgrass"); r.StatusCode != 403 {
		t.Fatalf("non-admin GET: want 403, got %d", r.StatusCode)
	}
}
