package api_test

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

// glCodeID find-or-creates a GL registry entry via the admin API and returns its id —
// the fixture path for every permit-type-creating e2e test since glCode became an FK
// into the per-tenant gl_codes registry (migration 0061). The client must be a
// logged-in admin at the target tenant's host.
func glCodeID(t *testing.T, c *client, code string) string {
	t.Helper()
	r := c.post("/api/v1/admin/gl-codes", obj("code", code))
	if r.StatusCode != 200 {
		t.Fatalf("create gl code %q: status %d", code, r.StatusCode)
	}
	var out struct {
		Id string `json:"id"`
	}
	decode(t, r, &out)
	return out.Id
}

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
		"name", "Kayak rack", "priceCents", 12000, "glCodeId", glCodeID(t, admin, "4200-KAYAK"), "active", true,
		"billingPeriod", "monthly", "spatialMode", "spots", "waitlistFeeCents", 5000,
		"waitlistMode", "when_full", "capacityMode", "fixed", "capacity", 10, "waitlistAutoOffer", true,
		"expirationMode", "interval", "expirationIntervalMonths", 24, "renewable", true, "renewalGraceDays", 30,
		"fields", []any{
			obj("label", "Vessel color", "type", "text", "requirement", "required_to_submit"),
			obj("label", "Size", "type", "select", "requirement", "optional", "options", []string{"S", "M", "L"}),
		},
		"spots", []any{
			obj("label", "Rack A - Slot 1", "geom", point(-70.181, 42.051)),
			obj("label", "Rack A - Slot 2", "geom", point(-70.182, 42.051)),
		},
	)
	var created struct {
		Id                       string `json:"id"`
		BillingPeriod            string `json:"billingPeriod"`
		SpatialMode              string `json:"spatialMode"`
		WaitlistFeeCents         int    `json:"waitlistFeeCents"`
		WaitlistMode             string `json:"waitlistMode"`
		CapacityMode             string `json:"capacityMode"`
		Capacity                 int    `json:"capacity"`
		WaitlistAutoOffer        bool   `json:"waitlistAutoOffer"`
		ExpirationMode           string `json:"expirationMode"`
		ExpirationIntervalMonths int    `json:"expirationIntervalMonths"`
		Renewable                bool   `json:"renewable"`
		RenewalGraceDays         int    `json:"renewalGraceDays"`
		Fields                   []struct {
			Label       string   `json:"label"`
			Type        string   `json:"type"`
			Requirement string   `json:"requirement"`
			Options     []string `json:"options"`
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
	if created.ExpirationMode != "interval" || created.ExpirationIntervalMonths != 24 || !created.Renewable || created.RenewalGraceDays != 30 {
		t.Fatalf("create expiration/renewal policy not echoed: %+v", created)
	}
	if len(created.Fields) != 2 || created.Fields[0].Label != "Vessel color" || created.Fields[0].Requirement != "required_to_submit" {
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
		"name", "Kayak rack", "priceCents", 15000, "glCodeId", glCodeID(t, admin, "4200-KAYAK"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "waitlistFeeCents", 7500,
		"waitlistMode", "none", "capacityMode", "unlimited", "capacity", 0, "waitlistAutoOffer", false,
		"expirationMode", "calendar_year_end", "expirationIntervalMonths", 0, "renewable", false, "renewalGraceDays", 0,
		"fields", []any{obj("label", "Notes", "type", "text")},
		"spots", []any{},
	)
	if r := putJSON(admin, "/api/v1/admin/permit-types/"+created.Id, upd); r.StatusCode != 200 {
		t.Fatalf("update permit type: %d", r.StatusCode)
	}
	var list []struct {
		Id                       string `json:"id"`
		PriceCents               int    `json:"priceCents"`
		BillingPeriod            string `json:"billingPeriod"`
		SpatialMode              string `json:"spatialMode"`
		WaitlistFeeCents         int    `json:"waitlistFeeCents"`
		WaitlistMode             string `json:"waitlistMode"`
		CapacityMode             string `json:"capacityMode"`
		Capacity                 int    `json:"capacity"`
		WaitlistAutoOffer        bool   `json:"waitlistAutoOffer"`
		ExpirationMode           string `json:"expirationMode"`
		ExpirationIntervalMonths int    `json:"expirationIntervalMonths"`
		Renewable                bool   `json:"renewable"`
		RenewalGraceDays         int    `json:"renewalGraceDays"`
		Fields                   []any  `json:"fields"`
		Spots                    []any  `json:"spots"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types"), &list)
	// Besides the built-in Mooring type (spatial_mode='mooring'), only the Kayak rack we built.
	var built []struct {
		Id                       string `json:"id"`
		PriceCents               int    `json:"priceCents"`
		BillingPeriod            string `json:"billingPeriod"`
		SpatialMode              string `json:"spatialMode"`
		WaitlistFeeCents         int    `json:"waitlistFeeCents"`
		WaitlistMode             string `json:"waitlistMode"`
		CapacityMode             string `json:"capacityMode"`
		Capacity                 int    `json:"capacity"`
		WaitlistAutoOffer        bool   `json:"waitlistAutoOffer"`
		ExpirationMode           string `json:"expirationMode"`
		ExpirationIntervalMonths int    `json:"expirationIntervalMonths"`
		Renewable                bool   `json:"renewable"`
		RenewalGraceDays         int    `json:"renewalGraceDays"`
		Fields                   []any  `json:"fields"`
		Spots                    []any  `json:"spots"`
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
	if pt.ExpirationMode != "calendar_year_end" || pt.ExpirationIntervalMonths != 0 || pt.Renewable || pt.RenewalGraceDays != 0 {
		t.Fatalf("update expiration/renewal policy not applied: %+v", pt)
	}
	if len(pt.Fields) != 1 || len(pt.Spots) != 0 {
		t.Fatalf("field/spot replace wrong: fields=%d spots=%d", len(pt.Fields), len(pt.Spots))
	}

	// --- validation failures -> 400 ---
	bad := func(b any) int { return admin.post("/api/v1/admin/permit-types", b).StatusCode }
	if c := bad(obj("name", "X", "priceCents", 100, "billingPeriod", "one_time", "spatialMode", "none")); c != 400 {
		t.Fatalf("missing glCodeId expected 400, got %d", c)
	}
	if c := bad(obj("name", "X", "priceCents", 100, "glCodeId", uuid.NewString(), "billingPeriod", "one_time", "spatialMode", "none")); c != 400 {
		t.Fatalf("unknown glCodeId expected 400, got %d", c)
	}
	if c := bad(obj("name", "X", "priceCents", 100, "glCodeId", glCodeID(t, admin, "G"), "billingPeriod", "one_time", "spatialMode", "area")); c != 400 {
		t.Fatalf("area mode without areaGeom expected 400, got %d", c)
	}
	if c := bad(obj("name", "X", "priceCents", 100, "glCodeId", glCodeID(t, admin, "G"), "billingPeriod", "one_time", "spatialMode", "none",
		"fields", []any{obj("label", "Pick", "type", "select")})); c != 400 {
		t.Fatalf("select without options expected 400, got %d", c)
	}
	if c := bad(obj("name", "X", "priceCents", 100, "glCodeId", glCodeID(t, admin, "G"), "billingPeriod", "one_time", "spatialMode", "none",
		"waitlistFeeCents", -1)); c != 400 {
		t.Fatalf("negative waitlistFeeCents expected 400, got %d", c)
	}
	// when_full requires a real capacity (fixed/inventory), not unlimited.
	if c := bad(obj("name", "X", "priceCents", 100, "glCodeId", glCodeID(t, admin, "G"), "billingPeriod", "one_time", "spatialMode", "none",
		"waitlistMode", "when_full", "capacityMode", "unlimited")); c != 400 {
		t.Fatalf("when_full+unlimited expected 400, got %d", c)
	}
	// inventory capacity only makes sense for a spots type.
	if c := bad(obj("name", "X", "priceCents", 100, "glCodeId", glCodeID(t, admin, "G"), "billingPeriod", "one_time", "spatialMode", "none",
		"capacityMode", "inventory")); c != 400 {
		t.Fatalf("inventory on non-spots type expected 400, got %d", c)
	}
	// fixed capacity must be >= 1.
	if c := bad(obj("name", "X", "priceCents", 100, "glCodeId", glCodeID(t, admin, "G"), "billingPeriod", "one_time", "spatialMode", "none",
		"capacityMode", "fixed", "capacity", 0)); c != 400 {
		t.Fatalf("fixed+capacity:0 expected 400, got %d", c)
	}
	// interval expiration mode requires a positive interval (>= 1 month).
	if c := bad(obj("name", "X", "priceCents", 100, "glCodeId", glCodeID(t, admin, "G"), "billingPeriod", "one_time", "spatialMode", "none",
		"expirationMode", "interval", "expirationIntervalMonths", 0)); c != 400 {
		t.Fatalf("interval mode with 0 months expected 400, got %d", c)
	}
	// negative grace days rejected.
	if c := bad(obj("name", "X", "priceCents", 100, "glCodeId", glCodeID(t, admin, "G"), "billingPeriod", "one_time", "spatialMode", "none",
		"renewalGraceDays", -1)); c != 400 {
		t.Fatalf("negative renewalGraceDays expected 400, got %d", c)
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

// TestPermitTypeSlugE2E exercises the permit-type slug: explicit slug round-trips, an omitted
// slug is derived from the name, a duplicate slug in the same tenant → 409, a malformed slug
// → 400, an update sets a new slug (200 + body), renaming WITHOUT a slug leaves it unchanged,
// and two different tenants may each use the same slug (per-tenant uniqueness via RLS).
func TestPermitTypeSlugE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	base := func(extra ...any) map[string]any {
		kv := []any{"priceCents", 0, "glCodeId", glCodeID(t, admin, "G"), "billingPeriod", "one_time", "spatialMode", "none"}
		return obj(append(kv, extra...)...)
	}
	type ptResp struct {
		Id   string `json:"id"`
		Name string `json:"name"`
		Slug string `json:"slug"`
	}

	// --- explicit slug round-trips ---
	var dock ptResp
	decode(t, admin.post("/api/v1/admin/permit-types", base("name", "Dock slip", "slug", "downtown-dock")), &dock)
	if dock.Id == "" || dock.Slug != "downtown-dock" {
		t.Fatalf("explicit slug: %+v", dock)
	}

	// --- omitted slug is derived from the name ---
	var derived ptResp
	decode(t, admin.post("/api/v1/admin/permit-types", base("name", "Kayak Rack #2")), &derived)
	if derived.Slug != "kayak-rack-2" {
		t.Fatalf("derived slug: want kayak-rack-2, got %q", derived.Slug)
	}

	// --- duplicate slug in the same tenant -> 409 ---
	if r := admin.post("/api/v1/admin/permit-types", base("name", "Another dock", "slug", "downtown-dock")); r.StatusCode != 409 {
		t.Fatalf("duplicate slug expected 409, got %d", r.StatusCode)
	}

	// --- malformed slug -> 400 ---
	if r := admin.post("/api/v1/admin/permit-types", base("name", "Bad", "slug", "Bad Slug!")); r.StatusCode != 400 {
		t.Fatalf("malformed slug expected 400, got %d", r.StatusCode)
	}

	// --- update sets a new slug -> 200 + body ---
	var updated ptResp
	r := putJSON(admin, "/api/v1/admin/permit-types/"+dock.Id, base("name", "Dock slip", "slug", "harbor-dock"))
	if r.StatusCode != 200 {
		t.Fatalf("update slug expected 200, got %d", r.StatusCode)
	}
	decode(t, r, &updated)
	if updated.Slug != "harbor-dock" {
		t.Fatalf("update slug: want harbor-dock, got %q", updated.Slug)
	}

	// --- rename WITHOUT a slug leaves it unchanged ---
	var renamed ptResp
	r = putJSON(admin, "/api/v1/admin/permit-types/"+dock.Id, base("name", "Renamed dock"))
	if r.StatusCode != 200 {
		t.Fatalf("rename expected 200, got %d", r.StatusCode)
	}
	decode(t, r, &renamed)
	if renamed.Name != "Renamed dock" || renamed.Slug != "harbor-dock" {
		t.Fatalf("rename without slug should keep slug harbor-dock: %+v", renamed)
	}

	// --- two different tenants may each use the same slug (per-tenant uniqueness) ---
	var gtid uuid.UUID
	if err := e.superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('gloucester','Gloucester') RETURNING id`).Scan(&gtid); err != nil {
		t.Fatalf("seed gloucester tenant: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO tenant_domains (tenant_id,hostname,is_primary) VALUES ($1,'gloucester.localhost',true)`, gtid); err != nil {
		t.Fatalf("seed gloucester domain: %v", err)
	}
	ghash, err := auth.Hash("adminpassword12")
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	// Unified identity: credential on the global identity, admin user is a membership.
	var glIdentity uuid.UUID
	if err := e.superPool.QueryRow(ctx,
		`INSERT INTO identities (email,password_hash,email_verified_at,display_name,status)
		 VALUES ('boss@gloucester.test',$1,now(),'GL Admin','active') RETURNING id`, ghash).Scan(&glIdentity); err != nil {
		t.Fatalf("seed gloucester identity: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO users (tenant_id,identity_id,email,role,status)
		 VALUES ($1,$2,'boss@gloucester.test','admin','active')`, gtid, glIdentity); err != nil {
		t.Fatalf("seed gloucester admin: %v", err)
	}
	gl := e.client(t, "gloucester.localhost")
	gl.ensureCSRF()
	if r := gl.post("/api/v1/auth/login", obj("email", "boss@gloucester.test", "password", "adminpassword12")); r.StatusCode != 200 {
		t.Fatalf("gloucester admin login: %d", r.StatusCode)
	}
	var glDock ptResp
	// 'downtown-dock' is taken in ptown but free in gloucester -> must succeed.
	// Gloucester must reference ITS OWN registry entry — the ptown id baked into base()
	// is RLS-invisible here (obj() lets the later duplicate key win).
	decode(t, gl.post("/api/v1/admin/permit-types", base("name", "Dock slip", "slug", "downtown-dock", "glCodeId", glCodeID(t, gl, "G"))), &glDock)
	if glDock.Id == "" || glDock.Slug != "downtown-dock" {
		t.Fatalf("cross-tenant same slug should succeed: %+v", glDock)
	}
}

// TestPermitTypeBySlugAdminE2E exercises GET /admin/permit-types/by-slug/{slug}: a known slug
// returns the full aggregate (name/slug/fields/spots match), an unknown slug → 404, and a
// non-admin (authenticated tenant user) → 403.
func TestPermitTypeBySlugAdminE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type ptAgg struct {
		Id     string `json:"id"`
		Name   string `json:"name"`
		Slug   string `json:"slug"`
		Fields []struct {
			Label string `json:"label"`
		} `json:"fields"`
		Spots []struct {
			Label string `json:"label"`
		} `json:"spots"`
	}

	var created ptAgg
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "slug", "kayak-rack", "priceCents", 12000, "glCodeId", glCodeID(t, admin, "4200-KAYAK"),
		"active", true, "billingPeriod", "monthly", "spatialMode", "spots",
		"fields", []any{obj("label", "Vessel color", "type", "text", "requirement", "required_to_submit")},
		"spots", []any{
			obj("label", "Slot 1", "geom", point(-70.181, 42.051)),
			obj("label", "Slot 2", "geom", point(-70.182, 42.051)),
		},
	)), &created)
	if created.Id == "" {
		t.Fatalf("create: %+v", created)
	}

	// --- known slug → full aggregate matching the create shape ---
	var got ptAgg
	r := admin.get("/api/v1/admin/permit-types/by-slug/kayak-rack")
	if r.StatusCode != 200 {
		t.Fatalf("by-slug expected 200, got %d", r.StatusCode)
	}
	decode(t, r, &got)
	if got.Id != created.Id || got.Name != "Kayak rack" || got.Slug != "kayak-rack" {
		t.Fatalf("by-slug aggregate mismatch: %+v", got)
	}
	if len(got.Fields) != 1 || got.Fields[0].Label != "Vessel color" {
		t.Fatalf("by-slug fields wrong: %+v", got.Fields)
	}
	if len(got.Spots) != 2 {
		t.Fatalf("by-slug spots wrong: %+v", got.Spots)
	}

	// --- unknown slug → 404 ---
	if r := admin.get("/api/v1/admin/permit-types/by-slug/does-not-exist"); r.StatusCode != 404 {
		t.Fatalf("unknown slug expected 404, got %d", r.StatusCode)
	}

	// --- non-admin (authenticated tenant user) → 403 ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	user.post("/api/v1/auth/register", obj("email", "plainslug@x.test", "password", "supersecret12"))
	if r := user.get("/api/v1/admin/permit-types/by-slug/kayak-rack"); r.StatusCode != 403 {
		t.Fatalf("non-admin by-slug expected 403, got %d", r.StatusCode)
	}
}

// TestMooringTypeBuilderE2E exercises the built-in Mooring permit type in the catalog
// builder: it can be edited (name/price) and round-trips spatialMode='mooring'; creating a
// NEW mooring type → 400; deleting the built-in mooring type → 409.
func TestMooringTypeBuilderE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type ptResp struct {
		Id          string `json:"id"`
		Name        string `json:"name"`
		PriceCents  int    `json:"priceCents"`
		SpatialMode string `json:"spatialMode"`
		Slug        string `json:"slug"`
	}

	// --- find the tenant's built-in Mooring type (spatialMode='mooring') ---
	var list []ptResp
	decode(t, admin.get("/api/v1/admin/permit-types"), &list)
	var mooring ptResp
	for _, p := range list {
		if p.SpatialMode == "mooring" {
			mooring = p
		}
	}
	if mooring.Id == "" {
		t.Fatalf("built-in mooring type not found in %+v", list)
	}

	// --- edit the built-in mooring type: change name + price, mode stays 'mooring' ---
	upd := obj(
		"name", "Seasonal mooring", "priceCents", 25000,
		"glCodeId", glCodeID(t, admin, "4000-MOORING"), "active", true, "billingPeriod", "seasonal",
		"spatialMode", "mooring",
	)
	var edited ptResp
	r := putJSON(admin, "/api/v1/admin/permit-types/"+mooring.Id, upd)
	if r.StatusCode != 200 {
		t.Fatalf("edit mooring type expected 200, got %d", r.StatusCode)
	}
	decode(t, r, &edited)
	if edited.Name != "Seasonal mooring" || edited.PriceCents != 25000 || edited.SpatialMode != "mooring" {
		t.Fatalf("edit mooring type not applied: %+v", edited)
	}

	// --- creating a NEW mooring type → 400 (only one built-in per tenant) ---
	if c := admin.post("/api/v1/admin/permit-types", obj(
		"name", "Another mooring", "priceCents", 100, "glCodeId", glCodeID(t, admin, "G"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "mooring",
	)).StatusCode; c != 400 {
		t.Fatalf("create mooring type expected 400, got %d", c)
	}

	// --- deleting the built-in mooring type → 409 ---
	if c := admin.del("/api/v1/admin/permit-types/" + mooring.Id).StatusCode; c != 409 {
		t.Fatalf("delete mooring type expected 409, got %d", c)
	}
}
