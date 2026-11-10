package api_test

import (
	"fmt"
	"testing"
)

// TestInventoryPlaceCapacityE2E: a place says how many permits it holds (issue #276). A beach
// storage area holds any number, a dinghy dock holds 2, and a rack slot holds 1 as before. The
// permit type sets no quantity of its own: it reads the quantity from its places.
func TestInventoryPlaceCapacityE2E(t *testing.T) {
	e := setupMapAPI(t)
	admin := e.client(t, "ptown")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type node struct {
		Id         string  `json:"id"`
		Status     *string `json:"status"`
		Capacity   int     `json:"capacity"`
		Unlimited  bool    `json:"unlimited"`
		HeldCount  int     `json:"heldCount"`
		OpenCount  int     `json:"openCount"`
		TotalCount int     `json:"totalCount"`
		Holder     *struct {
			PermitNumber string `json:"permitNumber"`
		} `json:"holder"`
	}
	var root struct {
		Id string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/inventory", obj("name", "Beach storage")), &root)

	// One place with no limit, one place that holds 2, and a place with no quantity given (1).
	var beach, dock, slot node
	decode(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", root.Id, "kind", "unit", "name", "West beach", "unlimited", true)), &beach)
	decode(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", root.Id, "kind", "unit", "name", "Dinghy dock", "capacity", 2)), &dock)
	decode(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", root.Id, "kind", "unit", "name", "Slot 1")), &slot)
	if !beach.Unlimited || beach.Capacity != 0 || dock.Unlimited || dock.Capacity != 2 || slot.Capacity != 1 || slot.Unlimited {
		t.Fatalf("created capacities: beach %+v dock %+v slot %+v", beach, dock, slot)
	}

	// The refusals say what is wrong.
	refuse := func(path string, body map[string]any, patch bool, status int, field string) {
		t.Helper()
		r := admin.post(path, body)
		if patch {
			r = admin.patch(path, body)
		}
		var er struct{ Message, Field string }
		decodeStatus(t, r, status, &er)
		if er.Field != field || er.Message == "" {
			t.Fatalf("%s %v: %+v, want field %s", path, body, er, field)
		}
	}
	refuse("/api/v1/admin/inventory/nodes", obj("parentId", root.Id, "kind", "group", "name", "Racks", "unlimited", true), false, 400, "capacity")
	refuse("/api/v1/admin/inventory/nodes", obj("parentId", root.Id, "kind", "unit", "name", "Zero", "capacity", 0), false, 400, "capacity")
	refuse("/api/v1/admin/inventory/nodes/"+slot.Id, obj("unlimited", false), true, 400, "capacity")
	refuse("/api/v1/admin/inventory/nodes/"+root.Id, obj("capacity", 3), true, 400, "capacity")

	// A bulk row gives each of its places the row's quantity.
	var bulk []node
	decode(t, admin.post("/api/v1/admin/inventory/nodes/bulk", obj("parentId", root.Id,
		"rows", []any{obj("prefix", "Shared", "start", 1, "count", 2, "capacity", 5)})), &bulk)
	if len(bulk) != 2 || bulk[0].Capacity != 5 || bulk[1].Capacity != 5 {
		t.Fatalf("bulk capacities: %+v", bulk)
	}
	for _, b := range bulk { // not sold in the rest of the test
		if r := admin.patch("/api/v1/admin/inventory/nodes/"+b.Id, obj("active", false)); r.StatusCode != 200 {
			t.Fatalf("retire bulk place: %d", r.StatusCode)
		}
	}

	// The permit type asks for a fixed quantity; the server keeps the quantity of the places.
	var pt struct {
		ID            string `json:"id"`
		CapacityMode  string `json:"capacityMode"`
		Capacity      int    `json:"capacity"`
		CapacityTotal *int   `json:"capacityTotal"`
		Sold          int    `json:"sold"`
	}
	typeBody := func(nodes ...string) map[string]any {
		return obj("name", "Beach storage", "priceCents", 0, "glCodeId", glCodeID(t, admin, "7500-BEACH"), "active", true,
			"billingPeriod", "annual", "spatialMode", "inventory", "capacityMode", "fixed", "capacity", 3, "inventoryNodeIds", nodes)
	}
	decode(t, admin.post("/api/v1/admin/permit-types", typeBody(root.Id)), &pt)
	if pt.CapacityMode != "inventory" || pt.Capacity != 0 {
		t.Fatalf("the type kept its own quantity: %+v", pt)
	}

	n := 0
	issue := func(unit string) int {
		t.Helper()
		n++
		r := admin.post("/api/v1/admin/permits/issue", obj("email", fmt.Sprintf("holder%d@x.test", n), "name", fmt.Sprintf("Holder %d", n),
			"permitTypeId", pt.ID, "inventoryUnitId", unit, "permitNumber", fmt.Sprintf("B-%d", n), "payment", "waive"))
		defer r.Body.Close()
		return r.StatusCode
	}
	// The beach takes any number of permits.
	for i := 0; i < 3; i++ {
		if c := issue(beach.Id); c != 200 {
			t.Fatalf("permit %d on the beach: %d", i+1, c)
		}
	}
	// The dock takes 2, then refuses and names the place.
	if a, b := issue(dock.Id), issue(dock.Id); a != 200 || b != 200 {
		t.Fatalf("two permits on the dock: %d %d", a, b)
	}
	{
		n++
		r := admin.post("/api/v1/admin/permits/issue", obj("email", "late@x.test", "name", "Late", "permitTypeId", pt.ID,
			"inventoryUnitId", dock.Id, "permitNumber", "B-late", "payment", "waive"))
		var er struct{ Message, Field string }
		decodeStatus(t, r, 409, &er)
		if er.Field != "inventoryUnitId" {
			t.Fatalf("third permit on the dock: %+v", er)
		}
	}
	if c := issue(slot.Id); c != 200 {
		t.Fatalf("permit on the slot: %d", c)
	}

	// The tree: the beach is open with 3 held and no holder line; the dock and the slot are taken.
	var tree struct {
		Root  node   `json:"root"`
		Nodes []node `json:"nodes"`
	}
	decode(t, admin.get("/api/v1/admin/inventory/"+root.Id), &tree)
	by := map[string]node{}
	for _, x := range tree.Nodes {
		by[x.Id] = x
	}
	st := func(x node) string {
		if x.Status == nil {
			return ""
		}
		return *x.Status
	}
	if b := by[beach.Id]; st(b) != "open" || b.HeldCount != 3 || !b.Unlimited || b.Holder != nil {
		t.Fatalf("beach in the tree: %+v", b)
	}
	if d := by[dock.Id]; st(d) != "taken" || d.HeldCount != 2 || d.Holder != nil {
		t.Fatalf("dock in the tree: %+v", d)
	}
	if s := by[slot.Id]; st(s) != "taken" || s.Holder == nil || s.Holder.PermitNumber != "B-7" {
		t.Fatalf("slot in the tree: %+v", s)
	}
	// The root: the limited places hold 3 (2 + 1), none open; a place with no limit is under it.
	if r := tree.Root; r.TotalCount != 3 || r.OpenCount != 0 || r.HeldCount != 6 || !r.Unlimited {
		t.Fatalf("root roll-up: %+v", r)
	}

	// The type is never full while a place with no limit is under it.
	readType := func() {
		t.Helper()
		var list []struct {
			ID            string `json:"id"`
			CapacityTotal *int   `json:"capacityTotal"`
			Sold          int    `json:"sold"`
		}
		decode(t, admin.get("/api/v1/admin/permit-types"), &list)
		for _, x := range list {
			if x.ID == pt.ID {
				pt.CapacityTotal, pt.Sold = x.CapacityTotal, x.Sold
				return
			}
		}
		t.Fatalf("type not in the list")
	}
	readType()
	if pt.CapacityTotal != nil || pt.Sold != 6 {
		t.Fatalf("type with a no-limit place: total %v sold %d", pt.CapacityTotal, pt.Sold)
	}

	// A new limit below the permits the place holds is refused; at or above them it saves.
	refuse("/api/v1/admin/inventory/nodes/"+beach.Id, obj("capacity", 2), true, 409, "capacity")
	var patched node
	decode(t, admin.patch("/api/v1/admin/inventory/nodes/"+beach.Id, obj("capacity", 4)), &patched)
	if patched.Unlimited || patched.Capacity != 4 || patched.HeldCount != 3 {
		t.Fatalf("beach with a limit of 4: %+v", patched)
	}
	// Now every place has a limit: 4 + 2 + 1 = 7 in total, 6 sold.
	readType()
	if pt.CapacityTotal == nil || *pt.CapacityTotal != 7 || pt.Sold != 6 {
		t.Fatalf("type over limited places: total %v sold %d", pt.CapacityTotal, pt.Sold)
	}
	if c := issue(beach.Id); c != 200 {
		t.Fatalf("fourth permit on the beach: %d", c)
	}
	// Every place is full: the type refuses, and names the place that was chosen.
	{
		r := admin.post("/api/v1/admin/permits/issue", obj("email", "full@x.test", "name", "Full", "permitTypeId", pt.ID,
			"inventoryUnitId", beach.Id, "permitNumber", "B-full", "payment", "waive"))
		var er struct{ Message, Field string }
		decodeStatus(t, r, 409, &er)
		if er.Field != "inventoryUnitId" {
			t.Fatalf("permit on a full beach: %+v", er)
		}
	}
	// Back to no limit: the type sells again.
	decode(t, admin.patch("/api/v1/admin/inventory/nodes/"+beach.Id, obj("unlimited", true)), &patched)
	if !patched.Unlimited || patched.Capacity != 0 {
		t.Fatalf("beach back to no limit: %+v", patched)
	}
	if c := issue(beach.Id); c != 200 {
		t.Fatalf("permit on the beach with no limit again: %d", c)
	}
}
