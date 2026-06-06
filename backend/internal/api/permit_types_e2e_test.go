package api_test

import "testing"

// TestPermitTypeBuilderE2E exercises the permit-type builder: create with typed fields
// + placed spots, read them back, update (replace) the sets, validation failures, and
// the admin guard.
func TestPermitTypeBuilderE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	// --- create a "Kayak rack" permit type: monthly, two fields, two spots ---
	body := obj(
		"name", "Kayak rack", "priceCents", 12000, "glCode", "4200-KAYAK", "active", true,
		"billingPeriod", "monthly", "spatialMode", "spots", "waitlistFeeCents", 5000,
		"waitlistMode", "when_full", "capacityMode", "fixed", "capacity", 10, "waitlistAutoOffer", true,
		"fields", []any{
			obj("label", "Vessel color", "type", "text", "required", true),
			obj("label", "Size", "type", "select", "required", false, "options", []string{"S", "M", "L"}),
		},
		"spots", []any{
			obj("label", "Rack A - Slot 1", "geom", point(-70.181, 42.051)),
			obj("label", "Rack A - Slot 2", "geom", point(-70.182, 42.051)),
		},
	)
	var created struct {
		Id                string `json:"id"`
		BillingPeriod     string `json:"billingPeriod"`
		SpatialMode       string `json:"spatialMode"`
		WaitlistFeeCents  int    `json:"waitlistFeeCents"`
		WaitlistMode      string `json:"waitlistMode"`
		CapacityMode      string `json:"capacityMode"`
		Capacity          int    `json:"capacity"`
		WaitlistAutoOffer bool   `json:"waitlistAutoOffer"`
		Fields            []struct {
			Label    string   `json:"label"`
			Type     string   `json:"type"`
			Required bool     `json:"required"`
			Options  []string `json:"options"`
		} `json:"fields"`
		Spots []struct {
			Label string `json:"label"`
		} `json:"spots"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", body), &created)
	if created.Id == "" || created.BillingPeriod != "monthly" || created.SpatialMode != "spots" {
		t.Fatalf("create permit type: %+v", created)
	}
	if created.WaitlistFeeCents != 5000 {
		t.Fatalf("create waitlistFeeCents: want 5000, got %d", created.WaitlistFeeCents)
	}
	if created.WaitlistMode != "when_full" || created.CapacityMode != "fixed" || created.Capacity != 10 || !created.WaitlistAutoOffer {
		t.Fatalf("create capacity/waitlist policy not echoed: %+v", created)
	}
	if len(created.Fields) != 2 || created.Fields[0].Label != "Vessel color" || !created.Fields[0].Required {
		t.Fatalf("fields not returned: %+v", created.Fields)
	}
	if created.Fields[1].Type != "select" || len(created.Fields[1].Options) != 3 {
		t.Fatalf("select options not returned: %+v", created.Fields[1])
	}
	if len(created.Spots) != 2 {
		t.Fatalf("spots not returned: %+v", created.Spots)
	}

	// --- update: switch to a single field, drop spots by changing mode to none ---
	upd := obj(
		"name", "Kayak rack", "priceCents", 15000, "glCode", "4200-KAYAK", "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "waitlistFeeCents", 7500,
		"waitlistMode", "none", "capacityMode", "unlimited", "capacity", 0, "waitlistAutoOffer", false,
		"fields", []any{obj("label", "Notes", "type", "text")},
		"spots", []any{},
	)
	if r := putJSON(admin, "/api/v1/admin/permit-types/"+created.Id, upd); r.StatusCode != 204 {
		t.Fatalf("update permit type: %d", r.StatusCode)
	}
	var list []struct {
		Id                string `json:"id"`
		PriceCents        int    `json:"priceCents"`
		BillingPeriod     string `json:"billingPeriod"`
		SpatialMode       string `json:"spatialMode"`
		WaitlistFeeCents  int    `json:"waitlistFeeCents"`
		WaitlistMode      string `json:"waitlistMode"`
		CapacityMode      string `json:"capacityMode"`
		Capacity          int    `json:"capacity"`
		WaitlistAutoOffer bool   `json:"waitlistAutoOffer"`
		Fields            []any  `json:"fields"`
		Spots             []any  `json:"spots"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types"), &list)
	// Besides the built-in Mooring type (spatial_mode='mooring'), only the Kayak rack we built.
	var built []struct {
		Id                string `json:"id"`
		PriceCents        int    `json:"priceCents"`
		BillingPeriod     string `json:"billingPeriod"`
		SpatialMode       string `json:"spatialMode"`
		WaitlistFeeCents  int    `json:"waitlistFeeCents"`
		WaitlistMode      string `json:"waitlistMode"`
		CapacityMode      string `json:"capacityMode"`
		Capacity          int    `json:"capacity"`
		WaitlistAutoOffer bool   `json:"waitlistAutoOffer"`
		Fields            []any  `json:"fields"`
		Spots             []any  `json:"spots"`
	}
	for _, p := range list {
		if p.SpatialMode != "mooring" {
			built = append(built, p)
		}
	}
	if len(built) != 1 {
		t.Fatalf("expected 1 non-mooring permit type, got %d", len(built))
	}
	pt := built[0]
	if pt.PriceCents != 15000 || pt.BillingPeriod != "seasonal" || pt.SpatialMode != "none" {
		t.Fatalf("update not applied: %+v", pt)
	}
	if pt.WaitlistFeeCents != 7500 {
		t.Fatalf("update waitlistFeeCents: want 7500, got %d", pt.WaitlistFeeCents)
	}
	if pt.WaitlistMode != "none" || pt.CapacityMode != "unlimited" || pt.Capacity != 0 || pt.WaitlistAutoOffer {
		t.Fatalf("update capacity/waitlist policy not applied: %+v", pt)
	}
	if len(pt.Fields) != 1 || len(pt.Spots) != 0 {
		t.Fatalf("field/spot replace wrong: fields=%d spots=%d", len(pt.Fields), len(pt.Spots))
	}

	// --- validation failures -> 400 ---
	bad := func(b any) int { return admin.post("/api/v1/admin/permit-types", b).StatusCode }
	if c := bad(obj("name", "X", "priceCents", 100, "glCode", "", "billingPeriod", "one_time", "spatialMode", "none")); c != 400 {
		t.Fatalf("missing glCode expected 400, got %d", c)
	}
	if c := bad(obj("name", "X", "priceCents", 100, "glCode", "G", "billingPeriod", "one_time", "spatialMode", "area")); c != 400 {
		t.Fatalf("area mode without areaGeom expected 400, got %d", c)
	}
	if c := bad(obj("name", "X", "priceCents", 100, "glCode", "G", "billingPeriod", "one_time", "spatialMode", "none",
		"fields", []any{obj("label", "Pick", "type", "select")})); c != 400 {
		t.Fatalf("select without options expected 400, got %d", c)
	}
	if c := bad(obj("name", "X", "priceCents", 100, "glCode", "G", "billingPeriod", "one_time", "spatialMode", "none",
		"waitlistFeeCents", -1)); c != 400 {
		t.Fatalf("negative waitlistFeeCents expected 400, got %d", c)
	}
	// when_full requires a real capacity (fixed/inventory), not unlimited.
	if c := bad(obj("name", "X", "priceCents", 100, "glCode", "G", "billingPeriod", "one_time", "spatialMode", "none",
		"waitlistMode", "when_full", "capacityMode", "unlimited")); c != 400 {
		t.Fatalf("when_full+unlimited expected 400, got %d", c)
	}
	// inventory capacity only makes sense for a spots type.
	if c := bad(obj("name", "X", "priceCents", 100, "glCode", "G", "billingPeriod", "one_time", "spatialMode", "none",
		"capacityMode", "inventory")); c != 400 {
		t.Fatalf("inventory on non-spots type expected 400, got %d", c)
	}
	// fixed capacity must be >= 1.
	if c := bad(obj("name", "X", "priceCents", 100, "glCode", "G", "billingPeriod", "one_time", "spatialMode", "none",
		"capacityMode", "fixed", "capacity", 0)); c != 400 {
		t.Fatalf("fixed+capacity:0 expected 400, got %d", c)
	}

	// --- non-admin -> 403 ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	user.post("/api/v1/auth/register", obj("email", "plainpt@x.test", "password", "supersecret12"))
	if r := user.get("/api/v1/admin/permit-types"); r.StatusCode != 403 {
		t.Fatalf("non-admin permit-types expected 403, got %d", r.StatusCode)
	}

	// --- delete -> 204, list empty ---
	if r := admin.del("/api/v1/admin/permit-types/" + created.Id); r.StatusCode != 204 {
		t.Fatalf("delete: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/admin/permit-types"), &list)
	// Only the built-in Mooring type remains after deleting the Kayak rack.
	remaining := 0
	for _, p := range list {
		if p.SpatialMode != "mooring" {
			remaining++
		}
	}
	if remaining != 0 {
		t.Fatalf("expected 0 non-mooring permit types after delete, got %d", remaining)
	}
}
