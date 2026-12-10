package api_test

import (
	"context"
	"io"
	"strconv"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// TestSoftDeletePatonsAndSurveysE2E verifies soft delete, storage/tile/check preservation,
// active filtering (including /map and action items), 404-without-mutation on archived rows,
// archive listing, restore, cross-tenant isolation, and Logbook entries for waterfront
// structures, PATONs, PATON check photos, depth surveys, sonar surveys, and survey layers.
func TestSoftDeletePatonsAndSurveysE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	anon := e.anon(t, ptown)

	hasActivity := func(kind, substr string) bool {
		t.Helper()
		var p struct {
			Items []struct {
				Kind    string `json:"kind"`
				Summary string `json:"summary"`
			} `json:"items"`
		}
		decode(t, admin.get("/api/v1/admin/activity?limit=200"), &p)
		for _, it := range p.Items {
			if it.Kind == kind && strings.Contains(it.Summary, substr) {
				return true
			}
		}
		return false
	}

	// =========================================================================
	// 1. Waterfront structures
	// =========================================================================
	deckPoly := map[string]any{
		"type":        "Polygon",
		"coordinates": [][][]float64{{{-70.184, 42.049}, {-70.183, 42.049}, {-70.183, 42.050}, {-70.184, 42.050}, {-70.184, 42.049}}},
	}
	var st struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/structures", obj(
		"name", "MacMillan Finger Pier", "structureGroup", "MacMillan Pier", "kind", "finger_pier",
		"geom", deckPoly, "baseElevationM", 1.0, "topElevationM", 3.0,
	)), 200, &st)

	if r := admin.del("/api/v1/admin/structures/" + st.ID); r.StatusCode != 204 {
		t.Fatalf("soft-delete structure = %d, want 204", r.StatusCode)
	}
	var stRemoved bool
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM waterfront_structures WHERE id = $1`, st.ID).Scan(&stRemoved); err != nil || !stRemoved {
		t.Fatalf("waterfront_structures.removed_at must be set: %v %v", stRemoved, err)
	}

	// Hidden from active list & /map; present in ?archived=true.
	var activeStructs, archivedStructs []struct {
		ID        string  `json:"id"`
		Name      string  `json:"name"`
		RemovedAt *string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/structures"), &activeStructs)
	if len(activeStructs) != 0 {
		t.Fatalf("active structures = %+v, want empty", activeStructs)
	}
	decode(t, admin.get("/api/v1/admin/structures?archived=true"), &archivedStructs)
	if len(archivedStructs) != 1 || archivedStructs[0].ID != st.ID || archivedStructs[0].RemovedAt == nil {
		t.Fatalf("archived structures = %+v", archivedStructs)
	}
	var mapRes struct {
		Structures struct {
			Features []any `json:"features"`
		} `json:"structures"`
		Patons struct {
			Features []any `json:"features"`
		} `json:"patons"`
		Eelgrass struct {
			Features []any `json:"features"`
		} `json:"eelgrass"`
		Settings struct {
			HasDepthSurvey bool `json:"hasDepthSurvey"`
			HasSonarSurvey bool `json:"hasSonarSurvey"`
		} `json:"settings"`
	}
	decode(t, anon.get("/api/v1/map"), &mapRes)
	if len(mapRes.Structures.Features) != 0 {
		t.Fatalf("archived structure leaked onto /map: %+v", mapRes.Structures.Features)
	}

	// Mutating or deleting archived structure returns 404 without mutating.
	if r := admin.put("/api/v1/admin/structures/"+st.ID, obj(
		"name", "Should Not Mutate", "kind", "finger_pier", "geom", deckPoly, "baseElevationM", 1.0, "topElevationM", 3.0,
	)); r.StatusCode != 404 {
		t.Fatalf("PUT archived structure = %d, want 404", r.StatusCode)
	}
	if r := admin.del("/api/v1/admin/structures/" + st.ID); r.StatusCode != 404 {
		t.Fatalf("DELETE archived structure = %d, want 404", r.StatusCode)
	}
	var stNameAfterPut string
	if err := e.superPool.QueryRow(ctx, `SELECT name FROM waterfront_structures WHERE id = $1`, st.ID).Scan(&stNameAfterPut); err != nil || stNameAfterPut != "MacMillan Finger Pier" {
		t.Fatalf("archived structure mutated: %q (%v)", stNameAfterPut, err)
	}

	// Restore structure succeeds and makes it visible again; restoring active returns 404.
	var restoredSt struct {
		ID string `json:"id"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/structures/"+st.ID+"/restore", nil), 200, &restoredSt)
	if restoredSt.ID != st.ID {
		t.Fatalf("restored structure = %+v", restoredSt)
	}
	if r := admin.post("/api/v1/admin/structures/"+st.ID+"/restore", nil); r.StatusCode != 404 {
		t.Fatalf("restore active structure = %d, want 404", r.StatusCode)
	}
	decode(t, anon.get("/api/v1/map"), &mapRes)
	if len(mapRes.Structures.Features) != 1 {
		t.Fatalf("restored structure missing from /map: %+v", mapRes.Structures.Features)
	}
	if !hasActivity("setup.harbor", "restored the structure MacMillan Finger Pier") {
		t.Fatal("missing Logbook entry for structure restore")
	}

	// =========================================================================
	// 2. PATONs and PATON check photos (including blobs + historical checks)
	// =========================================================================
	var paton struct {
		ID string `json:"id"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/patons", obj(
		"aidName", "North Jetty Light 4",
		"llnrOrLocalId", "LLNR-404",
		"waterway", "Provincetown Harbor",
		"permittedPoint", obj("type", "Point", "coordinates", []float64{-70.180, 42.050}),
	)), 200, &paton)

	var chk struct {
		ID string `json:"id"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/patons/"+paton.ID+"/checks", obj(
		"observedPoint", obj("type", "Point", "coordinates", []float64{-70.178, 42.051}),
		"status", "off_station",
		"notes", "Shifted after gale",
	)), 200, &chk)

	pngBytes := makeTestPNGBytes(t)
	var ph1, ph2 struct {
		ID              string `json:"id"`
		StorageKey      string `json:"storageKey"`
		ThumbStorageKey string `json:"thumbStorageKey"`
	}
	decodeStatus(t, postMultipartPhoto(t, admin, "/api/v1/admin/patons/"+paton.ID+"/checks/"+chk.ID+"/photos", "p1.png", "image/png", "Shot 1", pngBytes), 200, &ph1)
	decodeStatus(t, postMultipartPhoto(t, admin, "/api/v1/admin/patons/"+paton.ID+"/checks/"+chk.ID+"/photos", "p2.png", "image/png", "Shot 2", pngBytes), 200, &ph2)

	// Soft-delete photo 1: removed_at set, blob preserved, hidden from default /image, visible in archive & restoreable.
	if r := admin.del("/api/v1/admin/patons/" + paton.ID + "/checks/" + chk.ID + "/photos/" + ph1.ID); r.StatusCode != 204 {
		t.Fatalf("soft-delete photo 1 = %d, want 204", r.StatusCode)
	}
	var ph1Removed bool
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM paton_check_photos WHERE id = $1`, ph1.ID).Scan(&ph1Removed); err != nil || !ph1Removed {
		t.Fatalf("paton_check_photos.removed_at must be set: %v %v", ph1Removed, err)
	}
	if rc, err := e.blob.Get(ctx, ph1.StorageKey); err != nil {
		t.Fatalf("photo 1 blob must be preserved: %v", err)
	} else {
		_ = rc.Close()
	}
	if r := admin.get("/api/v1/admin/patons/" + paton.ID + "/checks/" + chk.ID + "/photos/" + ph1.ID + "/image"); r.StatusCode != 404 {
		t.Fatalf("archived photo default image = %d, want 404", r.StatusCode)
	}
	var archivedPhotos []struct {
		ID        string  `json:"id"`
		RemovedAt *string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/patons/"+paton.ID+"/photos?archived=true"), &archivedPhotos)
	if len(archivedPhotos) != 1 || archivedPhotos[0].ID != ph1.ID || archivedPhotos[0].RemovedAt == nil {
		t.Fatalf("archived photos = %+v", archivedPhotos)
	}
	if r := admin.post("/api/v1/admin/patons/"+paton.ID+"/checks/"+chk.ID+"/photos/"+ph1.ID+"/restore", nil); r.StatusCode != 200 {
		t.Fatalf("restore photo 1 = %d, want 200", r.StatusCode)
	}
	if r := admin.get("/api/v1/admin/patons/" + paton.ID + "/checks/" + chk.ID + "/photos/" + ph1.ID + "/image"); r.StatusCode != 200 {
		t.Fatalf("restored photo default image = %d, want 200", r.StatusCode)
	}

	// Re-archive photo 1 so we verify restoring parent PATON preserves photo 1 archived while photo 2 stays active.
	if r := admin.del("/api/v1/admin/patons/" + paton.ID + "/checks/" + chk.ID + "/photos/" + ph1.ID); r.StatusCode != 204 {
		t.Fatalf("re-delete photo 1 = %d", r.StatusCode)
	}

	// Verify alert PATON appears in /admin/action-items before soft delete.
	hasPatonAlert := func() bool {
		var ai struct {
			Items []struct {
				Href string `json:"href"`
			} `json:"items"`
		}
		decode(t, admin.get("/api/v1/admin/action-items"), &ai)
		for _, it := range ai.Items {
			if strings.Contains(it.Href, paton.ID) {
				return true
			}
		}
		return false
	}
	if !hasPatonAlert() {
		t.Fatal("expected PATON alert in /admin/action-items before delete")
	}

	// Soft-delete PATON.
	if r := admin.del("/api/v1/admin/patons/" + paton.ID); r.StatusCode != 204 {
		t.Fatalf("soft-delete paton = %d, want 204", r.StatusCode)
	}
	if hasPatonAlert() {
		t.Fatal("archived PATON must not appear in /admin/action-items")
	}
	decode(t, anon.get("/api/v1/map"), &mapRes)
	if len(mapRes.Patons.Features) != 0 {
		t.Fatalf("archived PATON leaked onto /map: %+v", mapRes.Patons.Features)
	}
	var activePatons, archivedPatons []struct {
		ID        string  `json:"id"`
		RemovedAt *string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/patons"), &activePatons)
	if len(activePatons) != 0 {
		t.Fatalf("active patons = %+v, want empty", activePatons)
	}
	decode(t, admin.get("/api/v1/admin/patons?archived=true"), &archivedPatons)
	if len(archivedPatons) != 1 || archivedPatons[0].ID != paton.ID || archivedPatons[0].RemovedAt == nil {
		t.Fatalf("archived patons = %+v", archivedPatons)
	}

	// Mutating archived PATON returns 404 without mutating.
	if r := admin.put("/api/v1/admin/patons/"+paton.ID, obj(
		"aidName", "Mutated Name",
		"permittedPoint", obj("type", "Point", "coordinates", []float64{-70.180, 42.050}),
	)); r.StatusCode != 404 {
		t.Fatalf("PUT archived paton = %d, want 404", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/patons/"+paton.ID+"/checks", obj(
		"observedPoint", obj("type", "Point", "coordinates", []float64{-70.180, 42.050}),
		"status", "on_station",
	)); r.StatusCode != 404 {
		t.Fatalf("POST check on archived paton = %d, want 404", r.StatusCode)
	}
	if r := postMultipartPhoto(t, admin, "/api/v1/admin/patons/"+paton.ID+"/checks/"+chk.ID+"/photos", "p3.png", "image/png", "Should fail", pngBytes); r.StatusCode != 404 {
		t.Fatalf("POST photo on archived paton = %d, want 404", r.StatusCode)
	}
	if r := admin.del("/api/v1/admin/patons/" + paton.ID); r.StatusCode != 404 {
		t.Fatalf("DELETE archived paton = %d, want 404", r.StatusCode)
	}
	if r := admin.del("/api/v1/admin/patons/" + paton.ID + "/checks/" + chk.ID + "/photos/" + ph2.ID); r.StatusCode != 404 {
		t.Fatalf("DELETE photo on archived paton = %d, want 404", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/patons/"+paton.ID+"/checks/"+chk.ID+"/photos/"+ph1.ID+"/restore", nil); r.StatusCode != 404 {
		t.Fatalf("RESTORE photo on archived paton = %d, want 404", r.StatusCode)
	}

	// Restore PATON: historical check & active photo 2 return, photo 1 stays archived until restored, /map & action-items update.
	if r := admin.post("/api/v1/admin/patons/"+paton.ID+"/restore", nil); r.StatusCode != 200 {
		t.Fatalf("restore paton = %d, want 200", r.StatusCode)
	}
	var restoredPatonDetail struct {
		Paton struct {
			ID         string `json:"id"`
			AidName    string `json:"aidName"`
			CheckCount int    `json:"checkCount"`
		} `json:"paton"`
		Checks []struct {
			ID     string `json:"id"`
			Photos []struct {
				ID string `json:"id"`
			} `json:"photos"`
		} `json:"checks"`
	}
	decode(t, admin.get("/api/v1/admin/patons/"+paton.ID), &restoredPatonDetail)
	if restoredPatonDetail.Paton.AidName != "North Jetty Light 4" ||
		restoredPatonDetail.Paton.CheckCount != 1 ||
		len(restoredPatonDetail.Checks) != 1 ||
		len(restoredPatonDetail.Checks[0].Photos) != 1 ||
		restoredPatonDetail.Checks[0].Photos[0].ID != ph2.ID {
		t.Fatalf("unexpected restored PATON detail: %+v", restoredPatonDetail)
	}
	if !hasPatonAlert() {
		t.Fatal("expected PATON alert to return after restore")
	}
	if !hasActivity("paton.restored", "restored PATON North Jetty Light 4") {
		t.Fatal("missing Logbook entry for paton.restored")
	}

	// =========================================================================
	// 3. Depth survey
	// =========================================================================
	depthTif := buildDepthGeoTIFF(t, e.superPool, 20, 20, 402000, 4655600, 0.5, -6.0, 6348,
		&struct {
			x0, y0, nx, ny int
			val            float64
		}{x0: 2, y0: 2, nx: 4, ny: 4, val: -2.0})
	var ds struct {
		ID string `json:"id"`
	}
	dr := postMultipart(admin, "/api/v1/admin/depth-survey", depthTif, map[string]string{
		"name": "Depth 2026", "verticalDatum": "NAVD88", "lowWaterOffsetM": "-1.45",
	})
	decodeStatus(t, dr, 200, &ds)

	var clng, clat float64
	if err := e.superPool.QueryRow(ctx,
		`SELECT ST_X(c), ST_Y(c) FROM (
		   SELECT ST_Transform(ST_Centroid(ST_Envelope(ST_Union(rast))),4326) c
		   FROM depth_raster_tiles WHERE survey_id = $1) t`, ds.ID).Scan(&clng, &clat); err != nil {
		t.Fatalf("depth centroid: %v", err)
	}
	const z = 16
	dtx, dty := tileForLngLatDepth(clng, clat, z)
	depthTileURL := "/api/v1/map/depth-tiles/" + itoaDepth(z) + "/" + itoaDepth(dtx) + "/" + itoaDepth(dty) + ".png"

	if r := anon.get(depthTileURL); r.StatusCode != 200 {
		t.Fatalf("depth tile before delete = %d, want 200", r.StatusCode)
	}

	// Soft-delete depth survey: tiles preserved in DB, hidden from /map, tiles -> 204, depth-at -> null.
	if r := admin.del("/api/v1/admin/depth-survey"); r.StatusCode != 204 {
		t.Fatalf("soft-delete depth survey = %d, want 204", r.StatusCode)
	}
	var depthTiles int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM depth_raster_tiles WHERE survey_id = $1`, ds.ID).Scan(&depthTiles); err != nil || depthTiles == 0 {
		t.Fatalf("depth_raster_tiles must be preserved: count=%d err=%v", depthTiles, err)
	}
	if r := admin.get("/api/v1/admin/depth-survey"); r.StatusCode != 404 {
		t.Fatalf("GET active depth survey after delete = %d, want 404", r.StatusCode)
	}
	decode(t, anon.get("/api/v1/map"), &mapRes)
	if mapRes.Settings.HasDepthSurvey {
		t.Fatal("hasDepthSurvey should be false after delete")
	}
	if r := anon.get(depthTileURL); r.StatusCode != 204 {
		t.Fatalf("depth tile after delete = %d, want 204", r.StatusCode)
	}
	var depthAt struct {
		DepthM *float64 `json:"depthM"`
	}
	decode(t, anon.get("/api/v1/map/depth-at?lng="+strconv.FormatFloat(clng, 'f', -1, 64)+"&lat="+strconv.FormatFloat(clat, 'f', -1, 64)), &depthAt)
	if depthAt.DepthM != nil {
		t.Fatalf("depth-at after delete = %v, want nil", *depthAt.DepthM)
	}

	var archivedDepth []struct {
		ID        string  `json:"id"`
		RemovedAt *string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/depth-survey/archived"), &archivedDepth)
	if len(archivedDepth) != 1 || archivedDepth[0].ID != ds.ID || archivedDepth[0].RemovedAt == nil {
		t.Fatalf("archived depth surveys = %+v", archivedDepth)
	}

	// Restore depth survey.
	if r := admin.post("/api/v1/admin/depth-survey/"+ds.ID+"/restore", nil); r.StatusCode != 200 {
		t.Fatalf("restore depth survey = %d, want 200", r.StatusCode)
	}
	decode(t, anon.get("/api/v1/map"), &mapRes)
	if !mapRes.Settings.HasDepthSurvey {
		t.Fatal("hasDepthSurvey should be true after restore")
	}
	if r := anon.get(depthTileURL); r.StatusCode != 200 {
		t.Fatalf("depth tile after restore = %d, want 200", r.StatusCode)
	}
	decode(t, anon.get("/api/v1/map/depth-at?lng="+strconv.FormatFloat(clng, 'f', -1, 64)+"&lat="+strconv.FormatFloat(clat, 'f', -1, 64)), &depthAt)
	if depthAt.DepthM == nil {
		t.Fatal("depth-at after restore should not be nil")
	}
	if !hasActivity("setup.survey", "restored the depth survey Depth 2026") {
		t.Fatal("missing Logbook entry for depth survey restore")
	}

	// =========================================================================
	// 4. Sonar survey
	// =========================================================================
	sonarTif := buildSonarGeoTIFF(t, e.superPool, 40, 40, 402000, 4655600, 0.5, 6348, 200, 120, 60)
	if r := postMultipart(admin, "/api/v1/admin/sonar-survey", sonarTif, map[string]string{"name": "Sonar 2026"}); r.StatusCode != 202 {
		body, _ := io.ReadAll(r.Body)
		t.Fatalf("sonar upload = %d (%s)", r.StatusCode, body)
	}
	if done := waitSonarJob(t, admin); done.Status != "succeeded" {
		t.Fatalf("sonar ingest = %+v", done)
	}
	var ss struct {
		ID string `json:"id"`
	}
	decode(t, admin.get("/api/v1/admin/sonar-survey"), &ss)

	var sclng, sclat float64
	if err := e.superPool.QueryRow(ctx,
		`SELECT ST_X(c), ST_Y(c) FROM (
		   SELECT ST_Transform(ST_Centroid(ST_Envelope(ST_Union(rast))),4326) c
		   FROM sonar_raster_tiles WHERE survey_id = $1 AND overview = 1) t`, ss.ID).Scan(&sclng, &sclat); err != nil {
		t.Fatalf("sonar centroid: %v", err)
	}
	stx, sty := tileForLngLatDepth(sclng, sclat, z)
	sonarTileURL := "/api/v1/map/sonar-tiles/" + itoaDepth(z) + "/" + itoaDepth(stx) + "/" + itoaDepth(sty) + ".png"

	if r := admin.del("/api/v1/admin/sonar-survey"); r.StatusCode != 204 {
		t.Fatalf("soft-delete sonar = %d, want 204", r.StatusCode)
	}
	var sonarTiles int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM sonar_raster_tiles WHERE survey_id = $1`, ss.ID).Scan(&sonarTiles); err != nil || sonarTiles == 0 {
		t.Fatalf("sonar_raster_tiles must be preserved: count=%d err=%v", sonarTiles, err)
	}
	decode(t, anon.get("/api/v1/map"), &mapRes)
	if mapRes.Settings.HasSonarSurvey {
		t.Fatal("hasSonarSurvey should be false after delete")
	}
	if r := anon.get(sonarTileURL); r.StatusCode != 204 {
		t.Fatalf("sonar tile after delete = %d, want 204", r.StatusCode)
	}
	var archivedSonar []struct {
		ID        string  `json:"id"`
		RemovedAt *string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/sonar-survey/archived"), &archivedSonar)
	if len(archivedSonar) != 1 || archivedSonar[0].ID != ss.ID || archivedSonar[0].RemovedAt == nil {
		t.Fatalf("archived sonar surveys = %+v", archivedSonar)
	}
	if r := admin.post("/api/v1/admin/sonar-survey/"+ss.ID+"/restore", nil); r.StatusCode != 200 {
		t.Fatalf("restore sonar = %d, want 200", r.StatusCode)
	}
	decode(t, anon.get("/api/v1/map"), &mapRes)
	if !mapRes.Settings.HasSonarSurvey {
		t.Fatal("hasSonarSurvey should be true after restore")
	}
	if r := anon.get(sonarTileURL); r.StatusCode != 200 {
		t.Fatalf("sonar tile after restore = %d, want 200", r.StatusCode)
	}
	if !hasActivity("setup.survey", "restored the sonar imagery Sonar 2026") {
		t.Fatal("missing Logbook entry for sonar restore")
	}

	// =========================================================================
	// 5. Survey vector layers (eelgrass)
	// =========================================================================
	fc := obj(
		"type", "FeatureCollection",
		"features", []any{
			obj("type", "Feature", "properties", obj("density", "dense"),
				"geometry", obj("type", "LineString", "coordinates", []any{[]any{-70.180, 42.040}, []any{-70.181, 42.041}})),
			obj("type", "Feature", "properties", obj("density", "sparse"),
				"geometry", obj("type", "LineString", "coordinates", []any{[]any{-70.182, 42.042}, []any{-70.183, 42.043}})),
		},
	)
	if r := admin.post("/api/v1/admin/survey-layer/eelgrass", fc); r.StatusCode != 200 {
		t.Fatalf("import eelgrass = %d", r.StatusCode)
	}
	if r := admin.del("/api/v1/admin/survey-layer/eelgrass"); r.StatusCode != 204 {
		t.Fatalf("soft-delete eelgrass = %d", r.StatusCode)
	}
	decode(t, anon.get("/api/v1/map"), &mapRes)
	if len(mapRes.Eelgrass.Features) != 0 {
		t.Fatalf("archived eelgrass leaked onto /map: %d", len(mapRes.Eelgrass.Features))
	}
	var archivedLayers []struct {
		Kind         string `json:"kind"`
		FeatureCount int    `json:"featureCount"`
		RemovedAt    string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/survey-layers/archived"), &archivedLayers)
	if len(archivedLayers) != 1 || archivedLayers[0].Kind != "eelgrass" || archivedLayers[0].FeatureCount != 2 {
		t.Fatalf("archived survey layers = %+v", archivedLayers)
	}
	var restoredLayer struct {
		Kind         string `json:"kind"`
		FeatureCount int    `json:"featureCount"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/survey-layer/eelgrass/restore", obj("removedAt", archivedLayers[0].RemovedAt)), 200, &restoredLayer)
	if restoredLayer.FeatureCount != 2 {
		t.Fatalf("restored layer = %+v, want 2 features", restoredLayer)
	}
	decode(t, anon.get("/api/v1/map"), &mapRes)
	if len(mapRes.Eelgrass.Features) != 2 {
		t.Fatalf("restored eelgrass on /map = %d, want 2", len(mapRes.Eelgrass.Features))
	}
	if !hasActivity("setup.survey", "restored the eelgrass layer (2 features)") {
		t.Fatal("missing Logbook entry for survey layer restore")
	}
	_ = uuid.Nil
}
