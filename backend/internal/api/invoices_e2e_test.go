package api_test

import (
	"context"
	"regexp"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// TestInvoicesE2E exercises finance slice 2: auto-invoicing at the lifecycle raise
// sites (grant / renewal / waitlist fee), the tracked invoice email, holder/admin
// reads (404 no-leak), HM manual invoices + resend + void + invoice-level offline
// record-payment (the payments table's first use), void-path invoice sync, and the
// per-charge payment upgrade.
func TestInvoicesE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type permitType struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	mkUser := func(email string) *client {
		c := e.client(t, ptown)
		c.ensureCSRF()
		if r := c.post("/api/v1/auth/register", obj("email", email, "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
			t.Fatalf("register %s: %d", email, r.StatusCode)
		}
		completeProfile(t, c)
		return c
	}
	apply := func(c *client, pt permitType) string {
		var res struct{ Id, Status string }
		decode(t, c.post("/api/v1/applications", obj(
			"permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"),
		)), &res)
		if res.Id == "" {
			t.Fatalf("apply for %s: empty id (%+v)", pt.ID, res)
		}
		return res.Id
	}

	type apiInvoice struct {
		ID           string  `json:"id"`
		Reference    string  `json:"reference"`
		Status       string  `json:"status"`
		Memo         string  `json:"memo"`
		TotalCents   int     `json:"totalCents"`
		BalanceCents int     `json:"balanceCents"`
		PaidAt       *string `json:"paidAt"`
		HolderEmail  *string `json:"holderEmail"`
		Charges      []struct {
			Kind        string `json:"kind"`
			Description string `json:"description"`
			AmountCents int    `json:"amountCents"`
			GlCode      string `json:"glCode"`
			Status      string `json:"status"`
			Method      string `json:"method"`
			InvoiceID   string `json:"invoiceId"`
		} `json:"charges"`
	}
	type mineResp struct {
		Invoices []apiInvoice `json:"invoices"`
	}

	// --- 1. grant a priced, renewable type → one invoice + one tracked email ---
	var priced permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dock slip", "priceCents", 35000, "glCodeId", glCodeID(t, admin, "7300-DOCK"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "renewable", true, "renewalGraceDays", 30,
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &priced)
	holder := mkUser("inv-holder@x.test")
	appID := apply(holder, priced)
	if r := admin.post("/api/v1/admin/applications/"+appID+"/grant", obj("permitNumber", "DOCK-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}

	var mine mineResp
	decode(t, holder.get("/api/v1/invoices/mine"), &mine)
	if len(mine.Invoices) != 1 {
		t.Fatalf("holder should have 1 invoice, got %d", len(mine.Invoices))
	}
	inv := mine.Invoices[0]
	if !regexp.MustCompile(`^\d{4}-0001$`).MatchString(inv.Reference) {
		t.Fatalf("first invoice reference should be YYYY-0001, got %q", inv.Reference)
	}
	if inv.Status != "open" || inv.TotalCents != 35000 || inv.BalanceCents != 35000 {
		t.Fatalf("grant invoice: %+v", inv)
	}
	// The tracked invoice email: subject "Invoice {ref} — ...", CTA to /invoices/{id}.
	invMails := 0
	for _, m := range e.mail.to("inv-holder@x.test") {
		if strings.HasPrefix(m.Subject, "Invoice "+inv.Reference) {
			invMails++
			if !strings.Contains(m.HTMLBody, "/invoices/"+inv.ID) {
				t.Fatalf("invoice email missing view link: %s", m.Subject)
			}
			if !m.Track {
				t.Fatal("invoice email must be tracked (Track:true)")
			}
		}
	}
	if invMails != 1 {
		t.Fatalf("want exactly 1 invoice email after grant, got %d", invMails)
	}
	var trackedRows int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM email_messages WHERE kind='invoice' AND tenant_id=$1`, e.tenantID).Scan(&trackedRows); err != nil {
		t.Fatalf("email_messages: %v", err)
	}
	if trackedRows != 1 {
		t.Fatalf("want 1 kind='invoice' email_messages row, got %d", trackedRows)
	}

	// --- 2. detail read scoping: holder 200 (with lines), stranger 404, admin 200, unknown 404 ---
	var detail apiInvoice
	decode(t, holder.get("/api/v1/invoices/"+inv.ID), &detail)
	if len(detail.Charges) != 1 || detail.Charges[0].Kind != "permit_fee" || detail.Charges[0].GlCode != "7300-DOCK" || detail.Charges[0].InvoiceID != inv.ID {
		t.Fatalf("invoice detail lines: %+v", detail.Charges)
	}
	stranger := mkUser("inv-stranger@x.test")
	if r := stranger.get("/api/v1/invoices/" + inv.ID); r.StatusCode != 404 {
		t.Fatalf("stranger invoice read: want 404, got %d", r.StatusCode)
	}
	if r := admin.get("/api/v1/invoices/" + inv.ID); r.StatusCode != 200 {
		t.Fatalf("admin invoice read: want 200, got %d", r.StatusCode)
	}
	if r := holder.get("/api/v1/invoices/" + uuid.NewString()); r.StatusCode != 404 {
		t.Fatalf("unknown invoice read: want 404, got %d", r.StatusCode)
	}

	// --- 3. renewal → a SECOND invoice (number 2) + email ---
	var permitID string
	if err := e.superPool.QueryRow(ctx,
		`SELECT id::text FROM permits WHERE application_id=$1`, appID).Scan(&permitID); err != nil {
		t.Fatalf("permit id: %v", err)
	}
	if r := holder.post("/api/v1/permits/"+permitID+"/renew", nil); r.StatusCode != 204 {
		t.Fatalf("renew: %d", r.StatusCode)
	}
	decode(t, holder.get("/api/v1/invoices/mine"), &mine)
	if len(mine.Invoices) != 2 {
		t.Fatalf("after renewal holder should have 2 invoices, got %d", len(mine.Invoices))
	}
	sawRenewal := false
	for _, i := range mine.Invoices {
		if strings.HasSuffix(i.Reference, "-0002") {
			sawRenewal = true
		}
	}
	if !sawRenewal {
		t.Fatalf("renewal invoice should be number 2: %+v", mine.Invoices)
	}

	// --- 4. waitlist fee → invoice; withdraw voids fee AND invoice; decline-offer(leave) too ---
	var wl permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Waitlist inv", "priceCents", 0, "glCodeId", glCodeID(t, admin, "7400-WL"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "waitlistFeeCents", 5000, "waitlistMode", "always",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &wl)
	wlUser := mkUser("inv-wl@x.test")
	wlApp := apply(wlUser, wl)
	var wlMine mineResp
	decode(t, wlUser.get("/api/v1/invoices/mine"), &wlMine)
	if len(wlMine.Invoices) != 1 || wlMine.Invoices[0].BalanceCents != 5000 {
		t.Fatalf("waitlist fee invoice: %+v", wlMine.Invoices)
	}
	if r := wlUser.post("/api/v1/applications/"+wlApp+"/withdraw", nil); r.StatusCode != 204 {
		t.Fatalf("withdraw: %d", r.StatusCode)
	}
	decode(t, wlUser.get("/api/v1/invoices/mine"), &wlMine)
	if wlMine.Invoices[0].Status != "void" {
		t.Fatalf("withdrawn waitlist fee invoice should be void, got %q", wlMine.Invoices[0].Status)
	}
	// decline-offer (leave) exercises the waitlist.go teardown path.
	leaveUser := mkUser("inv-leave@x.test")
	leaveApp := apply(leaveUser, wl)
	if r := admin.post("/api/v1/admin/applications/"+leaveApp+"/offer", nil); r.StatusCode != 204 {
		t.Fatalf("offer: %d", r.StatusCode)
	}
	if r := leaveUser.post("/api/v1/applications/"+leaveApp+"/decline-offer", obj("stay", false)); r.StatusCode != 204 {
		t.Fatalf("decline-leave: %d", r.StatusCode)
	}
	var leaveMine mineResp
	decode(t, leaveUser.get("/api/v1/invoices/mine"), &leaveMine)
	if len(leaveMine.Invoices) != 1 || leaveMine.Invoices[0].Status != "void" {
		t.Fatalf("decline-leave waitlist fee invoice should be void: %+v", leaveMine.Invoices)
	}

	// --- 5. HM manual invoice + validation ---
	miscGL := glCodeID(t, admin, "6000-MISC")
	var holderUserID string
	if err := e.superPool.QueryRow(ctx,
		`SELECT holder_user_id::text FROM permits WHERE application_id=$1`, appID).Scan(&holderUserID); err != nil {
		t.Fatalf("holder user id: %v", err)
	}
	var manual apiInvoice
	decode(t, admin.post("/api/v1/admin/invoices", obj(
		"holderUserId", holderUserID, "memo", "Dock repair",
		"lines", []any{
			obj("description", "Cleat replacement", "amountCents", 2500, "glCodeId", miscGL),
			obj("description", "Line disposal", "amountCents", 1500, "glCodeId", miscGL),
		},
	)), &manual)
	if manual.ID == "" || manual.TotalCents != 4000 || manual.BalanceCents != 4000 || len(manual.Charges) != 2 {
		t.Fatalf("manual invoice: %+v", manual)
	}
	if manual.Charges[0].Kind != "manual" || manual.Charges[0].GlCode != "6000-MISC" {
		t.Fatalf("manual line should snapshot the registry code: %+v", manual.Charges[0])
	}
	// Validation: empty lines, zero amount, unknown gl → 400; non-admin → 403.
	if c := admin.post("/api/v1/admin/invoices", obj("holderUserId", holderUserID, "lines", []any{})).StatusCode; c != 400 {
		t.Fatalf("empty lines: want 400, got %d", c)
	}
	if c := admin.post("/api/v1/admin/invoices", obj("holderUserId", holderUserID,
		"lines", []any{obj("description", "X", "amountCents", 0, "glCodeId", miscGL)})).StatusCode; c != 400 {
		t.Fatalf("zero amount: want 400, got %d", c)
	}
	if c := admin.post("/api/v1/admin/invoices", obj("holderUserId", holderUserID,
		"lines", []any{obj("description", "X", "amountCents", 100, "glCodeId", uuid.NewString())})).StatusCode; c != 400 {
		t.Fatalf("unknown gl: want 400, got %d", c)
	}
	if c := stranger.post("/api/v1/admin/invoices", obj("holderUserId", holderUserID,
		"lines", []any{obj("description", "X", "amountCents", 100, "glCodeId", miscGL)})).StatusCode; c != 403 {
		t.Fatalf("non-admin create: want 403, got %d", c)
	}

	// --- 6. invoice-level record-payment: payments row + all lines paid + invoice paid ---
	if r := admin.post("/api/v1/admin/invoices/"+manual.ID+"/record-payment", obj("method", "check", "reference", "#555")); r.StatusCode != 204 {
		t.Fatalf("record invoice payment: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/invoices/"+manual.ID), &manual)
	if manual.Status != "paid" || manual.PaidAt == nil || manual.BalanceCents != 0 {
		t.Fatalf("after payment: %+v", manual)
	}
	for _, c := range manual.Charges {
		if c.Status != "paid" || c.Method != "check" {
			t.Fatalf("line not settled: %+v", c)
		}
	}
	var payAmount int
	var payStatus string
	if err := e.superPool.QueryRow(ctx,
		`SELECT p.amount_cents, p.status FROM payments p
		 JOIN charges c ON c.payment_id = p.id
		 WHERE c.invoice_id = $1 LIMIT 1`, manual.ID).Scan(&payAmount, &payStatus); err != nil {
		t.Fatalf("payments row: %v", err)
	}
	if payAmount != 4000 || payStatus != "succeeded" {
		t.Fatalf("payments row: amount=%d status=%q", payAmount, payStatus)
	}
	// Nothing owed anymore → 409.
	if c := admin.post("/api/v1/admin/invoices/"+manual.ID+"/record-payment", obj("method", "cash")).StatusCode; c != 409 {
		t.Fatalf("re-record: want 409, got %d", c)
	}
	// Bad method → 400.
	if c := admin.post("/api/v1/admin/invoices/"+inv.ID+"/record-payment", obj("method", "bitcoin")).StatusCode; c != 400 {
		t.Fatalf("bad method: want 400, got %d", c)
	}

	// --- 7. void rules: paid lines block (409); an open invoice voids cleanly ---
	if c := admin.post("/api/v1/admin/invoices/"+manual.ID+"/void", nil).StatusCode; c != 409 {
		t.Fatalf("void paid invoice: want 409, got %d", c)
	}
	if r := admin.post("/api/v1/admin/invoices/"+inv.ID+"/void", nil); r.StatusCode != 204 {
		t.Fatalf("void open invoice: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/invoices/"+inv.ID), &detail)
	if detail.Status != "void" || detail.Charges[0].Status != "void" {
		t.Fatalf("voided invoice: %+v", detail)
	}

	// --- 8. resend: 204 + another email; unknown 404; admin list filter ---
	before := len(e.mail.to("inv-holder@x.test"))
	if r := admin.post("/api/v1/admin/invoices/"+manual.ID+"/resend", nil); r.StatusCode != 204 {
		t.Fatalf("resend: %d", r.StatusCode)
	}
	if after := len(e.mail.to("inv-holder@x.test")); after != before+1 {
		t.Fatalf("resend should send one more email (%d → %d)", before, after)
	}
	if c := admin.post("/api/v1/admin/invoices/"+uuid.NewString()+"/resend", nil).StatusCode; c != 404 {
		t.Fatalf("resend unknown: want 404, got %d", c)
	}
	var adminList []apiInvoice
	decode(t, admin.get("/api/v1/admin/invoices?status=paid"), &adminList)
	for _, i := range adminList {
		if i.Status != "paid" {
			t.Fatalf("?status=paid returned %q", i.Status)
		}
		if i.HolderEmail == nil {
			t.Fatal("admin list should carry holder email")
		}
	}

	// --- 9. per-charge record-payment settles its invoice + mints a payments row ---
	// The renewal invoice (open, one owed 35000 line) — pay its charge individually.
	var renewChargeID, renewInvoiceID string
	if err := e.superPool.QueryRow(ctx,
		`SELECT c.id::text, c.invoice_id::text FROM charges c
		 JOIN invoices i ON i.id = c.invoice_id
		 WHERE c.status='owed' AND i.invoice_number=2 AND i.tenant_id=$1`, e.tenantID).Scan(&renewChargeID, &renewInvoiceID); err != nil {
		t.Fatalf("renewal charge: %v", err)
	}
	if r := admin.post("/api/v1/admin/charges/"+renewChargeID+"/record-payment", obj("method", "cash")); r.StatusCode != 204 {
		t.Fatalf("per-charge payment: %d", r.StatusCode)
	}
	var renewStatus string
	if err := e.superPool.QueryRow(ctx, `SELECT status FROM invoices WHERE id=$1`, renewInvoiceID).Scan(&renewStatus); err != nil {
		t.Fatalf("renewal invoice status: %v", err)
	}
	if renewStatus != "paid" {
		t.Fatalf("per-charge payment should settle its invoice, got %q", renewStatus)
	}
	var perChargePayments int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM payments p JOIN charges c ON c.payment_id = p.id WHERE c.id=$1`, renewChargeID).Scan(&perChargePayments); err != nil {
		t.Fatalf("per-charge payments row: %v", err)
	}
	if perChargePayments != 1 {
		t.Fatalf("per-charge payment should mint a payments row, got %d", perChargePayments)
	}
}
