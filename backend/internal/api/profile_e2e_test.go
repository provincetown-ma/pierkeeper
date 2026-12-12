package api_test

import (
	"context"
	"testing"
)

// TestApplicantProfileE2E exercises the Phase-1 applicant-profile surface end-to-end: the
// admin profile-field schema read/save (requirement editable on a built-in; dup key → 400;
// non-admin → 403), the public field defs read (tenant host vs apex 404), the self-service
// /me/profile read+save (required validation, display_name sync from full_name), and the
// admin write of another user's profile (403 for non-admin, 204 for admin).
func TestApplicantProfileE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	const apex = ""

	type pField struct {
		Key         string         `json:"key"`
		Label       string         `json:"label"`
		Type        string         `json:"type"`
		Requirement string         `json:"requirement"`
		Options     []string       `json:"options"`
		Config      map[string]any `json:"config"`
		BuiltIn     bool           `json:"builtIn"`
	}
	type schema struct {
		Fields        []pField `json:"fields"`
		BuiltInFields []pField `json:"builtInFields"`
	}
	type myProfile struct {
		Fields []pField       `json:"fields"`
		Values map[string]any `json:"values"`
	}

	// ---- admin: GET /admin/profile-fields (4 seeded built-ins) ----
	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	var sc schema
	decode(t, admin.get("/api/v1/admin/profile-fields"), &sc)
	if len(sc.Fields) != 4 || len(sc.BuiltInFields) != 4 {
		t.Fatalf("expected 4 seeded + 4 catalog fields, got %d / %d", len(sc.Fields), len(sc.BuiltInFields))
	}
	byKey := map[string]pField{}
	for _, f := range sc.Fields {
		byKey[f.Key] = f
	}
	if byKey["mailing_address"].Type != "address" || byKey["mailing_address"].Requirement != "required_to_submit" {
		t.Fatalf("mailing_address: %+v", byKey["mailing_address"])
	}
	if byKey["phone"].Requirement != "optional" {
		t.Fatalf("phone should be optional: %+v", byKey["phone"])
	}

	// ---- admin: PUT /admin/profile-fields — make phone required + add a custom field ----
	saveBody := obj("fields", []any{
		obj("key", "full_name", "type", "text", "requirement", "required_to_submit", "builtIn", true),
		obj("key", "mailing_address", "type", "address", "requirement", "required_to_submit", "builtIn", true),
		obj("key", "phone", "type", "text", "requirement", "required_to_submit", "builtIn", true), // requirement edited
		obj("key", "seasonal_address", "type", "address", "requirement", "optional", "builtIn", true),
		obj("key", "emergency_contact", "label", "Emergency contact", "type", "text", "requirement", "optional", "builtIn", false),
		obj("key", "drivers_license", "label", "Drivers license", "type", "document", "requirement", "required_to_approve", "builtIn", false,
			"config", obj("acceptedTypes", []any{"pdf", "png"}, "expires", true)),
	})
	var saved schema
	if r := admin.put("/api/v1/admin/profile-fields", saveBody); r.StatusCode != 200 {
		t.Fatalf("save schema: %d", r.StatusCode)
	} else {
		decode(t, r, &saved)
	}
	savedByKey := map[string]pField{}
	for _, f := range saved.Fields {
		savedByKey[f.Key] = f
	}
	if savedByKey["phone"].Requirement != "required_to_submit" {
		t.Fatalf("phone requirement should now be required: %+v", savedByKey["phone"])
	}
	if _, ok := savedByKey["emergency-contact"]; !ok {
		t.Fatalf("custom field not saved, keys: %v", savedByKey)
	}
	// A custom document field saves (no 400) with its requirement + config round-tripped.
	dl := savedByKey["drivers-license"]
	if dl.Type != "document" || dl.Requirement != "required_to_approve" {
		t.Fatalf("document field not saved correctly: %+v", dl)
	}
	if dl.Config["expires"] != true {
		t.Fatalf("document field config not persisted: %+v", dl.Config)
	}

	// dup custom key → 400
	dupBody := obj("fields", []any{
		obj("key", "dock-note", "label", "Dock note", "type", "text", "requirement", "optional", "builtIn", false),
		obj("key", "dock-note", "label", "Dock note 2", "type", "text", "requirement", "optional", "builtIn", false),
	})
	if r := admin.put("/api/v1/admin/profile-fields", dupBody); r.StatusCode != 400 {
		t.Fatalf("dup key expected 400, got %d", r.StatusCode)
	}

	// Restore phone to optional so later boater saves don't trip on it.
	if r := admin.put("/api/v1/admin/profile-fields", obj("fields", []any{
		obj("key", "full_name", "type", "text", "requirement", "required_to_submit", "builtIn", true),
		obj("key", "mailing_address", "type", "address", "requirement", "required_to_submit", "builtIn", true),
		obj("key", "phone", "type", "text", "requirement", "optional", "builtIn", true),
		obj("key", "seasonal_address", "type", "address", "requirement", "optional", "builtIn", true),
	})); r.StatusCode != 200 {
		t.Fatalf("restore schema: %d", r.StatusCode)
	}

	// ---- public: GET /profile-fields (tenant 200; apex 404) ----
	anon := e.client(t, ptown)
	var pub struct {
		Fields []pField `json:"fields"`
	}
	pr := anon.get("/api/v1/profile-fields")
	if pr.StatusCode != 200 {
		t.Fatalf("public profile-fields tenant host: %d", pr.StatusCode)
	}
	decode(t, pr, &pub)
	if len(pub.Fields) != 4 {
		t.Fatalf("public fields want 4, got %d", len(pub.Fields))
	}
	apexC := e.client(t, apex)
	if r := apexC.get("/api/v1/profile-fields"); r.StatusCode != 404 {
		t.Fatalf("public profile-fields at apex expected 404, got %d", r.StatusCode)
	}

	// ---- boater: register + /me/profile ----
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", "boater@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}
	var mp myProfile
	decode(t, boater.get("/api/v1/me/profile"), &mp)
	if len(mp.Fields) != 4 || len(mp.Values) != 0 {
		t.Fatalf("initial me/profile: fields=%d values=%d", len(mp.Fields), len(mp.Values))
	}

	// PUT with a required field missing (mailing_address required) → 400
	if r := boater.put("/api/v1/me/profile", obj("values", obj("full_name", "Cap Ahab"))); r.StatusCode != 400 {
		t.Fatalf("save with missing required mailing_address expected 400, got %d", r.StatusCode)
	}

	// PUT complete → 200; values stored + display_name synced from full_name.
	full := obj("street", "1 Main St", "city", "Provincetown", "state", "MA", "zip", "02657")
	if r := boater.put("/api/v1/me/profile", obj("values", obj(
		"full_name", "Cap Ahab", "mailing_address", full, "phone", "508-555-1212",
	))); r.StatusCode != 200 {
		t.Fatalf("save complete profile expected 200, got %d", r.StatusCode)
	}
	decode(t, boater.get("/api/v1/me/profile"), &mp)
	if mp.Values["full_name"] != "Cap Ahab" {
		t.Fatalf("full_name not stored: %+v", mp.Values)
	}

	// display_name synced to the GLOBAL identity (not the per-municipality membership).
	var displayName string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT i.display_name FROM identities i JOIN identity_emails ie ON ie.identity_id=i.id WHERE ie.email='boater@ptown.test'`).Scan(&displayName); err != nil {
		t.Fatalf("read identity display_name: %v", err)
	}
	if displayName != "Cap Ahab" {
		t.Fatalf("display_name not synced: got %q", displayName)
	}

	// merge-not-blank: a partial save of just phone must NOT blank full_name/address.
	if r := boater.put("/api/v1/me/profile", obj("values", obj("phone", "617-555-9999"))); r.StatusCode != 200 {
		t.Fatalf("partial save expected 200, got %d", r.StatusCode)
	}
	decode(t, boater.get("/api/v1/me/profile"), &mp)
	if mp.Values["full_name"] != "Cap Ahab" || mp.Values["phone"] != "+16175559999" {
		t.Fatalf("merge-not-blank failed: %+v", mp.Values)
	}

	// ---- admin write of the boater's profile ----
	e.giveRecord(t, "boater@ptown.test")
	var boaterID string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT id FROM users WHERE tenant_id=$1 AND email='boater@ptown.test'`, e.tenantID).Scan(&boaterID); err != nil {
		t.Fatalf("read boater id: %v", err)
	}
	// non-admin (the boater) → 403
	if r := boater.put("/api/v1/admin/users/"+boaterID+"/profile", obj("values", obj("phone", "000"))); r.StatusCode != 403 {
		t.Fatalf("non-admin admin-profile write expected 403, got %d", r.StatusCode)
	}
	// The boater has a password, so only the boater changes the phone: the admin gets 409.
	if r := admin.put("/api/v1/admin/users/"+boaterID+"/profile", obj("values", obj("phone", "508-555-0000"))); r.StatusCode != 409 {
		t.Fatalf("admin phone change for a person with a password expected 409, got %d", r.StatusCode)
	}
	// admin → 204 (the same phone is not a change)
	if r := admin.put("/api/v1/admin/users/"+boaterID+"/profile", obj("values", obj("phone", "617-555-9999", "full_name", "Cap Ahab"))); r.StatusCode != 204 {
		t.Fatalf("admin profile write expected 204, got %d", r.StatusCode)
	}
	decode(t, boater.get("/api/v1/me/profile"), &mp)
	if mp.Values["phone"] != "+16175559999" {
		t.Fatalf("the phone must not change: %+v", mp.Values)
	}

	// non-admin schema read → 403
	if r := boater.get("/api/v1/admin/profile-fields"); r.StatusCode != 403 {
		t.Fatalf("non-admin schema read expected 403, got %d", r.StatusCode)
	}

	// ---- admin read of the boater's profile (schema + values) ----
	// non-admin (the boater) → 403
	if r := boater.get("/api/v1/admin/users/" + boaterID + "/profile"); r.StatusCode != 403 {
		t.Fatalf("non-admin admin-profile read expected 403, got %d", r.StatusCode)
	}
	// admin → 200 with the fields + the user's stored values.
	var adminView myProfile
	if r := admin.get("/api/v1/admin/users/" + boaterID + "/profile"); r.StatusCode != 200 {
		t.Fatalf("admin profile read expected 200, got %d", r.StatusCode)
	} else {
		decode(t, r, &adminView)
	}
	if len(adminView.Fields) != 4 {
		t.Fatalf("admin profile read: want 4 fields, got %d", len(adminView.Fields))
	}
	if adminView.Values["full_name"] != "Cap Ahab" {
		t.Fatalf("admin profile read: full_name not surfaced: %+v", adminView.Values)
	}
	if adminView.Values["phone"] != "+16175559999" {
		t.Fatalf("admin profile read: phone not surfaced: %+v", adminView.Values)
	}
	if ma, ok := adminView.Values["mailing_address"].(map[string]any); !ok || ma["city"] != "Provincetown" {
		t.Fatalf("admin profile read: mailing_address not surfaced: %+v", adminView.Values["mailing_address"])
	}
}

// TestProfileSensitiveFieldsE2E verifies that saving custom profile fields blocks Social Security
// numbers and credit card numbers with indexed field errors, allows ordinary harbor terms, and
// tolerates unchanged pre-existing fields already stored in the database.
func TestProfileSensitiveFieldsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	builtins := []any{
		obj("key", "full_name", "type", "text", "requirement", "required_to_submit", "builtIn", true),
		obj("key", "mailing_address", "type", "address", "requirement", "required_to_submit", "builtIn", true),
		obj("key", "phone", "type", "text", "requirement", "optional", "builtIn", true),
		obj("key", "seasonal_address", "type", "address", "requirement", "optional", "builtIn", true),
	}

	// Reject SSN label and key, and credit card / CVV labels with indexed field errors.
	for _, tc := range []struct {
		name  string
		field map[string]any
	}{
		{"SSN label", obj("key", "", "label", "SSN", "type", "text", "requirement", "optional", "builtIn", false)},
		{"SSN key with benign label", obj("key", "ssn", "label", "Tax ID", "type", "text", "requirement", "optional", "builtIn", false)},
		{"Credit card label", obj("key", "", "label", "Credit Card Number", "type", "text", "requirement", "optional", "builtIn", false)},
		{"CVV label", obj("key", "", "label", "CVV", "type", "text", "requirement", "optional", "builtIn", false)},
	} {
		var er struct{ Message, Field string }
		body := obj("fields", append(append([]any{}, builtins...), tc.field))
		decodeStatus(t, admin.put("/api/v1/admin/profile-fields", body), 400, &er)
		if er.Field != "field.4.label" || er.Message == "" {
			t.Fatalf("%s: want field=field.4.label, got %+v", tc.name, er)
		}
	}

	// Ordinary harbor field names must be allowed.
	benign := append(append([]any{}, builtins...),
		obj("key", "", "label", "Pass number", "type", "text", "requirement", "optional", "builtIn", false),
		obj("key", "", "label", "Driver's license", "type", "text", "requirement", "optional", "builtIn", false),
		obj("key", "", "label", "Harbor card", "type", "text", "requirement", "optional", "builtIn", false),
		obj("key", "", "label", "Credit balance", "type", "number", "requirement", "optional", "builtIn", false),
		obj("key", "", "label", "Association name", "type", "text", "requirement", "optional", "builtIn", false),
	)
	if r := admin.put("/api/v1/admin/profile-fields", obj("fields", benign)); r.StatusCode != 200 {
		t.Fatalf("benign fields expected 200, got %d", r.StatusCode)
	}

	// Pre-existing sensitive custom field in DB remains saveable when unchanged, while renaming it
	// or adding a new sensitive field is rejected.
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO profile_fields (tenant_id, field_key, label, field_type, requirement, options, config, position, built_in)
		 VALUES ($1, 'ssn', 'SSN', 'text', 'optional', '[]'::jsonb, '{}'::jsonb, 99, false)`, e.tenantID); err != nil {
		t.Fatalf("seed legacy ssn field: %v", err)
	}
	legacyKeep := append(append([]any{}, builtins...),
		obj("key", "ssn", "label", "SSN", "type", "text", "requirement", "required_to_submit", "builtIn", false),
		obj("key", "", "label", "Boat club", "type", "text", "requirement", "optional", "builtIn", false),
	)
	if r := admin.put("/api/v1/admin/profile-fields", obj("fields", legacyKeep)); r.StatusCode != 200 {
		t.Fatalf("saving with unchanged pre-existing field expected 200, got %d", r.StatusCode)
	}

	legacyRenamed := append(append([]any{}, builtins...),
		obj("key", "ssn", "label", "Credit card number", "type", "text", "requirement", "optional", "builtIn", false),
	)
	var er struct{ Message, Field string }
	decodeStatus(t, admin.put("/api/v1/admin/profile-fields", obj("fields", legacyRenamed)), 400, &er)
	if er.Field != "field.4.label" {
		t.Fatalf("renaming legacy field to sensitive expected field.4.label, got %+v", er)
	}
}
