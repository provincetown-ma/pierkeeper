package api_test

import (
	"context"
	"testing"
)

// TestRevokePermitE2E exercises Task B1: revoking an active permit frees its slot (so a
// later application can be granted again), optionally auto-offers the freed slot to the top
// waitlisted applicant (per the type's waitlist_auto_offer), and granting a waitlisted
// spots-application with no chosen spot auto-assigns an available spot.
func TestRevokePermitE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type field struct {
		ID string `json:"id"`
	}
	type permitType struct {
		ID     string  `json:"id"`
		Fields []field `json:"fields"`
		Spots  []struct {
			ID string `json:"id"`
		} `json:"spots"`
	}

	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "revoker@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	dbStatus := func(id string) string {
		var status string
		if err := e.superPool.QueryRow(ctx, `SELECT status FROM permit_applications WHERE id=$1`, id).Scan(&status); err != nil {
			t.Fatalf("query status of %s: %v", id, err)
		}
		return status
	}
	// permitIDFor returns the permits row id created for an application.
	permitIDFor := func(appID string) string {
		var pid string
		if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM permits WHERE application_id=$1`, appID).Scan(&pid); err != nil {
			t.Fatalf("query permit for app %s: %v", appID, err)
		}
		return pid
	}
	// applyNone submits to a none-mode type and returns the application id + persisted status.
	applyNone := func(pt permitType) (string, string) {
		var res struct{ Id string }
		decode(t, user.post("/api/v1/applications", obj(
			"permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"),
		)), &res)
		if res.Id == "" {
			t.Fatalf("none apply: empty id")
		}
		return res.Id, dbStatus(res.Id)
	}
	grant := func(id, permitNumber string) {
		if r := admin.post("/api/v1/admin/applications/"+id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
			t.Fatalf("approve %s: %d", id, r.StatusCode)
		}
		if r := admin.post("/api/v1/admin/applications/"+id+"/grant", obj("permitNumber", permitNumber)); r.StatusCode != 204 {
			t.Fatalf("grant %s: %d", id, r.StatusCode)
		}
	}

	// --- revoke frees a fixed-capacity-1 slot so a new application can be granted again. ---
	t.Run("revoke_frees_slot", func(t *testing.T) {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", "Sticker R1", "priceCents", 0, "glCodeId", glCodeID(t, admin, "9000-R1"), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"waitlistMode", "none", "capacityMode", "fixed", "capacity", 1,
			"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
		)), &pt)
		if pt.ID == "" {
			t.Fatalf("create type: %+v", pt)
		}
		id1, st1 := applyNone(pt)
		if st1 != "submitted" {
			t.Fatalf("first submit status=%q", st1)
		}
		grant(id1, "R1-1") // 1 active permit == capacity → full

		// A second application is now sold-out (409).
		if r := user.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))); r.StatusCode != 409 {
			t.Fatalf("second submit on full type expected 409, got %d", r.StatusCode)
		}

		// Revoke the granted permit → slot freed.
		pid := permitIDFor(id1)
		if r := admin.post("/api/v1/admin/permits/"+pid+"/revoke", nil); r.StatusCode != 200 {
			t.Fatalf("revoke expected 204, got %d", r.StatusCode)
		}
		var revoked string
		if err := e.superPool.QueryRow(ctx, `SELECT status FROM permits WHERE id=$1`, pid).Scan(&revoked); err != nil {
			t.Fatalf("query revoked permit: %v", err)
		}
		if revoked != "revoked" {
			t.Fatalf("permit status after revoke = %q, want revoked", revoked)
		}

		// The revoke is audited (convention #11): an event on the source application records
		// the admin actor.
		var auditCount int
		if err := e.superPool.QueryRow(ctx,
			`SELECT count(*) FROM permit_application_events WHERE application_id=$1 AND to_status='permit_revoked' AND actor_kind='admin' AND actor_user_id IS NOT NULL`,
			id1).Scan(&auditCount); err != nil {
			t.Fatalf("query revoke audit event: %v", err)
		}
		if auditCount != 1 {
			t.Fatalf("expected 1 permit_revoked audit event for app %s, got %d", id1, auditCount)
		}

		// Now a new application is NOT sold-out (slot freed) and can be granted again.
		id2, st2 := applyNone(pt)
		if st2 != "submitted" {
			t.Fatalf("post-revoke submit status=%q (want submitted — slot freed)", st2)
		}
		grant(id2, "R1-2")

		// Revoking the now-revoked permit again → 409 (not active).
		if r := admin.post("/api/v1/admin/permits/"+pid+"/revoke", nil); r.StatusCode != 409 {
			t.Fatalf("re-revoke expected 409, got %d", r.StatusCode)
		}
		// Revoking an unknown permit → 404.
		if r := admin.post("/api/v1/admin/permits/00000000-0000-0000-0000-000000000000/revoke", nil); r.StatusCode != 404 {
			t.Fatalf("revoke unknown expected 404, got %d", r.StatusCode)
		}
		// Authenticated non-admin tenant user → 403.
		if r := user.post("/api/v1/admin/permits/"+pid+"/revoke", nil); r.StatusCode != 403 {
			t.Fatalf("revoke as non-admin expected 403, got %d", r.StatusCode)
		}
	})

	// --- waitlist_auto_offer=true: revoke offers the top waitlisted applicant. ---
	t.Run("revoke_auto_offers_next", func(t *testing.T) {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", "Sticker AO", "priceCents", 0, "glCodeId", glCodeID(t, admin, "9001-AO"), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"waitlistMode", "when_full", "capacityMode", "fixed", "capacity", 1,
			"waitlistAutoOffer", true,
			"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
		)), &pt)
		if pt.ID == "" {
			t.Fatalf("create type: %+v", pt)
		}
		id1, _ := applyNone(pt)
		grant(id1, "AO-1") // full
		idW, stW := applyNone(pt)
		if stW != "waitlisted" {
			t.Fatalf("second submit should waitlist, got %q", stW)
		}

		pid := permitIDFor(id1)
		if r := admin.post("/api/v1/admin/permits/"+pid+"/revoke", nil); r.StatusCode != 200 {
			t.Fatalf("revoke expected 204, got %d", r.StatusCode)
		}
		if got := dbStatus(idW); got != "offered" {
			t.Fatalf("auto_offer=true: waitlisted app should be 'offered' after revoke, got %q", got)
		}
	})

	// --- waitlist_auto_offer=false: revoke leaves the top applicant waitlisted. ---
	t.Run("revoke_no_auto_offer", func(t *testing.T) {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", "Sticker NA", "priceCents", 0, "glCodeId", glCodeID(t, admin, "9002-NA"), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"waitlistMode", "when_full", "capacityMode", "fixed", "capacity", 1,
			"waitlistAutoOffer", false,
			"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
		)), &pt)
		if pt.ID == "" {
			t.Fatalf("create type: %+v", pt)
		}
		id1, _ := applyNone(pt)
		grant(id1, "NA-1") // full
		idW, stW := applyNone(pt)
		if stW != "waitlisted" {
			t.Fatalf("second submit should waitlist, got %q", stW)
		}

		pid := permitIDFor(id1)
		if r := admin.post("/api/v1/admin/permits/"+pid+"/revoke", nil); r.StatusCode != 200 {
			t.Fatalf("revoke expected 204, got %d", r.StatusCode)
		}
		if got := dbStatus(idW); got != "waitlisted" {
			t.Fatalf("auto_offer=false: waitlisted app should stay 'waitlisted' after revoke, got %q", got)
		}
	})

	// --- revoking a priced permit voids its owed charges (no balance on a revoked permit). ---
	t.Run("revoke_voids_owed_charges", func(t *testing.T) {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", "Priced PR", "priceCents", 5000, "glCodeId", glCodeID(t, admin, "9009-PR"), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"waitlistMode", "none",
			"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
		)), &pt)
		if pt.ID == "" {
			t.Fatalf("create type: %+v", pt)
		}
		id1, _ := applyNone(pt)
		grant(id1, "PR-1")
		pid := permitIDFor(id1)

		// The grant raised one owed permit_fee charge.
		var owed int
		if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM charges WHERE permit_id=$1 AND status='owed'`, pid).Scan(&owed); err != nil {
			t.Fatalf("query owed charges: %v", err)
		}
		if owed != 1 {
			t.Fatalf("expected 1 owed charge after grant, got %d", owed)
		}

		// Revoke → the owed charge is voided.
		if r := admin.post("/api/v1/admin/permits/"+pid+"/revoke", nil); r.StatusCode != 200 {
			t.Fatalf("revoke expected 204, got %d", r.StatusCode)
		}
		var owedAfter, voided int
		if err := e.superPool.QueryRow(ctx,
			`SELECT count(*) FILTER (WHERE status='owed'), count(*) FILTER (WHERE status='void') FROM charges WHERE permit_id=$1`,
			pid).Scan(&owedAfter, &voided); err != nil {
			t.Fatalf("query charges after revoke: %v", err)
		}
		if owedAfter != 0 || voided != 1 {
			t.Fatalf("after revoke want 0 owed / 1 void, got %d owed / %d void", owedAfter, voided)
		}
	})

	// --- granting a waitlisted spots-application with no chosen spot auto-assigns a spot. ---
	t.Run("grant_waitlisted_spots_auto_assign", func(t *testing.T) {
		var spotsType permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", "Rack auto", "priceCents", 0, "glCodeId", glCodeID(t, admin, "9003-RACK"), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "spots",
			"waitlistMode", "when_full", "capacityMode", "inventory", "capacity", 0,
			"spots", []any{
				obj("label", "Slot 1", "geom", point(-70.181, 42.052)),
				obj("label", "Slot 2", "geom", point(-70.182, 42.052)),
			},
		)), &spotsType)
		if spotsType.ID == "" || len(spotsType.Spots) != 2 {
			t.Fatalf("spots type create: %+v", spotsType)
		}

		applySpot := func(spotID string) string {
			var res struct{ Id string }
			decode(t, user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID, "permitSpotId", spotID)), &res)
			if res.Id == "" || dbStatus(res.Id) != "submitted" {
				t.Fatalf("spot apply: %+v", res)
			}
			return res.Id
		}
		// Take both spots.
		for i, sp := range spotsType.Spots {
			id := applySpot(sp.ID)
			grant(id, "RACK-"+string(rune('A'+i)))
		}

		// A new spots application now waitlists (inventory full) with no chosen spot.
		var wl struct{ Id string }
		decode(t, user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID)), &wl)
		if dbStatus(wl.Id) != "waitlisted" {
			t.Fatalf("spots submit when full should waitlist, got %q", dbStatus(wl.Id))
		}

		// Free a spot by revoking one of the two granted permits.
		var freedPermitID, freedSpotID string
		if err := e.superPool.QueryRow(ctx,
			`SELECT id::text, permit_spot_id::text FROM permits WHERE permit_type_id=$1 AND status='active' ORDER BY created_at LIMIT 1`,
			spotsType.ID).Scan(&freedPermitID, &freedSpotID); err != nil {
			t.Fatalf("query a granted spots permit: %v", err)
		}
		if r := admin.post("/api/v1/admin/permits/"+freedPermitID+"/revoke", nil); r.StatusCode != 200 {
			t.Fatalf("revoke spots permit expected 204, got %d", r.StatusCode)
		}

		// Offer + accept so the waitlisted app reaches approved/granted; for a spots type
		// AcceptOffer goes straight to granted. (auto_offer is false here, so offer manually.)
		if r := admin.post("/api/v1/admin/applications/"+wl.Id+"/offer", nil); r.StatusCode != 204 {
			t.Fatalf("offer waitlisted spots app expected 204, got %d", r.StatusCode)
		}
		if r := user.post("/api/v1/applications/"+wl.Id+"/accept-offer", nil); r.StatusCode != 204 {
			t.Fatalf("accept-offer expected 204, got %d", r.StatusCode)
		}
		if got := dbStatus(wl.Id); got != "granted" {
			t.Fatalf("waitlisted spots app after accept should be 'granted', got %q", got)
		}
		// The granted permit has a non-null spot — the freed one was auto-assigned.
		var assignedSpot string
		if err := e.superPool.QueryRow(ctx,
			`SELECT permit_spot_id::text FROM permits WHERE application_id=$1`, wl.Id).Scan(&assignedSpot); err != nil {
			t.Fatalf("query auto-assigned spot: %v", err)
		}
		if assignedSpot == "" {
			t.Fatalf("granted waitlisted spots app has no permit_spot_id")
		}
		if assignedSpot != freedSpotID {
			t.Fatalf("auto-assigned spot %q != freed spot %q", assignedSpot, freedSpotID)
		}
	})
}
