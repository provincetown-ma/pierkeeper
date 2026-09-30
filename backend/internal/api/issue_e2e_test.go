package api_test

import (
	"strings"
	"testing"
)

// TestIssuePermitE2E: the harbormaster issues permits in person, in one request each — a new
// walk-in paid by check, the same customer again with an emailed invoice, and a waived fee.
// Each is the same record as any permit (application + permit + invoice), and the refusals say
// what is wrong.
func TestIssuePermitE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID         string `json:"id"`
			HmAssigned bool   `json:"hmAssigned"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 4000, "glCodeId", glCodeID(t, admin, "7300-KAYAK-IP"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"fields", []any{
			obj("label", "Notes", "type", "text", "requirement", "optional"),
			obj("label", "Sticker color", "type", "text", "requirement", "optional", "hmAssigned", true),
		},
	)), &pt)
	var sticker string
	for _, f := range pt.Fields {
		if f.HmAssigned {
			sticker = f.ID
		}
	}

	type result struct {
		PermitNumber   string  `json:"permitNumber"`
		CustomerUserId string  `json:"customerUserId"`
		NewCustomer    bool    `json:"newCustomer"`
		Conditional    bool    `json:"conditional"`
		InvoiceId      *string `json:"invoiceId"`
		FeeCents       int     `json:"feeCents"`
		Payment        string  `json:"payment"`
		ApplicationId  string  `json:"applicationId"`
	}
	issue := func(body map[string]any) result {
		t.Helper()
		r := admin.post("/api/v1/admin/permits/issue", body)
		if r.StatusCode != 200 {
			t.Fatalf("issue: %d", r.StatusCode)
		}
		var out result
		decode(t, r, &out)
		return out
	}
	invoiceStatus := func(id string) string {
		t.Helper()
		var inv struct{ Status string }
		decode(t, admin.get("/api/v1/invoices/"+id), &inv)
		return inv.Status
	}

	// --- a quote before the first: the fee, no number to suggest yet ---
	var q struct {
		FeeCents              int    `json:"feeCents"`
		SuggestedPermitNumber string `json:"suggestedPermitNumber"`
	}
	decode(t, admin.get("/api/v1/admin/permits/issue/quote?permitTypeId="+pt.ID), &q)
	if q.FeeCents != 4000 || q.SuggestedPermitNumber != "" {
		t.Fatalf("first quote: %+v", q)
	}

	// --- a walk-in: new customer, paid by check at the counter ---
	walkIn := issue(obj("email", "walkin@x.test", "name", "Wanda Walker", "phone", "555-0199",
		"permitTypeId", pt.ID, "permitNumber", "IP-1", "hmFieldValues", obj(sticker, "blue"),
		"payment", "paid", "method", "check", "reference", "#1001"))
	if !walkIn.NewCustomer || walkIn.PermitNumber != "IP-1" || walkIn.FeeCents != 4000 || walkIn.Payment != "paid" || walkIn.InvoiceId == nil {
		t.Fatalf("walk-in: %+v", walkIn)
	}
	// The profile's required mailing address was not given: the permit is conditional, not refused.
	if !walkIn.Conditional {
		t.Fatalf("an incomplete profile makes a conditional permit: %+v", walkIn)
	}
	if st := invoiceStatus(*walkIn.InvoiceId); st != "paid" {
		t.Fatalf("paid at the counter: invoice %q", st)
	}
	var sawGranted, sawInvoice bool
	for _, m := range e.mail.to("walkin@x.test") {
		lower := strings.ToLower(m.Subject)
		if strings.Contains(lower, "invoice") {
			sawInvoice = true
		}
		if strings.Contains(lower, "kayak rack") {
			sawGranted = true
		}
	}
	if !sawGranted || sawInvoice {
		t.Fatalf("paid at the counter: the granted email, and no 'invoice due' email (granted=%v invoice=%v)", sawGranted, sawInvoice)
	}
	// The record carries the harbormaster's field.
	var view struct {
		FieldValues map[string]any `json:"fieldValues"`
	}
	decode(t, admin.get("/api/v1/permits/view/IP-1"), &view)
	if view.FieldValues[sticker] != "blue" {
		t.Fatalf("the harbormaster's field lands on the permit: %+v", view.FieldValues)
	}

	// --- the quote now suggests the next number ---
	decode(t, admin.get("/api/v1/admin/permits/issue/quote?permitTypeId="+pt.ID), &q)
	if q.SuggestedPermitNumber != "IP-2" {
		t.Fatalf("suggested next number: %+v", q)
	}

	// --- the same customer again (by id), invoiced to pay later ---
	again := issue(obj("customerUserId", walkIn.CustomerUserId, "permitTypeId", pt.ID, "permitNumber", "IP-2", "payment", "invoice"))
	if again.NewCustomer || again.CustomerUserId != walkIn.CustomerUserId || again.Payment != "invoice" {
		t.Fatalf("existing customer: %+v", again)
	}
	if st := invoiceStatus(*again.InvoiceId); st != "open" {
		t.Fatalf("invoiced: %q", st)
	}

	// --- waived ---
	waived := issue(obj("customerUserId", walkIn.CustomerUserId, "permitTypeId", pt.ID, "permitNumber", "IP-3", "payment", "waive"))
	if waived.Payment != "waived" || invoiceStatus(*waived.InvoiceId) != "void" {
		t.Fatalf("waived: %+v", waived)
	}

	// --- refusals say what is wrong ---
	refuse := func(body map[string]any, status int, want string) {
		t.Helper()
		r := admin.post("/api/v1/admin/permits/issue", body)
		if r.StatusCode != status {
			t.Fatalf("want %d, got %d", status, r.StatusCode)
		}
		var er struct{ Message, Field string }
		decode(t, r, &er)
		if !strings.Contains(er.Message, want) {
			t.Fatalf("message %q should say %q", er.Message, want)
		}
	}
	refuse(obj("customerUserId", walkIn.CustomerUserId, "permitTypeId", pt.ID, "permitNumber", "IP-1", "payment", "invoice"), 409, "already used")
	refuse(obj("permitTypeId", pt.ID, "permitNumber", "IP-9", "payment", "invoice"), 400, "customer")
	refuse(obj("email", "x@x.test", "permitTypeId", pt.ID, "permitNumber", "IP-9", "payment", "paid"), 400, "cash, check or other")

	// --- admin only ---
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", "issue-boater@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	if r := boater.post("/api/v1/admin/permits/issue", obj("permitTypeId", pt.ID, "permitNumber", "X", "payment", "invoice")); r.StatusCode != 403 {
		t.Fatalf("non-admin: %d", r.StatusCode)
	}
}
