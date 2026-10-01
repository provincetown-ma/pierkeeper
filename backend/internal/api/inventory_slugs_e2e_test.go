package api_test

import (
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"
)

type slugRoot struct {
	Id, Name, Slug string
}

type publicInv struct {
	Root        slugRoot  `json:"root"`
	Nodes       []invNode `json:"nodes"`
	TraitDefs   []any     `json:"traitDefs"`
	PermitTypes []struct {
		Id, Name, Slug string
		NodeIds        []string `json:"nodeIds"`
	} `json:"permitTypes"`
}

// TestInventorySlugsE2E covers the inventory tree slugs: derive on create (with the -2
// suffix), an explicit slug, 409/400 refusals, rename keeps the slug, PATCH of the slug, the
// duplicate and the import's new root, the admin by-slug read, and the public by-slug page
// (no holder, retired nodes pruned, the selling permit types with their node ids, 404s).
func TestInventorySlugsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	type errBody struct{ Message, Field string }

	// 1. Create: derive, the -2 suffix, an explicit slug, and the refusals.
	var r1, r2, r3 slugRoot
	decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "Kayak racks")), 200, &r1)
	decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "Kayak  Racks!")), 200, &r2)
	decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "Dock", "slug", " Dock-Space ")), 200, &r3)
	if r1.Slug != "kayak-racks" || r2.Slug != "kayak-racks-2" || r3.Slug != "dock-space" {
		t.Fatalf("create slugs: %q %q %q", r1.Slug, r2.Slug, r3.Slug)
	}
	{
		var er errBody
		decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "Other", "slug", "kayak-racks")), 409, &er)
		if er.Field != "slug" || er.Message != "kayak-racks is already used by Kayak racks." {
			t.Fatalf("taken slug: %+v", er)
		}
		decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "Other", "slug", "bad slug!")), 400, &er)
		if er.Field != "slug" {
			t.Fatalf("malformed slug: %+v", er)
		}
		decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "Other", "slug", strings.Repeat("a", 81))), 400, &er)
		if er.Field != "slug" {
			t.Fatalf("long slug: %+v", er)
		}
	}
	var roots []slugRoot
	decodeStatus(t, admin.get("/api/v1/admin/inventory"), 200, &roots)
	if len(roots) != 3 || roots[0].Slug != "kayak-racks" {
		t.Fatalf("roots list: %+v", roots)
	}

	// 2. A group and units under the first root; the group has no slug and cannot get one.
	var rack invNode
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", r1.Id, "kind", "group", "name", "Rack 1")), 200, &rack)
	var units []invNode
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/bulk", obj("parentId", rack.Id, "prefix", "Slot", "start", 1, "count", 3)), 200, &units)
	{
		var er errBody
		decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+rack.Id, obj("slug", "rack-1")), 400, &er)
		if er.Field != "slug" {
			t.Fatalf("a group slug: %+v", er)
		}
	}

	// 3. Rename keeps the slug; PATCH changes it; a taken or malformed slug is refused.
	var n invNodeSlug
	decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+r1.Id, obj("name", "North racks")), 200, &n)
	if n.Name != "North racks" || n.Slug != "kayak-racks" {
		t.Fatalf("rename: %+v", n)
	}
	decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+r1.Id, obj("slug", "North-Racks")), 200, &n)
	if n.Slug != "north-racks" {
		t.Fatalf("PATCH slug: %+v", n)
	}
	decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+r1.Id, obj("slug", "north-racks")), 200, &n) // its own slug again
	{
		var er errBody
		decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+r2.Id, obj("slug", "north-racks")), 409, &er)
		if er.Field != "slug" || er.Message != "north-racks is already used by North racks." {
			t.Fatalf("PATCH taken slug: %+v", er)
		}
		decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+r2.Id, obj("slug", "")), 400, &er)
		if er.Field != "slug" {
			t.Fatalf("PATCH empty slug: %+v", er)
		}
	}

	// 4. The admin by-slug read.
	var tree invTree
	decodeStatus(t, admin.get("/api/v1/admin/inventory/by-slug/north-racks"), 200, &tree)
	if tree.Root.Id != r1.Id || len(tree.Nodes) != 5 {
		t.Fatalf("by-slug tree: root %s, %d nodes", tree.Root.Id, len(tree.Nodes))
	}
	if r := admin.get("/api/v1/admin/inventory/by-slug/kayak-racks"); r.StatusCode != 404 {
		t.Fatalf("old slug: %d, want 404", r.StatusCode)
	}

	// 5. Duplicate: a copy of a root derives its slug; a slug for a non-root copy is refused.
	var cp invNodeSlug
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+r1.Id+"/duplicate", obj("name", "Dock space")), 200, &cp)
	if cp.Slug != "dock-space-2" {
		t.Fatalf("duplicate slug: %+v", cp)
	}
	var cp2 invNodeSlug
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+r1.Id+"/duplicate", obj("name", "X", "slug", "south-racks")), 200, &cp2)
	if cp2.Slug != "south-racks" {
		t.Fatalf("duplicate with slug: %+v", cp2)
	}
	{
		var er errBody
		decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+rack.Id+"/duplicate", obj("name", "Rack 2", "slug", "rack-2")), 400, &er)
		if er.Field != "slug" {
			t.Fatalf("duplicate group with slug: %+v", er)
		}
		decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+r1.Id+"/duplicate", obj("name", "Y", "slug", "south-racks")), 409, &er)
		if er.Field != "slug" {
			t.Fatalf("duplicate taken slug: %+v", er)
		}
	}
	var rackCopy invNodeSlug
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes/"+rack.Id+"/duplicate", obj("name", "Rack 2")), 200, &rackCopy)
	if rackCopy.Slug != "" {
		t.Fatalf("a group copy got a slug: %+v", rackCopy)
	}

	// 6. Import: the new root gets a slug (derived or given); a taken one is a 409.
	var imp struct{ RootId string }
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj("rootName", "Ryder St.", "traitDefs", []any{},
		"units", []any{obj("code", "R-1")})), 200, &imp)
	decodeStatus(t, admin.get("/api/v1/admin/inventory/by-slug/ryder-st"), 200, &tree)
	if tree.Root.Id != imp.RootId {
		t.Fatalf("import root by slug: %s, want %s", tree.Root.Id, imp.RootId)
	}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj("rootName", "Bradford", "rootSlug", "bradford-lot", "traitDefs", []any{},
		"units", []any{obj("code", "B-1")})), 200, &imp)
	decodeStatus(t, admin.get("/api/v1/admin/inventory/by-slug/bradford-lot"), 200, &tree)
	{
		var er errBody
		decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj("rootName", "Again", "rootSlug", "ryder-st", "traitDefs", []any{},
			"units", []any{obj("code", "A-1")})), 409, &er)
		if er.Field != "rootSlug" || !strings.HasPrefix(er.Message, "ryder-st is already used by Ryder St.") {
			t.Fatalf("import taken slug: %+v", er)
		}

		// A rootSlug with an existing rootId is refused (400, field rootSlug); nothing is written.
		var before, after []slugRoot
		decodeStatus(t, admin.get("/api/v1/admin/inventory"), 200, &before)
		var treeBefore, treeAfter invTree
		decodeStatus(t, admin.get("/api/v1/admin/inventory/"+imp.RootId), 200, &treeBefore)
		decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj("rootId", imp.RootId, "rootSlug", "new-slug", "traitDefs", []any{},
			"units", []any{obj("code", "B-2")})), 400, &er)
		if er.Field != "rootSlug" {
			t.Fatalf("rootSlug with rootId: %+v", er)
		}
		decodeStatus(t, admin.get("/api/v1/admin/inventory"), 200, &after)
		decodeStatus(t, admin.get("/api/v1/admin/inventory/"+imp.RootId), 200, &treeAfter)
		if len(after) != len(before) || len(treeAfter.Nodes) != len(treeBefore.Nodes) || treeAfter.Root.Name != treeBefore.Root.Name {
			t.Fatalf("a refused import wrote: roots %d→%d, nodes %d→%d", len(before), len(after), len(treeBefore.Nodes), len(treeAfter.Nodes))
		}
		if r := admin.get("/api/v1/admin/inventory/by-slug/new-slug"); r.StatusCode != 404 {
			t.Fatalf("the refused slug exists: %d", r.StatusCode)
		}
		for _, n := range treeAfter.Nodes {
			if n.Code == "B-2" {
				t.Fatal("a refused import created unit B-2")
			}
		}
	}

	// 7. The public page. No type sells from the tree yet → 404.
	if r := e.client(t, ptown).get("/api/v1/inventory/by-slug/north-racks"); r.StatusCode != 404 {
		t.Fatalf("public read with no type: %d, want 404", r.StatusCode)
	}
	gl := glCodeID(t, admin, "4500-RACKS")
	mkType := func(name, slug, node string, active bool) string {
		t.Helper()
		var pt struct{ Id string }
		decodeStatus(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", name, "slug", slug, "priceCents", 0, "glCodeId", gl, "active", active,
			"billingPeriod", "seasonal", "spatialMode", "inventory",
			"capacityMode", "inventory", "waitlistMode", "none", "inventoryNodeIds", []string{node},
		)), 200, &pt)
		return pt.Id
	}
	typeRes := mkType("Rack — resident", "rack-resident", r1.Id, true)
	typeVis := mkType("Rack — visitor", "rack-visitor", rack.Id, true)
	mkType("Rack — closed", "rack-closed", r2.Id, false) // an inactive type sells nothing

	// Sell Slot 1 and retire Slot 3.
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "rack@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)
	var app struct{ Id string }
	decodeStatus(t, user.post("/api/v1/applications", obj("permitTypeId", typeVis, "inventoryUnitId", units[0].Id)), 200, &app)
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "R-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}
	decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+units[2].Id, obj("active", false)), 200, &n)

	r := e.client(t, ptown).get("/api/v1/inventory/by-slug/North-Racks")
	raw, _ := io.ReadAll(r.Body)
	r.Body.Close()
	if r.StatusCode != 200 {
		t.Fatalf("public read: %d %s", r.StatusCode, raw)
	}
	if strings.Contains(string(raw), "holder") || strings.Contains(string(raw), "rack@x.test") {
		t.Fatalf("the public read carries a holder: %s", raw)
	}
	var pub publicInv
	if err := json.Unmarshal(raw, &pub); err != nil {
		t.Fatalf("decode public: %v", err)
	}
	if pub.Root.Id != r1.Id || pub.Root.Name != "North racks" || pub.Root.Slug != "north-racks" {
		t.Fatalf("public root: %+v", pub.Root)
	}
	if findNode(pub.Nodes, units[2].Id) != nil {
		t.Fatal("a retired unit is on the public page")
	}
	if findNode(pub.Nodes, rackCopy.Id) == nil || len(pub.Nodes) != 1+2+2+3 {
		t.Fatalf("public nodes: %d", len(pub.Nodes))
	}
	if root := findNode(pub.Nodes, r1.Id); root == nil || root.TotalCount != 5 || root.OpenCount != 4 {
		t.Fatalf("public root counts: %+v", root)
	}
	if s1 := findNode(pub.Nodes, units[0].Id); s1 == nil || s1.Status == nil || *s1.Status != "taken" {
		t.Fatalf("sold unit: %+v", s1)
	}
	if len(pub.PermitTypes) != 2 {
		t.Fatalf("public permit types: %+v", pub.PermitTypes)
	}
	for _, pt := range pub.PermitTypes {
		switch pt.Id {
		case typeRes:
			if pt.Slug != "rack-resident" || len(pt.NodeIds) != 1 || pt.NodeIds[0] != r1.Id {
				t.Fatalf("resident type: %+v", pt)
			}
		case typeVis:
			if pt.Slug != "rack-visitor" || len(pt.NodeIds) != 1 || pt.NodeIds[0] != rack.Id {
				t.Fatalf("visitor type: %+v", pt)
			}
		default:
			t.Fatalf("unexpected type: %+v", pt)
		}
	}

	// 404s: unknown slug, only an inactive type sells, a retired root, the apex.
	for _, p := range []string{"nope", r2.Slug} {
		if r := e.client(t, ptown).get("/api/v1/inventory/by-slug/" + p); r.StatusCode != 404 {
			t.Fatalf("public %s: %d, want 404", p, r.StatusCode)
		}
	}
	if rr := e.client(t, "harbor.app").get("/api/v1/inventory/by-slug/north-racks"); rr.StatusCode != 404 {
		t.Fatalf("apex public read: %d, want 404", rr.StatusCode)
	}
	decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+r1.Id, obj("active", false)), 200, &n)
	if rr := e.client(t, ptown).get("/api/v1/inventory/by-slug/north-racks"); rr.StatusCode != 404 {
		t.Fatalf("retired root: %d, want 404", rr.StatusCode)
	}
	if rr := admin.get("/api/v1/admin/inventory/by-slug/north-racks"); rr.StatusCode != 200 {
		t.Fatalf("admin by-slug of a retired root: %d, want 200", rr.StatusCode)
	}

	// Access: a resident gets 403 on the admin by-slug read.
	if rr := user.get("/api/v1/admin/inventory/by-slug/ryder-st"); rr.StatusCode != 403 {
		t.Fatalf("resident admin by-slug: %d, want 403", rr.StatusCode)
	}

	// Audit: the root create and the slug change carry the slug.
	var count int
	if err := e.superPool.QueryRow(ctx, `SELECT COUNT(*) FROM admin_audit_log WHERE action='inventory.root.create' AND detail->>'slug'='dock-space'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("root.create audit with slug: %d (%v)", count, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT COUNT(*) FROM admin_audit_log WHERE action='inventory.node.update' AND detail->>'slug'='north-racks'`).Scan(&count); err != nil || count < 1 {
		t.Fatalf("node.update audit with slug: %d (%v)", count, err)
	}
}

type invNodeSlug struct {
	Id, Name, Slug string
}
