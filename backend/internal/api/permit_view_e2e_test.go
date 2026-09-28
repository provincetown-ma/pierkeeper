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
	const ptown = "provincetown.localhost"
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
		AppliedAt      *string `json:"appliedAt"`
		PriceCents     *int    `json:"priceCents"`
		Location       *struct {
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
