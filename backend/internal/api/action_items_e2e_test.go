package api_test

import (
	"context"
	"strings"
	"testing"
)

// TestActionItemsE2E walks one application through its life and reads both notification bells at
// each step. Every item is derived, so it appears when there is something to do and clears when
// the person acts. The personal bell links to personal URLs, the admin bell to admin URLs. It also
// proves the harbormasters' message emails carry a "View and reply" button to the admin record.
func TestActionItemsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"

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
		"name", "Canoe rack", "priceCents", 2500, "glCodeId", glCodeID(t, admin, "7300-CANOE"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)

	holder := e.client(t, ptown)
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", "bell@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, holder)
	var app struct{ Id string }
	decode(t, holder.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &app)
	if app.Id == "" {
		t.Fatal("apply: empty id")
	}

	type item struct {
		Kind  string `json:"kind"`
		Title string `json:"title"`
		Href  string `json:"href"`
	}
	type items struct {
		Items []item `json:"items"`
		Count int    `json:"count"`
	}
	bell := func(c *client, path string) items {
		t.Helper()
		var out items
		r := c.get(path)
		if r.StatusCode != 200 {
			t.Fatalf("GET %s: %d", path, r.StatusCode)
		}
		decode(t, r, &out)
		if out.Count != len(out.Items) {
			t.Fatalf("count %d must match the list here: %+v", out.Count, out.Items)
		}
		return out
	}
	find := func(b items, kind, href string) *item {
		for i := range b.Items {
			if b.Items[i].Kind == kind && (href == "" || b.Items[i].Href == href) {
				return &b.Items[i]
			}
		}
		return nil
	}
	mine := func() items { return bell(holder, "/api/v1/me/action-items") }
	hm := func() items { return bell(admin, "/api/v1/admin/action-items") }

	// --- submitted: the harbormaster must decide; the applicant has nothing to do ---
	if it := find(hm(), "review", "/admin/permits/"+app.Id); it == nil || !strings.Contains(it.Title, "Canoe rack") {
		t.Fatalf("admin must see the review item with an admin URL: %+v", hm())
	}
	if b := mine(); len(b.Items) != 0 {
		t.Fatalf("the applicant has nothing to do yet: %+v", b)
	}

	// --- request for information: ONE item for the applicant (not also a message item) ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/request-info", obj("body", "Please add your registration.")); r.StatusCode != 204 {
		t.Fatalf("request-info: %d", r.StatusCode)
	}
	b := mine()
	if find(b, "info_requested", "/permits/"+app.Id) == nil || find(b, "message", "") != nil {
		t.Fatalf("applicant: one info_requested item and no separate message item: %+v", b)
	}

	// --- the applicant replies: their item clears; the admin gets an unread message, and the
	// harbormasters' email links to the admin record ---
	if r := holder.post("/api/v1/applications/"+app.Id+"/messages", obj("body", "Here it is.")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("reply: %d", r.StatusCode)
	}
	if b := mine(); find(b, "info_requested", "") != nil {
		t.Fatalf("the reply clears the request: %+v", b)
	}
	if find(hm(), "message", "/admin/permits/"+app.Id) == nil {
		t.Fatalf("admin must see the unread applicant message: %+v", hm())
	}
	sawButton := false
	for _, m := range e.mail.to(e.adminEmail) {
		if strings.HasPrefix(m.Subject, "Applicant replied") && strings.Contains(m.TextBody, "/admin/permits/"+app.Id) {
			sawButton = true
		}
	}
	if !sawButton {
		t.Fatal("the harbormasters' reply email must link to the admin record")
	}

	// --- opening the record marks it read for THIS admin ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/read", nil); r.StatusCode != 204 {
		t.Fatalf("admin mark read: %d", r.StatusCode)
	}
	if find(hm(), "message", "") != nil {
		t.Fatalf("read clears the admin's message item: %+v", hm())
	}

	// --- a plain harbormaster message: the applicant has an unread message until they open it ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/messages", obj("body", "Thanks, looks good.")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("admin message: %d", r.StatusCode)
	}
	if find(mine(), "message", "/permits/"+app.Id) == nil {
		t.Fatalf("applicant must see the unread message: %+v", mine())
	}
	stranger := e.client(t, ptown)
	stranger.ensureCSRF()
	if r := stranger.post("/api/v1/auth/register", obj("email", "bell-stranger@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register stranger: %d", r.StatusCode)
	}
	if r := stranger.post("/api/v1/applications/"+app.Id+"/read", nil); r.StatusCode != 404 {
		t.Fatalf("another person cannot mark it read: %d", r.StatusCode)
	}
	if r := holder.post("/api/v1/applications/"+app.Id+"/read", nil); r.StatusCode != 204 {
		t.Fatalf("holder mark read: %d", r.StatusCode)
	}
	if find(mine(), "message", "") != nil {
		t.Fatalf("read clears the applicant's message item: %+v", mine())
	}

	// --- grant: the review clears; the fee raises an invoice the applicant must pay ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "BELL-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}
	if find(hm(), "review", "") != nil {
		t.Fatalf("the grant clears the review item: %+v", hm())
	}
	pay := find(mine(), "payment_due", "")
	if pay == nil || !strings.HasPrefix(pay.Href, "/invoices/") || pay.Title != "Pay $25.00" {
		t.Fatalf("applicant must see the invoice to pay: %+v", mine())
	}
	invoiceID := strings.TrimPrefix(pay.Href, "/invoices/")
	if r := admin.post("/api/v1/admin/invoices/"+invoiceID+"/record-payment", obj("method", "check")); r.StatusCode != 204 {
		t.Fatalf("record payment: %d", r.StatusCode)
	}
	if find(mine(), "payment_due", "") != nil {
		t.Fatalf("paying clears the payment item: %+v", mine())
	}

	// --- a proactive applicant message: its email to the harbormasters has the button too ---
	if r := holder.post("/api/v1/applications/"+app.Id+"/messages", obj("body", "When can I bring the canoe?")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("proactive message: %d", r.StatusCode)
	}
	sawButton = false
	for _, m := range e.mail.to(e.adminEmail) {
		if strings.HasPrefix(m.Subject, "New message") && strings.Contains(m.TextBody, "/admin/permits/"+app.Id) {
			sawButton = true
		}
	}
	if !sawButton {
		t.Fatal("the harbormasters' new-message email must link to the admin record")
	}

	// --- the admin bell is admin-only ---
	if r := holder.get("/api/v1/admin/action-items"); r.StatusCode != 403 {
		t.Fatalf("a non-admin cannot read the admin bell: %d", r.StatusCode)
	}
}

func TestAdminActionItems_PatonAlertsAndOverdueInvoices(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// 1. Create a PATON and log an off_station check.
	var createdPaton struct {
		ID string `json:"id"`
	}
	r := admin.post("/api/v1/admin/patons", obj(
		"aidName", "Channel Buoy 4",
		"llnrOrLocalId", "LLNR-404",
		"permittedPoint", obj("type", "Point", "coordinates", []float64{-70.18, 42.05}),
	))
	if r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("create paton: %d", r.StatusCode)
	}
	decode(t, r, &createdPaton)

	if r := admin.post("/api/v1/admin/patons/"+createdPaton.ID+"/checks", obj(
		"status", "off_station",
		"observedPoint", obj("type", "Point", "coordinates", []float64{-70.181, 42.051}),
		"notes", "Drifted east after storm",
	)); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("create paton check: %d", r.StatusCode)
	}

	// 2. Create an open invoice and backdate issued_at > 30 days.
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Desk Slip", "priceCents", 4000, "glCodeId", glCodeID(t, admin, "7400-SLIP"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)

	holder := e.client(t, ptown)
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", "overdue@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, holder)
	var app struct{ Id string }
	decode(t, holder.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &app)
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "DESK-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}

	if _, err := e.superPool.Exec(context.Background(), `UPDATE invoices SET issued_at = now() - interval '35 days'`); err != nil {
		t.Fatal(err)
	}

	// 3. Verify /admin/action-items returns paton_alert and invoice_overdue with inline history.
	type hist struct {
		At      string `json:"at"`
		Summary string `json:"summary"`
	}
	type item struct {
		Kind    string `json:"kind"`
		Title   string `json:"title"`
		Href    string `json:"href"`
		History []hist `json:"history"`
	}
	var resp struct {
		Items []item `json:"items"`
		Count int    `json:"count"`
	}
	decode(t, admin.get("/api/v1/admin/action-items"), &resp)

	var sawPaton, sawInvoice bool
	for _, it := range resp.Items {
		if it.Kind == "paton_alert" && strings.Contains(it.Href, createdPaton.ID) && len(it.History) > 0 {
			sawPaton = true
		}
		if it.Kind == "invoice_overdue" && strings.HasPrefix(it.Href, "/console/invoices/") && len(it.History) > 0 {
			sawInvoice = true
		}
	}
	if !sawPaton || !sawInvoice {
		t.Fatalf("expected paton_alert (%v) and invoice_overdue (%v) with history in %+v", sawPaton, sawInvoice, resp.Items)
	}
}
