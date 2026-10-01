package api_test

import (
	"testing"
)

// TestAvailabilityE2E exercises the read-only availability surface (Task B2):
//   - GET /apply/permit-types adds per-type state/soldOut/available + waitlist/capacity mode.
//   - GET /admin/permit-types adds computed sold / capacityTotal / waitlistCount.
//
// "Sold" counts active permits only; granting an application mints an active permit.
func TestAvailabilityE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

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
	}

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

	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "avail-boater@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	// applyNone submits to a none-mode type and returns the new application id.
	applyNone := func(pt permitType) string {
		var res struct{ Id string }
		decode(t, user.post("/api/v1/applications", obj(
			"permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"),
		)), &res)
		if res.Id == "" {
			t.Fatalf("apply to %s returned no id", pt.ID)
		}
		return res.Id
	}
	grant := func(id, permitNumber string) {
		if r := admin.post("/api/v1/admin/applications/"+id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
			t.Fatalf("approve %s: %d", id, r.StatusCode)
		}
		if r := admin.post("/api/v1/admin/applications/"+id+"/grant", obj("permitNumber", permitNumber)); r.StatusCode != 204 {
			t.Fatalf("grant %s: %d", id, r.StatusCode)
		}
	}

	// Build the four none-mode policy fixtures.
	noneFull := mkNoneType("Avail none full", "9000-NNF", "none", "fixed", 1)
	whenFull := mkNoneType("Avail when_full full", "9001-WFF", "when_full", "fixed", 1)
	always := mkNoneType("Avail always", "9002-ALW", "always", "unlimited", 0)
	fixedOpen := mkNoneType("Avail fixed open", "9003-FXO", "none", "fixed", 3)
	unlimited := mkNoneType("Avail unlimited", "9004-UNL", "none", "unlimited", 0)

	// Fill the two "full" types (capacity 1 each) by granting one permit.
	grant(applyNone(noneFull), "NNF-1")
	grant(applyNone(whenFull), "WFF-1")
	// fixedOpen: grant 1 of 3 so it's open with available=2.
	grant(applyNone(fixedOpen), "FXO-1")

	// An inventory type: 2 units, none granted (open), when_full policy.
	root, units := seedInventory(t, e.superPool, e.tenantID, "Avail inventory", 2)
	var spotsType permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Avail inventory", "priceCents", 0, "glCodeId", glCodeID(t, admin, "9005-INV"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "inventory",
		"waitlistMode", "when_full", "capacityMode", "inventory", "capacity", 0,
		"inventoryNodeIds", []string{root.String()},
	)), &spotsType)
	if spotsType.ID == "" {
		t.Fatalf("inventory type create: %+v", spotsType)
	}
	// Grant one of the two units → sold=1, total=2, open, available=1.
	{
		var res struct{ Id string }
		decode(t, user.post("/api/v1/applications", obj("permitTypeId", spotsType.ID, "inventoryUnitId", units[0].String())), &res)
		grant(res.Id, "INV-1")
	}

	t.Run("apply_read_state", func(t *testing.T) {
		type applyType struct {
			ID           string `json:"id"`
			WaitlistMode string `json:"waitlistMode"`
			CapacityMode string `json:"capacityMode"`
			Available    *int   `json:"available"`
			SoldOut      bool   `json:"soldOut"`
			State        string `json:"state"`
			Inventory    *struct {
				Nodes []invNode `json:"nodes"`
			} `json:"inventory"`
		}
		anon := e.client(t, ptown)
		var types []applyType
		decode(t, anon.get("/api/v1/apply/permit-types"), &types)
		byID := map[string]applyType{}
		for _, ty := range types {
			byID[ty.ID] = ty
		}

		// Full none type → closed, soldOut, available=0.
		if g := byID[noneFull.ID]; g.State != "closed" || !g.SoldOut || g.Available == nil || *g.Available != 0 {
			t.Fatalf("full none type: %+v (want state=closed soldOut=true available=0)", g)
		}
		// Full when_full type → waitlist, soldOut.
		if g := byID[whenFull.ID]; g.State != "waitlist" || !g.SoldOut {
			t.Fatalf("full when_full type: %+v (want state=waitlist soldOut=true)", g)
		}
		// always type → waitlist even though not full; unlimited → available=null, not sold out.
		if g := byID[always.ID]; g.State != "waitlist" || g.SoldOut || g.Available != nil {
			t.Fatalf("always type: %+v (want state=waitlist soldOut=false available=null)", g)
		}
		// Non-full fixed (3 cap, 1 granted) → open, available=2.
		if g := byID[fixedOpen.ID]; g.State != "open" || g.SoldOut || g.Available == nil || *g.Available != 2 {
			t.Fatalf("fixed open type: %+v (want state=open soldOut=false available=2)", g)
		}
		// unlimited/none → available=null, not sold out, open.
		if g := byID[unlimited.ID]; g.State != "open" || g.SoldOut || g.Available != nil {
			t.Fatalf("unlimited type: %+v (want state=open soldOut=false available=null)", g)
		}
		// inventory (2 units, 1 taken), when_full → open, available=1.
		if g := byID[spotsType.ID]; g.State != "open" || g.SoldOut || g.Available == nil || *g.Available != 1 {
			t.Fatalf("inventory type: %+v (want state=open soldOut=false available=1)", g)
		}
		if g := byID[spotsType.ID]; g.Inventory == nil {
			t.Fatal("inventory type: no tree")
		} else {
			assertUnitStatuses(t, g.Inventory.Nodes, root.String(), map[string]string{
				units[0].String(): "taken", units[1].String(): "open",
			})
		}
	})

	t.Run("admin_read_counts", func(t *testing.T) {
		type adminType struct {
			ID            string `json:"id"`
			CapacityMode  string `json:"capacityMode"`
			Sold          int    `json:"sold"`
			CapacityTotal *int   `json:"capacityTotal"`
			WaitlistCount int    `json:"waitlistCount"`
		}
		var types []adminType
		decode(t, admin.get("/api/v1/admin/permit-types"), &types)
		byID := map[string]adminType{}
		for _, ty := range types {
			byID[ty.ID] = ty
		}

		// Full fixed cap 1, 1 granted → sold=1, capacityTotal=1.
		if g := byID[noneFull.ID]; g.Sold != 1 || g.CapacityTotal == nil || *g.CapacityTotal != 1 {
			t.Fatalf("full none admin: %+v (want sold=1 capacityTotal=1)", g)
		}
		// fixed cap 3, 1 granted → sold=1, capacityTotal=3.
		if g := byID[fixedOpen.ID]; g.Sold != 1 || g.CapacityTotal == nil || *g.CapacityTotal != 3 {
			t.Fatalf("fixed open admin: %+v (want sold=1 capacityTotal=3)", g)
		}
		// unlimited → capacityTotal=null; sold is informational active-permit count (0 here).
		if g := byID[unlimited.ID]; g.CapacityTotal != nil || g.Sold != 0 {
			t.Fatalf("unlimited admin: %+v (want capacityTotal=null sold=0)", g)
		}
		// inventory: 2 units, 1 taken → sold=1, capacityTotal=2.
		if g := byID[spotsType.ID]; g.Sold != 1 || g.CapacityTotal == nil || *g.CapacityTotal != 2 {
			t.Fatalf("inventory admin: %+v (want sold=1 capacityTotal=2)", g)
		}

		// waitlistCount: submit one application to the always type → it waitlists.
		applyNone(always)
		decode(t, admin.get("/api/v1/admin/permit-types"), &types)
		for _, ty := range types {
			if ty.ID == always.ID {
				if ty.WaitlistCount != 1 {
					t.Fatalf("always waitlistCount: %+v (want 1)", ty)
				}
			}
		}
	})
}
