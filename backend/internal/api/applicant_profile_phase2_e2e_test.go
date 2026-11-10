package api_test

import (
	"context"
	"strings"
	"testing"
)

// TestApplyProfileEnforcementE2E covers Phase-2 Task 2.1: progressive profile capture at apply.
// The tenant's REQUIRED profile fields are enforced at submit (tenant-wide, for every permit
// type); the merged values land on the user; an anonymous apply mints an account whose
// display_name comes from full_name; a logged-in partial apply never blanks existing values;
// the mooring vessel intake is still required but phone is NOT.
func TestApplyProfileEnforcementE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}
	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}

	// The default seeded schema requires full_name + mailing_address.

	// --- anonymous mooring apply MISSING the required profile -> 400 ---
	anon := e.client(t, ptown)
	anon.ensureCSRF()
	if r := anon.post("/api/v1/applications", obj(
		"kind", "point", "point", point(-70.178, 42.046),
		"vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0),
		"applicant", obj("email", "incomplete@x.test"),
	)); r.StatusCode != 400 {
		t.Fatalf("apply missing required profile expected 400, got %d", r.StatusCode)
	}

	// --- anonymous apply WITH the required profile -> 200; account minted with display_name
	// from full_name + profile_values stored. Note: NO phone supplied (phone is no longer a
	// gate) and the profile carries it instead. ---
	var res struct{ Id, Status string }
	decode(t, anon.post("/api/v1/applications", obj(
		"kind", "point", "point", point(-70.178, 42.046),
		"vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0),
		"profile", obj(
			"full_name", "Queequeg Harpooner",
			"mailing_address", obj("street", "5 Wharf St", "city", "Provincetown", "state", "MA", "zip", "02657"),
			"phone", "508-555-0177",
		),
		"applicant", obj("email", "queequeg@x.test"),
	)), &res)
	if res.Status != "submitted" || res.Id == "" {
		t.Fatalf("apply with complete profile: %+v", res)
	}
	// display_name + profile are GLOBAL (identity-owned); read them off the identity linked to
	// the minted membership.
	var displayName, profileJSON, accountPhone string
	if err := e.superPool.QueryRow(ctx,
		`SELECT i.display_name, i.profile_values::text, COALESCE(i.phone, '') FROM identities i
		   JOIN users u ON u.identity_id = i.id
		  WHERE u.tenant_id=$1 AND u.email='queequeg@x.test'`,
		e.tenantID).Scan(&displayName, &profileJSON, &accountPhone); err != nil {
		t.Fatalf("read minted identity: %v", err)
	}
	// The profile phone is the phone of the account: one value, in E.164, not in profile_values.
	if accountPhone != "+15085550177" || strings.Contains(profileJSON, "555-0177") {
		t.Fatalf("phone must live in identities.phone only: %q %s", accountPhone, profileJSON)
	}
	if displayName != "Queequeg Harpooner" {
		t.Fatalf("anonymous display_name should come from full_name, got %q", displayName)
	}
	for _, want := range []string{"Queequeg Harpooner", "Wharf St"} {
		if !strings.Contains(profileJSON, want) {
			t.Fatalf("stored profile_values missing %q: %s", want, profileJSON)
		}
	}

	// --- a phone that is not a phone number -> 400 ---
	if r := anon.post("/api/v1/applications", obj(
		"kind", "point", "point", point(-70.178, 42.046),
		"vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0),
		"profile", obj(
			"full_name", "Bad Phone",
			"mailing_address", obj("street", "5 Wharf St", "city", "Provincetown", "state", "MA", "zip", "02657"),
			"phone", "555-7777",
		),
		"applicant", obj("email", "badphone@x.test"),
	)); r.StatusCode != 400 {
		t.Fatalf("apply with a bad phone expected 400, got %d", r.StatusCode)
	}

	// --- mooring apply with a COMPLETE profile but MISSING the vessel intake -> 400 (vessel
	// still required; phone NOT). ---
	if r := anon.post("/api/v1/applications", obj(
		"kind", "point", "point", point(-70.178, 42.047),
		"profile", obj(
			"full_name", "No Vessel",
			"mailing_address", obj("street", "9 Dock Rd", "city", "Provincetown", "state", "MA", "zip", "02657"),
		),
		"applicant", obj("email", "novessel@x.test"),
	)); r.StatusCode != 400 {
		t.Fatalf("mooring apply missing vessel expected 400, got %d", r.StatusCode)
	}

	// --- logged-in partial apply never blanks existing profile values ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "loggedin@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user) // full_name=Test Applicant + mailing_address
	// Apply supplying only phone (a non-required field); must NOT blank full_name/mailing_address.
	var lres struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj(
		// A DISTINCT point from the queequeg apply above: that submit now reserves an
		// applied_for placeholder mooring at (-70.178,42.046), so a second point app there would
		// be rejected too_close_to_mooring. Place this one well clear of it.
		"kind", "point", "point", point(-70.184, 42.054),
		"vessel", obj("name", "Pequod", "type", "powerboat", "loaFt", 30.0),
		"profile", obj("phone", "508-555-2222"),
	)), &lres)
	if lres.Status != "submitted" {
		t.Fatalf("logged-in apply: %+v", lres)
	}
	var loggedProfile string
	if err := e.superPool.QueryRow(ctx,
		`SELECT i.profile_values::text || COALESCE(i.phone, '') FROM identities i JOIN users u ON u.identity_id = i.id
		  WHERE u.tenant_id=$1 AND u.email='loggedin@x.test'`,
		e.tenantID).Scan(&loggedProfile); err != nil {
		t.Fatalf("read logged-in global profile: %v", err)
	}
	for _, want := range []string{"Test Applicant", "+15085552222", "Main St"} {
		if !strings.Contains(loggedProfile, want) {
			t.Fatalf("logged-in partial apply blanked something; profile=%s (missing %q)", loggedProfile, want)
		}
	}
}

// TestConditionalGrantE2E covers Phase-2 Task 2.2: a grant on a holder whose REQUIRED profile
// is incomplete is refused without conditional (409); with conditional it mints a permit
// marked conditional that STILL counts toward capacity; a grant on a complete profile is
// non-conditional; the permit_fee charge is still raised on a conditional grant; and the
// holder completing their profile auto-clears the conditional flag.
func TestConditionalGrantE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type field struct {
		ID string `json:"id"`
	}
	type permitType struct {
		ID     string  `json:"id"`
		Fields []field `json:"fields"`
	}
	// A priced none-mode type with fixed capacity 1 (so we can prove a conditional permit
	// still counts toward capacity) and one required text field.
	var pt permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Beach sticker", "priceCents", 5000, "glCodeId", glCodeID(t, admin, "4300-BEACH"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"waitlistMode", "none", "capacityMode", "fixed", "capacity", 1,
		"fields", []any{obj("label", "Plate", "type", "text", "requirement", "required_to_submit")},
	)), &pt)
	if pt.ID == "" || len(pt.Fields) != 1 {
		t.Fatalf("create type: %+v", pt)
	}
	plate := pt.Fields[0].ID

	// A registered user who completes their profile, applies, then — before grant — the admin
	// adds a NEW required profile field the user lacks, so the holder's profile is incomplete
	// at grant time.
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "holder@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	var app struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj(
		"permitTypeId", pt.ID, "fieldValues", obj(plate, "ABC-123"),
	)), &app)
	if app.Status != "submitted" || app.Id == "" {
		t.Fatalf("apply: %+v", app)
	}

	// Admin adds a NEW required profile field (boat-registration) → the holder is now missing
	// a required value (incomplete profile) at grant time.
	if r := admin.put("/api/v1/admin/profile-fields", obj("fields", []any{
		obj("key", "full_name", "type", "text", "requirement", "required_to_submit", "builtIn", true),
		obj("key", "mailing_address", "type", "address", "requirement", "required_to_submit", "builtIn", true),
		obj("key", "phone", "type", "text", "requirement", "optional", "builtIn", true),
		obj("key", "seasonal_address", "type", "address", "requirement", "optional", "builtIn", true),
		obj("key", "boat-registration", "label", "Boat registration", "type", "text", "requirement", "required_to_submit", "builtIn", false),
	})); r.StatusCode != 200 {
		t.Fatalf("add required field: %d", r.StatusCode)
	}

	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
		t.Fatalf("approve: %d", r.StatusCode)
	}

	// --- grant WITHOUT conditional on an incomplete profile -> 409 ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "BEACH-1")); r.StatusCode != 409 {
		t.Fatalf("non-conditional grant on incomplete profile expected 409, got %d", r.StatusCode)
	}

	// --- grant WITH conditional -> 204; permit created conditional=true ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "BEACH-1", "conditional", true)); r.StatusCode != 204 {
		t.Fatalf("conditional grant expected 204, got %d", r.StatusCode)
	}
	var conditional bool
	var permitStatus string
	if err := e.superPool.QueryRow(ctx,
		`SELECT conditional, status FROM permits WHERE application_id=$1`, app.Id).Scan(&conditional, &permitStatus); err != nil {
		t.Fatalf("permit lookup: %v", err)
	}
	if !conditional || permitStatus != "active" {
		t.Fatalf("conditional permit wrong: conditional=%v status=%q", conditional, permitStatus)
	}

	// The permit_fee charge IS raised on a conditional grant.
	var chargeCount int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM charges WHERE kind='permit_fee' AND amount_cents=5000
		 AND holder_user_id=(SELECT id FROM users WHERE tenant_id=$1 AND email='holder@x.test')`,
		e.tenantID).Scan(&chargeCount); err != nil {
		t.Fatalf("charge lookup: %v", err)
	}
	if chargeCount != 1 {
		t.Fatalf("expected 1 permit_fee charge on conditional grant, got %d", chargeCount)
	}

	// The conditional permit STILL counts toward capacity: a SECOND applicant for this fixed-1
	// type is now sold out (409). (Sold = active permits, and a conditional permit is active.)
	user2 := e.client(t, ptown)
	user2.ensureCSRF()
	if r := user2.post("/api/v1/auth/register", obj("email", "second@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register second: %d", r.StatusCode)
	}
	// boat-registration is now REQUIRED, so user2 needs a fully complete profile to clear the
	// apply gate (and thus reach the sold-out check rather than the profile gate).
	if r := user2.put("/api/v1/me/profile", obj("values", obj(
		"full_name", "Second Boater",
		"mailing_address", obj("street", "7 Pier Rd", "city", "Provincetown", "state", "MA", "zip", "02657"),
		"boat-registration", "REG-SECOND",
	))); r.StatusCode != 200 {
		t.Fatalf("complete user2 profile: %d", r.StatusCode)
	}
	if r := user2.post("/api/v1/applications", obj(
		"permitTypeId", pt.ID, "fieldValues", obj(plate, "XYZ-999"),
	)); r.StatusCode != 409 {
		t.Fatalf("second apply on a fixed-1 type with a conditional permit should be sold-out 409, got %d", r.StatusCode)
	}

	// --- auto-clear: the holder completes the now-required boat-registration → their
	// conditional permit flips to conditional=false. ---
	if r := user.put("/api/v1/me/profile", obj("values", obj("boat-registration", "REG-12345"))); r.StatusCode != 200 {
		t.Fatalf("complete profile expected 200, got %d", r.StatusCode)
	}
	if err := e.superPool.QueryRow(ctx,
		`SELECT conditional FROM permits WHERE application_id=$1`, app.Id).Scan(&conditional); err != nil {
		t.Fatalf("permit re-lookup: %v", err)
	}
	if conditional {
		t.Fatalf("conditional should auto-clear after the holder completes their profile")
	}

	// --- conditional surfaced in reads: GET /admin/permits shows conditional=false now ---
	type apiPermit struct {
		PermitNumber string `json:"permitNumber"`
		Conditional  bool   `json:"conditional"`
	}
	var permits []apiPermit
	decode(t, admin.get("/api/v1/admin/permits"), &permits)
	var seen bool
	for _, p := range permits {
		if p.PermitNumber == "BEACH-1" {
			seen = true
			if p.Conditional {
				t.Fatalf("admin/permits should show conditional=false after auto-clear")
			}
		}
	}
	if !seen {
		t.Fatalf("BEACH-1 not found in /admin/permits")
	}

	// --- complete-profile grant is non-conditional: a fresh holder with a complete profile
	// (incl. boat-registration) granted normally → conditional=false. Make a 2nd type (so
	// capacity isn't a blocker). ---
	var pt2 permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dinghy tag", "priceCents", 0, "glCodeId", glCodeID(t, admin, "4400-DINGHY"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"waitlistMode", "none", "capacityMode", "unlimited", "capacity", 0,
		"fields", []any{obj("label", "Color", "type", "text", "requirement", "optional")},
	)), &pt2)
	if pt2.ID == "" {
		t.Fatalf("create type2: %+v", pt2)
	}
	complete := e.client(t, ptown)
	complete.ensureCSRF()
	if r := complete.post("/api/v1/auth/register", obj("email", "complete@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register complete: %d", r.StatusCode)
	}
	// Complete ALL required fields including boat-registration.
	if r := complete.put("/api/v1/me/profile", obj("values", obj(
		"full_name", "Fully Complete",
		"mailing_address", obj("street", "2 Bay St", "city", "Provincetown", "state", "MA", "zip", "02657"),
		"boat-registration", "REG-COMPLETE",
	))); r.StatusCode != 200 {
		t.Fatalf("complete profile (all required): %d", r.StatusCode)
	}
	var app2 struct{ Id string }
	decode(t, complete.post("/api/v1/applications", obj("permitTypeId", pt2.ID, "fieldValues", obj())), &app2)
	if app2.Id == "" {
		t.Fatalf("apply2 returned no id")
	}
	if r := admin.post("/api/v1/admin/applications/"+app2.Id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
		t.Fatalf("approve2: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/applications/"+app2.Id+"/grant", obj("permitNumber", "DINGHY-1")); r.StatusCode != 204 {
		t.Fatalf("grant complete-profile app expected 204, got %d", r.StatusCode)
	}
	var cond2 bool
	if err := e.superPool.QueryRow(ctx,
		`SELECT conditional FROM permits WHERE application_id=$1`, app2.Id).Scan(&cond2); err != nil {
		t.Fatalf("permit2 lookup: %v", err)
	}
	if cond2 {
		t.Fatalf("complete-profile grant should be non-conditional (conditional=false)")
	}

	// --- AdminApplicationDetail surfaces applicant.profileValues + profileComplete ---
	var detail map[string]any
	decode(t, admin.get("/api/v1/admin/applications/"+app2.Id), &detail)
	apMap, _ := detail["applicant"].(map[string]any)
	if apMap == nil {
		t.Fatalf("detail missing applicant: %v", detail)
	}
	if apMap["profileComplete"] != true {
		t.Fatalf("detail applicant.profileComplete should be true, got %v", apMap["profileComplete"])
	}
	pv, _ := apMap["profileValues"].(map[string]any)
	if pv == nil || pv["full_name"] != "Fully Complete" {
		t.Fatalf("detail applicant.profileValues wrong: %v", apMap["profileValues"])
	}
}
