package api_test

import (
	"context"
	"testing"
)

// TestPermitRenewalE2E exercises boater self-renewal (slice 2b): a holder renews a renewable,
// in-window permit → POST /permits/{id}/renew extends the term, CLEARS the permit number (→
// pending, counted by pending-count), and raises a renewal permit_fee charge; the HM then
// assigns the new number via the existing assign-number flow. Renew by a non-holder → 404;
// renew a non-renewable type → 409.
func TestPermitRenewalE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// A renewable none-mode type with calendar_year_end expiry + a 30-day grace and a price (so
	// a renewal charge is raised). The grant lands period_end = Dec 31 of the grant year, which is
	// in the future → the window is open (early renewal allowed).
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dock slip", "priceCents", 5000, "glCodeId", glCodeID(t, admin, "7200-SLIP"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"expirationMode", "calendar_year_end", "renewable", true, "renewalGraceDays", 30,
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)
	if pt.ID == "" || len(pt.Fields) != 1 {
		t.Fatalf("create type: %+v", pt)
	}

	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "renew@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	var app struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &app)
	if app.Id == "" {
		t.Fatalf("apply: empty id")
	}

	// HM grants directly with a number.
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "S-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}

	var permitID, permitNumber, periodEnd string
	if err := e.superPool.QueryRow(ctx,
		`SELECT id::text, permit_number, period_end::text FROM permits WHERE application_id=$1`, app.Id,
	).Scan(&permitID, &permitNumber, &periodEnd); err != nil {
		t.Fatalf("query permit: %v", err)
	}
	if permitNumber != "S-1" {
		t.Fatalf("granted permit number want S-1, got %q", permitNumber)
	}
	grantYearEnd := periodEnd // Dec 31 of the grant year

	// The holder read surfaces renewable + renewableNow (window open) + the grace.
	var detail struct {
		Renewable        bool `json:"renewable"`
		RenewableNow     bool `json:"renewableNow"`
		RenewalGraceDays int  `json:"renewalGraceDays"`
	}
	decode(t, user.get("/api/v1/permits/"+permitID), &detail)
	if !detail.Renewable || !detail.RenewableNow || detail.RenewalGraceDays != 30 {
		t.Fatalf("permit detail renewal state: %+v", detail)
	}

	// Renew by a non-holder → 404 (holder-scoped).
	other := e.client(t, ptown)
	other.ensureCSRF()
	if r := other.post("/api/v1/auth/register", obj("email", "other@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register other: %d", r.StatusCode)
	}
	if r := other.post("/api/v1/permits/"+permitID+"/renew", nil); r.StatusCode != 404 {
		t.Fatalf("non-holder renew want 404, got %d", r.StatusCode)
	}

	// The holder renews → 204.
	if r := user.post("/api/v1/permits/"+permitID+"/renew", nil); r.StatusCode != 204 {
		t.Fatalf("renew want 204, got %d", r.StatusCode)
	}

	// The term extended (period_end now next Dec 31), the number cleared (→ pending), status active.
	var newEnd, newStart, newNumber, newStatus string
	if err := e.superPool.QueryRow(ctx,
		`SELECT period_end::text, period_start::text, permit_number, status FROM permits WHERE id=$1`, permitID,
	).Scan(&newEnd, &newStart, &newNumber, &newStatus); err != nil {
		t.Fatalf("re-query permit: %v", err)
	}
	if newNumber != "" {
		t.Fatalf("renewed permit number should be cleared (pending), got %q", newNumber)
	}
	if newStatus != "active" {
		t.Fatalf("renewed permit should be active, got %q", newStatus)
	}
	if newStart != grantYearEnd {
		t.Fatalf("new period_start should chain off the old period_end %q, got %q", grantYearEnd, newStart)
	}
	if newEnd == grantYearEnd {
		t.Fatalf("period_end should have advanced past %q, got %q", grantYearEnd, newEnd)
	}

	// pending-count counts the renewed (numberless) permit.
	var pc struct{ Count int }
	decode(t, admin.get("/api/v1/admin/permits/pending-count"), &pc)
	if pc.Count < 1 {
		t.Fatalf("pending-count after renew want ≥1, got %d", pc.Count)
	}

	// A renewal permit_fee charge was raised (owed) for the holder.
	var charges struct {
		Charges []struct {
			Kind        string `json:"kind"`
			Status      string `json:"status"`
			Description string `json:"description"`
			AmountCents int    `json:"amountCents"`
		} `json:"charges"`
	}
	decode(t, user.get("/api/v1/charges/mine"), &charges)
	var renewalCharges int
	for _, c := range charges.Charges {
		if c.Kind == "permit_fee" && c.Status == "owed" && c.AmountCents == 5000 {
			renewalCharges++
		}
	}
	// Two owed permit_fee charges of $50: the original grant + the renewal.
	if renewalCharges < 2 {
		t.Fatalf("want both the grant + renewal permit_fee charges owed, got %d", renewalCharges)
	}

	// The HM assigns the new number → 204, no longer pending.
	if r := admin.post("/api/v1/admin/permits/"+permitID+"/assign-number", obj("permitNumber", "S-2")); r.StatusCode != 204 {
		t.Fatalf("assign new number: %d", r.StatusCode)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT permit_number FROM permits WHERE id=$1`, permitID).Scan(&newNumber); err != nil {
		t.Fatalf("re-query permit number: %v", err)
	}
	if newNumber != "S-2" {
		t.Fatalf("permit number after assign want S-2, got %q", newNumber)
	}

	// --- renew a NON-renewable type → 409 ---
	var pt2 struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "One-off pass", "priceCents", 0, "glCodeId", glCodeID(t, admin, "7300-PASS"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"expirationMode", "calendar_year_end", "renewable", false, "renewalGraceDays", 0,
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt2)
	if pt2.ID == "" {
		t.Fatalf("create non-renewable type: %+v", pt2)
	}
	var app2 struct{ Id string }
	decode(t, user.post("/api/v1/applications", obj("permitTypeId", pt2.ID, "fieldValues", obj(pt2.Fields[0].ID, "x"))), &app2)
	if r := admin.post("/api/v1/admin/applications/"+app2.Id+"/grant", obj("permitNumber", "P-1")); r.StatusCode != 204 {
		t.Fatalf("grant non-renewable: %d", r.StatusCode)
	}
	var permitID2 string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM permits WHERE application_id=$1`, app2.Id).Scan(&permitID2); err != nil {
		t.Fatalf("query permit2: %v", err)
	}
	if r := user.post("/api/v1/permits/"+permitID2+"/renew", nil); r.StatusCode != 409 {
		t.Fatalf("renew non-renewable want 409, got %d", r.StatusCode)
	}

	// --- renew a REVOKED permit → 409, and it stays revoked ---
	// Before the status guard, renewal set a revoked permit active again. On an inventory unit
	// that was sold again, that broke permits_active_unit_key (a raw 500).
	if r := admin.post("/api/v1/admin/permits/"+permitID+"/revoke", obj()); r.StatusCode != 200 {
		t.Fatalf("revoke renewable permit: %d", r.StatusCode)
	}
	decode(t, user.get("/api/v1/permits/"+permitID), &detail)
	if detail.RenewableNow {
		t.Fatalf("a revoked permit must not read as renewable now: %+v", detail)
	}
	if r := user.post("/api/v1/permits/"+permitID+"/renew", nil); r.StatusCode != 409 {
		t.Fatalf("renew revoked want 409, got %d", r.StatusCode)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT status FROM permits WHERE id=$1`, permitID).Scan(&newStatus); err != nil {
		t.Fatalf("re-query revoked permit: %v", err)
	}
	if newStatus != "revoked" {
		t.Fatalf("a refused renewal must leave the permit revoked, got %q", newStatus)
	}
}
