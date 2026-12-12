package api_test

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// TestSoftDeleteConfigE2E covers soft delete, code/name/slug reuse, archive listing,
// restore (including 400 conflict rename and unusable-GL-code safety), and Logbook entries
// for GL codes, products, permit types, and vessel types.
func TestSoftDeleteConfigE2E(t *testing.T) {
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
	if r := boater.post("/api/v1/auth/register", obj("email", "softdel@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}

	anon := e.client(t, ptown)

	hasActivity := func(kind, substr string) bool {
		t.Helper()
		var p struct {
			Items []struct {
				Kind    string `json:"kind"`
				Summary string `json:"summary"`
			} `json:"items"`
		}
		decode(t, admin.get("/api/v1/admin/activity?limit=200"), &p)
		for _, it := range p.Items {
			if it.Kind == kind && strings.Contains(it.Summary, substr) {
				return true
			}
		}
		return false
	}

	// =========================================================================
	// 1. GL codes
	// =========================================================================
	gl1 := glCodeID(t, admin, "8100-SD")
	if r := deleteReq(admin, "/api/v1/admin/gl-codes/"+gl1); r.StatusCode != 204 {
		t.Fatalf("soft-delete GL code: want 204, got %d", r.StatusCode)
	}
	var glRemovedAtSet bool
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM gl_codes WHERE id = $1`, gl1).Scan(&glRemovedAtSet); err != nil || !glRemovedAtSet {
		t.Fatalf("gl_codes.removed_at must be set: %v %v", glRemovedAtSet, err)
	}
	// Hidden from active list, present in archived list.
	var glActive, glArchived []struct {
		ID        string  `json:"id"`
		Code      string  `json:"code"`
		RemovedAt *string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/gl-codes"), &glActive)
	for _, g := range glActive {
		if g.ID == gl1 {
			t.Fatal("soft-deleted GL code must not appear in active list")
		}
	}
	decode(t, admin.get("/api/v1/admin/gl-codes?archived=true"), &glArchived)
	if len(glArchived) != 1 || glArchived[0].ID != gl1 || glArchived[0].RemovedAt == nil {
		t.Fatalf("archived GL codes: got %+v", glArchived)
	}

	// Reuse the deleted GL code cleanly.
	gl2 := glCodeID(t, admin, "8100-SD")
	if gl2 == gl1 {
		t.Fatal("creating a code matching a soft-deleted code must insert a new row")
	}

	// Restoring gl1 without renaming conflicts with active gl2 → 400 field "code".
	msg, field := refusalOf(t, admin.post("/api/v1/admin/gl-codes/"+gl1+"/restore", nil), 400)
	if field != "code" || !strings.Contains(msg, "8100-SD") {
		t.Fatalf("GL restore conflict: field=%q msg=%q", field, msg)
	}
	// Invalid codes on restore → 400 field "code".
	if _, f := refusalOf(t, admin.post("/api/v1/admin/gl-codes/"+gl1+"/restore", obj("code", "  ")), 400); f != "code" {
		t.Fatalf("empty GL restore code: want field code, got %q", f)
	}
	if _, f := refusalOf(t, admin.post("/api/v1/admin/gl-codes/"+gl1+"/restore", obj("code", "UNASSIGNED")), 400); f != "code" {
		t.Fatalf("reserved GL restore code: want field code, got %q", f)
	}

	// Restoring with a new code succeeds.
	var restoredGL struct {
		ID   string `json:"id"`
		Code string `json:"code"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/gl-codes/"+gl1+"/restore", obj("code", "8101-SD")), 200, &restoredGL)
	if restoredGL.ID != gl1 || restoredGL.Code != "8101-SD" {
		t.Fatalf("restored GL code: %+v", restoredGL)
	}
	if !hasActivity("setup.gl_code", "deleted the GL code 8100-SD") || !hasActivity("setup.gl_code", "restored the GL code 8101-SD") {
		t.Fatal("missing Logbook entry for GL code delete or restore")
	}

	// No-conflict delete + restore for GL code.
	glNoConflict := glCodeID(t, admin, "8102-NC")
	if r := deleteReq(admin, "/api/v1/admin/gl-codes/"+glNoConflict); r.StatusCode != 204 {
		t.Fatalf("delete no-conflict GL: %d", r.StatusCode)
	}
	decodeStatus(t, admin.post("/api/v1/admin/gl-codes/"+glNoConflict+"/restore", nil), 200, &restoredGL)
	if restoredGL.Code != "8102-NC" {
		t.Fatalf("no-conflict restore GL: %+v", restoredGL)
	}

	// =========================================================================
	// 2. Products
	// =========================================================================
	var prod1 struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/products", obj(
		"name", "Dock Line", "unit", "each", "priceCents", 1200, "glCodeId", gl2, "active", true, "onlineSale", "anyone",
	)), 200, &prod1)

	if r := deleteReq(admin, "/api/v1/admin/products/"+prod1.ID); r.StatusCode != 204 {
		t.Fatalf("soft-delete product: want 204, got %d", r.StatusCode)
	}
	var prodRemovedAtSet bool
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM products WHERE id = $1`, prod1.ID).Scan(&prodRemovedAtSet); err != nil || !prodRemovedAtSet {
		t.Fatalf("products.removed_at must be set: %v %v", prodRemovedAtSet, err)
	}
	// Hidden from active admin list and public shop list.
	var shopProds []struct {
		ID string `json:"id"`
	}
	decode(t, anon.get("/api/v1/shop/products"), &shopProds)
	for _, sp := range shopProds {
		if sp.ID == prod1.ID {
			t.Fatal("soft-deleted product must not appear in /shop/products")
		}
	}
	var archivedProds []struct {
		ID        string  `json:"id"`
		RemovedAt *string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/products?archived=true"), &archivedProds)
	if len(archivedProds) != 1 || archivedProds[0].ID != prod1.ID || archivedProds[0].RemovedAt == nil {
		t.Fatalf("archived products: got %+v", archivedProds)
	}

	// Reuse the same name (case-insensitive) for a new active product.
	var prod2 struct {
		ID string `json:"id"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/products", obj(
		"name", "dock line", "unit", "each", "priceCents", 1500, "glCodeId", gl2, "active", true,
	)), 200, &prod2)

	// Restore prod1 without renaming → 400 field "name".
	msg, field = refusalOf(t, admin.post("/api/v1/admin/products/"+prod1.ID+"/restore", nil), 400)
	if field != "name" || !strings.Contains(msg, "Dock Line") {
		t.Fatalf("product restore conflict: field=%q msg=%q", field, msg)
	}
	if _, f := refusalOf(t, admin.post("/api/v1/admin/products/"+prod1.ID+"/restore", obj("name", "  ")), 400); f != "name" {
		t.Fatalf("empty product restore name: want field name, got %q", f)
	}
	if _, f := refusalOf(t, admin.post("/api/v1/admin/products/"+prod1.ID+"/restore", obj("name", strings.Repeat("a", 101))), 400); f != "name" {
		t.Fatalf("long product restore name: want field name, got %q", f)
	}

	// Restore prod1 with a new name succeeds.
	var restoredProd struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Active bool   `json:"active"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/products/"+prod1.ID+"/restore", obj("name", "Braided Dock Line")), 200, &restoredProd)
	if restoredProd.ID != prod1.ID || restoredProd.Name != "Braided Dock Line" {
		t.Fatalf("restored product: %+v", restoredProd)
	}
	if !hasActivity("setup.product", "deleted the product Dock Line") || !hasActivity("setup.product", "restored the product Braided Dock Line") {
		t.Fatal("missing Logbook entry for product delete or restore")
	}

	// Restoring a product whose GL code was subsequently archived sets Active=false.
	prodGL := glCodeID(t, admin, "8150-PROD")
	var prodOrphan struct {
		ID string `json:"id"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/products", obj(
		"name", "Fender", "unit", "each", "priceCents", 900, "glCodeId", prodGL, "active", true,
	)), 200, &prodOrphan)
	if r := deleteReq(admin, "/api/v1/admin/products/"+prodOrphan.ID); r.StatusCode != 204 {
		t.Fatalf("delete Fender: %d", r.StatusCode)
	}
	if r := deleteReq(admin, "/api/v1/admin/gl-codes/"+prodGL); r.StatusCode != 204 {
		t.Fatalf("delete prodGL: %d", r.StatusCode)
	}
	decodeStatus(t, admin.post("/api/v1/admin/products/"+prodOrphan.ID+"/restore", nil), 200, &restoredProd)
	if restoredProd.Active {
		t.Fatalf("expected inactive product after restoring with archived GL code: %+v", restoredProd)
	}

	// =========================================================================
	// 3. Permit types (including unusable-GL-code safety on restore)
	// =========================================================================
	tempGL := glCodeID(t, admin, "8200-TEMP")
	rackRoot, _ := seedInventory(t, e.superPool, e.tenantID, "Dinghy Rack Spot", 2)
	var pt1 struct {
		ID   string `json:"id"`
		Slug string `json:"slug"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dinghy Rack", "slug", "dinghy-rack", "priceCents", 5000, "glCodeId", tempGL,
		"active", true, "billingPeriod", "annual", "spatialMode", "inventory",
		"fields", []any{obj("label", "Rack note", "type", "text", "requirement", "optional")},
		"inventoryNodeIds", []string{rackRoot.String()},
	)), 200, &pt1)

	if r := deleteReq(admin, "/api/v1/admin/permit-types/"+pt1.ID); r.StatusCode != 204 {
		t.Fatalf("soft-delete permit type: want 204, got %d", r.StatusCode)
	}
	var ptRemovedAtSet bool
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM permit_types WHERE id = $1`, pt1.ID).Scan(&ptRemovedAtSet); err != nil || !ptRemovedAtSet {
		t.Fatalf("permit_types.removed_at must be set: %v %v", ptRemovedAtSet, err)
	}
	// Hidden from public apply list and active admin list.
	var applyPTs []struct {
		ID string `json:"id"`
	}
	decode(t, anon.get("/api/v1/apply/permit-types"), &applyPTs)
	for _, ap := range applyPTs {
		if ap.ID == pt1.ID {
			t.Fatal("soft-deleted permit type must not appear in /apply/permit-types")
		}
	}
	var archivedPTs []struct {
		ID               string   `json:"id"`
		RemovedAt        *string  `json:"removedAt"`
		Fields           []any    `json:"fields"`
		InventoryNodeIds []string `json:"inventoryNodeIds"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types?archived=true"), &archivedPTs)
	if len(archivedPTs) != 1 || archivedPTs[0].ID != pt1.ID || archivedPTs[0].RemovedAt == nil || len(archivedPTs[0].Fields) != 1 || len(archivedPTs[0].InventoryNodeIds) != 1 {
		t.Fatalf("archived permit types: got %+v", archivedPTs)
	}

	// Now tempGL has no active permit types or products, so it can also be soft-deleted!
	if r := deleteReq(admin, "/api/v1/admin/gl-codes/"+tempGL); r.StatusCode != 204 {
		t.Fatalf("soft-delete GL code after permit type archived: want 204, got %d", r.StatusCode)
	}

	// Regression #1: updating an archived permit type must return 404 without mutating
	// permit_type_fields, permit_type_inventory, or writing a Logbook entry.
	var changedBefore int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM activity_feed WHERE tenant_id = $1 AND kind = 'setup.permit_type' AND summary LIKE '%changed the permit type Dinghy Rack%'`,
		e.tenantID).Scan(&changedBefore); err != nil {
		t.Fatalf("count changed feed before: %v", err)
	}
	if r := putJSON(admin, "/api/v1/admin/permit-types/"+pt1.ID, obj(
		"name", "Dinghy Rack Mutated", "slug", "dinghy-rack-mutated", "priceCents", 9999, "glCodeId", gl2,
		"active", true, "billingPeriod", "annual", "spatialMode", "none",
		"fields", []any{obj("label", "Hijack field", "type", "text", "requirement", "optional")},
	)); r.StatusCode != 404 {
		t.Fatalf("PUT archived permit type: want 404, got %d", r.StatusCode)
	}
	var fieldLabels []string
	rows, err := e.superPool.Query(ctx, `SELECT label FROM permit_type_fields WHERE permit_type_id = $1`, pt1.ID)
	if err != nil {
		t.Fatalf("query fields: %v", err)
	}
	for rows.Next() {
		var lbl string
		if err := rows.Scan(&lbl); err != nil {
			t.Fatal(err)
		}
		fieldLabels = append(fieldLabels, lbl)
	}
	rows.Close()
	if len(fieldLabels) != 1 || fieldLabels[0] != "Rack note" {
		t.Fatalf("archived permit type fields mutated on 404 PUT: %+v", fieldLabels)
	}
	var invCount int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM permit_type_inventory WHERE permit_type_id = $1`, pt1.ID).Scan(&invCount); err != nil || invCount != 1 {
		t.Fatalf("archived permit type inventory links mutated on 404 PUT: count=%d err=%v", invCount, err)
	}
	var changedAfter int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM activity_feed WHERE tenant_id = $1 AND kind = 'setup.permit_type' AND summary LIKE '%changed the permit type Dinghy Rack%'`,
		e.tenantID).Scan(&changedAfter); err != nil || changedAfter != changedBefore {
		t.Fatalf("archived permit type PUT wrote bogus Logbook entry: before=%d after=%d err=%v", changedBefore, changedAfter, err)
	}

	// Regression #2: linking an archived permit type to an inventory node must be refused (400)
	// and leave spatial_mode and permit_type_inventory unchanged.
	plainRoot, _ := seedInventory(t, e.superPool, e.tenantID, "Plain Dock", 1)
	var archPlain struct {
		ID string `json:"id"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Archived Plain", "slug", "archived-plain", "priceCents", 3000, "glCodeId", gl2,
		"active", true, "billingPeriod", "annual", "spatialMode", "none",
	)), 200, &archPlain)
	if r := deleteReq(admin, "/api/v1/admin/permit-types/"+archPlain.ID); r.StatusCode != 204 {
		t.Fatalf("delete Archived Plain: %d", r.StatusCode)
	}
	if _, f := refusalOf(t, admin.post("/api/v1/admin/inventory/nodes/"+plainRoot.String()+"/permit-types", obj("permitTypeId", archPlain.ID)), 400); f != "permitTypeId" {
		t.Fatalf("link archived permit type: want field permitTypeId, got %q", f)
	}
	var archSpatialMode string
	var archInvCount int
	if err := e.superPool.QueryRow(ctx, `SELECT spatial_mode FROM permit_types WHERE id = $1`, archPlain.ID).Scan(&archSpatialMode); err != nil || archSpatialMode != "none" {
		t.Fatalf("archived permit type spatial_mode mutated on link: %q %v", archSpatialMode, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM permit_type_inventory WHERE permit_type_id = $1`, archPlain.ID).Scan(&archInvCount); err != nil || archInvCount != 0 {
		t.Fatalf("archived permit type inventory link created: %d %v", archInvCount, err)
	}

	// Reuse slug "dinghy-rack" for a new active permit type.
	var pt2 struct {
		ID string `json:"id"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dinghy Rack New", "slug", "dinghy-rack", "priceCents", 6000, "glCodeId", gl2,
		"active", true, "billingPeriod", "annual", "spatialMode", "none",
	)), 200, &pt2)

	// Restore pt1 without new slug → 400 field "slug".
	msg, field = refusalOf(t, admin.post("/api/v1/admin/permit-types/"+pt1.ID+"/restore", nil), 400)
	if field != "slug" || !strings.Contains(msg, "dinghy-rack") {
		t.Fatalf("permit type restore conflict: field=%q msg=%q", field, msg)
	}
	if _, f := refusalOf(t, admin.post("/api/v1/admin/permit-types/"+pt1.ID+"/restore", obj("slug", "Bad Slug!")), 400); f != "slug" {
		t.Fatalf("invalid permit type restore slug: want field slug, got %q", f)
	}
	if _, f := refusalOf(t, admin.post("/api/v1/admin/permit-types/"+pt1.ID+"/restore", obj("name", "  ")), 400); f != "name" {
		t.Fatalf("empty permit type restore name: want field name, got %q", f)
	}

	// Restore pt1 with a new slug succeeds, and since tempGL is archived, Active becomes false.
	var restoredPT struct {
		ID     string `json:"id"`
		Slug   string `json:"slug"`
		Active bool   `json:"active"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/permit-types/"+pt1.ID+"/restore", obj("slug", "dinghy-rack-old")), 200, &restoredPT)
	if restoredPT.ID != pt1.ID || restoredPT.Slug != "dinghy-rack-old" || restoredPT.Active {
		t.Fatalf("restored permit type (expected inactive because GL archived): %+v", restoredPT)
	}
	if !hasActivity("setup.permit_type", "deleted the permit type Dinghy Rack") || !hasActivity("setup.permit_type", "restored the permit type Dinghy Rack") {
		t.Fatal("missing Logbook entry for permit type delete or restore")
	}

	// =========================================================================
	// 4. Vessel types
	// =========================================================================
	var vt1 struct {
		ID   string `json:"id"`
		Slug string `json:"slug"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/vessel-types", obj(
		"name", "Rowboat", "slug", "rowboat", "active", true, "insuranceShow", "never", "insuranceRequired", "optional",
		"fields", []any{obj("builtIn", true, "key", "color", "show", "always", "requirement", "optional")},
	)), 200, &vt1)

	if r := deleteReq(admin, "/api/v1/admin/vessel-types/"+vt1.ID); r.StatusCode != 204 {
		t.Fatalf("soft-delete vessel type: want 204, got %d", r.StatusCode)
	}
	var vtRemovedAtSet bool
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM vessel_types WHERE id = $1`, vt1.ID).Scan(&vtRemovedAtSet); err != nil || !vtRemovedAtSet {
		t.Fatalf("vessel_types.removed_at must be set: %v %v", vtRemovedAtSet, err)
	}
	// Hidden from public vessel-types list and active admin catalog.
	var pubVTs []struct {
		ID string `json:"id"`
	}
	decode(t, boater.get("/api/v1/vessel-types"), &pubVTs)
	for _, pv := range pubVTs {
		if pv.ID == vt1.ID {
			t.Fatal("soft-deleted vessel type must not appear in /vessel-types")
		}
	}
	var archivedVTCat struct {
		Types []struct {
			ID        string  `json:"id"`
			RemovedAt *string `json:"removedAt"`
			Fields    []any   `json:"fields"`
		} `json:"types"`
	}
	decode(t, admin.get("/api/v1/admin/vessel-types?archived=true"), &archivedVTCat)
	if len(archivedVTCat.Types) != 1 || archivedVTCat.Types[0].ID != vt1.ID || archivedVTCat.Types[0].RemovedAt == nil || len(archivedVTCat.Types[0].Fields) != 1 {
		t.Fatalf("archived vessel types: got %+v", archivedVTCat)
	}

	// Reuse slug "rowboat".
	var vt2 struct {
		ID string `json:"id"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/vessel-types", obj(
		"name", "Rowboat II", "slug", "rowboat", "active", true, "insuranceShow", "never", "insuranceRequired", "optional", "fields", []any{},
	)), 200, &vt2)

	// Conflict on restore → 400 field "slug".
	msg, field = refusalOf(t, admin.post("/api/v1/admin/vessel-types/"+vt1.ID+"/restore", nil), 400)
	if field != "slug" || !strings.Contains(msg, "rowboat") {
		t.Fatalf("vessel type restore conflict: field=%q msg=%q", field, msg)
	}
	if _, f := refusalOf(t, admin.post("/api/v1/admin/vessel-types/"+vt1.ID+"/restore", obj("slug", "Bad Slug!")), 400); f != "slug" {
		t.Fatalf("invalid vessel type restore slug: want field slug, got %q", f)
	}
	if _, f := refusalOf(t, admin.post("/api/v1/admin/vessel-types/"+vt1.ID+"/restore", obj("name", "  ")), 400); f != "name" {
		t.Fatalf("empty vessel type restore name: want field name, got %q", f)
	}

	// Restore with new slug succeeds.
	var restoredVT struct {
		ID   string `json:"id"`
		Slug string `json:"slug"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/vessel-types/"+vt1.ID+"/restore", obj("slug", "rowboat-classic")), 200, &restoredVT)
	if restoredVT.ID != vt1.ID || restoredVT.Slug != "rowboat-classic" {
		t.Fatalf("restored vessel type: %+v", restoredVT)
	}
	if !hasActivity("setup.vessel_type", "deleted the vessel type Rowboat") || !hasActivity("setup.vessel_type", "restored the vessel type Rowboat") {
		t.Fatal("missing Logbook entry for vessel type delete or restore")
	}

	// =========================================================================
	// 5. 404 on restoring active/unknown IDs & 403/401 guards
	// =========================================================================
	for _, path := range []string{
		"/api/v1/admin/gl-codes/" + gl2 + "/restore",
		"/api/v1/admin/products/" + prod2.ID + "/restore",
		"/api/v1/admin/permit-types/" + pt2.ID + "/restore",
		"/api/v1/admin/vessel-types/" + vt2.ID + "/restore",
		"/api/v1/admin/gl-codes/" + uuid.NewString() + "/restore",
	} {
		if r := admin.post(path, nil); r.StatusCode != 404 {
			t.Fatalf("restore non-archived/unknown %s: want 404, got %d", path, r.StatusCode)
		}
	}
	for _, path := range []string{
		"/api/v1/admin/gl-codes?archived=true",
		"/api/v1/admin/products?archived=true",
		"/api/v1/admin/permit-types?archived=true",
		"/api/v1/admin/vessel-types?archived=true",
	} {
		if r := boater.get(path); r.StatusCode != 403 {
			t.Fatalf("non-admin %s: want 403, got %d", path, r.StatusCode)
		}
		if r := anon.get(path); r.StatusCode != 401 {
			t.Fatalf("unauth %s: want 401, got %d", path, r.StatusCode)
		}
	}
}
