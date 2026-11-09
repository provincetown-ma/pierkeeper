package api_test

import (
	"context"
	"testing"
	"time"
)

// TestAccountingReportsE2E: the earned report counts a payment on the day it was paid and
// a refund on the day it was refunded, grouped by GL code and method; the owed report lists
// what is still owed, by GL code, person and age. Admin only.
func TestAccountingReportsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	holder := e.client(t, ptown)
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", "acct-holder@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	var holderID string
	e.giveRecord(t, "acct-holder@x.test")
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE email='acct-holder@x.test'`).Scan(&holderID); err != nil {
		t.Fatalf("holder id: %v", err)
	}

	dock := glCodeID(t, admin, "7300-DOCK")
	misc := glCodeID(t, admin, "6000-MISC")
	type inv struct {
		ID string `json:"id"`
	}
	mk := func(desc string, cents int, gl string) string {
		var out inv
		decode(t, admin.post("/api/v1/admin/invoices", obj("holderUserId", holderID, "sendEmail", false,
			"lines", []any{obj("description", desc, "amountCents", cents, "glCodeId", gl)})), &out)
		if out.ID == "" {
			t.Fatalf("create invoice %s", desc)
		}
		return out.ID
	}
	paidInv := mk("Dock slip", 30000, dock)
	refundInv := mk("Cleat", 2500, misc)
	owedInv := mk("Line disposal", 1500, misc)
	_ = owedInv
	for _, id := range []string{paidInv, refundInv} {
		if r := admin.post("/api/v1/admin/invoices/"+id+"/record-payment", obj("method", "check", "reference", "#1")); r.StatusCode != 204 {
			t.Fatalf("record payment: %d", r.StatusCode)
		}
	}
	var paymentID string
	if err := e.superPool.QueryRow(ctx,
		`SELECT payment_id::text FROM charges WHERE invoice_id=$1`, refundInv).Scan(&paymentID); err != nil {
		t.Fatalf("payment id: %v", err)
	}
	if r := admin.post("/api/v1/admin/payments/"+paymentID+"/refund", obj("cancelPermit", false)); r.StatusCode != 200 && r.StatusCode != 204 {
		t.Fatalf("refund: %d", r.StatusCode)
	}
	// Age the owed invoice so it falls in the 31–60 bucket.
	if _, err := e.superPool.Exec(ctx, `UPDATE invoices SET issued_at = now() - interval '45 days' WHERE id=$1`, owedInv); err != nil {
		t.Fatalf("age invoice: %v", err)
	}

	day := func(d int) string { return time.Now().UTC().AddDate(0, 0, d).Format("2006-01-02") }
	type glTotal struct {
		GlCode         string `json:"glCode"`
		CollectedCents int    `json:"collectedCents"`
		RefundedCents  int    `json:"refundedCents"`
		NetCents       int    `json:"netCents"`
		OwedCents      int    `json:"owedCents"`
	}
	var earned struct {
		CollectedCents int       `json:"collectedCents"`
		RefundedCents  int       `json:"refundedCents"`
		NetCents       int       `json:"netCents"`
		ByGlCode       []glTotal `json:"byGlCode"`
		ByMethod       []struct {
			Method   string `json:"method"`
			NetCents int    `json:"netCents"`
		} `json:"byMethod"`
		Collected []struct {
			HolderEmail      string `json:"holderEmail"`
			InvoiceReference string `json:"invoiceReference"`
		} `json:"collected"`
	}
	decode(t, admin.get("/api/v1/admin/accounting/earned?from="+day(-1)+"&to="+day(1)+"&tz=America/New_York"), &earned)
	if earned.CollectedCents != 32500 || earned.RefundedCents != 2500 || earned.NetCents != 30000 {
		t.Fatalf("earned totals: %+v", earned)
	}
	byCode := map[string]glTotal{}
	for _, g := range earned.ByGlCode {
		byCode[g.GlCode] = g
	}
	if byCode["7300-DOCK"].NetCents != 30000 || byCode["6000-MISC"].CollectedCents != 2500 || byCode["6000-MISC"].NetCents != 0 {
		t.Fatalf("earned by GL: %+v", earned.ByGlCode)
	}
	if len(earned.ByMethod) != 1 || earned.ByMethod[0].Method != "check" || earned.ByMethod[0].NetCents != 30000 {
		t.Fatalf("earned by method: %+v", earned.ByMethod)
	}
	if len(earned.Collected) != 2 || earned.Collected[0].HolderEmail != "acct-holder@x.test" || earned.Collected[0].InvoiceReference == "" {
		t.Fatalf("collected lines: %+v", earned.Collected)
	}

	// A range before any payment is empty.
	var empty struct {
		CollectedCents int `json:"collectedCents"`
	}
	decode(t, admin.get("/api/v1/admin/accounting/earned?from=2020-01-01&to=2020-12-31"), &empty)
	if empty.CollectedCents != 0 {
		t.Fatalf("old range should be empty: %+v", empty)
	}
	if c := admin.get("/api/v1/admin/accounting/earned?from=" + day(1) + "&to=" + day(-1)).StatusCode; c != 400 {
		t.Fatalf("reversed range: want 400, got %d", c)
	}
	if c := admin.get("/api/v1/admin/accounting/earned?from=" + day(-1) + "&to=" + day(1) + "&tz=Mars/Base").StatusCode; c != 400 {
		t.Fatalf("unknown zone: want 400, got %d", c)
	}

	var owed struct {
		TotalCents int `json:"totalCents"`
		Aging      struct {
			CurrentCents    int `json:"currentCents"`
			Days31To60Cents int `json:"days31To60Cents"`
		} `json:"aging"`
		ByGlCode []glTotal `json:"byGlCode"`
		ByHolder []struct {
			Email     string `json:"email"`
			OwedCents int    `json:"owedCents"`
		} `json:"byHolder"`
		Lines []struct {
			AgeDays int `json:"ageDays"`
		} `json:"lines"`
	}
	decode(t, admin.get("/api/v1/admin/accounting/owed"), &owed)
	if owed.TotalCents != 1500 || owed.Aging.Days31To60Cents != 1500 || owed.Aging.CurrentCents != 0 {
		t.Fatalf("owed totals: %+v", owed)
	}
	if len(owed.ByGlCode) != 1 || owed.ByGlCode[0].GlCode != "6000-MISC" || owed.ByGlCode[0].OwedCents != 1500 {
		t.Fatalf("owed by GL: %+v", owed.ByGlCode)
	}
	if len(owed.ByHolder) != 1 || owed.ByHolder[0].Email != "acct-holder@x.test" || len(owed.Lines) != 1 || owed.Lines[0].AgeDays < 44 {
		t.Fatalf("owed by holder/lines: %+v", owed)
	}

	if c := holder.get("/api/v1/admin/accounting/owed").StatusCode; c != 403 {
		t.Fatalf("non-admin owed: want 403, got %d", c)
	}
	if c := holder.get("/api/v1/admin/accounting/earned?from=" + day(-1) + "&to=" + day(1)).StatusCode; c != 403 {
		t.Fatalf("non-admin earned: want 403, got %d", c)
	}
}
