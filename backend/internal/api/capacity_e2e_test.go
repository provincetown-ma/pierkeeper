package api_test

import (
	"context"
	"testing"
)

// TestCapacityWaitlistE2E exercises the capacity-driven submit decision (Task A2): a permit
// type's waitlist_mode + capacity_mode/capacity together decide whether a NEW application
// sells normally, joins the waitlist, or is rejected sold-out (409). "Sold" counts active
// permits only (granting an application mints an active permit).
func TestCapacityWaitlistE2E(t *testing.T) {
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

	// mkNoneType builds a none-mode type with one required text field and the given
	// waitlist/capacity policy.
	mkNoneType := func(name, gl, waitlistMode, capacityMode string, capacity int) permitType {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", name, "priceCents", 0, "glCodeId", glCodeID(t, admin, gl), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"waitlistMode", waitlistMode, "capacityMode", capacityMode, "capacity", capacity,
			"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
		)), &pt)
		if pt.ID == "" || len(pt.Fields) != 1 {
			t.Fatalf("create type %s: %+v", name, pt)
		}
		return pt
	}

	// A registered tenant user submits applications throughout.
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "boater@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	// dbStatus reads an application's REAL persisted status (the apply HTTP response always
	// reports "submitted" regardless of waitlist routing, so we read the row directly).
	dbStatus := func(id string) string {
		var status string
		if err := e.superPool.QueryRow(ctx, `SELECT status FROM permit_applications WHERE id=$1`, id).Scan(&status); err != nil {
			t.Fatalf("query status of %s: %v", id, err)
		}
		return status
	}

	// applyNone submits to a none-mode type, returning the HTTP status + the application id +
	// its REAL persisted status (or empty when the HTTP call wasn't 200).
	applyNone := func(pt permitType) (int, string, string) {
		r := user.post("/api/v1/applications", obj(
			"permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"),
		))
		if r.StatusCode != 200 {
			return r.StatusCode, "", ""
		}
		var res struct{ Id string }
		decode(t, r, &res)
		return r.StatusCode, res.Id, dbStatus(res.Id)
	}
	// grant moves a none-mode application submitted→approved→granted (mints an active permit).
	grant := func(id, permitNumber string) {
		if r := admin.post("/api/v1/admin/applications/"+id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
			t.Fatalf("approve %s: %d", id, r.StatusCode)
		}
		if r := admin.post("/api/v1/admin/applications/"+id+"/grant", obj("permitNumber", permitNumber)); r.StatusCode != 204 {
			t.Fatalf("grant %s: %d", id, r.StatusCode)
		}
	}

	// --- none + fixed capacity 1: grant 1 → the 2nd submit is sold-out (409). ---
	t.Run("none_fixed_sold_out", func(t *testing.T) {
		pt := mkNoneType("Resident sticker", "8000-RES", "none", "fixed", 1)
		code, id1, status1 := applyNone(pt)
		if code != 200 || status1 != "submitted" {
			t.Fatalf("first submit: code=%d status=%q", code, status1)
		}
		grant(id1, "RES-1") // now 1 active permit == capacity → full
		if code, _, _ := applyNone(pt); code != 409 {
			t.Fatalf("second submit on a full none/fixed type expected 409 sold-out, got %d", code)
		}
	})

	// --- when_full + fixed capacity 1: first sells; after grant, next waitlists. ---
	t.Run("when_full_fixed_waitlists", func(t *testing.T) {
		pt := mkNoneType("Beach pass", "8001-BCH", "when_full", "fixed", 1)
		code, id1, status1 := applyNone(pt)
		if code != 200 || status1 != "submitted" {
			t.Fatalf("first submit (not full) should be 'submitted', got code=%d status=%q", code, status1)
		}
		grant(id1, "BCH-1") // now full
		code, _, status2 := applyNone(pt)
		if code != 200 || status2 != "waitlisted" {
			t.Fatalf("second submit (now full) should be 'waitlisted', got code=%d status=%q", code, status2)
		}
	})

	// --- always (unlimited): every submit waitlists regardless of count. ---
	t.Run("always_unlimited_waitlists", func(t *testing.T) {
		pt := mkNoneType("Dinghy tag", "8002-DGY", "always", "unlimited", 0)
		for i := 0; i < 2; i++ {
			code, _, status := applyNone(pt)
			if code != 200 || status != "waitlisted" {
				t.Fatalf("submit %d on always type should be 'waitlisted', got code=%d status=%q", i, code, status)
			}
		}
	})

	// --- unlimited + none: never full; submits stay normal regardless of count. ---
	t.Run("unlimited_none_never_full", func(t *testing.T) {
		pt := mkNoneType("Day pass", "8003-DAY", "none", "unlimited", 0)
		for i := 0; i < 3; i++ {
			code, _, status := applyNone(pt)
			if code != 200 || status != "submitted" {
				t.Fatalf("submit %d on unlimited/none should be 'submitted', got code=%d status=%q", i, code, status)
			}
		}
	})

	// --- inventory (spots type, 2 spots): grant both, then next waitlists (when_full). ---
	t.Run("inventory_spots_waitlists_when_full", func(t *testing.T) {
		var spotsType permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", "Rack spots", "priceCents", 0, "glCodeId", glCodeID(t, admin, "8004-RACK"), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "spots",
			"waitlistMode", "when_full", "capacityMode", "inventory", "capacity", 0,
			"spots", []any{
				obj("label", "Slot 1", "geom", point(-70.181, 42.051)),
				obj("label", "Slot 2", "geom", point(-70.182, 42.051)),
			},
		)), &spotsType)
		if spotsType.ID == "" || len(spotsType.Spots) != 2 {
			t.Fatalf("spots type create: %+v", spotsType)
		}

		// Apply for + grant each of the two spots (both become taken/active).
		applySpot := func(spotID string) string {
			var res struct{ Id string }
			decode(t, user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID, "permitSpotId", spotID)), &res)
			if res.Id == "" || dbStatus(res.Id) != "submitted" {
				t.Fatalf("spot apply: %+v", res)
			}
			return res.Id
		}
		for i, sp := range spotsType.Spots {
			id := applySpot(sp.ID)
			grant(id, "RACK-"+string(rune('A'+i)))
		}

		// Both spots taken → inventory full → a NEW spots application waitlists. The full
		// waitlisted spots-path allows a nil permitSpotId (no spot to choose; assigned at grant).
		var res struct{ Id string }
		decode(t, user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID)), &res)
		if got := dbStatus(res.Id); got != "waitlisted" {
			t.Fatalf("spots submit when inventory full should be 'waitlisted', got %q (id=%q)", got, res.Id)
		}
		// And it has no spot pinned yet (assigned at grant later).
		var spotNull bool
		if err := e.superPool.QueryRow(ctx, `SELECT permit_spot_id IS NULL FROM permit_applications WHERE id=$1`, res.Id).Scan(&spotNull); err != nil {
			t.Fatalf("query waitlisted spot: %v", err)
		}
		if !spotNull {
			t.Fatalf("waitlisted spots app should have NULL permit_spot_id")
		}
	})

	// --- inventory (spots type, 1 spot) + none: full → sold-out (409). ---
	t.Run("inventory_spots_sold_out_when_none", func(t *testing.T) {
		var spotsType permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", "Single rack", "priceCents", 0, "glCodeId", glCodeID(t, admin, "8005-ONE"), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "spots",
			"waitlistMode", "none", "capacityMode", "inventory", "capacity", 0,
			"spots", []any{obj("label", "Only", "geom", point(-70.183, 42.051))},
		)), &spotsType)
		if spotsType.ID == "" || len(spotsType.Spots) != 1 {
			t.Fatalf("single-spot type create: %+v", spotsType)
		}
		var res struct{ Id string }
		decode(t, user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID, "permitSpotId", spotsType.Spots[0].ID)), &res)
		if got := dbStatus(res.Id); got != "submitted" {
			t.Fatalf("first single-spot submit should be 'submitted', got %q", got)
		}
		grant(res.Id, "ONE-1") // the only spot is now taken → inventory full
		if r := user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID)); r.StatusCode != 409 {
			t.Fatalf("submit on a full inventory/none type expected 409 sold-out, got %d", r.StatusCode)
		}
	})
}
