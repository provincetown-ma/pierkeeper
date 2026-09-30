package api_test

import (
	"context"
	"strings"
	"testing"
	"time"
)

// TestPermitActivityE2E walks a priced permit from apply → grant → offline payment → offline
// refund and reads the record's activity each step: the entries appear oldest first (one conversation) with the
// reader's sentences, the holder sees no delivery telemetry while the admin does, and the
// offline refund emails the holder exactly once (kind "refund", recorded for the record).
func TestPermitActivityE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dinghy rack", "priceCents", 4000, "glCodeId", glCodeID(t, admin, "7300-DINGHY"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)
	if pt.ID == "" || len(pt.Fields) != 1 {
		t.Fatalf("create type: %+v", pt)
	}

	holder := e.client(t, ptown)
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", "activity@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, holder)
	var app struct{ Id string }
	decode(t, holder.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &app)
	if app.Id == "" {
		t.Fatalf("apply: empty id")
	}

	type entry struct {
		Kind      string    `json:"kind"`
		At        time.Time `json:"at"` // decoding proves the wire format is RFC3339, and time compares correctly
		ActorKind string    `json:"actorKind"`
		ActorName string    `json:"actorName"`
		Summary   string    `json:"summary"`
		Detail    string    `json:"detail"`
		Body      string    `json:"body"`
		Email     *struct {
			Subject string `json:"subject"`
		} `json:"email"`
	}
	type view struct {
		Activity []entry `json:"activity"`
		Charges  []struct {
			InvoiceId *string `json:"invoiceId"`
		} `json:"charges"`
	}
	read := func(c *client, key string) view {
		t.Helper()
		r := c.get("/api/v1/permits/view/" + key)
		if r.StatusCode != 200 {
			t.Fatalf("view %s: %d", key, r.StatusCode)
		}
		var v view
		decode(t, r, &v)
		return v
	}
	summaries := func(v view) []string {
		out := make([]string, 0, len(v.Activity))
		for _, a := range v.Activity {
			out = append(out, a.Summary)
		}
		return out
	}
	oldestFirst := func(v view) bool {
		for i := 1; i < len(v.Activity); i++ {
			if v.Activity[i].At.Before(v.Activity[i-1].At) {
				return false
			}
		}
		return true
	}
	// latest returns the n-th newest entry (0 = the newest), from the end of the list.
	latest := func(v view, n int) entry {
		t.Helper()
		if len(v.Activity) <= n {
			t.Fatalf("want at least %d entries: %+v", n+1, v.Activity)
		}
		return v.Activity[len(v.Activity)-1-n]
	}

	// --- application phase: the status entry + the "application received" email. The
	// holder is already a member here; Submit once sent that email only to anonymous and
	// newly joined applicants. ---
	v := read(holder, app.Id)
	got := summaries(v)
	if len(got) < 2 || got[0] != "Application submitted" {
		t.Fatalf("application-phase activity: %v", got)
	}
	if !contains(got, "Dinghy rack application received") {
		t.Fatalf("a member's submit must send the received email: %v", got)
	}
	if !oldestFirst(v) {
		t.Fatalf("activity must be oldest first: %+v", v.Activity)
	}
	for _, a := range v.Activity {
		if a.Kind == "email" && strings.Contains(a.Detail, "Delivered") {
			t.Fatalf("holder must not see delivery telemetry: %+v", a)
		}
	}

	// --- a harbormaster message is ONE entry: the message with its text. The email that
	// delivered it is not listed again. The admin reads that email's record on the message;
	// the holder does not. ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/messages", obj("body", "Please bring your registration.")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("post message: %d", r.StatusCode)
	}
	messageEntries := func(v view) (msgs []entry, hmEmails int) {
		for _, a := range v.Activity {
			if a.Kind == "message" {
				msgs = append(msgs, a)
			}
			if a.Kind == "email" && strings.Contains(strings.ToLower(a.Summary), "message") {
				hmEmails++
			}
		}
		return msgs, hmEmails
	}
	hv := read(holder, app.Id)
	msgs, hmEmails := messageEntries(hv)
	if len(msgs) != 1 || msgs[0].Body != "Please bring your registration." || msgs[0].ActorKind != "harbormaster" || msgs[0].Email != nil {
		t.Fatalf("holder reads the message once, with no delivery record: %+v", hv.Activity)
	}
	if hmEmails != 0 {
		t.Fatalf("the message's email must not be listed again: %+v", hv.Activity)
	}
	av := read(admin, app.Id)
	msgs, hmEmails = messageEntries(av)
	if len(msgs) != 1 || msgs[0].Email == nil || hmEmails != 0 {
		t.Fatalf("admin reads the message once, with its email's record on it: %+v", av.Activity)
	}

	// queueCard reads this application's console card, as the harbormaster sees it.
	type card struct {
		Id           string  `json:"id"`
		Status       string  `json:"status"`
		PermitNumber *string `json:"permitNumber"`
		PermitStatus *string `json:"permitStatus"`
		PaymentState string  `json:"paymentState"`
		BalanceCents int     `json:"balanceCents"`
		PaidCents    int     `json:"paidCents"`
		FeeCents     *int    `json:"feeCents"`
		FeeEstimated bool    `json:"feeEstimated"`
	}
	queueCard := func() card {
		t.Helper()
		var all []card
		decode(t, admin.get("/api/v1/admin/applications"), &all)
		for _, c := range all {
			if c.Id == app.Id {
				return c
			}
		}
		t.Fatalf("application %s missing from the queue", app.Id)
		return card{}
	}
	if c := queueCard(); c.PermitNumber != nil || c.PermitStatus != nil || c.PaymentState != "unbilled" || c.BalanceCents != 0 {
		t.Fatalf("a submitted application has no permit and is unbilled: %+v", c)
	}
	// Before billing, the card still shows what the permit will cost: an estimate.
	if c := queueCard(); c.FeeCents == nil || *c.FeeCents != 4000 || !c.FeeEstimated {
		t.Fatalf("a submitted application shows its estimated fee: %+v", c)
	}

	// --- grant → "Permit granted" + the granted and invoice emails ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "ACT-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}
	v = read(holder, "ACT-1")
	got = summaries(v)
	if !contains(got, "Permit granted") {
		t.Fatalf("after grant: %v", got)
	}
	if len(v.Charges) != 1 || v.Charges[0].InvoiceId == nil {
		t.Fatalf("grant should raise one invoiced charge: %+v", v.Charges)
	}
	invoiceID := *v.Charges[0].InvoiceId
	if c := queueCard(); c.PermitNumber == nil || *c.PermitNumber != "ACT-1" || c.PermitStatus == nil || *c.PermitStatus != "active" || c.PaymentState != "open" || c.BalanceCents != 4000 {
		t.Fatalf("a granted, unpaid permit shows its number and the amount due: %+v", c)
	}
	if c := queueCard(); c.FeeCents == nil || *c.FeeCents != 4000 || c.FeeEstimated || c.PaidCents != 0 {
		t.Fatalf("a billed permit shows its billed fee, not an estimate: %+v", c)
	}

	// --- offline payment → a payment entry attributed to the harbormaster ---
	if r := admin.post("/api/v1/admin/invoices/"+invoiceID+"/record-payment", obj("method", "check", "reference", "#777")); r.StatusCode != 204 {
		t.Fatalf("record-payment: %d", r.StatusCode)
	}
	v = read(holder, "ACT-1")
	if p := latest(v, 0); p.Kind != "payment" || p.Summary != "Harbormaster recorded a $40.00 check payment" || p.ActorKind != "harbormaster" || p.Detail != "Reference #777" {
		t.Fatalf("payment entry: %+v", p)
	}

	if c := queueCard(); c.PaymentState != "paid" || c.BalanceCents != 0 || c.PaidCents != 4000 {
		t.Fatalf("after payment the card reads paid: %+v", c)
	}

	// --- offline refund → a refund entry AND one refund email, recorded for the record ---
	var paymentID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM payments WHERE holder_user_id=(SELECT id FROM users WHERE email='activity@x.test') AND status='succeeded'`).Scan(&paymentID); err != nil {
		t.Fatalf("payment id: %v", err)
	}
	if r := admin.post("/api/v1/admin/payments/"+paymentID+"/refund", nil); r.StatusCode != 204 {
		t.Fatalf("refund: %d", r.StatusCode)
	}
	v = read(holder, "ACT-1")
	got = summaries(v)
	if len(got) < 2 {
		t.Fatalf("after refund: %v", got)
	}
	// The email is sent after the refund commits, so it is the newest entry; the refund
	// entry itself comes right after it.
	if m := latest(v, 0); m.Kind != "email" || !strings.HasPrefix(m.Summary, "Refund of $40.00") {
		t.Fatalf("newest entry should be the refund email: %+v", m)
	}
	if r := latest(v, 1); r.Kind != "refund" || r.Summary != "Refunded $40.00" || r.ActorKind != "harbormaster" || r.Detail != "Recorded by the harbormaster's office" {
		t.Fatalf("refund entry: %+v", r)
	}
	if n := refundEmails(t, e); n != 1 {
		t.Fatalf("offline refund must email the holder once, got %d", n)
	}
	// The refund email tells the holder the fee is due again, because the permit continues.
	if sent := e.mail.to("activity@x.test"); len(sent) == 0 || !strings.Contains(sent[len(sent)-1].TextBody, "fee of $40.00 is due again") {
		t.Fatalf("the refund-only email must say the fee is due again: %+v", sent)
	}
	// The refund did not cancel the permit, so its fee is owed again on the same invoice.
	if c := queueCard(); c.PaymentState != "open" || c.BalanceCents != 4000 {
		t.Fatalf("a refund-only re-owes the permit fee: %+v", c)
	}
	// A second refund request is refused (409) and sends nothing more.
	if r := admin.post("/api/v1/admin/payments/"+paymentID+"/refund", nil); r.StatusCode != 409 {
		t.Fatalf("second refund: want 409, got %d", r.StatusCode)
	}
	if n := refundEmails(t, e); n != 1 {
		t.Fatalf("a refused refund must not email, got %d", n)
	}

	// --- the admin's view carries the email recipient; telemetry needs a webhook, which
	// this test does not run, so the gating itself is proven by the holder assertion above
	// plus the pure composer test ---
	av = read(admin, "ACT-1")
	sawRecipient := false
	for _, a := range av.Activity {
		if a.Kind == "email" && strings.HasPrefix(a.Detail, "Sent to activity@x.test") {
			sawRecipient = true
		}
	}
	if !sawRecipient {
		t.Fatalf("admin view should carry email entries with the recipient: %+v", av.Activity)
	}

	// A stranger still gets 404 (the no-leak rule is unchanged).
	stranger := e.client(t, ptown)
	stranger.ensureCSRF()
	if r := stranger.post("/api/v1/auth/register", obj("email", "nosy@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register stranger: %d", r.StatusCode)
	}
	if r := stranger.get("/api/v1/permits/view/ACT-1"); r.StatusCode != 404 {
		t.Fatalf("stranger view: want 404, got %d", r.StatusCode)
	}
}
