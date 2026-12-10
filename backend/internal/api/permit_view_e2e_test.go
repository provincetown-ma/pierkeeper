package api_test

import (
	"context"
	"strings"
	"testing"
)

// TestPermitViewE2E exercises GET /permits/view/{key} — the read-only permit show page.
// Granted phase: resolve by permit number, by permit UUID, and by the source application UUID;
// holder sees own, admin sees any (with holderEmail + approvedByName), a stranger → 404. Charges
// + balance + location surface. Application phase: an ungranted application resolves by its UUID
// (phase=application, reference set). Unauthenticated → 401.
func TestPermitViewE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// A priced none-mode type (so a grant raises an owed permit_fee charge).
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dock slip", "priceCents", 5000, "glCodeId", glCodeID(t, admin, "7200-SLIP"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)
	if pt.ID == "" || len(pt.Fields) != 1 {
		t.Fatalf("create type: %+v", pt)
	}

	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "viewer@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	// --- application phase: apply, do NOT grant yet ---
	var app struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &app)
	if app.Id == "" {
		t.Fatalf("apply: empty id")
	}

	type permitView struct {
		Phase          string  `json:"phase"`
		PermitId       *string `json:"permitId"`
		ApplicationId  *string `json:"applicationId"`
		Reference      *string `json:"reference"`
		PermitTypeName string  `json:"permitTypeName"`
		PermitNumber   *string `json:"permitNumber"`
		Status         string  `json:"status"`
		HolderName     *string `json:"holderName"`
		HolderEmail    *string `json:"holderEmail"`
		ApprovedByName *string `json:"approvedByName"`
		BalanceCents   int     `json:"balanceCents"`
		AppliedAt        *string `json:"appliedAt"`
		PriceCents       *int    `json:"priceCents"`
		WaitlistPosition *int    `json:"waitlistPosition"`
		WaitlistSize     *int    `json:"waitlistSize"`
		Location         *struct {
			Kind string `json:"kind"`
		} `json:"location"`
		Charges []struct {
			Kind   string `json:"kind"`
			Status string `json:"status"`
		} `json:"charges"`
	}

	// Holder views the in-progress application by its UUID → phase=application, reference set.
	var pvApp permitView
	r := user.get("/api/v1/permits/view/" + app.Id)
	if r.StatusCode != 200 {
		t.Fatalf("view application phase: %d", r.StatusCode)
	}
	decode(t, r, &pvApp)
	if pvApp.Phase != "application" {
		t.Fatalf("application-phase view: phase=%q want application", pvApp.Phase)
	}
	if pvApp.Reference == nil || *pvApp.Reference == "" {
		t.Fatalf("application-phase view: missing reference")
	}
	if pvApp.PermitId != nil {
		t.Fatalf("application-phase view: permitId should be null")
	}
	// Enrichments: the application date is set and the type's price (the expected cost) rides along.
	if pvApp.AppliedAt == nil || *pvApp.AppliedAt == "" {
		t.Fatalf("application-phase view: missing appliedAt")
	}
	if pvApp.PriceCents == nil || *pvApp.PriceCents != 5000 {
		t.Fatalf("application-phase view: priceCents=%v want 5000", pvApp.PriceCents)
	}
	if pvApp.WaitlistPosition != nil || pvApp.WaitlistSize != nil {
		t.Fatalf("submitted application must omit waitlist position/size, got (%v, %v)", pvApp.WaitlistPosition, pvApp.WaitlistSize)
	}

	// --- grant → granted phase ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "PV-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}
	var permitID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM permits WHERE application_id=$1`, app.Id).Scan(&permitID); err != nil {
		t.Fatalf("query permit: %v", err)
	}

	// Holder resolves by permit NUMBER.
	var pv permitView
	r = user.get("/api/v1/permits/view/PV-1")
	if r.StatusCode != 200 {
		t.Fatalf("view by number (holder): %d", r.StatusCode)
	}
	decode(t, r, &pv)
	if pv.Phase != "granted" {
		t.Fatalf("by-number view: phase=%q want granted", pv.Phase)
	}
	if pv.PermitNumber == nil || *pv.PermitNumber != "PV-1" {
		t.Fatalf("by-number view: permitNumber=%v want PV-1", pv.PermitNumber)
	}
	if pv.Status != "active" {
		t.Fatalf("by-number view: status=%q want active", pv.Status)
	}
	if pv.Location == nil || pv.Location.Kind != "none" {
		t.Fatalf("by-number view: location=%v want kind none", pv.Location)
	}
	if pv.BalanceCents != 5000 {
		t.Fatalf("by-number view: balanceCents=%d want 5000", pv.BalanceCents)
	}
	if len(pv.Charges) != 1 || pv.Charges[0].Kind != "permit_fee" || pv.Charges[0].Status != "owed" {
		t.Fatalf("by-number view: charges=%+v", pv.Charges)
	}
	if pv.WaitlistPosition != nil || pv.WaitlistSize != nil {
		t.Fatalf("granted permit must omit waitlist position/size, got (%v, %v)", pv.WaitlistPosition, pv.WaitlistSize)
	}

	// Holder resolves by permit UUID, and by the source application UUID → both granted.
	for _, key := range []string{permitID, app.Id} {
		r := user.get("/api/v1/permits/view/" + key)
		if r.StatusCode != 200 {
			t.Fatalf("view by key %q (holder): %d", key, r.StatusCode)
		}
		var got permitView
		decode(t, r, &got)
		if got.Phase != "granted" || got.PermitId == nil {
			t.Fatalf("view by key %q: phase=%q permitId=%v want granted permit", key, got.Phase, got.PermitId)
		}
	}

	// Admin sees any permit, with holderEmail + the approving admin's name.
	var pvAdmin permitView
	r = admin.get("/api/v1/permits/view/PV-1")
	if r.StatusCode != 200 {
		t.Fatalf("view by number (admin): %d", r.StatusCode)
	}
	decode(t, r, &pvAdmin)
	if pvAdmin.HolderEmail == nil || *pvAdmin.HolderEmail != "viewer@x.test" {
		t.Fatalf("admin view: holderEmail=%v want viewer@x.test", pvAdmin.HolderEmail)
	}
	if pvAdmin.ApprovedByName == nil || *pvAdmin.ApprovedByName != "Boss Admin" {
		t.Fatalf("admin view: approvedByName=%v want Boss Admin", pvAdmin.ApprovedByName)
	}

	// A stranger (a different boater) → 404 (no leak).
	stranger := e.client(t, ptown)
	stranger.ensureCSRF()
	if r := stranger.post("/api/v1/auth/register", obj("email", "stranger@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register stranger: %d", r.StatusCode)
	}
	if r := stranger.get("/api/v1/permits/view/PV-1"); r.StatusCode != 404 {
		t.Fatalf("stranger view want 404, got %d", r.StatusCode)
	}

	// Unauthenticated → 401.
	anon := e.client(t, ptown)
	anon.ensureCSRF()
	if r := anon.get("/api/v1/permits/view/PV-1"); r.StatusCode != 401 {
		t.Fatalf("anon view want 401, got %d", r.StatusCode)
	}

	// Unknown key → 404.
	if r := user.get("/api/v1/permits/view/NOPE-9999"); r.StatusCode != 404 {
		t.Fatalf("unknown key want 404, got %d", r.StatusCode)
	}

	// Granting a SECOND permit with the same number → 409 (the partial unique index, migration 0058).
	var app2 struct{ Id string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "two"))), &app2)
	if app2.Id == "" {
		t.Fatalf("apply2: empty id")
	}
	// The 409 must SAY it was the permit number. Four different refusals share this status,
	// so a bare one made the web guess "incomplete profile" and sent a harbormaster to check
	// a profile that was already complete.
	dup := admin.post("/api/v1/admin/applications/"+app2.Id+"/grant", obj("permitNumber", "PV-1"))
	if dup.StatusCode != 409 {
		t.Fatalf("grant duplicate number want 409, got %d", dup.StatusCode)
	}
	var refusal struct {
		Message string  `json:"message"`
		Field   *string `json:"field"`
	}
	decode(t, dup, &refusal)
	if !strings.Contains(strings.ToLower(refusal.Message), "permit number") {
		t.Fatalf("409 must name the permit number as the cause, got %q", refusal.Message)
	}
	if refusal.Field == nil || *refusal.Field != "permitNumber" {
		t.Fatalf("409 must point at the permitNumber input, got %v", refusal.Field)
	}
}

// TestPermitViewWaitlistPositionE2E verifies waitlistPosition and waitlistSize on GET /permits/view/{key}
// for waitlisted and offered applications (both holder and admin), omission for submitted, approved,
// withdrawn, and granted records, and cross-tenant isolation.
func TestPermitViewWaitlistPositionE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	const glou = "glou"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	var pt struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dinghy rack", "priceCents", 2500, "glCodeId", glCodeID(t, admin, "7100-DINGHY"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"waitlistMode", "always", "capacityMode", "unlimited",
	)), &pt)
	if pt.ID == "" {
		t.Fatalf("create dinghy type: empty id")
	}

	mkUser := func(tenant, email string) *client {
		c := e.client(t, tenant)
		c.ensureCSRF()
		if r := c.post("/api/v1/auth/register", obj("email", email, "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
			t.Fatalf("register %s: %d", email, r.StatusCode)
		}
		completeProfile(t, c)
		return c
	}

	userA := mkUser(ptown, "waitA@x.test")
	userB := mkUser(ptown, "waitB@x.test")

	var appA, appB struct{ Id string }
	decode(t, userA.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj())), &appA)
	decode(t, userB.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj())), &appB)

	type viewPos struct {
		Phase            string `json:"phase"`
		Status           string `json:"status"`
		WaitlistPosition *int   `json:"waitlistPosition"`
		WaitlistSize     *int   `json:"waitlistSize"`
	}
	assertViewPos := func(c *client, key, wantStatus string, wantPos, wantSize int) {
		t.Helper()
		r := c.get("/api/v1/permits/view/" + key)
		if r.StatusCode != 200 {
			t.Fatalf("GET /permits/view/%s: %d", key, r.StatusCode)
		}
		var got viewPos
		decode(t, r, &got)
		if got.Status != wantStatus {
			t.Fatalf("view %s status=%q want %q", key, got.Status, wantStatus)
		}
		if got.WaitlistPosition == nil || got.WaitlistSize == nil || *got.WaitlistPosition != wantPos || *got.WaitlistSize != wantSize {
			t.Fatalf("view %s pos/size=(%v,%v) want (%d,%d)", key, got.WaitlistPosition, got.WaitlistSize, wantPos, wantSize)
		}
	}
	assertNoPos := func(c *client, key, wantStatus string) {
		t.Helper()
		r := c.get("/api/v1/permits/view/" + key)
		if r.StatusCode != 200 {
			t.Fatalf("GET /permits/view/%s: %d", key, r.StatusCode)
		}
		var got viewPos
		decode(t, r, &got)
		if got.Status != wantStatus {
			t.Fatalf("view %s status=%q want %q", key, got.Status, wantStatus)
		}
		if got.WaitlistPosition != nil || got.WaitlistSize != nil {
			t.Fatalf("view %s status=%q must omit waitlist position/size, got (%v,%v)", key, wantStatus, got.WaitlistPosition, got.WaitlistSize)
		}
	}

	// Both holder and admin see #1 of 2 and #2 of 2 while waitlisted.
	assertViewPos(userA, appA.Id, "waitlisted", 1, 2)
	assertViewPos(admin, appA.Id, "waitlisted", 1, 2)
	assertViewPos(userB, appB.Id, "waitlisted", 2, 2)
	assertViewPos(admin, appB.Id, "waitlisted", 2, 2)

	// Offer next → A is offered, still #1 of 2 for both holder and admin.
	if r := admin.post("/api/v1/admin/permit-types/"+pt.ID+"/offer-next", nil); r.StatusCode != 204 {
		t.Fatalf("offer-next: %d", r.StatusCode)
	}
	assertViewPos(userA, appA.Id, "offered", 1, 2)
	assertViewPos(admin, appA.Id, "offered", 1, 2)

	// B withdraws → waitlistPosition/waitlistSize become nil on B, and A becomes #1 of 1.
	if r := userB.post("/api/v1/applications/"+appB.Id+"/withdraw", nil); r.StatusCode != 204 {
		t.Fatalf("withdraw B: %d", r.StatusCode)
	}
	assertNoPos(userB, appB.Id, "withdrawn")
	assertNoPos(admin, appB.Id, "withdrawn")
	assertViewPos(userA, appA.Id, "offered", 1, 1)

	// A accepts offer → granted (none-mode) → waitlistPosition/waitlistSize become nil.
	if r := userA.post("/api/v1/applications/"+appA.Id+"/accept-offer", nil); r.StatusCode != 204 {
		t.Fatalf("accept A: %d", r.StatusCode)
	}
	assertNoPos(userA, appA.Id, "active")
	assertNoPos(admin, appA.Id, "active")

	// Mooring waitlist offer-accept lands in `approved`, which must also omit waitlist position.
	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main Harbor", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	fieldPoly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.185, 42.045}, {-70.175, 42.045}, {-70.175, 42.055}, {-70.185, 42.055}, {-70.185, 42.045}}}}
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}
	var mooringTypeID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM permit_types WHERE tenant_id = $1 AND spatial_mode = 'mooring' LIMIT 1`, e.tenantID).Scan(&mooringTypeID); err != nil {
		t.Fatalf("find mooring type: %v", err)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE permit_types SET waitlist_mode = 'always' WHERE id = $1`, mooringTypeID); err != nil {
		t.Fatalf("set mooring waitlist_mode: %v", err)
	}
	var mooringApp struct{ Id string }
	decode(t, userA.post("/api/v1/applications", obj(
		"permitTypeId", mooringTypeID,
		"kind", "point",
		"point", obj("type", "Point", "coordinates", []any{-70.178, 42.046}),
		"phone", "555-0100",
		"vessel", obj("name", "Pip", "type", "sailboat", "loaFt", 22.0),
	)), &mooringApp)
	if mooringApp.Id == "" {
		t.Fatalf("mooring apply failed")
	}
	assertViewPos(userA, mooringApp.Id, "waitlisted", 1, 1)
	if r := admin.post("/api/v1/admin/applications/"+mooringApp.Id+"/offer", nil); r.StatusCode != 204 {
		t.Fatalf("offer mooring app: %d", r.StatusCode)
	}
	assertViewPos(userA, mooringApp.Id, "offered", 1, 1)
	if r := userA.post("/api/v1/applications/"+mooringApp.Id+"/accept-offer", nil); r.StatusCode != 204 {
		t.Fatalf("accept mooring offer: %d", r.StatusCode)
	}
	assertNoPos(userA, mooringApp.Id, "approved")
	assertNoPos(admin, mooringApp.Id, "approved")

	// Cross-tenant isolation: a second town's waitlisted application does not leak into ptown
	// and cannot be viewed from ptown.
	var gtid, glouTypeID string
	if err := e.superPool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('glou', 'Gloucester') RETURNING id::text`).Scan(&gtid); err != nil {
		t.Fatalf("seed glou: %v", err)
	}
	if err := e.superPool.QueryRow(ctx,
		`WITH g AS (
		   INSERT INTO gl_codes (tenant_id, code) VALUES ($1,'7400-GL')
		   ON CONFLICT (tenant_id, code) WHERE removed_at IS NULL DO UPDATE SET code = EXCLUDED.code RETURNING id
		 )
		 INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code_id, active, billing_period, spatial_mode, waitlist_mode, capacity_mode)
		 SELECT $1, 'Dinghy rack', 'dinghy-rack', '', 0, g.id, true, 'seasonal', 'none', 'always', 'unlimited' FROM g RETURNING id::text`,
		gtid).Scan(&glouTypeID); err != nil {
		t.Fatalf("seed glou type: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO profile_fields (tenant_id, field_key, label, field_type, requirement, options, position, built_in) VALUES
		 ($1,'full_name','Full name','text','required_to_submit','[]',0,true),
		 ($1,'mailing_address','Mailing address','address','required_to_submit','[]',1,true)`,
		gtid); err != nil {
		t.Fatalf("seed glou profile schema: %v", err)
	}
	glouUser := mkUser(glou, "glouwait@x.test")
	var glouApp struct{ Id string }
	decode(t, glouUser.post("/api/v1/applications", obj("permitTypeId", glouTypeID, "fieldValues", obj())), &glouApp)
	assertViewPos(glouUser, glouApp.Id, "waitlisted", 1, 1)
	if r := admin.get("/api/v1/permits/view/" + glouApp.Id); r.StatusCode != 404 {
		t.Fatalf("ptown admin cross-tenant view want 404, got %d", r.StatusCode)
	}
	if r := userA.get("/api/v1/permits/view/" + glouApp.Id); r.StatusCode != 404 {
		t.Fatalf("ptown user cross-tenant view want 404, got %d", r.StatusCode)
	}
}
