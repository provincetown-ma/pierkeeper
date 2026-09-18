package api_test

import "testing"

// TestApplyPermitTypesE2E exercises the public boater Apply read (GET /apply/permit-types):
// an admin builds an ACTIVE spots-mode type (one field, two spots) and an INACTIVE type;
// a permit is granted for one of the active type's spots; then an ANONYMOUS tenant client
// reads /apply/permit-types and must see the active type (with its field + only the one
// still-available spot) and NOT the inactive type.
func TestApplyPermitTypesE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type spot struct {
		ID    string `json:"id"`
		Label string `json:"label"`
	}
	type permitType struct {
		ID     string `json:"id"`
		Fields []struct {
			ID    string `json:"id"`
			Label string `json:"label"`
		} `json:"fields"`
		Spots []spot `json:"spots"`
	}

	// --- ACTIVE spots-mode type: one field, two spots ---
	var active permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 12000, "glCodeId", glCodeID(t, admin, "4200-KAYAK"), "active", true,
		"billingPeriod", "monthly", "spatialMode", "spots",
		"fields", []any{obj("label", "Vessel color", "type", "text", "requirement", "required_to_submit")},
		"spots", []any{
			obj("label", "Slot 1", "geom", point(-70.181, 42.051)),
			obj("label", "Slot 2", "geom", point(-70.182, 42.051)),
		},
	)), &active)
	if active.ID == "" || len(active.Fields) != 1 || len(active.Spots) != 2 {
		t.Fatalf("active type create: %+v", active)
	}
	takenSpotID := active.Spots[0].ID
	openSpotID := active.Spots[1].ID

	// --- INACTIVE type (must be excluded from the apply read) ---
	var inactive permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Retired permit", "priceCents", 100, "glCodeId", glCodeID(t, admin, "9000-OLD"), "active", false,
		"billingPeriod", "seasonal", "spatialMode", "none",
	)), &inactive)
	if inactive.ID == "" {
		t.Fatalf("inactive type create: %+v", inactive)
	}

	// --- grant a permit for Slot 1 so it becomes unavailable ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "applicant@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)
	var appRes struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj(
		"permitTypeId", active.ID, "permitSpotId", takenSpotID,
		"fieldValues", obj(active.Fields[0].ID, "blue"),
	)), &appRes)
	if appRes.Status != "submitted" || appRes.Id == "" {
		t.Fatalf("apply for spot: %+v", appRes)
	}
	if r := admin.post("/api/v1/admin/applications/"+appRes.Id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
		t.Fatalf("approve: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/applications/"+appRes.Id+"/grant", obj("permitNumber", "KAYAK-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}

	// --- anonymous tenant client reads /apply/permit-types ---
	type applyType struct {
		ID          string `json:"id"`
		Name        string `json:"name"`
		SpatialMode string `json:"spatialMode"`
		Fields      []struct {
			ID    string `json:"id"`
			Label string `json:"label"`
		} `json:"fields"`
		Spots []spot `json:"spots"`
	}
	anon := e.client(t, ptown) // no login: auth-optional public read
	var types []applyType
	decode(t, anon.get("/api/v1/apply/permit-types"), &types)

	byID := map[string]applyType{}
	for _, ty := range types {
		byID[ty.ID] = ty
	}
	// The inactive type is excluded.
	if _, ok := byID[inactive.ID]; ok {
		t.Fatalf("inactive type must be excluded from /apply/permit-types: %+v", types)
	}
	// The active type is present with its field and only the one available spot.
	got, ok := byID[active.ID]
	if !ok {
		t.Fatalf("active type missing from /apply/permit-types: %+v", types)
	}
	if got.SpatialMode != "spots" || got.Name != "Kayak rack" {
		t.Fatalf("active type shape wrong: %+v", got)
	}
	if len(got.Fields) != 1 || got.Fields[0].Label != "Vessel color" {
		t.Fatalf("active type fields wrong: %+v", got.Fields)
	}
	if len(got.Spots) != 1 {
		t.Fatalf("expected only 1 available spot, got %d: %+v", len(got.Spots), got.Spots)
	}
	if got.Spots[0].ID != openSpotID || got.Spots[0].Label != "Slot 2" {
		t.Fatalf("available spot wrong: got %+v, want Slot 2 (%s)", got.Spots[0], openSpotID)
	}

	// The built-in Mooring type (active, spatial_mode='mooring') is also present.
	var sawMooring bool
	for _, ty := range types {
		if ty.SpatialMode == "mooring" {
			sawMooring = true
		}
	}
	if !sawMooring {
		t.Fatalf("built-in active Mooring type should appear in /apply/permit-types: %+v", types)
	}

	// In platform (apex) context the read is 404 (tenant required).
	apex := e.client(t, "harbor.app")
	if r := apex.get("/api/v1/apply/permit-types"); r.StatusCode != 404 {
		t.Fatalf("/apply/permit-types in platform context expected 404, got %d", r.StatusCode)
	}
}

// TestApplyPermitTypeBySlugE2E exercises GET /apply/permit-types/by-slug/{slug}: an ACTIVE
// type → 200 with the ApplyPermitType (slug present, availability fields, only-available
// spots); flipping the type INACTIVE → 404; an unknown slug → 404; and the apex (no tenant)
// → 404.
func TestApplyPermitTypeBySlugE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type spot struct {
		ID    string `json:"id"`
		Label string `json:"label"`
	}
	type permitType struct {
		ID     string `json:"id"`
		Fields []struct {
			ID    string `json:"id"`
			Label string `json:"label"`
		} `json:"fields"`
		Spots []spot `json:"spots"`
	}

	// --- ACTIVE spots-mode type with a known slug: one field, two spots ---
	var active permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "slug", "kayak-rack", "priceCents", 12000, "glCodeId", glCodeID(t, admin, "4200-KAYAK"),
		"active", true, "billingPeriod", "monthly", "spatialMode", "spots",
		"fields", []any{obj("label", "Vessel color", "type", "text", "requirement", "required_to_submit")},
		"spots", []any{
			obj("label", "Slot 1", "geom", point(-70.181, 42.051)),
			obj("label", "Slot 2", "geom", point(-70.182, 42.051)),
		},
	)), &active)
	if active.ID == "" || len(active.Spots) != 2 {
		t.Fatalf("active type create: %+v", active)
	}
	takenSpotID := active.Spots[0].ID
	openSpotID := active.Spots[1].ID

	// --- grant a permit for Slot 1 so it becomes unavailable ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "applyslug@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)
	var appRes struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj(
		"permitTypeId", active.ID, "permitSpotId", takenSpotID,
		"fieldValues", obj(active.Fields[0].ID, "blue"),
	)), &appRes)
	if appRes.Id == "" {
		t.Fatalf("apply for spot: %+v", appRes)
	}
	if r := admin.post("/api/v1/admin/applications/"+appRes.Id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
		t.Fatalf("approve: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/applications/"+appRes.Id+"/grant", obj("permitNumber", "KAYAK-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}

	// --- anonymous tenant client reads by-slug: 200, slug + availability + only-open spot ---
	type applyType struct {
		ID           string `json:"id"`
		Name         string `json:"name"`
		Slug         string `json:"slug"`
		SpatialMode  string `json:"spatialMode"`
		CapacityMode string `json:"capacityMode"`
		SoldOut      bool   `json:"soldOut"`
		State        string `json:"state"`
		Fields       []struct {
			ID    string `json:"id"`
			Label string `json:"label"`
		} `json:"fields"`
		Spots []spot `json:"spots"`
	}
	anon := e.client(t, ptown) // no login: auth-optional public read
	var got applyType
	r := anon.get("/api/v1/apply/permit-types/by-slug/kayak-rack")
	if r.StatusCode != 200 {
		t.Fatalf("apply by-slug expected 200, got %d", r.StatusCode)
	}
	decode(t, r, &got)
	if got.ID != active.ID || got.Slug != "kayak-rack" || got.SpatialMode != "spots" {
		t.Fatalf("apply by-slug shape wrong: %+v", got)
	}
	if got.State == "" { // availability fields present
		t.Fatalf("apply by-slug availability state missing: %+v", got)
	}
	if len(got.Fields) != 1 || got.Fields[0].Label != "Vessel color" {
		t.Fatalf("apply by-slug fields wrong: %+v", got.Fields)
	}
	if len(got.Spots) != 1 || got.Spots[0].ID != openSpotID || got.Spots[0].Label != "Slot 2" {
		t.Fatalf("apply by-slug should show only the open spot: %+v", got.Spots)
	}

	// --- flip the type INACTIVE → 404 ---
	if r := putJSON(admin, "/api/v1/admin/permit-types/"+active.ID, obj(
		"name", "Kayak rack", "slug", "kayak-rack", "priceCents", 12000, "glCodeId", glCodeID(t, admin, "4200-KAYAK"),
		"active", false, "billingPeriod", "monthly", "spatialMode", "none",
		"fields", []any{}, "spots", []any{},
	)); r.StatusCode != 200 {
		t.Fatalf("deactivate: %d", r.StatusCode)
	}
	if r := anon.get("/api/v1/apply/permit-types/by-slug/kayak-rack"); r.StatusCode != 404 {
		t.Fatalf("inactive type by-slug expected 404, got %d", r.StatusCode)
	}

	// --- unknown slug → 404 ---
	if r := anon.get("/api/v1/apply/permit-types/by-slug/no-such-type"); r.StatusCode != 404 {
		t.Fatalf("unknown slug by-slug expected 404, got %d", r.StatusCode)
	}

	// --- apex (no tenant resolved) → 404 ---
	apex := e.client(t, "harbor.app")
	if r := apex.get("/api/v1/apply/permit-types/by-slug/kayak-rack"); r.StatusCode != 404 {
		t.Fatalf("apply by-slug in platform context expected 404, got %d", r.StatusCode)
	}
}
