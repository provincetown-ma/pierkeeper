package api_test

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// TestInventorySoftDeleteE2E covers soft-deleting inventory nodes and subtrees, hiding removed
// nodes from active trees and capacity counts, rejecting mutations/links on archived nodes,
// reusing removed codes and slugs, archive listing, parent/subtree restore safety, conflict
// rename handling on restore, historical permit reads, Logbook entries, and access control.
func TestInventorySoftDeleteE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", "invsoftdel@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}
	completeProfile(t, boater)

	// 1. Build Town Beach (Rack 1 -> Slot 1 [097], Slot 2 [098]) and North Dock.
	var beach, north struct {
		Id   string `json:"id"`
		Slug string `json:"slug"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "Town Beach", "slug", "town-beach")), 200, &beach)
	decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "North Dock", "slug", "north-dock")), 200, &north)

	var rack1, slot1, slot2 invNode
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", beach.Id, "kind", "group", "name", "Rack 1")), 200, &rack1)
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", rack1.Id, "kind", "unit", "name", "Slot 1", "code", "097")), 200, &slot1)
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", rack1.Id, "kind", "unit", "name", "Slot 2", "code", "098")), 200, &slot2)

	// 2. Soft-delete Rack 1 -> sets removed_at on Rack 1, Slot 1, and Slot 2.
	if r := admin.del("/api/v1/admin/inventory/nodes/" + rack1.Id); r.StatusCode != 204 {
		t.Fatalf("soft-delete Rack 1: want 204, got %d", r.StatusCode)
	}
	var removedCount int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM inventory_nodes WHERE id = ANY($1::uuid[]) AND removed_at IS NOT NULL`,
		[]string{rack1.Id, slot1.Id, slot2.Id},
	).Scan(&removedCount); err != nil || removedCount != 3 {
		t.Fatalf("want 3 soft-deleted rows, got %d (%v)", removedCount, err)
	}

	// Active tree hides Rack 1 and its slots, and counts drop to 0.
	var tree invTree
	decodeStatus(t, admin.get("/api/v1/admin/inventory/"+beach.Id), 200, &tree)
	if len(tree.Nodes) != 1 || tree.Root.TotalCount != 0 || tree.Root.OpenCount != 0 {
		t.Fatalf("active tree after delete: nodes=%d counts=%d/%d", len(tree.Nodes), tree.Root.OpenCount, tree.Root.TotalCount)
	}

	// Mutations and links against archived nodes are rejected cleanly.
	if r := admin.patch("/api/v1/admin/inventory/nodes/"+slot1.Id, obj("name", "Renamed")); r.StatusCode != 404 {
		t.Fatalf("patch archived node: want 404, got %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/inventory/nodes/"+rack1.Id+"/duplicate", obj("name", "Copy")); r.StatusCode != 404 {
		t.Fatalf("duplicate archived node: want 404, got %d", r.StatusCode)
	}
	if _, field := refusalOf(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", rack1.Id, "kind", "unit", "name", "New")), 400); field != "parentId" {
		t.Fatalf("create under archived parent: want field parentId, got %q", field)
	}
	gl := glCodeID(t, admin, "4600-INV")
	if r := admin.post("/api/v1/admin/inventory/nodes/"+rack1.Id+"/permit-types", obj("permitTypeId", uuid.NewString())); r.StatusCode != 404 {
		t.Fatalf("link archived node: want 404, got %d", r.StatusCode)
	}
	if _, field := refusalOf(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak", "slug", "kayak-sd", "priceCents", 0, "glCodeId", gl, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "inventory", "capacityMode", "inventory",
		"waitlistMode", "none", "inventoryNodeIds", []string{rack1.Id},
	)), 400); field != "inventoryNodeIds" {
		t.Fatalf("permit type linking archived node: want field inventoryNodeIds, got %q", field)
	}

	// 3. Reuse removed code "097" on North Dock.
	var northUnit invNode
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", north.Id, "kind", "unit", "name", "Slip A", "code", "097")), 200, &northUnit)

	// 4. Archive listing + parent/subtree restore safety.
	var archived []struct {
		Id             string `json:"id"`
		Name           string `json:"name"`
		Code           string `json:"code"`
		Slug           string `json:"slug"`
		ParentLabel    string `json:"parentLabel"`
		ParentArchived bool   `json:"parentArchived"`
	}
	decodeStatus(t, admin.get("/api/v1/admin/inventory/archived"), 200, &archived)
	if len(archived) != 3 {
		t.Fatalf("archived count: want 3, got %d (%+v)", len(archived), archived)
	}
	// Restoring Slot 1 while Rack 1 is archived refuses with 400 field parentId.
	if msg, field := refusalOf(t, admin.post("/api/v1/admin/inventory/nodes/"+slot1.Id+"/restore", nil), 400); field != "parentId" || !strings.Contains(msg, "Rack 1") {
		t.Fatalf("restore child with archived parent: field=%q msg=%q", field, msg)
	}
	// Restoring Rack 1 while Slot 1's code "097" is active on North Dock refuses cleanly.
	if msg, _ := refusalOf(t, admin.post("/api/v1/admin/inventory/nodes/"+rack1.Id+"/restore", nil), 400); !strings.Contains(msg, "097") {
		t.Fatalf("restore subtree with conflicting child code: msg=%q", msg)
	}

	// Free code "097" on North Dock by changing it to "099", then restore Rack 1 (restores Rack 1 + Slot 1 + Slot 2).
	decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+northUnit.Id, obj("code", "099")), 200, &northUnit)
	var restoredRack invNode
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+rack1.Id+"/restore", nil), 200, &restoredRack)
	if restoredRack.TotalCount != 2 || restoredRack.OpenCount != 2 {
		t.Fatalf("restored Rack 1 counts: %+v", restoredRack)
	}

	// 5. Soft-delete Slot 1, reuse "097", then restore Slot 1 with a new code via conflict handling.
	if r := admin.del("/api/v1/admin/inventory/nodes/" + slot1.Id); r.StatusCode != 204 {
		t.Fatalf("soft-delete Slot 1: %d", r.StatusCode)
	}
	decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+northUnit.Id, obj("code", "097")), 200, &northUnit)

	if msg, field := refusalOf(t, admin.post("/api/v1/admin/inventory/nodes/"+slot1.Id+"/restore", nil), 400); field != "code" || !strings.Contains(msg, "097") {
		t.Fatalf("restore unit code conflict: field=%q msg=%q", field, msg)
	}
	var restoredSlot invNode
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+slot1.Id+"/restore", obj("code", "197")), 200, &restoredSlot)
	if restoredSlot.Code != "197" {
		t.Fatalf("restored unit code: want 197, got %q", restoredSlot.Code)
	}

	// 6. Previously-deleted child stays archived when parent is deleted later and restored.
	if r := admin.del("/api/v1/admin/inventory/nodes/" + slot1.Id); r.StatusCode != 204 {
		t.Fatalf("soft-delete Slot 1 again: %d", r.StatusCode)
	}
	if r := admin.del("/api/v1/admin/inventory/nodes/" + rack1.Id); r.StatusCode != 204 {
		t.Fatalf("soft-delete Rack 1 again: %d", r.StatusCode)
	}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+rack1.Id+"/restore", nil), 200, &restoredRack)
	if restoredRack.TotalCount != 1 {
		t.Fatalf("only Slot 2 should restore with Rack 1 (Slot 1 was deleted earlier): %+v", restoredRack)
	}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+slot1.Id+"/restore", nil), 200, &restoredSlot)

	// 7. Root soft delete, slug reuse, slug conflict rename on restore, and 404s while archived.
	var cove struct {
		Id   string `json:"id"`
		Slug string `json:"slug"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "South Cove", "slug", "south-cove")), 200, &cove)
	if r := admin.del("/api/v1/admin/inventory/nodes/" + cove.Id); r.StatusCode != 204 {
		t.Fatalf("soft-delete root South Cove: %d", r.StatusCode)
	}
	if r := admin.get("/api/v1/admin/inventory/by-slug/south-cove"); r.StatusCode != 404 {
		t.Fatalf("admin by-slug for archived root: want 404, got %d", r.StatusCode)
	}
	if r := e.client(t, ptown).get("/api/v1/inventory/by-slug/south-cove"); r.StatusCode != 404 {
		t.Fatalf("public by-slug for archived root: want 404, got %d", r.StatusCode)
	}

	var coveNew struct {
		Id   string `json:"id"`
		Slug string `json:"slug"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "South Cove New", "slug", "south-cove")), 200, &coveNew)
	if msg, field := refusalOf(t, admin.post("/api/v1/admin/inventory/nodes/"+cove.Id+"/restore", nil), 400); field != "slug" || !strings.Contains(msg, "south-cove") {
		t.Fatalf("restore root slug conflict: field=%q msg=%q", field, msg)
	}
	var restoredCove struct {
		Id   string `json:"id"`
		Slug string `json:"slug"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+cove.Id+"/restore", obj("slug", "south-cove-old")), 200, &restoredCove)
	if restoredCove.Slug != "south-cove-old" {
		t.Fatalf("restored root slug: want south-cove-old, got %q", restoredCove.Slug)
	}

	// 8. Historical permit keeps reading unit_label cleanly even if its unit row is marked removed_at.
	var pt struct{ Id string }
	decodeStatus(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "North Slip", "slug", "north-slip", "priceCents", 0, "glCodeId", gl, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "inventory", "capacityMode", "inventory",
		"waitlistMode", "none", "inventoryNodeIds", []string{north.Id},
	)), 200, &pt)
	var app struct{ Id string }
	decodeStatus(t, boater.post("/api/v1/applications", obj("permitTypeId", pt.Id, "inventoryUnitId", northUnit.Id)), 200, &app)
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "NS-1")); r.StatusCode != 204 {
		t.Fatalf("grant permit: %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE inventory_nodes SET removed_at = now() WHERE id = $1`, northUnit.Id); err != nil {
		t.Fatalf("mark northUnit archived in DB for historical permit check: %v", err)
	}
	var mine []struct {
		PermitNumber string  `json:"permitNumber"`
		SpotLabel    *string `json:"spotLabel"`
	}
	decodeStatus(t, boater.get("/api/v1/permits/mine"), 200, &mine)
	if len(mine) != 1 || mine[0].SpotLabel == nil || *mine[0].SpotLabel != "North Dock › 097" {
		t.Fatalf("historical permit spotLabel: %+v", mine)
	}
	var applyRes struct {
		Available *int   `json:"available"`
		SoldOut   bool   `json:"soldOut"`
		State     string `json:"state"`
		Inventory *struct {
			Nodes []invNode `json:"nodes"`
		} `json:"inventory"`
	}
	decodeStatus(t, boater.get("/api/v1/apply/permit-types/by-slug/north-slip"), 200, &applyRes)
	if applyRes.Available == nil || *applyRes.Available != 0 || !applyRes.SoldOut || applyRes.State != "closed" {
		t.Fatalf("apply availability must ignore archived unit: %+v", applyRes)
	}
	if applyRes.Inventory == nil || findNode(applyRes.Inventory.Nodes, northUnit.Id) != nil {
		t.Fatalf("apply inventory tree must hide archived unit: %+v", applyRes.Inventory)
	}
	var adminTypes []struct {
		Id            string `json:"id"`
		CapacityTotal *int   `json:"capacityTotal"`
	}
	decodeStatus(t, admin.get("/api/v1/admin/permit-types"), 200, &adminTypes)
	for _, at := range adminTypes {
		if at.Id == pt.Id && (at.CapacityTotal == nil || *at.CapacityTotal != 0) {
			t.Fatalf("admin permit type capacityTotal must ignore archived unit: %+v", at.CapacityTotal)
		}
	}

	// 9. Logbook entries + access control (resident 403, apex 404).
	var act struct {
		Items []struct {
			Kind    string `json:"kind"`
			Summary string `json:"summary"`
		} `json:"items"`
	}
	decode(t, admin.get("/api/v1/admin/activity?limit=200"), &act)
	var sawDelete, sawRestore bool
	for _, it := range act.Items {
		if it.Kind == "setup.inventory" && strings.Contains(it.Summary, "deleted") {
			sawDelete = true
		}
		if it.Kind == "setup.inventory" && strings.Contains(it.Summary, "restored") {
			sawRestore = true
		}
	}
	if !sawDelete || !sawRestore {
		t.Fatalf("expected setup.inventory delete & restore in Logbook: sawDelete=%v sawRestore=%v", sawDelete, sawRestore)
	}

	if r := boater.get("/api/v1/admin/inventory/archived"); r.StatusCode != 403 {
		t.Fatalf("resident GET archived: want 403, got %d", r.StatusCode)
	}
	if r := boater.post("/api/v1/admin/inventory/nodes/"+cove.Id+"/restore", nil); r.StatusCode != 403 {
		t.Fatalf("resident POST restore: want 403, got %d", r.StatusCode)
	}
	apex := e.client(t, "")
	apex.ensureCSRF()
	if r := apex.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("apex login: %d", r.StatusCode)
	}
	if r := apex.get("/api/v1/admin/inventory/archived"); r.StatusCode != 403 {
		t.Fatalf("apex GET archived: want 403, got %d", r.StatusCode)
	}
	if r := apex.post("/api/v1/admin/inventory/nodes/"+cove.Id+"/restore", nil); r.StatusCode != 403 {
		t.Fatalf("apex POST restore: want 403, got %d", r.StatusCode)
	}
	for _, action := range []string{"inventory.node.delete", "inventory.node.restore"} {
		var n int
		if err := e.superPool.QueryRow(ctx, `SELECT COUNT(*) FROM admin_audit_log WHERE tenant_id=$1 AND action=$2 AND actor_email=$3`,
			e.tenantID, action, e.adminEmail).Scan(&n); err != nil || n == 0 {
			t.Fatalf("audit %s: %d %v", action, n, err)
		}
	}
}
