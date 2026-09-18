package api_test

import (
	"context"
	"testing"
)

// TestPendingPermitNumberE2E exercises "boater-accepted grants are pending the HM's permit
// number": a boater accepting a waitlist offer for a NON-mooring type grants an active permit
// with an EMPTY permit_number (the "pending" signal); GET /admin/permits/pending-count counts
// it; POST /admin/permits/{id}/assign-number fills it (404/409 on a non-empty number, 400 on
// empty, 403 for a non-admin).
func TestPendingPermitNumberE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// A none-mode type, waitlist always (capacity unlimited) so every application auto-waitlists.
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 0, "glCodeId", glCodeID(t, admin, "7100-RACK"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"waitlistMode", "always", "capacityMode", "unlimited",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)
	if pt.ID == "" || len(pt.Fields) != 1 {
		t.Fatalf("create type: %+v", pt)
	}

	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "pending@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	var app struct{ Id string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &app)
	if app.Id == "" {
		t.Fatalf("apply: empty id")
	}

	// HM offers the spot; the boater accepts → none-mode grants directly, no HM present, so the
	// permit lands with an EMPTY permit_number (pending).
	if r := admin.post("/api/v1/admin/permit-types/"+pt.ID+"/offer-next", nil); r.StatusCode != 204 {
		t.Fatalf("offer-next: %d", r.StatusCode)
	}
	if r := user.post("/api/v1/applications/"+app.Id+"/accept-offer", nil); r.StatusCode != 204 {
		t.Fatalf("accept-offer: %d", r.StatusCode)
	}

	// The granted permit is active with an empty permit_number.
	var permitID, permitNumber, status string
	if err := e.superPool.QueryRow(ctx,
		`SELECT id::text, permit_number, status FROM permits WHERE application_id=$1`, app.Id,
	).Scan(&permitID, &permitNumber, &status); err != nil {
		t.Fatalf("query permit: %v", err)
	}
	if permitNumber != "" {
		t.Fatalf("boater-accepted grant should be numberless, got %q", permitNumber)
	}
	if status != "active" {
		t.Fatalf("pending permit should still be active, got %q", status)
	}

	// pending-count counts it (≥1).
	var pc struct{ Count int }
	decode(t, admin.get("/api/v1/admin/permits/pending-count"), &pc)
	if pc.Count < 1 {
		t.Fatalf("pending-count want ≥1, got %d", pc.Count)
	}

	// Empty number → 400.
	if r := admin.post("/api/v1/admin/permits/"+permitID+"/assign-number", obj("permitNumber", "   ")); r.StatusCode != 400 {
		t.Fatalf("assign empty number want 400, got %d", r.StatusCode)
	}

	// Non-admin → 403.
	if r := user.post("/api/v1/admin/permits/"+permitID+"/assign-number", obj("permitNumber", "M-100")); r.StatusCode != 403 {
		t.Fatalf("non-admin assign want 403, got %d", r.StatusCode)
	}

	// HM assigns the number → 204; the permit now carries it.
	if r := admin.post("/api/v1/admin/permits/"+permitID+"/assign-number", obj("permitNumber", "M-100")); r.StatusCode != 204 {
		t.Fatalf("assign-number: %d", r.StatusCode)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT permit_number FROM permits WHERE id=$1`, permitID).Scan(&permitNumber); err != nil {
		t.Fatalf("re-query permit: %v", err)
	}
	if permitNumber != "M-100" {
		t.Fatalf("permit number after assign want M-100, got %q", permitNumber)
	}

	// pending-count drops (this one is no longer pending).
	decode(t, admin.get("/api/v1/admin/permits/pending-count"), &pc)
	// (Other pending permits from other tests can't exist in this throwaway DB; expect 0.)
	if pc.Count != 0 {
		t.Fatalf("pending-count after assign want 0, got %d", pc.Count)
	}

	// Re-assigning an already-numbered permit → 409 (guarded to empty only).
	if r := admin.post("/api/v1/admin/permits/"+permitID+"/assign-number", obj("permitNumber", "M-200")); r.StatusCode != 409 {
		t.Fatalf("re-assign want 409, got %d", r.StatusCode)
	}
}

// TestAssignPermitNumberMooringE2E verifies that assigning a number to a numberless MOORING
// permit also mirrors the number onto the mooring's permit_number + map label. It drives the
// mooring through a counter-proposal the HM leaves without a number, which the boater accepts.
func TestAssignPermitNumberMooringE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// The mooring field is the placement gate; enclose the apply coords (fieldPoly is the
	// package-level test polygon).
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}

	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "moorpending@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	// Apply for a mooring at a valid point inside the seeded field.
	var app struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj(
		"kind", "point", "point", point(-70.180, 42.050),
		"phone", "555-0100",
		"vessel", obj("name", "Sea Wolf", "type", "sailboat", "loaFt", 30.0),
	)), &app)
	if app.Id == "" || app.Status != "submitted" {
		t.Fatalf("mooring apply: %+v", app)
	}

	// HM reviews then proposes a location WITHOUT a permit number; the boater accepts → granted
	// with an empty permit_number (pending).
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/start-review", obj("note", "ok")); r.StatusCode != 204 {
		t.Fatalf("start-review: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/propose", obj("point", point(-70.180, 42.050))); r.StatusCode != 204 {
		t.Fatalf("propose: %d", r.StatusCode)
	}
	if r := user.post("/api/v1/applications/"+app.Id+"/accept", nil); r.StatusCode != 204 {
		t.Fatalf("accept proposal: %d", r.StatusCode)
	}

	var permitID, mooringID, permitNumber string
	if err := e.superPool.QueryRow(ctx,
		`SELECT id::text, COALESCE(mooring_id::text,''), permit_number FROM permits WHERE application_id=$1`, app.Id,
	).Scan(&permitID, &mooringID, &permitNumber); err != nil {
		t.Fatalf("query permit: %v", err)
	}
	if permitNumber != "" {
		t.Fatalf("mooring grant via numberless proposal should be pending, got %q", permitNumber)
	}
	if mooringID == "" {
		t.Fatalf("mooring permit should have a mooring_id")
	}

	// Assign the number → mirrored onto the mooring's permit_number + label.
	if r := admin.post("/api/v1/admin/permits/"+permitID+"/assign-number", obj("permitNumber", "M-42")); r.StatusCode != 204 {
		t.Fatalf("assign-number: %d", r.StatusCode)
	}
	var mPermitNumber, mLabel string
	if err := e.superPool.QueryRow(ctx,
		`SELECT permit_number, label FROM moorings WHERE id=$1`, mooringID,
	).Scan(&mPermitNumber, &mLabel); err != nil {
		t.Fatalf("query mooring: %v", err)
	}
	if mPermitNumber != "M-42" || mLabel != "M-42" {
		t.Fatalf("mooring permit_number=%q label=%q want both M-42", mPermitNumber, mLabel)
	}
}
