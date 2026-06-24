package api_test

import (
	"testing"
)

// adminVesselTypeResp mirrors the AdminVesselType API shape for decoding.
type adminVesselTypeResp struct {
	Id                string `json:"id"`
	Name              string `json:"name"`
	Slug              string `json:"slug"`
	BuiltIn           bool   `json:"builtIn"`
	Active            bool   `json:"active"`
	InsuranceShow     string `json:"insuranceShow"`
	InsuranceRequired string `json:"insuranceRequired"`
	VesselCount       int    `json:"vesselCount"`
	Fields            []struct {
		Key         string   `json:"key"`
		Label       string   `json:"label"`
		Type        string   `json:"type"`
		Show        string   `json:"show"`
		Requirement string   `json:"requirement"`
		Options     []string `json:"options"`
		BuiltIn     *bool    `json:"builtIn"`
	} `json:"fields"`
}

// TestVesselTypeConfiguratorE2E exercises the vessel-type configurator: the admin catalog
// read, create a custom type, edit a built-in type's field set, the slug-immutability of
// built-in types, the delete guards (built-in undeletable, in-use undeletable), invalid
// bodies, and the admin/auth gates.
func TestVesselTypeConfiguratorE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// --- GET /admin/vessel-types: 7 built-in types + 11 builtInFields ---
	var catalog struct {
		Types         []adminVesselTypeResp `json:"types"`
		BuiltInFields []struct {
			Key  string `json:"key"`
			Type string `json:"type"`
		} `json:"builtInFields"`
	}
	decode(t, admin.get("/api/v1/admin/vessel-types"), &catalog)
	if len(catalog.Types) != 7 {
		t.Fatalf("expected 7 seeded vessel types, got %d", len(catalog.Types))
	}
	for _, vt := range catalog.Types {
		if !vt.BuiltIn {
			t.Fatalf("seeded type %q should be built-in", vt.Slug)
		}
		if len(vt.Fields) == 0 {
			t.Fatalf("seeded type %q should carry its field schema", vt.Slug)
		}
	}
	if len(catalog.BuiltInFields) != 11 {
		t.Fatalf("expected 11 built-in catalog fields, got %d", len(catalog.BuiltInFields))
	}

	// locate the powerboat built-in type for the edit test.
	var powerboatID, powerboatSlug string
	for _, vt := range catalog.Types {
		if vt.Slug == "powerboat" {
			powerboatID, powerboatSlug = vt.Id, vt.Slug
		}
	}
	if powerboatID == "" {
		t.Fatalf("powerboat type not seeded: %+v", catalog.Types)
	}

	// --- POST a custom "Tall ship" type: one custom field + one built-in (catalog) field ---
	createBody := obj(
		"name", "Tall ship", "active", true,
		"insuranceShow", "always", "insuranceRequired", "required",
		"fields", []any{
			obj("builtIn", false, "label", "Mast count", "type", "number", "show", "always", "requirement", "optional"),
			obj("builtIn", true, "key", "color", "show", "always", "requirement", "optional"),
		},
	)
	var created adminVesselTypeResp
	r := admin.post("/api/v1/admin/vessel-types", createBody)
	if r.StatusCode != 200 {
		t.Fatalf("create custom type: %d", r.StatusCode)
	}
	decode(t, r, &created)
	if created.Id == "" || created.Slug != "tall-ship" {
		t.Fatalf("create custom type slug: %+v", created)
	}
	if created.BuiltIn {
		t.Fatalf("custom type should have builtIn:false, got %+v", created)
	}
	if len(created.Fields) != 2 {
		t.Fatalf("custom type fields: want 2, got %d (%+v)", len(created.Fields), created.Fields)
	}
	// built-in field label/type derived from the catalog (color → text "Color").
	var colorField, mastField bool
	for _, f := range created.Fields {
		if f.Key == "color" {
			colorField = true
			if f.BuiltIn == nil || !*f.BuiltIn || f.Label != "Color" || f.Type != "text" {
				t.Fatalf("built-in color field not derived from catalog: %+v", f)
			}
		}
		if f.Label == "Mast count" {
			mastField = true
			if f.BuiltIn == nil || *f.BuiltIn || f.Type != "number" {
				t.Fatalf("custom mast field wrong: %+v", f)
			}
		}
	}
	if !colorField || !mastField {
		t.Fatalf("expected both the built-in + custom fields, got %+v", created.Fields)
	}

	// --- PUT a built-in type: swap a field's requirement + add a custom field; replace the set ---
	updBody := obj(
		"name", "Powerboat", "active", true,
		"insuranceShow", "always", "insuranceRequired", "required_if_commercial",
		"fields", []any{
			obj("builtIn", true, "key", "registration_number", "show", "always", "requirement", "optional"),
			obj("builtIn", false, "label", "Engine make", "type", "text", "show", "always", "requirement", "required_to_submit"),
		},
	)
	var updated adminVesselTypeResp
	r = putJSON(admin, "/api/v1/admin/vessel-types/"+powerboatID, updBody)
	if r.StatusCode != 200 {
		t.Fatalf("update built-in type: %d", r.StatusCode)
	}
	decode(t, r, &updated)
	if len(updated.Fields) != 2 {
		t.Fatalf("field set should be replaced to 2, got %d (%+v)", len(updated.Fields), updated.Fields)
	}
	var regReq string
	var hasEngine bool
	for _, f := range updated.Fields {
		if f.Key == "registration_number" {
			regReq = f.Requirement
		}
		if f.Label == "Engine make" {
			hasEngine = true
		}
	}
	if regReq != "optional" {
		t.Fatalf("registration_number requirement should now be optional, got %q", regReq)
	}
	if !hasEngine {
		t.Fatalf("custom Engine make field should be present after update: %+v", updated.Fields)
	}

	// --- PUT a built-in type with a changed slug → slug unchanged (built-in slug immutable) ---
	slugBody := obj(
		"name", "Powerboat", "slug", "renamed-powerboat", "active", true,
		"insuranceShow", "always", "insuranceRequired", "required_if_commercial",
		"fields", []any{obj("builtIn", true, "key", "registration_number", "show", "always", "requirement", "optional")},
	)
	var slugged adminVesselTypeResp
	r = putJSON(admin, "/api/v1/admin/vessel-types/"+powerboatID, slugBody)
	if r.StatusCode != 200 {
		t.Fatalf("update built-in slug: %d", r.StatusCode)
	}
	decode(t, r, &slugged)
	if slugged.Slug != powerboatSlug {
		t.Fatalf("built-in slug must stay %q, got %q", powerboatSlug, slugged.Slug)
	}

	// --- DELETE the custom (unused) type → 204 ---
	if r := admin.del("/api/v1/admin/vessel-types/" + created.Id); r.StatusCode != 204 {
		t.Fatalf("delete unused custom type: want 204, got %d", r.StatusCode)
	}

	// --- DELETE a built-in type → 409 ---
	if r := admin.del("/api/v1/admin/vessel-types/" + powerboatID); r.StatusCode != 409 {
		t.Fatalf("delete built-in type: want 409, got %d", r.StatusCode)
	}

	// --- create a custom type, put a vessel on it, then DELETE → 409 (in use) ---
	var inUse adminVesselTypeResp
	decode(t, admin.post("/api/v1/admin/vessel-types", obj(
		"name", "Workboat", "active", true,
		"insuranceShow", "always", "insuranceRequired", "optional",
		"fields", []any{},
	)), &inUse)
	if inUse.Id == "" {
		t.Fatalf("create in-use type: %+v", inUse)
	}
	// a boater registers and creates a vessel on the custom type.
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", "tallboater@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}
	if r := boater.post("/api/v1/vessels", obj("vesselTypeId", inUse.Id, "name", "The Tug", "lengthFt", 30, "commercial", false)); r.StatusCode != 200 {
		t.Fatalf("create vessel on custom type: %d", r.StatusCode)
	}
	if r := admin.del("/api/v1/admin/vessel-types/" + inUse.Id); r.StatusCode != 409 {
		t.Fatalf("delete in-use custom type: want 409, got %d", r.StatusCode)
	}

	// --- invalid bodies → 400 ---
	// bad insurance enum.
	if r := admin.post("/api/v1/admin/vessel-types", obj(
		"name", "Bad insurance", "active", true,
		"insuranceShow", "sometimes", "insuranceRequired", "optional", "fields", []any{},
	)); r.StatusCode != 400 {
		t.Fatalf("bad insurance enum: want 400, got %d", r.StatusCode)
	}
	// custom select field without options.
	if r := admin.post("/api/v1/admin/vessel-types", obj(
		"name", "Bad select", "active", true,
		"insuranceShow", "always", "insuranceRequired", "optional",
		"fields", []any{obj("builtIn", false, "label", "Pick one", "type", "select", "show", "always", "requirement", "optional")},
	)); r.StatusCode != 400 {
		t.Fatalf("select without options: want 400, got %d", r.StatusCode)
	}

	// --- non-admin → 403 ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "plainvt@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register plain user: %d", r.StatusCode)
	}
	if r := user.get("/api/v1/admin/vessel-types"); r.StatusCode != 403 {
		t.Fatalf("non-admin vessel-types: want 403, got %d", r.StatusCode)
	} else {
		r.Body.Close()
	}

	// --- unauthenticated → 401 ---
	anon := e.client(t, ptown)
	if r := anon.get("/api/v1/admin/vessel-types"); r.StatusCode != 401 {
		t.Fatalf("unauth vessel-types: want 401, got %d", r.StatusCode)
	} else {
		r.Body.Close()
	}
}
