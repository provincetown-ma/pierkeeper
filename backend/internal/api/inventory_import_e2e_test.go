package api_test

import (
	"context"
	"fmt"
	"testing"
	"time"
)

type importRowErr struct {
	Index   int    `json:"index"`
	Code    string `json:"code"`
	Field   string `json:"field"`
	Message string `json:"message"`
}

type importErr struct {
	Message   string         `json:"message"`
	Field     string         `json:"field"`
	RowErrors []importRowErr `json:"rowErrors"`
}

type importRes struct {
	RootId        string `json:"rootId"`
	Created       int    `json:"created"`
	Updated       int    `json:"updated"`
	GroupsCreated int    `json:"groupsCreated"`
}

// TestInventoryImportE2E imports a made-up kayak sheet (2 locations, 4 levels, 20 units),
// re-imports it with a changed level and a moved unit, and checks the refusals: a code of
// another inventory, a code twice in the request, a trait type clash, too many units, a
// resident, and the audit row. All data is invented.
func TestInventoryImportE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	levels := []string{"Top", "Middle Upper", "Middle Lower", "Bottom"}
	levelDef := func(opts ...string) map[string]any {
		return obj("key", "level", "label", "Level", "fieldType", "select", "options", opts)
	}
	unit := func(i int, group, level string) map[string]any {
		return obj("code", fmt.Sprintf("%03d", i), "group", group, "traits", obj("level", level),
			"point", []float64{-70.18 + float64(i)*0.0001, 42.05})
	}
	sheet := func() []any {
		out := []any{}
		for i := 1; i <= 20; i++ {
			g := "Washington Ave"
			if i > 10 {
				g = "Ryder St."
			}
			out = append(out, unit(i, g, levels[i%4]))
		}
		return out
	}

	// 1. The first import makes the tree.
	var res importRes
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj(
		"rootName", "Kayak racks", "traitDefs", []any{levelDef(levels...)}, "units", sheet())), 200, &res)
	if res.Created != 20 || res.Updated != 0 || res.GroupsCreated != 2 || res.RootId == "" {
		t.Fatalf("first import: %+v", res)
	}
	var tree invTree
	decodeStatus(t, admin.get("/api/v1/admin/inventory/"+res.RootId), 200, &tree)
	if tree.Root.Name != "Kayak racks" || tree.Root.TotalCount != 20 {
		t.Fatalf("tree root: %+v", tree.Root)
	}
	groupID := map[string]string{}
	byCode := map[string]invNode{}
	for _, n := range tree.Nodes {
		if n.Kind == "group" && n.ParentId != nil {
			groupID[n.Name] = n.Id
		}
		if n.Kind == "unit" {
			byCode[n.Code] = n
		}
	}
	if len(groupID) != 2 || len(byCode) != 20 {
		t.Fatalf("groups %v, units %d", groupID, len(byCode))
	}
	u1 := byCode["001"]
	if u1.Name != "001" || u1.Traits["level"] != "Middle Upper" || *u1.ParentId != groupID["Washington Ave"] {
		t.Fatalf("unit 001: %+v", u1)
	}
	if u := byCode["011"]; *u.ParentId != groupID["Ryder St."] {
		t.Fatalf("unit 011 parent: %+v", u)
	}
	var lng, lat float64
	if err := e.superPool.QueryRow(ctx, `SELECT ST_X(geom), ST_Y(geom) FROM inventory_nodes WHERE tenant_id=$1 AND code='005'`,
		e.tenantID).Scan(&lng, &lat); err != nil || lat != 42.05 || lng < -70.1796 || lng > -70.1794 {
		t.Fatalf("unit 005 point: %v %v %v", lng, lat, err)
	}

	// 2. Re-import: 001 changes level, 002 moves to Ryder St., 003 gets a new choice, 021 is new.
	again := sheet()
	again[0] = unit(1, "Washington Ave", "Bottom")
	again[1] = unit(2, "Ryder St.", levels[2])
	again[2] = unit(3, "Washington Ave", "Floor")
	again = append(again, unit(21, "Ryder St.", "Top"))
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj(
		"rootId", res.RootId, "traitDefs", []any{levelDef("Top", "Floor")}, "units", again)), 200, &res)
	if res.Created != 1 || res.Updated != 20 || res.GroupsCreated != 0 {
		t.Fatalf("re-import: %+v", res)
	}
	decodeStatus(t, admin.get("/api/v1/admin/inventory/"+res.RootId), 200, &tree)
	byCode = map[string]invNode{}
	for _, n := range tree.Nodes {
		if n.Kind == "unit" {
			byCode[n.Code] = n
		}
	}
	if len(byCode) != 21 || tree.Root.TotalCount != 21 {
		t.Fatalf("after re-import: %d units, total %d", len(byCode), tree.Root.TotalCount)
	}
	if byCode["001"].Traits["level"] != "Bottom" || *byCode["002"].ParentId != groupID["Ryder St."] ||
		byCode["003"].Traits["level"] != "Floor" || *byCode["021"].ParentId != groupID["Ryder St."] {
		t.Fatalf("re-import values: 001=%v 002=%v 003=%v", byCode["001"].Traits, *byCode["002"].ParentId, byCode["003"].Traits)
	}
	var opts []string
	if err := e.superPool.QueryRow(ctx, `SELECT ARRAY(SELECT jsonb_array_elements_text(options)) FROM inventory_trait_defs WHERE root_id=$1 AND key='level'`,
		res.RootId).Scan(&opts); err != nil || len(opts) != 5 || opts[4] != "Floor" {
		t.Fatalf("level options: %v %v", opts, err)
	}
	kayakRoot := res.RootId

	// 3. A code of another inventory refuses the whole import; nothing is written.
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj(
		"rootName", "Dinghy dock", "traitDefs", []any{}, "units", []any{obj("code", "D1")})), 200, &res)
	countNodes := func() int {
		var n int
		if err := e.superPool.QueryRow(ctx, `SELECT COUNT(*) FROM inventory_nodes WHERE tenant_id=$1`, e.tenantID).Scan(&n); err != nil {
			t.Fatalf("count: %v", err)
		}
		return n
	}
	before := countNodes()
	var ie importErr
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj(
		"rootId", kayakRoot, "traitDefs", []any{}, "units", []any{
			obj("code", "099", "group", "New group"), obj("code", "D1"),
		})), 400, &ie)
	if len(ie.RowErrors) != 1 || ie.RowErrors[0].Index != 1 || ie.RowErrors[0].Field != "code" || ie.RowErrors[0].Code != "D1" || ie.Message == "" {
		t.Fatalf("other root: %+v", ie)
	}
	if after := countNodes(); after != before {
		t.Fatalf("a refused import wrote nodes: %d → %d", before, after)
	}

	// 4. A code twice in the request.
	ie = importErr{}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj(
		"rootId", kayakRoot, "traitDefs", []any{}, "units", []any{obj("code", "050"), obj("code", " 050 ")})), 400, &ie)
	if len(ie.RowErrors) != 1 || ie.RowErrors[0].Index != 1 || ie.RowErrors[0].Field != "code" {
		t.Fatalf("duplicate codes: %+v", ie)
	}

	// 5. A value that is not a choice, and a trait type clash.
	ie = importErr{}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj(
		"rootId", kayakRoot, "traitDefs", []any{}, "units", []any{obj("code", "060", "traits", obj("level", "Roof"))})), 400, &ie)
	if len(ie.RowErrors) != 1 || ie.RowErrors[0].Field != "traits" {
		t.Fatalf("bad choice: %+v", ie)
	}
	ie = importErr{}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj(
		"rootId", kayakRoot, "traitDefs", []any{obj("key", "level", "label", "Level", "fieldType", "text")},
		"units", []any{obj("code", "060")})), 400, &ie)
	if ie.Field != "traitDefs" {
		t.Fatalf("type clash: %+v", ie)
	}

	// 6. Too many units, both roots, no root.
	many := make([]any, 5001)
	for i := range many {
		many[i] = obj("code", fmt.Sprintf("M%d", i))
	}
	ie = importErr{}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj("rootName", "Big", "traitDefs", []any{}, "units", many)), 400, &ie)
	if ie.Field != "units" {
		t.Fatalf("over 5000: %+v", ie)
	}
	ie = importErr{}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj("rootId", kayakRoot, "rootName", "X", "traitDefs", []any{},
		"units", []any{obj("code", "1")})), 400, &ie)
	if ie.Field != "rootId" {
		t.Fatalf("both roots: %+v", ie)
	}

	// 7. A large file: 2000 units in 40 groups, in one request.
	big := make([]any, 2000)
	for i := range big {
		big[i] = obj("code", fmt.Sprintf("L%04d", i), "group", fmt.Sprintf("Row %d", i/50),
			"traits", obj("level", levels[i%4]), "point", []float64{-70.2 + float64(i)*0.00001, 42.04})
	}
	start := time.Now()
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj(
		"rootName", "Large lot", "traitDefs", []any{levelDef(levels...)}, "units", big)), 200, &res)
	t.Logf("2000-unit import took %v", time.Since(start))
	if res.Created != 2000 || res.GroupsCreated != 40 {
		t.Fatalf("large import: %+v", res)
	}
	decodeStatus(t, admin.post("/api/v1/admin/inventory/import", obj(
		"rootId", res.RootId, "traitDefs", []any{}, "units", big)), 200, &res)
	if res.Created != 0 || res.Updated != 2000 || res.GroupsCreated != 0 {
		t.Fatalf("large re-import: %+v", res)
	}

	// 8. A resident gets 403.
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "importer@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	if r := user.post("/api/v1/admin/inventory/import", obj("rootName", "X", "traitDefs", []any{}, "units", []any{obj("code", "1")})); r.StatusCode != 403 {
		t.Fatalf("resident import: %d, want 403", r.StatusCode)
	}

	// 9. Audit: one row per successful import, with the counts.
	var n, created int
	if err := e.superPool.QueryRow(ctx, `SELECT COUNT(*), COALESCE(MAX((detail->>'created')::int), 0) FROM admin_audit_log
		WHERE tenant_id=$1 AND action='inventory.import' AND actor_email=$2`, e.tenantID, e.adminEmail).Scan(&n, &created); err != nil || n != 5 || created != 2000 {
		t.Fatalf("audit: %d rows, max created %d, %v", n, created, err)
	}
}
