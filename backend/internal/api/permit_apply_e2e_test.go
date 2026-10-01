package api_test

import (
	"context"
	"testing"
)

// TestPermitApplyE2E exercises the generic (non-mooring) permit application path: an admin
// builds a `none`-mode type with one required text field and an `inventory` type that sells
// two units; a registered tenant user then applies for each (field-value + unit validation),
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
	// A harbor + a mooring field (the placement gate) so the back-compat mooring apply at
	// the end has somewhere valid to place.
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}

	type field struct {
		ID    string `json:"id"`
		Label string `json:"label"`
	}
	type permitType struct {
		ID     string  `json:"id"`
		Fields []field `json:"fields"`
	}

	// --- none-mode type with one required text field ---
	var noneType permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Beach sticker", "priceCents", 5000, "glCodeId", glCodeID(t, admin, "4300-BEACH"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"fields", []any{obj("label", "License plate", "type", "text", "requirement", "required_to_submit")},
	)), &noneType)
	if noneType.ID == "" || len(noneType.Fields) != 1 {
		t.Fatalf("none type create: %+v", noneType)
	}
	plateFieldID := noneType.Fields[0].ID

	// --- inventory type that sells two units ---
	root, units := seedInventory(t, e.superPool, e.tenantID, "Kayak rack", 2)
	var spotsType permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 12000, "glCodeId", glCodeID(t, admin, "4200-KAYAK"), "active", true,
		"billingPeriod", "monthly", "spatialMode", "inventory",
		"inventoryNodeIds", []string{root.String()},
	)), &spotsType)
	if spotsType.ID == "" {
		t.Fatalf("inventory type create: %+v", spotsType)
	}
	spotID := units[0].String()

	// --- registered tenant user applies ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "applicant@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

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
		"inventoryUnitId", spotID,
	)), &spotRes)
	if spotRes.Status != "submitted" || spotRes.Id == "" {
		t.Fatalf("spots apply: %+v", spotRes)
	}

	// inventory type without a unit -> 400 naming the field
	{
		r := user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID))
		var er struct{ Message, Field string }
		decodeStatus(t, r, 400, &er)
		if er.Field != "inventoryUnitId" {
			t.Fatalf("apply without unit: field = %q, want inventoryUnitId", er.Field)
		}
	}
	// a unit the type does not sell -> 400
	_, otherUnits := seedInventory(t, e.superPool, e.tenantID, "Other rack", 1)
	if r := user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID, "inventoryUnitId", otherUnits[0].String())); r.StatusCode != 400 {
		t.Fatalf("apply for an unsold unit expected 400, got %d", r.StatusCode)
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

	// --- granting creates a permit instance (none-type) ---
	// Single terminal Approve = grant: a non-mooring app can be granted DIRECTLY from
	// `submitted` (no Start review, no separate Approve hop — submitted → granted is allowed).
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/grant", obj("permitNumber", "NONE-1")); r.StatusCode != 204 {
		t.Fatalf("grant none app from submitted expected 204, got %d", r.StatusCode)
	}
	// A permits row was created for it (read via the superuser pool — /permits/mine is B3).
	var pStatus, pNumber string
	var pHolder, pType string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT status, permit_number, holder_user_id::text, permit_type_id::text
		 FROM permits WHERE application_id=$1`, res.Id).Scan(&pStatus, &pNumber, &pHolder, &pType); err != nil {
		t.Fatalf("permit lookup (none): %v", err)
	}
	if pStatus != "active" || pType != noneType.ID {
		t.Fatalf("none permit wrong: status=%q type=%q (want active / %s)", pStatus, pType, noneType.ID)
	}

	// A type that now has a granted permit (+ applications) can't be deleted — the HM must
	// deactivate it instead. Guard returns 409, not a raw FK 500.
	if r := admin.del("/api/v1/admin/permit-types/" + noneType.ID); r.StatusCode != 409 {
		t.Fatalf("delete in-use permit type expected 409, got %d", r.StatusCode)
	}

	// --- spots: atomic double-grant guard ---
	// A SECOND application for the SAME spot (B1's pre-check is best-effort, so this 200s).
	var spotRes2 struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj(
		"permitTypeId", spotsType.ID,
		"inventoryUnitId", spotID,
	)), &spotRes2)
	if spotRes2.Status != "submitted" || spotRes2.Id == "" {
		t.Fatalf("second spots apply: %+v", spotRes2)
	}
	// Approve both, then grant the first → 204 + a permit pinned to the spot.
	for _, id := range []string{spotRes.Id, spotRes2.Id} {
		if r := admin.post("/api/v1/admin/applications/"+id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
			t.Fatalf("approve spots app %s: %d", id, r.StatusCode)
		}
	}
	if r := admin.post("/api/v1/admin/applications/"+spotRes.Id+"/grant", obj("permitNumber", "KAYAK-1")); r.StatusCode != 204 {
		t.Fatalf("grant first spots app expected 204, got %d", r.StatusCode)
	}
	var grantedSpot string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT inventory_unit_id::text FROM permits WHERE application_id=$1`, spotRes.Id).Scan(&grantedSpot); err != nil {
		t.Fatalf("permit lookup (spots): %v", err)
	}
	if grantedSpot != spotID {
		t.Fatalf("spots permit not pinned to spot: got %q want %q", grantedSpot, spotID)
	}
	// Granting the second → 409 (the spot now has an active permit). This is the
	// authoritative atomic double-grant guard.
	{
		r := admin.post("/api/v1/admin/applications/"+spotRes2.Id+"/grant", obj("permitNumber", "KAYAK-2"))
		var er struct{ Message, Field string }
		decodeStatus(t, r, 409, &er)
		if er.Field != "inventoryUnitId" || er.Message != "That spot was just taken. Choose another." {
			t.Fatalf("grant second unit app: %+v", er)
		}
	}
	// Applying for the taken unit now → 409 with the same refusal.
	{
		r := user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID, "inventoryUnitId", spotID))
		var er struct{ Message, Field string }
		decodeStatus(t, r, 409, &er)
		if er.Field != "inventoryUnitId" || er.Message != "That spot was just taken. Choose another." {
			t.Fatalf("apply for a taken unit: %+v", er)
		}
	}

	// --- B3: granted-permit reads (/permits/mine, /admin/permits) ---
	type apiPermit struct {
		ID             string  `json:"id"`
		PermitTypeName string  `json:"permitTypeName"`
		PermitNumber   string  `json:"permitNumber"`
		Status         string  `json:"status"`
		SpotLabel      string  `json:"spotLabel"`
		HolderUserID   string  `json:"holderUserId"`
		HolderEmail    string  `json:"holderEmail"`
		ApplicationID  *string `json:"applicationId"`
	}

	// The applicant (holder of both granted permits) sees exactly their two permits,
	// each carrying its permit type name + active status.
	var mine []apiPermit
	decode(t, user.get("/api/v1/permits/mine"), &mine)
	if len(mine) != 2 {
		t.Fatalf("/permits/mine expected 2 permits, got %d: %+v", len(mine), mine)
	}
	byNumber := map[string]apiPermit{}
	for _, p := range mine {
		if p.Status != "active" {
			t.Fatalf("permit %q status = %q, want active", p.PermitNumber, p.Status)
		}
		byNumber[p.PermitNumber] = p
	}
	if byNumber["NONE-1"].PermitTypeName != "Beach sticker" {
		t.Fatalf("NONE-1 permitTypeName = %q, want Beach sticker", byNumber["NONE-1"].PermitTypeName)
	}
	if byNumber["KAYAK-1"].PermitTypeName != "Kayak rack" {
		t.Fatalf("KAYAK-1 permitTypeName = %q, want Kayak rack", byNumber["KAYAK-1"].PermitTypeName)
	}
	if byNumber["KAYAK-1"].SpotLabel != "Kayak rack › Spot 1" {
		t.Fatalf("KAYAK-1 spotLabel = %q, want Kayak rack › Spot 1", byNumber["KAYAK-1"].SpotLabel)
	}

	// A DIFFERENT registered user (holder scoping) sees NONE of A's permits.
	userB := e.client(t, ptown)
	userB.ensureCSRF()
	if r := userB.post("/api/v1/auth/register", obj("email", "other@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register userB: %d", r.StatusCode)
	}
	var mineB []apiPermit
	decode(t, userB.get("/api/v1/permits/mine"), &mineB)
	if len(mineB) != 0 {
		t.Fatalf("/permits/mine for user B expected 0 (holder scoping), got %d: %+v", len(mineB), mineB)
	}

	// The admin lists the tenant's permits (both of A's grants).
	var all []apiPermit
	decode(t, admin.get("/api/v1/admin/permits"), &all)
	if len(all) != 2 {
		t.Fatalf("/admin/permits expected 2 permits, got %d: %+v", len(all), all)
	}
	// The admin read carries the holder's identity + the source application id (these
	// were both granted from applications, so applicationId is populated).
	for _, p := range all {
		if p.HolderEmail == "" || p.HolderUserID == "" {
			t.Fatalf("/admin/permits %q missing holder identity: %+v", p.PermitNumber, p)
		}
		if p.ApplicationID == nil || *p.ApplicationID == "" {
			t.Fatalf("/admin/permits %q missing applicationId: %+v", p.PermitNumber, p)
		}
	}
	// The holder-scoped /permits/mine read omits the admin-only holder/application fields.
	for _, p := range mine {
		if p.HolderEmail != "" || p.HolderUserID != "" {
			t.Fatalf("/permits/mine should omit holder identity, got %+v", p)
		}
	}

	// A non-admin registered user is forbidden from the admin list.
	if r := userB.get("/api/v1/admin/permits"); r.StatusCode != 403 {
		t.Fatalf("/admin/permits as non-admin expected 403, got %d", r.StatusCode)
	}

	// --- GET /permits/{id}: holder-scoped single-permit detail ---
	type apiPermitDetail struct {
		ID             string   `json:"id"`
		PermitTypeName string   `json:"permitTypeName"`
		PermitNumber   string   `json:"permitNumber"`
		Status         string   `json:"status"`
		PeriodStart    *string  `json:"periodStart"`
		PeriodEnd      *string  `json:"periodEnd"`
		SpotLabel      *string  `json:"spotLabel"`
		PriceCents     int      `json:"priceCents"`
		BillingPeriod  string   `json:"billingPeriod"`
		VesselName     *string  `json:"vesselName"`
		VesselType     *string  `json:"vesselType"`
		VesselLoaFt    *float64 `json:"vesselLoaFt"`
	}
	kayakID := byNumber["KAYAK-1"].ID
	var detail apiPermitDetail
	decode(t, user.get("/api/v1/permits/"+kayakID), &detail)
	if detail.ID != kayakID {
		t.Fatalf("permit detail id = %q, want %q", detail.ID, kayakID)
	}
	if detail.PermitNumber != "KAYAK-1" || detail.PermitTypeName != "Kayak rack" || detail.Status != "active" {
		t.Fatalf("permit detail core wrong: %+v", detail)
	}
	if detail.PriceCents != 12000 || detail.BillingPeriod != "monthly" {
		t.Fatalf("permit detail type price/period wrong: priceCents=%d billingPeriod=%q", detail.PriceCents, detail.BillingPeriod)
	}
	if detail.PeriodStart == nil || *detail.PeriodStart == "" {
		t.Fatalf("permit detail periodStart should be set, got %v", detail.PeriodStart)
	}
	if detail.SpotLabel == nil || *detail.SpotLabel != "Kayak rack › Spot 1" {
		t.Fatalf("permit detail spotLabel = %v, want Kayak rack › Spot 1", detail.SpotLabel)
	}

	// A DIFFERENT user can't read A's permit by id → 404 (holder-scoped).
	if r := userB.get("/api/v1/permits/" + kayakID); r.StatusCode != 404 {
		t.Fatalf("GET /permits/{id} for non-holder expected 404, got %d", r.StatusCode)
	}
	// An unknown id → 404.
	if r := user.get("/api/v1/permits/00000000-0000-0000-0000-000000000000"); r.StatusCode != 404 {
		t.Fatalf("GET /permits/{unknown} expected 404, got %d", r.StatusCode)
	}
	// Unauthenticated → 401.
	anon := e.client(t, ptown)
	if r := anon.get("/api/v1/permits/" + kayakID); r.StatusCode != 401 {
		t.Fatalf("GET /permits/{id} unauthenticated expected 401, got %d", r.StatusCode)
	}
}
