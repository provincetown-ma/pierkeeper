package api_test

import (
	"strings"
	"testing"
)

// TestInvoiceSendE2E: the harbormaster emails invoices. A manual invoice can be created
// without sending; sending adds a note and is recorded against the invoice (the admin detail
// lists it, the admin list shows when it was last sent, the holder sees neither); a void
// invoice is refused; a customer with no password gets a set-password button, untracked;
// "send every open invoice" skips an invoice emailed within the window.
func TestInvoiceSendE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	holder := e.client(t, ptown)
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", "send-holder@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	var holderID string
	e.giveRecord(t, "send-holder@x.test")
	if err := e.superPool.QueryRow(t.Context(), `SELECT id::text FROM users WHERE email='send-holder@x.test'`).Scan(&holderID); err != nil {
		t.Fatalf("holder id: %v", err)
	}
	gl := glCodeID(t, admin, "6100-SEND")

	type sentEmail struct {
		Kind    string `json:"kind"`
		To      string `json:"to"`
		Tracked bool   `json:"tracked"`
	}
	type inv struct {
		ID            string       `json:"id"`
		Reference     string       `json:"reference"`
		LastEmailedAt *string      `json:"lastEmailedAt"`
		Emails        *[]sentEmail `json:"emails"`
	}
	create := func(send bool) inv {
		t.Helper()
		var out inv
		decode(t, admin.post("/api/v1/admin/invoices", obj(
			"holderUserId", holderID, "sendEmail", send,
			"lines", []any{obj("description", "Winter storage", "amountCents", 30000, "glCodeId", gl)},
		)), &out)
		if out.ID == "" {
			t.Fatal("create invoice: empty id")
		}
		return out
	}
	mails := func() int { return len(e.mail.to("send-holder@x.test")) }

	// --- create without sending: no email, never emailed ---
	quiet := create(false)
	if n := mails(); n != 0 {
		t.Fatalf("sendEmail=false should send nothing, sent %d", n)
	}
	var d inv
	decode(t, admin.get("/api/v1/invoices/"+quiet.ID), &d)
	if d.LastEmailedAt != nil || d.Emails == nil || len(*d.Emails) != 0 {
		t.Fatalf("an unsent invoice: %+v", d)
	}

	// --- send with a note: one tracked email, the note on top, recorded on the invoice ---
	if r := admin.post("/api/v1/admin/invoices/"+quiet.ID+"/resend", obj("note", "Due before you launch in May.")); r.StatusCode != 204 {
		t.Fatalf("send: %d", r.StatusCode)
	}
	got := e.mail.to("send-holder@x.test")
	if len(got) != 1 || !got[0].Track || !strings.Contains(got[0].TextBody, "A note from the harbormaster: Due before you launch in May.") ||
		!strings.Contains(got[0].TextBody, "/invoices/"+quiet.ID) {
		t.Fatalf("invoice email: %+v", got)
	}
	decode(t, admin.get("/api/v1/invoices/"+quiet.ID), &d)
	if d.LastEmailedAt == nil || len(*d.Emails) != 1 || (*d.Emails)[0].Kind != "invoice" || (*d.Emails)[0].To != "send-holder@x.test" {
		t.Fatalf("the send is recorded on the invoice: %+v", d)
	}
	// The holder reads the invoice without the delivery record.
	var mine inv
	decode(t, holder.get("/api/v1/invoices/"+quiet.ID), &mine)
	if mine.Emails != nil || mine.LastEmailedAt != nil {
		t.Fatalf("the holder must not see the delivery record: %+v", mine)
	}
	var list []inv
	decode(t, admin.get("/api/v1/admin/invoices?holderUserId="+holderID), &list)
	for _, i := range list {
		if i.ID == quiet.ID && i.LastEmailedAt == nil {
			t.Fatal("the admin list shows when the invoice was last emailed")
		}
	}

	// --- refusals: a long note 400, a void invoice 409, not an admin 403 ---
	if c := admin.post("/api/v1/admin/invoices/"+quiet.ID+"/resend", obj("note", strings.Repeat("x", 2001))).StatusCode; c != 400 {
		t.Fatalf("long note: want 400, got %d", c)
	}
	voided := create(false)
	if r := admin.post("/api/v1/admin/invoices/"+voided.ID+"/void", nil); r.StatusCode != 204 {
		t.Fatalf("void: %d", r.StatusCode)
	}
	if c := admin.post("/api/v1/admin/invoices/"+voided.ID+"/resend", nil).StatusCode; c != 409 {
		t.Fatalf("send a void invoice: want 409, got %d", c)
	}
	if c := holder.post("/api/v1/admin/invoices/send-open", obj()).StatusCode; c != 403 {
		t.Fatalf("send-open as a boater: want 403, got %d", c)
	}

	// --- send every open invoice: the one just emailed is skipped, the other is sent ---
	fresh := create(false)
	var res struct{ Sent, Skipped int }
	before := mails()
	decode(t, admin.post("/api/v1/admin/invoices/send-open", obj("note", "Season reminder.")), &res)
	if res.Sent < 1 || res.Skipped < 1 {
		t.Fatalf("send-open: %+v", res)
	}
	decode(t, admin.get("/api/v1/invoices/"+fresh.ID), &d)
	if len(*d.Emails) != 1 {
		t.Fatalf("the unsent open invoice is emailed once: %+v", d)
	}
	decode(t, admin.get("/api/v1/invoices/"+quiet.ID), &d)
	if len(*d.Emails) != 1 {
		t.Fatalf("an invoice emailed today is skipped: %+v", d)
	}
	if mails() != before+res.Sent {
		t.Fatalf("send-open emails: %d → %d for %+v", before, mails(), res)
	}
	// skipSentWithinDays 0 sends every open invoice again.
	decode(t, admin.post("/api/v1/admin/invoices/send-open", obj("skipSentWithinDays", 0)), &res)
	if res.Skipped != 0 || res.Sent < 2 {
		t.Fatalf("send-open with no window: %+v", res)
	}

	// --- a customer with no password: a set-password button, not tracked ---
	var issued struct {
		InvoiceId *string `json:"invoiceId"`
	}
	var pt struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dinghy rack", "priceCents", 2500, "glCodeId", gl, "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
	)), &pt)
	ptID := pt.ID
	decode(t, admin.post("/api/v1/admin/permits/issue", obj(
		"email", "walkin-send@x.test", "name", "Wes Walker", "permitTypeId", ptID,
		"permitNumber", "DR-1", "payment", "invoice",
	)), &issued)
	if issued.InvoiceId == nil {
		t.Fatal("issue: no invoice")
	}
	decode(t, admin.get("/api/v1/invoices/"+*issued.InvoiceId), &d)
	if len(*d.Emails) != 1 || (*d.Emails)[0].Kind != "welcome" {
		t.Fatalf("the welcome email that carried the invoice is recorded on it: %+v", d)
	}
	if r := admin.post("/api/v1/admin/invoices/"+*issued.InvoiceId+"/resend", nil); r.StatusCode != 204 {
		t.Fatalf("send to unclaimed: %d", r.StatusCode)
	}
	w := e.mail.to("walkin-send@x.test")
	last := w[len(w)-1]
	if last.Track || !strings.Contains(last.TextBody, "Set your password and pay") || !strings.Contains(last.TextBody, "/set-password") {
		t.Fatalf("an unclaimed holder's invoice email: track=%v %s", last.Track, last.TextBody)
	}
	// An invoice for a permit opens the permit page, where the fee is paid.
	if !strings.Contains(last.TextBody, "next=%2Fpermits%2F") {
		t.Fatalf("a permit's invoice email opens the permit: %s", last.TextBody)
	}
	// So does the welcome email.
	if !strings.Contains(w[0].TextBody, "next=%2Fpermits%2F") {
		t.Fatalf("the welcome email opens the permit: %s", w[0].TextBody)
	}
}
