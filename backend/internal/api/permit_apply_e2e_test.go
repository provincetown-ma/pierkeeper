package api_test

import "testing"

// TestPermitApplyE2E exercises the generic (non-mooring) permit application path: an admin
// builds a `none`-mode type with one required text field and a `spots`-mode type with two
// spots; a registered tenant user then applies for each (field-value + spot validation),
// and the back-compat mooring flow (no permitTypeId) still works.
func TestPermitApplyE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}
	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	// A harbor so the back-compat mooring apply at the end has somewhere valid to place.
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}

	type field struct {
		ID    string `json:"id"`
		Label string `json:"label"`
	}
	type permitType struct {
		ID     string  `json:"id"`
		Fields []field `json:"fields"`
		Spots  []struct {
			ID    string `json:"id"`
			Label string `json:"label"`
		} `json:"spots"`
	}

	// --- none-mode type with one required text field ---
	var noneType permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Beach sticker", "priceCents", 5000, "glCode", "4300-BEACH", "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"fields", []any{obj("label", "License plate", "type", "text", "required", true)},
	)), &noneType)
	if noneType.ID == "" || len(noneType.Fields) != 1 {
		t.Fatalf("none type create: %+v", noneType)
	}
	plateFieldID := noneType.Fields[0].ID

	// --- spots-mode type with two spots ---
	var spotsType permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 12000, "glCode", "4200-KAYAK", "active", true,
		"billingPeriod", "monthly", "spatialMode", "spots",
		"spots", []any{
			obj("label", "Slot 1", "geom", point(-70.181, 42.051)),
			obj("label", "Slot 2", "geom", point(-70.182, 42.051)),
		},
	)), &spotsType)
	if spotsType.ID == "" || len(spotsType.Spots) != 2 {
		t.Fatalf("spots type create: %+v", spotsType)
	}
	spotID := spotsType.Spots[0].ID

	// --- registered tenant user applies ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "applicant@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}

	// none-mode with the required field -> 200
	var res struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj(
		"permitTypeId", noneType.ID,
		"fieldValues", obj(plateFieldID, "ABC-123"),
	)), &res)
	if res.Status != "submitted" || res.Id == "" {
		t.Fatalf("none apply: %+v", res)
	}

	// none-mode missing the required field -> 400
	if r := user.post("/api/v1/applications", obj(
		"permitTypeId", noneType.ID,
		"fieldValues", obj(),
	)); r.StatusCode != 400 {
		t.Fatalf("missing required field expected 400, got %d", r.StatusCode)
	}

	// spots-mode with a valid spot -> 200
	var spotRes struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj(
		"permitTypeId", spotsType.ID,
		"permitSpotId", spotID,
	)), &spotRes)
	if spotRes.Status != "submitted" || spotRes.Id == "" {
		t.Fatalf("spots apply: %+v", spotRes)
	}

	// spots-mode without a spot -> 400
	if r := user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID)); r.StatusCode != 400 {
		t.Fatalf("spots apply without spot expected 400, got %d", r.StatusCode)
	}

	// invalid/unknown permit type -> 400
	if r := user.post("/api/v1/applications", obj("permitTypeId", "00000000-0000-0000-0000-000000000000")); r.StatusCode != 400 {
		t.Fatalf("unknown permit type expected 400, got %d", r.StatusCode)
	}

	// --- back-compat: the legacy mooring map flow (no permitTypeId) still 200s ---
	if r := user.post("/api/v1/applications", obj(
		"kind", "point", "point", point(-70.178, 42.046),
		"phone", "555-0100", "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0),
	)); r.StatusCode != 200 {
		t.Fatalf("back-compat mooring apply expected 200, got %d", r.StatusCode)
	}
}
