package api_test

import (
	"context"
	"strings"
	"testing"
)

// TestPermitConditionsE2E exercises standard conditions on permit types and special
// conditions per permit across create/update, apply, grant (snapshot preservation +
// grant emails), direct issue (welcome email), conditional profile grants, and reads.
func TestPermitConditionsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	glID := glCodeID(t, admin, "7400-COND")

	// 1. Validation: > 5000 chars rejected with 400 + field standardConditions.
	tooLong := strings.Repeat("x", 5001)
	r := admin.post("/api/v1/admin/permit-types", obj(
		"name", "Too long", "priceCents", 1000, "glCodeId", glID, "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"standardConditions", tooLong,
	))
	if r.StatusCode != 400 {
		t.Fatalf("create too-long standardConditions: got %d, want 400", r.StatusCode)
	}
	var errResp struct {
		Message string `json:"message"`
		Field   string `json:"field"`
	}
	decode(t, r, &errResp)
	if errResp.Field != "standardConditions" {
		t.Fatalf("too-long field = %q, want standardConditions", errResp.Field)
	}

	// 2. Create permit type with multiline standardConditions (trimmed).
	var pt struct {
		ID                 string `json:"id"`
		Slug               string `json:"slug"`
		StandardConditions string `json:"standardConditions"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dinghy rack", "priceCents", 5000, "glCodeId", glID, "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"standardConditions", "  Display sticker.\nKeep aisle <clear>.  ",
	)), &pt)
	if pt.StandardConditions != "Display sticker.\nKeep aisle <clear>." {
		t.Fatalf("created standardConditions = %q", pt.StandardConditions)
	}

	// Verify GET /admin/permit-types/by-slug and GET /apply/permit-types/by-slug both surface it.
	var bySlugAdmin struct {
		StandardConditions string `json:"standardConditions"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types/by-slug/"+pt.Slug), &bySlugAdmin)
	if bySlugAdmin.StandardConditions != pt.StandardConditions {
		t.Fatalf("admin by-slug standardConditions = %q", bySlugAdmin.StandardConditions)
	}
	var bySlugApply struct {
		StandardConditions string `json:"standardConditions"`
	}
	decode(t, e.anon(t, ptown).get("/api/v1/apply/permit-types/by-slug/"+pt.Slug), &bySlugApply)
	if bySlugApply.StandardConditions != pt.StandardConditions {
		t.Fatalf("apply by-slug standardConditions = %q", bySlugApply.StandardConditions)
	}

	// 3. Customer applies -> application-phase PermitView shows standardConditions.
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "cond-boater@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	var app1 struct{ Id string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", pt.ID)), &app1)

	type viewDTO struct {
		Phase              string `json:"phase"`
		PermitNumber       string `json:"permitNumber"`
		Conditional        bool   `json:"conditional"`
		StandardConditions string `json:"standardConditions"`
		SpecialConditions  string `json:"specialConditions"`
	}
	var appView viewDTO
	decode(t, user.get("/api/v1/permits/view/"+app1.Id), &appView)
	if appView.Phase != "application" || appView.StandardConditions != pt.StandardConditions || appView.SpecialConditions != "" {
		t.Fatalf("application view = %+v", appView)
	}

	// 4. Grant validation: > 5000 chars specialConditions -> 400 field specialConditions.
	r = admin.post("/api/v1/admin/applications/"+app1.Id+"/grant", obj(
		"permitNumber", "DR-1",
		"specialConditions", tooLong,
	))
	if r.StatusCode != 400 {
		t.Fatalf("grant too-long specialConditions: got %d, want 400", r.StatusCode)
	}
	decode(t, r, &errResp)
	if errResp.Field != "specialConditions" {
		t.Fatalf("grant too-long field = %q, want specialConditions", errResp.Field)
	}

	// 5. Grant with specialConditions: snapshots standard_conditions + saves special_conditions, sends email.
	if r := admin.post("/api/v1/admin/applications/"+app1.Id+"/grant", obj(
		"permitNumber", "DR-1",
		"specialConditions", "  Bow in only.\nUse <lower> hook.  ",
	)); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}

	// Verify grant email includes both standard & special conditions, HTML-escaped.
	mails := e.mail.to("cond-boater@x.test")
	if len(mails) == 0 {
		t.Fatal("expected grant email")
	}
	lastMail := mails[len(mails)-1]
	for _, want := range []string{"Standard conditions:", "Display sticker.", "Keep aisle <clear>.", "Special conditions:", "Bow in only.", "Use <lower> hook."} {
		if !strings.Contains(lastMail.TextBody, want) {
			t.Fatalf("grant email text missing %q:\n%s", want, lastMail.TextBody)
		}
	}
	if strings.Contains(lastMail.HTMLBody, "<clear>") || strings.Contains(lastMail.HTMLBody, "<lower>") {
		t.Fatalf("grant email HTML was not escaped:\n%s", lastMail.HTMLBody)
	}
	if !strings.Contains(lastMail.HTMLBody, "Keep aisle &lt;clear&gt;.") || !strings.Contains(lastMail.HTMLBody, "Use &lt;lower&gt; hook.") {
		t.Fatalf("grant email HTML missing escaped conditions:\n%s", lastMail.HTMLBody)
	}

	// Verify granted PermitView (customer & admin), /permits/mine, /permits/{id}, and /admin/permits.
	var pv1 viewDTO
	decode(t, user.get("/api/v1/permits/view/DR-1"), &pv1)
	if pv1.StandardConditions != "Display sticker.\nKeep aisle <clear>." || pv1.SpecialConditions != "Bow in only.\nUse <lower> hook." {
		t.Fatalf("granted view (user) = %+v", pv1)
	}
	var pv1Admin viewDTO
	decode(t, admin.get("/api/v1/permits/view/DR-1"), &pv1Admin)
	if pv1Admin.StandardConditions != pv1.StandardConditions || pv1Admin.SpecialConditions != pv1.SpecialConditions {
		t.Fatalf("granted view (admin) = %+v", pv1Admin)
	}

	var mine []struct {
		ID                 string `json:"id"`
		PermitNumber       string `json:"permitNumber"`
		StandardConditions string `json:"standardConditions"`
		SpecialConditions  string `json:"specialConditions"`
	}
	decode(t, user.get("/api/v1/permits/mine"), &mine)
	if len(mine) != 1 || mine[0].StandardConditions != pv1.StandardConditions || mine[0].SpecialConditions != pv1.SpecialConditions {
		t.Fatalf("permits/mine = %+v", mine)
	}
	var detail struct {
		StandardConditions string `json:"standardConditions"`
		SpecialConditions  string `json:"specialConditions"`
	}
	decode(t, user.get("/api/v1/permits/"+mine[0].ID), &detail)
	if detail.StandardConditions != pv1.StandardConditions || detail.SpecialConditions != pv1.SpecialConditions {
		t.Fatalf("permits/{id} = %+v", detail)
	}

	// 6. Snapshot preservation: edit permit type's standardConditions later -> existing permit DR-1 MUST NOT change!
	// First verify PUT rejects too-long standardConditions with 400 + field standardConditions.
	r = admin.put("/api/v1/admin/permit-types/"+pt.ID, obj(
		"name", "Dinghy rack", "priceCents", 5000, "glCodeId", glID, "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"standardConditions", tooLong,
	))
	if r.StatusCode != 400 {
		t.Fatalf("update too-long standardConditions: got %d, want 400", r.StatusCode)
	}
	decode(t, r, &errResp)
	if errResp.Field != "standardConditions" {
		t.Fatalf("update too-long field = %q, want standardConditions", errResp.Field)
	}

	r = admin.put("/api/v1/admin/permit-types/"+pt.ID, obj(
		"name", "Dinghy rack", "priceCents", 5000, "glCodeId", glID, "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"standardConditions", "Updated rule v2.",
	))
	if r.StatusCode != 200 {
		t.Fatalf("update permit type: %d", r.StatusCode)
	}
	var pv1After viewDTO
	decode(t, user.get("/api/v1/permits/view/DR-1"), &pv1After)
	if pv1After.StandardConditions != "Display sticker.\nKeep aisle <clear>." {
		t.Fatalf("existing permit changed after permit type edit! got %q", pv1After.StandardConditions)
	}

	// A new grant after the edit snapshots the new standardConditions, and a $0 grant still sends grant email with conditions.
	var freePT struct{ ID string }
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Free pass", "priceCents", 0, "glCodeId", glID, "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"standardConditions", "No overnight tying.",
	)), &freePT)
	var appFree struct{ Id string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", freePT.ID)), &appFree)
	if r := admin.post("/api/v1/admin/applications/"+appFree.Id+"/grant", obj(
		"permitNumber", "FP-1",
		"specialConditions", "Valid weekends only.",
	)); r.StatusCode != 204 {
		t.Fatalf("grant free permit: %d", r.StatusCode)
	}
	mails = e.mail.to("cond-boater@x.test")
	freeMail := mails[len(mails)-1]
	if !strings.Contains(freeMail.TextBody, "No overnight tying.") || !strings.Contains(freeMail.TextBody, "Valid weekends only.") {
		t.Fatalf("free grant email missing conditions:\n%s", freeMail.TextBody)
	}

	// 7. Direct issue (/admin/permits/issue) with specialConditions + incomplete-profile conditional unchanged.
	// Too-long specialConditions rejected before creating anything.
	r = admin.post("/api/v1/admin/permits/issue", obj(
		"email", "walkin-cond@x.test", "name", "Walk In", "phone", "508-555-0188",
		"permitTypeId", pt.ID, "permitNumber", "DR-2", "payment", "waive",
		"specialConditions", tooLong,
	))
	if r.StatusCode != 400 {
		t.Fatalf("issue too-long specialConditions: got %d, want 400", r.StatusCode)
	}
	decode(t, r, &errResp)
	if errResp.Field != "specialConditions" {
		t.Fatalf("issue too-long field = %q, want specialConditions", errResp.Field)
	}

	// Issue directly to an incomplete-profile walk-in customer:
	// snapshots UPDATED standardConditions ("Updated rule v2."), saves specialConditions,
	// sets conditional=true (profile incomplete), and includes conditions in welcome email.
	var issued struct {
		PermitId       string `json:"permitId"`
		CustomerUserId string `json:"customerUserId"`
		Conditional    bool   `json:"conditional"`
	}
	r = admin.post("/api/v1/admin/permits/issue", obj(
		"email", "walkin-cond@x.test", "name", "Walk In", "phone", "508-555-0188",
		"permitTypeId", pt.ID, "permitNumber", "DR-2", "payment", "waive",
		"specialConditions", "  Top rack <only>.  ",
	))
	if r.StatusCode != 200 {
		t.Fatalf("issue permit: %d", r.StatusCode)
	}
	decode(t, r, &issued)
	if !issued.Conditional {
		t.Fatal("expected conditional=true for incomplete profile")
	}

	var pv2 viewDTO
	decode(t, admin.get("/api/v1/permits/view/DR-2"), &pv2)
	if !pv2.Conditional || pv2.StandardConditions != "Updated rule v2." || pv2.SpecialConditions != "Top rack <only>." {
		t.Fatalf("issued permit view = %+v", pv2)
	}

	walkMails := e.mail.to("walkin-cond@x.test")
	if len(walkMails) != 1 {
		t.Fatalf("expected 1 welcome email, got %d", len(walkMails))
	}
	if !strings.Contains(walkMails[0].TextBody, "Updated rule v2.") || !strings.Contains(walkMails[0].TextBody, "Top rack <only>.") {
		t.Fatalf("welcome email missing conditions:\n%s", walkMails[0].TextBody)
	}
	if strings.Contains(walkMails[0].HTMLBody, "<only>") {
		t.Fatalf("welcome email HTML not escaped:\n%s", walkMails[0].HTMLBody)
	}

	// Verify DB row has both standard_conditions, special_conditions, and conditional=true intact.
	var dbStd, dbSpec string
	var dbCond bool
	if err := e.superPool.QueryRow(ctx, `SELECT standard_conditions, special_conditions, conditional FROM permits WHERE id = $1`, issued.PermitId).
		Scan(&dbStd, &dbSpec, &dbCond); err != nil {
		t.Fatal(err)
	}
	if dbStd != "Updated rule v2." || dbSpec != "Top rack <only>." || !dbCond {
		t.Fatalf("db permit = (%q, %q, conditional=%v)", dbStd, dbSpec, dbCond)
	}

	// Verify /admin/permits includes standardConditions and specialConditions.
	var adminPermits []struct {
		PermitNumber       string `json:"permitNumber"`
		StandardConditions string `json:"standardConditions"`
		SpecialConditions  string `json:"specialConditions"`
	}
	decode(t, admin.get("/api/v1/admin/permits"), &adminPermits)
	foundDR2 := false
	for _, ap := range adminPermits {
		if ap.PermitNumber == "DR-2" {
			foundDR2 = true
			if ap.StandardConditions != "Updated rule v2." || ap.SpecialConditions != "Top rack <only>." {
				t.Fatalf("admin permits DR-2 = %+v", ap)
			}
		}
	}
	if !foundDR2 {
		t.Fatal("DR-2 not found in /admin/permits")
	}

	// Completing the walk-in customer's profile clears conditional while keeping conditions intact.
	if r := admin.put("/api/v1/admin/users/"+issued.CustomerUserId+"/profile", obj(
		"values", obj(
			"full_name", "Walk In",
			"mailing_address", obj("street", "1 Harbor Way", "city", "Provincetown", "state", "MA", "zip", "02657"),
		),
	)); r.StatusCode != 204 {
		t.Fatalf("complete customer profile: %d", r.StatusCode)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT standard_conditions, special_conditions, conditional FROM permits WHERE id = $1`, issued.PermitId).
		Scan(&dbStd, &dbSpec, &dbCond); err != nil {
		t.Fatal(err)
	}
	if dbStd != "Updated rule v2." || dbSpec != "Top rack <only>." || dbCond {
		t.Fatalf("after profile complete db permit = (%q, %q, conditional=%v)", dbStd, dbSpec, dbCond)
	}
}
