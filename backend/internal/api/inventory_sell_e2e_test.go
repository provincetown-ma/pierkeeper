package api_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// TestInventorySellRulesE2E covers the SQL rules for what a permit type sells:
//   - a unit counts once, even when two linked nodes cover it (the root AND a sub-group);
//   - a retired unit, and every unit under a retired group, is not sold;
//   - apply and grant refuse a unit the type does not sell (400, field inventoryUnitId),
//     including a unit retired after the application was sent;
//   - the auto-assign at a waitlisted grant (NextAvailableUnit) skips retired units.
func TestInventorySellRulesE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	// The tree (positions decide the auto-assign order; the retired units come first):
	//   Town Beach (root)
	//     Spot A  (pos 2)
	//     Spot B  (pos 1, retired)
	//     Rack 2  (group, pos 4, retired)
	//       Slot 9 (pos 0)
	//     Rack 1  (group, pos 5, linked too)
	//       Slot 1 (pos 3)
	//       Slot 2 (pos 4)
	root := uuid.New()
	node := func(id, parent uuid.UUID, path []uuid.UUID, kind, name string, pos int) {
		t.Helper()
		var p any
		if parent != uuid.Nil {
			p = parent
		}
		if _, err := e.superPool.Exec(ctx,
			`INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, position)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
			id, e.tenantID, p, root, path, kind, name, pos); err != nil {
			t.Fatalf("insert node %s: %v", name, err)
		}
	}
	spotA, spotB, rack1, slot1, slot2, rack2, slot9 := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	node(root, uuid.Nil, []uuid.UUID{root}, "group", "Town Beach", 0)
	node(spotA, root, []uuid.UUID{root, spotA}, "unit", "Spot A", 2)
	node(spotB, root, []uuid.UUID{root, spotB}, "unit", "Spot B", 1)
	node(rack1, root, []uuid.UUID{root, rack1}, "group", "Rack 1", 5)
	node(slot1, rack1, []uuid.UUID{root, rack1, slot1}, "unit", "Slot 1", 3)
	node(slot2, rack1, []uuid.UUID{root, rack1, slot2}, "unit", "Slot 2", 4)
	node(rack2, root, []uuid.UUID{root, rack2}, "group", "Rack 2", 4)
	node(slot9, rack2, []uuid.UUID{root, rack2, slot9}, "unit", "Slot 9", 0)
	// Retire one unit and one sub-group with direct SQL.
	if _, err := e.superPool.Exec(ctx, `UPDATE inventory_nodes SET active=false WHERE id = ANY($1)`, []uuid.UUID{spotB, rack2}); err != nil {
		t.Fatalf("retire: %v", err)
	}
	// Another type's tree.
	_, otherUnits := seedInventory(t, e.superPool, e.tenantID, "Other dock", 1)

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	gl := glCodeID(t, admin, "4500-BEACH")
	mkType := func(name, slug, waitlistMode string, nodes ...uuid.UUID) string {
		t.Helper()
		ids := make([]string, len(nodes))
		for i, n := range nodes {
			ids[i] = n.String()
		}
		var pt struct{ Id string }
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", name, "slug", slug, "priceCents", 0, "glCodeId", gl, "active", true,
			"billingPeriod", "seasonal", "spatialMode", "inventory",
			"capacityMode", "inventory", "waitlistMode", waitlistMode,
			"inventoryNodeIds", ids,
		)), &pt)
		if pt.Id == "" {
			t.Fatalf("create type %s failed", name)
		}
		return pt.Id
	}
	// Linked to the root AND to Rack 1: Slot 1 and Slot 2 are covered twice.
	beach := mkType("Beach rack", "beach-rack", "none", root, rack1)
	mkType("Other dock", "other-dock", "none", otherUnits[0])

	// --- counts: Spot A, Slot 1, Slot 2 (each once); Spot B and Slot 9 are left out ---
	var adminTypes []struct {
		Id            string `json:"id"`
		Sold          int    `json:"sold"`
		CapacityTotal *int   `json:"capacityTotal"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types"), &adminTypes)
	for _, ty := range adminTypes {
		if ty.Id == beach && (ty.CapacityTotal == nil || *ty.CapacityTotal != 3 || ty.Sold != 0) {
			t.Fatalf("admin counts: %+v (want capacityTotal=3 sold=0)", ty)
		}
	}
	var applyType struct {
		Available *int `json:"available"`
		SoldOut   bool `json:"soldOut"`
	}
	decode(t, e.client(t, ptown).get("/api/v1/apply/permit-types/by-slug/beach-rack"), &applyType)
	if applyType.Available == nil || *applyType.Available != 3 || applyType.SoldOut {
		t.Fatalf("apply counts: %+v (want available=3)", applyType)
	}

	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "beach@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)
	refused := func(unit uuid.UUID, why string) {
		t.Helper()
		var er struct{ Message, Field string }
		decodeStatus(t, user.post("/api/v1/applications", obj("permitTypeId", beach, "inventoryUnitId", unit.String())), 400, &er)
		if er.Field != "inventoryUnitId" {
			t.Fatalf("%s: field = %q, want inventoryUnitId", why, er.Field)
		}
	}
	// --- apply on a retired unit, a unit under a retired group, another type's unit → 400 ---
	refused(spotB, "retired unit")
	refused(slot9, "unit under a retired group")
	refused(otherUnits[0], "another type's unit")

	// --- a unit retired after submit: the grant refuses it (400) ---
	var app struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", beach, "inventoryUnitId", spotA.String())), &app)
	if app.Status != "submitted" {
		t.Fatalf("apply for Spot A: %+v", app)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE inventory_nodes SET active=false WHERE id=$1`, spotA); err != nil {
		t.Fatalf("retire Spot A: %v", err)
	}
	{
		var er struct{ Message, Field string }
		decodeStatus(t, admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "B-1")), 400, &er)
		if er.Field != "inventoryUnitId" {
			t.Fatalf("grant of a retired unit: %+v", er)
		}
	}

	// --- a waitlisted grant auto-assigns the first ACTIVE unit (Slot 1), not Slot 9 / Spot B / Spot A ---
	wlType := mkType("Beach waitlist", "beach-waitlist", "always", root)
	var wl struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", wlType)), &wl)
	if wl.Id == "" {
		t.Fatal("waitlist apply failed")
	}
	if r := admin.post("/api/v1/admin/applications/"+wl.Id+"/offer", nil); r.StatusCode != 204 {
		t.Fatalf("offer: %d", r.StatusCode)
	}
	if r := user.post("/api/v1/applications/"+wl.Id+"/accept-offer", nil); r.StatusCode != 204 {
		t.Fatalf("accept-offer: %d", r.StatusCode)
	}
	var assigned uuid.UUID
	if err := e.superPool.QueryRow(ctx, `SELECT inventory_unit_id FROM permits WHERE application_id=$1`, wl.Id).Scan(&assigned); err != nil {
		t.Fatalf("read assigned unit: %v", err)
	}
	if assigned != slot1 {
		t.Fatalf("auto-assigned unit = %s, want Slot 1 (%s)", assigned, slot1)
	}

	// --- the auto-assign follows tree order: every slot of Rack 1 comes before Rack 2 ---
	// Rack 2's slot has the lower position of its own (0 < 9). Ordering by the unit's own
	// position alone would pick it; tree order picks Rack 1's slot.
	marina := uuid.New()
	mRack1, mRack2, mSlotX, mSlotY := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	mnode := func(id, parent uuid.UUID, path []uuid.UUID, kind, name string, pos int) {
		t.Helper()
		var p any
		if parent != uuid.Nil {
			p = parent
		}
		if _, err := e.superPool.Exec(ctx,
			`INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, position)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
			id, e.tenantID, p, marina, path, kind, name, pos); err != nil {
			t.Fatalf("insert node %s: %v", name, err)
		}
	}
	mnode(marina, uuid.Nil, []uuid.UUID{marina}, "group", "Marina", 0)
	mnode(mRack1, marina, []uuid.UUID{marina, mRack1}, "group", "Rack 1", 1)
	mnode(mSlotX, mRack1, []uuid.UUID{marina, mRack1, mSlotX}, "unit", "Slot X", 9)
	mnode(mRack2, marina, []uuid.UUID{marina, mRack2}, "group", "Rack 2", 2)
	mnode(mSlotY, mRack2, []uuid.UUID{marina, mRack2, mSlotY}, "unit", "Slot Y", 0)
	treeType := mkType("Marina waitlist", "marina-waitlist", "always", marina)
	var tw struct{ Id string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", treeType)), &tw)
	if tw.Id == "" {
		t.Fatal("marina waitlist apply failed")
	}
	if r := admin.post("/api/v1/admin/applications/"+tw.Id+"/offer", nil); r.StatusCode != 204 {
		t.Fatalf("marina offer: %d", r.StatusCode)
	}
	if r := user.post("/api/v1/applications/"+tw.Id+"/accept-offer", nil); r.StatusCode != 204 {
		t.Fatalf("marina accept-offer: %d", r.StatusCode)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT inventory_unit_id FROM permits WHERE application_id=$1`, tw.Id).Scan(&assigned); err != nil {
		t.Fatalf("read marina unit: %v", err)
	}
	if assigned != mSlotX {
		t.Fatalf("auto-assigned unit = %s, want Rack 1's Slot X (%s), not Rack 2's Slot Y (%s)", assigned, mSlotX, mSlotY)
	}
}
