package api_test

import (
	"testing"
)

// The web builder sends requiresVessel / pricingMode / minimumChargeCents on EVERY save,
// including a plain flat type where they are all defaults. No existing e2e posted those
// fields, so this exercises the exact payload the browser produces.
func TestPermitTypeVesselPricingE2E(t *testing.T) {
	e := setupMapAPI(t)
	admin := e.client(t, "provincetown.localhost")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	gl := glCodeID(t, admin, "4300-DOCK")

	// 1. A flat type with the new fields present at their defaults — what the builder
	//    posts for an ordinary permit type.
	flatBody := obj(
		"name", "Dock Box", "priceCents", 5000, "glCodeId", gl, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"requiresVessel", false, "pricingMode", "flat", "minimumChargeCents", 0,
	)
	if c := admin.post("/api/v1/admin/permit-types", flatBody).StatusCode; c != 200 {
		t.Fatalf("flat create with default vessel/pricing fields: want 200, got %d", c)
	}

	// 2. A per-foot type that collects a vessel — dock space priced by boat length.
	perFoot := obj(
		"name", "Dock Space", "priceCents", 800, "glCodeId", gl, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"requiresVessel", true, "pricingMode", "per_foot", "minimumChargeCents", 20000,
	)
	var created struct {
		ID                 string `json:"id"`
		RequiresVessel     bool   `json:"requiresVessel"`
		PricingMode        string `json:"pricingMode"`
		MinimumChargeCents int    `json:"minimumChargeCents"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", perFoot), &created)
	if !created.RequiresVessel || created.PricingMode != "per_foot" || created.MinimumChargeCents != 20000 {
		t.Fatalf("per-foot create did not round-trip: %+v", created)
	}

	// 3. per_foot without a vessel is incoherent — there is no length to price from, so
	//    every applicant would be silently charged the minimum.
	noVessel := obj(
		"name", "Bad Type", "priceCents", 800, "glCodeId", gl, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"requiresVessel", false, "pricingMode", "per_foot",
	)
	if c := admin.post("/api/v1/admin/permit-types", noVessel).StatusCode; c != 400 {
		t.Fatalf("per_foot without requiresVessel: want 400, got %d", c)
	}

	// 4. A negative minimum is refused.
	negMin := obj(
		"name", "Bad Min", "priceCents", 800, "glCodeId", gl, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"requiresVessel", true, "pricingMode", "per_foot", "minimumChargeCents", -1,
	)
	if c := admin.post("/api/v1/admin/permit-types", negMin).StatusCode; c != 400 {
		t.Fatalf("negative minimum: want 400, got %d", c)
	}

	// 5. UPDATE must persist these too. The update handler once parsed and validated them
	//    and then dropped them, so the COALESCE left the columns untouched and a type
	//    stayed flat however the builder was set. Switch the flat Dock Box to per-foot.
	var box struct {
		ID string `json:"id"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types/by-slug/dock-box"), &box)
	updated := obj(
		"name", "Dock Box", "priceCents", 800, "glCodeId", gl, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"requiresVessel", true, "pricingMode", "per_foot", "minimumChargeCents", 20000,
	)
	var afterPut struct {
		RequiresVessel     bool   `json:"requiresVessel"`
		PricingMode        string `json:"pricingMode"`
		MinimumChargeCents int    `json:"minimumChargeCents"`
	}
	decode(t, admin.put("/api/v1/admin/permit-types/"+box.ID, updated), &afterPut)
	if !afterPut.RequiresVessel || afterPut.PricingMode != "per_foot" || afterPut.MinimumChargeCents != 20000 {
		t.Fatalf("update dropped the vessel/pricing fields: %+v", afterPut)
	}
	// Re-read rather than trust the PUT response, so a stale echo cannot hide a lost write.
	var reread struct {
		RequiresVessel     bool   `json:"requiresVessel"`
		PricingMode        string `json:"pricingMode"`
		MinimumChargeCents int    `json:"minimumChargeCents"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types/by-slug/dock-box"), &reread)
	if !reread.RequiresVessel || reread.PricingMode != "per_foot" || reread.MinimumChargeCents != 20000 {
		t.Fatalf("per-foot pricing did not persist: %+v", reread)
	}

	// 6. The built-in mooring type is SEEDED, never created, so editing is the only way it
	//    can ever be priced per foot. This is the case the municipality actually hit.
	var mooring struct {
		ID   string `json:"id"`
		Slug string `json:"slug"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types/by-slug/mooring-permit"), &mooring)
	moorUpdate := obj(
		"name", "Mooring permit", "priceCents", 800, "glCodeId", gl, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "mooring",
		"requiresVessel", true, "pricingMode", "per_foot", "minimumChargeCents", 20000,
	)
	if c := admin.put("/api/v1/admin/permit-types/"+mooring.ID, moorUpdate).StatusCode; c != 200 {
		t.Fatalf("mooring per-foot update: want 200, got %d", c)
	}
	var moorAfter struct {
		PricingMode        string `json:"pricingMode"`
		MinimumChargeCents int    `json:"minimumChargeCents"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types/by-slug/mooring-permit"), &moorAfter)
	if moorAfter.PricingMode != "per_foot" || moorAfter.MinimumChargeCents != 20000 {
		t.Fatalf("the built-in mooring type could not be priced per foot: %+v", moorAfter)
	}
}

// The BOATER-facing read must carry requiresVessel/pricingMode, not just the admin one.
// This was missed once: the fields were added to the schema and the admin mapper but
// never populated on the apply assembly, so /apply/permit-types returned null and the
// Apply form's vessel picker silently never rendered. The web test passed because it
// used a hand-written fixture instead of the server's actual response — so assert the
// real endpoint here.
func TestApplyReadCarriesVesselAndPricing(t *testing.T) {
	e := setupMapAPI(t)
	admin := e.client(t, "provincetown.localhost")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	if r := admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dock Space", "priceCents", 800, "glCodeId", glCodeID(t, admin, "4300-DOCK"),
		"active", true, "billingPeriod", "seasonal", "spatialMode", "none",
		"requiresVessel", true, "pricingMode", "per_foot", "minimumChargeCents", 20000,
	)); r.StatusCode != 200 {
		t.Fatalf("create per-foot type: %d", r.StatusCode)
	}

	// The public boater read — no auth needed beyond the tenant host.
	anon := e.client(t, "provincetown.localhost")
	var types []struct {
		Name               string  `json:"name"`
		RequiresVessel     *bool   `json:"requiresVessel"`
		PricingMode        *string `json:"pricingMode"`
		MinimumChargeCents *int    `json:"minimumChargeCents"`
	}
	decode(t, anon.get("/api/v1/apply/permit-types"), &types)

	var dock, mooring *struct {
		Name               string  `json:"name"`
		RequiresVessel     *bool   `json:"requiresVessel"`
		PricingMode        *string `json:"pricingMode"`
		MinimumChargeCents *int    `json:"minimumChargeCents"`
	}
	for i := range types {
		switch types[i].Name {
		case "Dock Space":
			dock = &types[i]
		case "Mooring permit":
			mooring = &types[i]
		}
	}
	if dock == nil {
		t.Fatalf("Dock Space missing from the apply read: %+v", types)
	}
	if dock.RequiresVessel == nil || !*dock.RequiresVessel {
		t.Fatalf("requiresVessel must reach the boater read (the vessel picker keys off it): %+v", dock)
	}
	if dock.PricingMode == nil || *dock.PricingMode != "per_foot" {
		t.Fatalf("pricingMode = %v, want per_foot", dock.PricingMode)
	}
	if dock.MinimumChargeCents == nil || *dock.MinimumChargeCents != 20000 {
		t.Fatalf("minimumChargeCents = %v, want 20000", dock.MinimumChargeCents)
	}
	// The seeded mooring type always collects a boat, so it must report so too.
	if mooring == nil || mooring.RequiresVessel == nil || !*mooring.RequiresVessel {
		t.Fatalf("the built-in mooring type must report requiresVessel: %+v", mooring)
	}
}
