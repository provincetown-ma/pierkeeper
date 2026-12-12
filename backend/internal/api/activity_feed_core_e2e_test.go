package api_test

import (
	"context"
	"strings"
	"testing"
)

// TestActivityFeedCoreE2E drives the real endpoints and checks the feed row each one writes,
// in the same transaction as the action: an anonymous apply, a staff message, a resident
// reply, a grant (and its invoice), an offline payment, a revoke, a sale on account, the
// account billing run, and a message to customers. Each row has its kind, prominence, actor,
// subject and admin link. An audited sales action writes exactly one feed row.
func TestActivityFeedCoreE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE users SET permissions='{messages.send,sales.record}' WHERE id=$1`, e.ownerID); err != nil {
		t.Fatal(err)
	}
	boss := e.ownerID.String()

	type item struct {
		ID            int64          `json:"id"`
		Kind          string         `json:"kind"`
		Category      string         `json:"category"`
		Prominence    string         `json:"prominence"`
		ActorKind     string         `json:"actorKind"`
		ActorUserID   *string        `json:"actorUserId"`
		ActorName     string         `json:"actorName"`
		SubjectUserID *string        `json:"subjectUserId"`
		SubjectName   string         `json:"subjectName"`
		ApplicationID *string        `json:"applicationId"`
		PermitID      *string        `json:"permitId"`
		InvoiceID     *string        `json:"invoiceId"`
		Summary       string         `json:"summary"`
		Link          string         `json:"link"`
		Detail        map[string]any `json:"detail"`
	}
	all := func() []item {
		t.Helper()
		var p struct {
			Items []item `json:"items"`
		}
		decode(t, admin.get("/api/v1/admin/activity?limit=200"), &p)
		return p.Items
	}
	// newest returns the newest row of a kind, and how many rows of that kind exist.
	newest := func(kind string) (item, int) {
		t.Helper()
		var out item
		n := 0
		for _, it := range all() {
			if it.Kind == kind {
				if n == 0 {
					out = it
				}
				n++
			}
		}
		if n == 0 {
			t.Fatalf("no %s row in the feed: %+v", kind, all())
		}
		return out, n
	}
	str := func(p *string) string {
		if p == nil {
			return ""
		}
		return *p
	}
	check := func(name string, it item, prominence, actorKind, actorName, actorID, subject, link, inSummary string) {
		t.Helper()
		if it.Prominence != prominence || it.ActorKind != actorKind || it.ActorName != actorName ||
			str(it.ActorUserID) != actorID || it.SubjectName != subject || it.Link != link ||
			!strings.Contains(it.Summary, inSummary) {
			t.Fatalf("%s row: %+v\nwant prominence=%s actor=%s/%q/%s subject=%q link=%s summary~%q",
				name, it, prominence, actorKind, actorName, actorID, subject, link, inSummary)
		}
	}

	// A priced permit type with no spatial selection.
	var pt struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 4000, "glCodeId", glCodeID(t, admin, "7400-KAYAK"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none", "fields", []any{},
	)), &pt)
	if pt.ID == "" {
		t.Fatal("create permit type")
	}

	// --- 1. An anonymous apply: application.submitted by the resident (a new account). ---
	anon := e.client(t, ptown)
	anon.ensureCSRF()
	profile := reqProfile()
	profile["full_name"] = "Jane Doe"
	var app struct{ Id string }
	decode(t, anon.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(), "profile", profile,
		"applicant", obj("email", "jane@x.test"))), &app)
	if app.Id == "" {
		t.Fatal("anonymous apply")
	}
	var jane string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE email='jane@x.test'`).Scan(&jane); err != nil {
		t.Fatal(err)
	}
	appLink := "/admin/permits/" + app.Id
	sub, _ := newest("application.submitted")
	check("submitted", sub, "major", "resident", "Jane Doe", jane, "Jane Doe", appLink, "Jane Doe applied for a Kayak rack permit")
	if sub.Category != "applications" || str(sub.SubjectUserID) != jane || str(sub.ApplicationID) != app.Id {
		t.Fatalf("submitted row: %+v", sub)
	}

	// --- 2. A staff message. ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/messages", obj("body", "Please bring your registration.")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("staff message: %d", r.StatusCode)
	}
	msg, _ := newest("message.from_staff")
	check("staff message", msg, "major", "staff", "Boss Admin", boss, "Jane Doe", appLink, "“Please bring your registration.”")

	// --- 3. The resident replies (she signs in with a password set for the test). ---
	if _, err := e.superPool.Exec(ctx, `UPDATE identities SET password_hash=(SELECT i.password_hash FROM identities i JOIN identity_emails ie ON ie.identity_id=i.id WHERE ie.email='boss@ptown.test')
		WHERE id=(SELECT identity_id FROM identity_emails WHERE email='jane@x.test')`); err != nil {
		t.Fatal(err)
	}
	res := e.client(t, ptown)
	res.ensureCSRF()
	if r := res.post("/api/v1/auth/login", obj("email", "jane@x.test", "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("resident login: %d", r.StatusCode)
	}
	if r := res.post("/api/v1/applications/"+app.Id+"/messages", obj("body", "I will bring it on Monday.")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("resident reply: %d", r.StatusCode)
	}
	reply, _ := newest("message.from_resident")
	check("resident reply", reply, "major", "resident", "Jane Doe", jane, "Jane Doe", appLink, "I will bring it on Monday.")

	// --- 4. The grant: application.status (approved, not conditional) + invoice.created. ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "K-7")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}
	grant, _ := newest("application.status")
	check("grant", grant, "major", "staff", "Boss Admin", boss, "Jane Doe", appLink, "Boss Admin approved Jane Doe's Kayak rack permit (K-7)")
	if grant.Detail["to"] != "granted" || grant.Detail["conditional"] != false || grant.PermitID == nil {
		t.Fatalf("grant detail: %+v", grant)
	}
	permitID := *grant.PermitID
	inv, _ := newest("invoice.created")
	if inv.InvoiceID == nil {
		t.Fatalf("invoice row: %+v", inv)
	}
	invoiceID := *inv.InvoiceID
	check("invoice", inv, "major", "system", "System", "", "Jane Doe", "/admin/invoices/"+invoiceID, "for $40.00 was created for Jane Doe")
	if inv.Category != "payments" {
		t.Fatalf("invoice category: %+v", inv)
	}

	// --- 5. An offline payment recorded by staff. ---
	if r := admin.post("/api/v1/admin/invoices/"+invoiceID+"/record-payment", obj("method", "check", "reference", "#12")); r.StatusCode != 204 {
		t.Fatalf("record payment: %d", r.StatusCode)
	}
	pay, _ := newest("payment.received")
	check("payment", pay, "major", "staff", "Boss Admin", boss, "Jane Doe", "/admin/invoices/"+invoiceID, "recorded a $40.00 check payment from Jane Doe")
	if pay.Detail["channel"] != "offline" || pay.Detail["method"] != "check" {
		t.Fatalf("payment detail: %+v", pay.Detail)
	}

	// --- 6. The revoke. ---
	if r := admin.post("/api/v1/admin/permits/"+permitID+"/revoke", obj("refund", false)); r.StatusCode != 200 {
		t.Fatalf("revoke: %d", r.StatusCode)
	}
	rev, _ := newest("permit.revoked")
	check("revoke", rev, "major", "staff", "Boss Admin", boss, "Jane Doe", appLink, "Boss Admin revoked the Kayak rack permit (K-7) of Jane Doe")
	if rev.Category != "permits" || str(rev.PermitID) != permitID {
		t.Fatalf("revoke row: %+v", rev)
	}

	// --- 7. A sale on account: setup.product, member.account and ONE sale.recorded. ---
	var ice struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/products", obj("name", "Ice", "unit", "bag", "priceCents", 500, "glCodeId", glCodeID(t, admin, "4500-ICE"))), &ice)
	prod, _ := newest("setup.product")
	check("product", prod, "major", "staff", "Boss Admin", boss, "", "/admin/products", "Boss Admin created the product Ice")
	if r := admin.put("/api/v1/admin/users/"+jane+"/account", obj("allowed", true)); r.StatusCode != 200 {
		t.Fatalf("allow account: %d", r.StatusCode)
	}
	acct, _ := newest("member.account")
	check("account", acct, "major", "staff", "Boss Admin", boss, "Jane Doe", "/admin/users/"+jane, "changed the account settings of Jane Doe")
	if r := admin.post("/api/v1/admin/sales", obj("customerUserId", jane, "settlement", "account",
		"lines", []any{obj("productId", ice.ID, "quantity", 2)})); r.StatusCode != 200 {
		t.Fatalf("sale: %d", r.StatusCode)
	}
	sale, n := newest("sale.recorded")
	check("sale", sale, "major", "staff", "Boss Admin", boss, "Jane Doe", "/admin/users/"+jane, "Boss Admin sold Jane Doe Ice × 2 (bag @ $5.00) ($10.00) on account")
	if n != 1 || sale.Category != "sales" {
		t.Fatalf("one sale.recorded row: %d, %+v", n, sale)
	}

	// notEmail counts the rows that are not email delivery rows (the invoice emails go out in
	// the background after the commit, so their email.sent rows arrive at any time).
	notEmail := func() int {
		n := 0
		for _, it := range all() {
			if it.Category != "email" {
				n++
			}
		}
		return n
	}

	// --- 8. Bill the accounts: sale.accounts_billed + the invoice it created. ---
	before := notEmail()
	if r := admin.post("/api/v1/admin/sales/bill-accounts", obj()); r.StatusCode != 200 {
		t.Fatalf("bill accounts: %d", r.StatusCode)
	}
	billed, _ := newest("sale.accounts_billed")
	check("billed", billed, "major", "staff", "Boss Admin", boss, "", "/admin/permits?tab=payments", "Boss Admin billed 1 account invoice ($10.00)")
	accInv, _ := newest("invoice.created")
	if accInv.ActorKind != "staff" || accInv.SubjectName != "Jane Doe" || !strings.Contains(accInv.Summary, "Boss Admin created invoice") {
		t.Fatalf("account invoice row: %+v", accInv)
	}
	if got := notEmail() - before; got != 2 {
		t.Fatalf("billing writes 2 rows (no audit double), got %d", got)
	}

	// --- 9. A message to customers. ---
	var sent struct {
		ID string `json:"id"`
	}
	r := admin.post("/api/v1/admin/messages", obj("subject", "Storm warning", "body", "Secure your kayak.",
		"channels", []string{"in_app"}, "audience", obj("everyone", true)))
	if r.StatusCode != 202 {
		t.Fatalf("broadcast: %d", r.StatusCode)
	}
	decode(t, r, &sent)
	bc, _ := newest("broadcast.sent")
	check("broadcast", bc, "major", "staff", "Boss Admin", boss, "", "/admin/messages/"+sent.ID, "Boss Admin sent the message “Storm warning” to")
	if bc.Category != "messages" {
		t.Fatalf("broadcast category: %+v", bc)
	}
}
