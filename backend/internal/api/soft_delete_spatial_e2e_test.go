package api_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

// TestSoftDeleteSpatialAndMooringsE2E covers soft delete, active map/list/search/validation hiding,
// historical permit/inspection/audit reads, 404 on archived mutations, archive listing, restore
// (including 400 conflict rename), applied_for withdrawal soft-delete, and Logbook entries.
func TestSoftDeleteSpatialAndMooringsE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"

	poly := func(minLng, minLat, maxLng, maxLat float64) map[string]any {
		return map[string]any{
			"type": "Polygon",
			"coordinates": [][][]float64{{
				{minLng, minLat}, {maxLng, minLat}, {maxLng, maxLat}, {minLng, maxLat}, {minLng, minLat},
			}},
		}
	}
	pt := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", "spatialsd@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}
	completeProfile(t, boater)

	anon := e.client(t, ptown)
	anon.ensureCSRF()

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
	// 1. Create active harbor, restricted area, mooring field, and mooring
	// =========================================================================
	var harbor1 struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/harbors", obj("name", "West Neck", "geom", poly(-70.20, 42.03, -70.16, 42.07))), 200, &harbor1)

	var restricted1 struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/restricted-areas", obj("name", "Swim Zone", "geom", poly(-70.186, 42.052, -70.184, 42.054))), 200, &restricted1)

	var field1 struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/mooring-fields", obj("name", "North Field", "geom", poly(-70.19, 42.04, -70.17, 42.06))), 200, &field1)

	var mooring1 struct {
		ID    string `json:"id"`
		Label string `json:"label"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/moorings", obj(
		"geom", pt(-70.180, 42.050),
		"status", "available",
		"label", "M-100",
		"reservedRadiusM", 15,
	)), 200, &mooring1)

	// Record an inspection on mooring1 AND issue a permit on mooring1 (via claim_existing)
	// so we can prove historical permits, inspections, and audit trails still read it after soft delete.
	if r := admin.post("/api/v1/admin/moorings/"+mooring1.ID+"/inspections", obj(
		"inspectedAt", time.Now().UTC().Add(-24*time.Hour).Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "pass",
		"notes", "Shackle tight",
	)); r.StatusCode != 200 {
		t.Fatalf("create inspection: %d", r.StatusCode)
	}

	// Boater registers a vessel and applies for mooring1, then admin grants -> permit exists.
	var vtypes []struct {
		ID   string `json:"id"`
		Slug string `json:"slug"`
	}
	decode(t, boater.get("/api/v1/vessel-types"), &vtypes)
	var powerboatID string
	for _, vt := range vtypes {
		if vt.Slug == "powerboat" {
			powerboatID = vt.ID
		}
	}
	var vessel struct {
		ID string `json:"id"`
	}
	decodeStatus(t, boater.post("/api/v1/vessels", obj(
		"vesselTypeId", powerboatID, "name", "Sea Breeze", "lengthFt", 28, "commercial", false,
		"fieldValues", obj("registration_number", "MA483SD"),
	)), 200, &vessel)

	var mooringPTID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM permit_types WHERE tenant_id=$1 AND spatial_mode='mooring' LIMIT 1`, e.tenantID).Scan(&mooringPTID); err != nil {
		t.Fatal(err)
	}
	var claimApp struct {
		ID string `json:"id"`
	}
	decodeStatus(t, boater.post("/api/v1/applications", obj(
		"permitTypeId", mooringPTID,
		"kind", "claim_existing",
		"mooringId", mooring1.ID,
		"vesselId", vessel.ID,
	)), 200, &claimApp)
	if r := admin.post("/api/v1/admin/applications/"+claimApp.ID+"/grant", obj("permitNumber", "M-100")); r.StatusCode != 200 && r.StatusCode != 204 {
		t.Fatalf("grant mooring1 app: %d", r.StatusCode)
	}
	var permitID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM permits WHERE application_id=$1`, claimApp.ID).Scan(&permitID); err != nil {
		t.Fatal(err)
	}

	// =========================================================================
	// 2. Soft-delete all four records; verify removed_at set & active reads hide them
	// =========================================================================
	for _, p := range []string{
		"/api/v1/admin/harbors/" + harbor1.ID,
		"/api/v1/admin/restricted-areas/" + restricted1.ID,
		"/api/v1/admin/mooring-fields/" + field1.ID,
		"/api/v1/admin/moorings/" + mooring1.ID,
	} {
		if r := deleteReq(admin, p); r.StatusCode != 204 {
			t.Fatalf("soft-delete %s: want 204, got %d", p, r.StatusCode)
		}
	}

	for _, tc := range []struct {
		tbl string
		id  string
	}{
		{"harbors", harbor1.ID},
		{"restricted_areas", restricted1.ID},
		{"mooring_fields", field1.ID},
		{"moorings", mooring1.ID},
	} {
		var ok bool
		if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM `+tc.tbl+` WHERE id=$1`, tc.id).Scan(&ok); err != nil || !ok {
			t.Fatalf("%s.removed_at not set for %s: %v %v", tc.tbl, tc.id, ok, err)
		}
	}

	// Active admin lists hide all 4.
	var activeItems []struct {
		ID string `json:"id"`
	}
	for _, listURL := range []string{
		"/api/v1/admin/harbors",
		"/api/v1/admin/restricted-areas",
		"/api/v1/admin/mooring-fields",
		"/api/v1/admin/moorings",
	} {
		decode(t, admin.get(listURL), &activeItems)
		if len(activeItems) != 0 {
			t.Fatalf("%s must hide soft-deleted rows, got %+v", listURL, activeItems)
		}
	}
	if r := admin.get("/api/v1/admin/moorings/" + mooring1.ID); r.StatusCode != 404 {
		t.Fatalf("GET archived mooring /admin/moorings/{id}: want 404, got %d", r.StatusCode)
	}

	// Public & admin /map hide all 4 (and approvedWaters is null when harbor is archived).
	var pubMap struct {
		Harbors         struct{ Features []any } `json:"harbors"`
		RestrictedAreas struct{ Features []any } `json:"restrictedAreas"`
		MooringFields   struct{ Features []any } `json:"mooringFields"`
		Moorings        struct{ Features []any } `json:"moorings"`
		ApprovedWaters  any                      `json:"approvedWaters"`
	}
	decode(t, anon.get("/api/v1/map"), &pubMap)
	if len(pubMap.Harbors.Features) != 0 || len(pubMap.RestrictedAreas.Features) != 0 ||
		len(pubMap.MooringFields.Features) != 0 || len(pubMap.Moorings.Features) != 0 || pubMap.ApprovedWaters != nil {
		t.Fatalf("public /map must hide soft-deleted spatial rows: %+v", pubMap)
	}

	// Public chart search hides soft-deleted harbor and mooring.
	var searchRes struct {
		Harbors  []any `json:"harbors"`
		Moorings []any `json:"moorings"`
	}
	decode(t, anon.get("/api/v1/chart/search?q=West"), &searchRes)
	if len(searchRes.Harbors) != 0 {
		t.Fatalf("chart search must hide soft-deleted harbor: %+v", searchRes.Harbors)
	}
	decode(t, anon.get("/api/v1/chart/search?q=M-100"), &searchRes)
	if len(searchRes.Moorings) != 0 {
		t.Fatalf("chart search must hide soft-deleted mooring: %+v", searchRes.Moorings)
	}

	// =========================================================================
	// 3. Historical permits, inspections, and audit trails still read soft-deleted mooring
	// =========================================================================
	var permitView struct {
		Phase    string `json:"phase"`
		Location *struct {
			Kind  string  `json:"kind"`
			Label *string `json:"label"`
		} `json:"location"`
	}
	decodeStatus(t, admin.get("/api/v1/permits/view/"+permitID), 200, &permitView)
	if permitView.Phase != "granted" || permitView.Location == nil || permitView.Location.Label == nil || *permitView.Location.Label != "M-100" {
		t.Fatalf("historical permit lost mooring label: %+v", permitView)
	}
	decodeStatus(t, boater.get("/api/v1/permits/view/"+permitID), 200, &permitView)
	if permitView.Location == nil || permitView.Location.Label == nil || *permitView.Location.Label != "M-100" {
		t.Fatalf("boater historical permit lost mooring label: %+v", permitView)
	}

	var inspResp struct {
		Inspections []struct {
			InspectorName string `json:"inspectorName"`
		} `json:"inspections"`
	}
	decodeStatus(t, admin.get("/api/v1/admin/moorings/"+mooring1.ID+"/inspections"), 200, &inspResp)
	if len(inspResp.Inspections) != 1 || inspResp.Inspections[0].InspectorName != "Diver Pat" {
		t.Fatalf("historical inspections lost on archived mooring: %+v", inspResp)
	}

	if !hasActivity("setup.harbor", "deleted the harbor West Neck") ||
		!hasActivity("setup.harbor", "deleted the restricted area Swim Zone") ||
		!hasActivity("setup.harbor", "deleted the mooring field North Field") ||
		!hasActivity("setup.harbor", "deleted the mooring M-100") {
		t.Fatal("missing Logbook entries for spatial soft deletes")
	}

	// =========================================================================
	// 4. Updating or mutating archived items returns 404 without mutating
	// =========================================================================
	if r := putJSON(admin, "/api/v1/admin/harbors/"+harbor1.ID, obj("name", "Mutated Harbor")); r.StatusCode != 404 {
		t.Fatalf("PUT archived harbor: want 404, got %d", r.StatusCode)
	}
	if r := putJSON(admin, "/api/v1/admin/restricted-areas/"+restricted1.ID, obj("name", "Mutated Restricted")); r.StatusCode != 404 {
		t.Fatalf("PUT archived restricted area: want 404, got %d", r.StatusCode)
	}
	if r := putJSON(admin, "/api/v1/admin/mooring-fields/"+field1.ID, obj("name", "Mutated Field")); r.StatusCode != 404 {
		t.Fatalf("PUT archived mooring field: want 404, got %d", r.StatusCode)
	}
	if r := putJSON(admin, "/api/v1/admin/moorings/"+mooring1.ID, obj("label", "MUTATED-100")); r.StatusCode != 404 {
		t.Fatalf("PUT archived mooring: want 404, got %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/moorings/"+mooring1.ID+"/inspections", obj(
		"inspectedAt", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "pass",
	)); r.StatusCode != 404 {
		t.Fatalf("POST inspection on archived mooring: want 404, got %d", r.StatusCode)
	}
	for _, delPath := range []string{
		"/api/v1/admin/harbors/" + harbor1.ID,
		"/api/v1/admin/restricted-areas/" + restricted1.ID,
		"/api/v1/admin/mooring-fields/" + field1.ID,
		"/api/v1/admin/moorings/" + mooring1.ID,
	} {
		if r := deleteReq(admin, delPath); r.StatusCode != 404 {
			t.Fatalf("re-delete archived %s: want 404, got %d", delPath, r.StatusCode)
		}
	}
	var unchangedLabel string
	if err := e.superPool.QueryRow(ctx, `SELECT label FROM moorings WHERE id=$1`, mooring1.ID).Scan(&unchangedLabel); err != nil || unchangedLabel != "M-100" {
		t.Fatalf("archived mooring mutated: label=%q err=%v", unchangedLabel, err)
	}

	// =========================================================================
	// 5. Archived lists (?archived=true) and restore (clean + conflict rename)
	// =========================================================================
	for _, archPath := range []string{
		"/api/v1/admin/harbors?archived=true",
		"/api/v1/admin/restricted-areas?archived=true",
		"/api/v1/admin/mooring-fields?archived=true",
		"/api/v1/admin/moorings?archived=true",
	} {
		var archived []struct {
			ID        string  `json:"id"`
			RemovedAt *string `json:"removedAt"`
		}
		decodeStatus(t, admin.get(archPath), 200, &archived)
		if len(archived) != 1 || archived[0].RemovedAt == nil {
			t.Fatalf("%s: expected 1 archived row with removedAt, got %+v", archPath, archived)
		}
	}

	// Create new active items colliding on name/label so restore hits conflict 400.
	var harbor2, restricted2, field2, mooring2 struct {
		ID string `json:"id"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/harbors", obj("name", "West Neck", "geom", poly(-70.20, 42.03, -70.16, 42.07))), 200, &harbor2)
	decodeStatus(t, admin.post("/api/v1/admin/restricted-areas", obj("name", "Swim Zone", "geom", poly(-70.186, 42.052, -70.184, 42.054))), 200, &restricted2)
	decodeStatus(t, admin.post("/api/v1/admin/mooring-fields", obj("name", "North Field", "geom", poly(-70.19, 42.04, -70.17, 42.06))), 200, &field2)
	decodeStatus(t, admin.post("/api/v1/admin/moorings", obj("geom", pt(-70.181, 42.051), "status", "available", "label", "M-100")), 200, &mooring2)

	// Without rename -> 400 ErrorResponse with field "name" (or "label" for mooring).
	msg, fld := refusalOf(t, admin.post("/api/v1/admin/harbors/"+harbor1.ID+"/restore", nil), 400)
	if fld != "name" || !strings.Contains(msg, "West Neck") {
		t.Fatalf("harbor conflict: field=%q msg=%q", fld, msg)
	}
	msg, fld = refusalOf(t, admin.post("/api/v1/admin/restricted-areas/"+restricted1.ID+"/restore", nil), 400)
	if fld != "name" || !strings.Contains(msg, "Swim Zone") {
		t.Fatalf("restricted conflict: field=%q msg=%q", fld, msg)
	}
	msg, fld = refusalOf(t, admin.post("/api/v1/admin/mooring-fields/"+field1.ID+"/restore", nil), 400)
	if fld != "name" || !strings.Contains(msg, "North Field") {
		t.Fatalf("mooring field conflict: field=%q msg=%q", fld, msg)
	}
	msg, fld = refusalOf(t, admin.post("/api/v1/admin/moorings/"+mooring1.ID+"/restore", nil), 400)
	if fld != "label" || !strings.Contains(msg, "M-100") {
		t.Fatalf("mooring conflict: field=%q msg=%q", fld, msg)
	}

	// Whitespace-only rename -> 400.
	if _, f := refusalOf(t, admin.post("/api/v1/admin/harbors/"+harbor1.ID+"/restore", obj("name", "   ")), 400); f != "name" {
		t.Fatalf("empty harbor restore name: got field %q", f)
	}
	if _, f := refusalOf(t, admin.post("/api/v1/admin/moorings/"+mooring1.ID+"/restore", obj("label", "   ")), 400); f != "label" {
		t.Fatalf("empty mooring restore label: got field %q", f)
	}

	// Restore with new names/labels succeeds and writes Logbook entries.
	var rHarbor, rRestricted, rField struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	var rMooring struct {
		ID    string `json:"id"`
		Label string `json:"label"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/harbors/"+harbor1.ID+"/restore", obj("name", "West Neck Historic")), 200, &rHarbor)
	decodeStatus(t, admin.post("/api/v1/admin/restricted-areas/"+restricted1.ID+"/restore", obj("name", "Swim Zone Historic")), 200, &rRestricted)
	decodeStatus(t, admin.post("/api/v1/admin/mooring-fields/"+field1.ID+"/restore", obj("name", "North Field Historic")), 200, &rField)
	decodeStatus(t, admin.post("/api/v1/admin/moorings/"+mooring1.ID+"/restore", obj("label", "M-100-OLD")), 200, &rMooring)

	if rHarbor.Name != "West Neck Historic" || rRestricted.Name != "Swim Zone Historic" ||
		rField.Name != "North Field Historic" || rMooring.Label != "M-100-OLD" {
		t.Fatalf("restored names unexpected: %+v %+v %+v %+v", rHarbor, rRestricted, rField, rMooring)
	}
	if !hasActivity("setup.harbor", "restored the harbor West Neck Historic") ||
		!hasActivity("setup.harbor", "restored the restricted area Swim Zone Historic") ||
		!hasActivity("setup.harbor", "restored the mooring field North Field Historic") ||
		!hasActivity("setup.harbor", "restored the mooring M-100-OLD") {
		t.Fatal("missing Logbook entries for spatial restores")
	}

	// Clean no-conflict delete + restore on field2 (and verify ValidateMooringPoint ignores soft-deleted restricted area).
	if r := deleteReq(admin, "/api/v1/admin/restricted-areas/"+restricted1.ID); r.StatusCode != 204 {
		t.Fatal(r.StatusCode)
	}
	if r := deleteReq(admin, "/api/v1/admin/restricted-areas/"+restricted2.ID); r.StatusCode != 204 {
		t.Fatal(r.StatusCode)
	}
	var vRes struct {
		Valid   bool     `json:"valid"`
		Reasons []string `json:"reasons"`
	}
	decodeStatus(t, anon.post("/api/v1/moorings/validate", obj("point", pt(-70.185, 42.053))), 200, &vRes)
	if !vRes.Valid {
		t.Fatalf("point inside archived restricted areas should validate cleanly, got %+v", vRes)
	}
	decodeStatus(t, admin.post("/api/v1/admin/restricted-areas/"+restricted2.ID+"/restore", nil), 200, &rRestricted)

	// =========================================================================
	// 6. Withdrawing a point application soft-deletes its applied_for mooring
	// =========================================================================
	var ptApp struct {
		ID string `json:"id"`
	}
	decodeStatus(t, boater.post("/api/v1/applications", obj(
		"permitTypeId", mooringPTID,
		"kind", "point",
		"point", pt(-70.175, 42.045),
		"vesselId", vessel.ID,
	)), 200, &ptApp)
	var appliedMooringID string
	if err := e.superPool.QueryRow(ctx, `SELECT mooring_id::text FROM permit_applications WHERE id=$1`, ptApp.ID).Scan(&appliedMooringID); err != nil || appliedMooringID == "" {
		t.Fatalf("point app mooring_id: %q %v", appliedMooringID, err)
	}
	if r := boater.post("/api/v1/applications/"+ptApp.ID+"/withdraw", nil); r.StatusCode != 200 && r.StatusCode != 204 {
		t.Fatalf("withdraw point app: %d", r.StatusCode)
	}
	var afRemovedAt bool
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM moorings WHERE id=$1`, appliedMooringID).Scan(&afRemovedAt); err != nil || !afRemovedAt {
		t.Fatalf("withdrawn applied_for mooring must have removed_at set: %v %v", afRemovedAt, err)
	}
	// Historical link on permit_applications stays intact, public /map hides it, and a new app at the same point succeeds.
	var stillLinked string
	if err := e.superPool.QueryRow(ctx, `SELECT mooring_id::text FROM permit_applications WHERE id=$1`, ptApp.ID).Scan(&stillLinked); err != nil || stillLinked != appliedMooringID {
		t.Fatalf("application mooring_id lost after withdraw: %q vs %q (%v)", stillLinked, appliedMooringID, err)
	}
	if e.publicMapHasMooring(t, ptown, appliedMooringID) {
		t.Fatalf("public /map must hide withdrawn applied_for mooring %s", appliedMooringID)
	}
	if r := boater.post("/api/v1/applications", obj(
		"permitTypeId", mooringPTID,
		"kind", "point",
		"point", pt(-70.175, 42.045),
		"vesselId", vessel.ID,
	)); r.StatusCode != 200 {
		t.Fatalf("new point app at withdrawn spot should succeed, got %d", r.StatusCode)
	}

	// =========================================================================
	// 7. 404 on restoring active/unknown IDs & 401/403 guards
	// =========================================================================
	for _, p := range []string{
		"/api/v1/admin/harbors/" + harbor1.ID + "/restore",
		"/api/v1/admin/restricted-areas/" + restricted2.ID + "/restore",
		"/api/v1/admin/mooring-fields/" + field1.ID + "/restore",
		"/api/v1/admin/moorings/" + mooring1.ID + "/restore",
		"/api/v1/admin/moorings/" + uuid.NewString() + "/restore",
	} {
		if r := admin.post(p, nil); r.StatusCode != 404 {
			t.Fatalf("restore active/unknown %s: want 404, got %d", p, r.StatusCode)
		}
	}
	for _, p := range []string{
		"/api/v1/admin/harbors?archived=true",
		"/api/v1/admin/restricted-areas?archived=true",
		"/api/v1/admin/mooring-fields?archived=true",
		"/api/v1/admin/moorings?archived=true",
	} {
		if r := boater.get(p); r.StatusCode != 403 {
			t.Fatalf("non-admin %s: want 403, got %d", p, r.StatusCode)
		}
		if r := anon.get(p); r.StatusCode != 401 {
			t.Fatalf("unauth %s: want 401, got %d", p, r.StatusCode)
		}
	}
}
