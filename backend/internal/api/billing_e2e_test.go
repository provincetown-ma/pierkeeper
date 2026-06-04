package api_test

import "testing"

func TestProductCatalogE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// create
	var created struct {
		Id         string
		Name       string
		PriceCents int `json:"priceCents"`
		GlCode     string `json:"glCode"`
		Active     bool
	}
	decode(t, admin.post("/api/v1/admin/products", obj("name", "Mooring permit", "priceCents", 35000, "glCode", "4100-MOOR", "description", "Seasonal")), &created)
	if created.Id == "" || created.PriceCents != 35000 || created.GlCode != "4100-MOOR" || !created.Active {
		t.Fatalf("create product: %+v", created)
	}

	// validation: missing gl_code -> 400
	if r := admin.post("/api/v1/admin/products", obj("name", "Bad", "priceCents", 100, "glCode", "")); r.StatusCode != 400 {
		t.Fatalf("missing glCode expected 400, got %d", r.StatusCode)
	}
	// validation: negative price -> 400
	if r := admin.post("/api/v1/admin/products", obj("name", "Bad", "priceCents", -5, "glCode", "X")); r.StatusCode != 400 {
		t.Fatalf("negative price expected 400, got %d", r.StatusCode)
	}

	// list
	var list []map[string]any
	decode(t, admin.get("/api/v1/admin/products"), &list)
	if len(list) != 1 {
		t.Fatalf("expected 1 product, got %d", len(list))
	}

	// update price + deactivate
	if r := putJSON(admin, "/api/v1/admin/products/"+created.Id, obj("priceCents", 40000, "active", false)); r.StatusCode != 204 {
		t.Fatalf("update: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/admin/products"), &list)
	if list[0]["priceCents"].(float64) != 40000 || list[0]["active"].(bool) != false {
		t.Fatalf("update not applied: %+v", list[0])
	}

	// non-admin -> 403
	user := e.client(t, ptown)
	user.ensureCSRF()
	user.post("/api/v1/auth/register", obj("email", "plainprod@x.test", "password", "supersecret12"))
	if r := user.get("/api/v1/admin/products"); r.StatusCode != 403 {
		t.Fatalf("non-admin products expected 403, got %d", r.StatusCode)
	}

	// delete
	if r := admin.del("/api/v1/admin/products/" + created.Id); r.StatusCode != 204 {
		t.Fatalf("delete: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/admin/products"), &list)
	if len(list) != 0 {
		t.Fatalf("expected 0 products after delete, got %d", len(list))
	}
}
