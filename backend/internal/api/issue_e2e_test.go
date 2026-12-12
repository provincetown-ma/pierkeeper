package api_test

import (
	"context"
	"strings"
	"testing"
)

// TestIssuePermitE2E: the harbormaster issues permits in person, in one request each — a new
// walk-in paid by check, the same customer again with an emailed invoice, and a waived fee.
// Each is the same record as any permit (application + permit + invoice), and the refusals say
// what is wrong.
func TestIssuePermitE2E(t *testing.T) {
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

	// The person's apply form gets the same fee from the public quote, with no sign-in; an
	// unknown type is 404.
	visitor := e.anon(t, ptown)
	var fq struct {
		FeeCents int `json:"feeCents"`
	}
	decode(t, visitor.get("/api/v1/apply/permit-types/"+pt.ID+"/quote?loaFt=20"), &fq)
	if fq.FeeCents != 4000 {
		t.Fatalf("public quote: %+v", fq)
	}
	if r := visitor.get("/api/v1/apply/permit-types/00000000-0000-0000-0000-000000000000/quote"); r.StatusCode != 404 {
		t.Fatalf("unknown type quote: %d", r.StatusCode)
	}

	// --- a walk-in: new customer, paid by check at the counter ---
	walkIn := issue(obj("email", "walkin@x.test", "name", "Wanda Walker", "phone", "508-555-0199",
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
	// A new customer with no password gets ONE welcome email: what was done, and a set-password
	// link that opens their permit. No separate "granted" or "invoice due" email.
	walkMail := e.mail.to("walkin@x.test")
	if len(walkMail) != 1 || !strings.HasPrefix(walkMail[0].Subject, "Welcome") {
		subjects := []string{}
		for _, m := range walkMail {
			subjects = append(subjects, m.Subject)
		}
		t.Fatalf("one welcome email, got %v", subjects)
	}
	w := walkMail[0].TextBody
	if !strings.Contains(w, "permit #IP-1") || !strings.Contains(w, "$40.00 fee is paid by check") ||
		!strings.Contains(w, "/set-password") || !strings.Contains(w, "next=%2Fpermits%2FIP-1") {
		t.Fatalf("welcome email body:\n%s", w)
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

	// --- a new customer invoiced to pay on their phone: the welcome link opens the permit,
	// whose page takes the fee ---
	phone := issue(obj("email", "phonepay@x.test", "name", "Pat Phone", "permitTypeId", pt.ID, "permitNumber", "IP-5", "payment", "invoice"))
	if phone.Payment != "invoice" || invoiceStatus(*phone.InvoiceId) != "open" {
		t.Fatalf("invoiced new customer: %+v", phone)
	}
	pm := e.mail.to("phonepay@x.test")
	if len(pm) != 1 || !strings.Contains(pm[0].TextBody, "fee is due") || !strings.Contains(pm[0].TextBody, "next=%2Fpermits%2FIP-5") {
		t.Fatalf("the welcome email sends a new customer to their permit to pay: %+v", pm)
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

	// --- an inventory unit: issued once, then the same unit → 409 naming inventoryUnitId ---
	root, units := seedInventory(t, e.superPool, e.tenantID, "Dock", 1)
	var inv struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dock slip", "priceCents", 0, "glCodeId", glCodeID(t, admin, "7400-DOCK"), "active", true,
		"billingPeriod", "annual", "spatialMode", "inventory", "inventoryNodeIds", []string{root.String()},
	)), &inv)
	issue(obj("customerUserId", walkIn.CustomerUserId, "permitTypeId", inv.ID, "inventoryUnitId", units[0].String(), "permitNumber", "D-1", "payment", "waive"))
	{
		r := admin.post("/api/v1/admin/permits/issue", obj("customerUserId", walkIn.CustomerUserId, "permitTypeId", inv.ID,
			"inventoryUnitId", units[0].String(), "permitNumber", "D-2", "payment", "waive"))
		var er struct{ Message, Field string }
		decodeStatus(t, r, 409, &er)
		if er.Field != "inventoryUnitId" || er.Message != "That spot was just taken. Choose another." {
			t.Fatalf("issue on a taken unit: %+v", er)
		}
	}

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

// TestIssueNewMooringE2E: the harbormaster places a NEW mooring on the map while issuing the
// permit. The point is checked like an application (inside a mooring field); the mooring is
// created, assigned to the customer, and named by the permit number. A point outside every
// field is refused with the reason.
func TestIssueNewMooringE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}
	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main Harbor", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}
	var types []struct {
		ID          string `json:"id"`
		SpatialMode string `json:"spatialMode"`
	}
	decode(t, admin.get("/api/v1/apply/permit-types"), &types)
	var mooringType string
	for _, ty := range types {
		if ty.SpatialMode == "mooring" {
			mooringType = ty.ID
		}
	}
	if mooringType == "" {
		t.Fatal("the built-in mooring type is missing")
	}

	body := func(pt map[string]any, number string) map[string]any {
		return obj("email", "newmooring@x.test", "name", "Nia Mooring", "permitTypeId", mooringType,
			"point", pt, "vesselName", "Sea Lark", "vesselType", "Sailboat", "vesselLoaFt", 28,
			"permitNumber", number, "payment", "waive")
	}
	// Outside every mooring field: refused, with the reason.
	r := admin.post("/api/v1/admin/permits/issue", body(point(-70.188, 42.050), "NM-0"))
	if r.StatusCode != 422 {
		t.Fatalf("outside the field: want 422, got %d", r.StatusCode)
	}
	var er struct{ Message string }
	decode(t, r, &er)
	if !strings.Contains(er.Message, "not allowed") {
		t.Fatalf("the refusal says why: %q", er.Message)
	}

	// Inside the field: issued, and the new mooring is on the map under the permit number.
	r = admin.post("/api/v1/admin/permits/issue", body(point(-70.182, 42.050), "NM-1"))
	if r.StatusCode != 200 {
		t.Fatalf("issue at a new point: %d", r.StatusCode)
	}
	var m struct {
		Moorings struct {
			Features []struct {
				Properties map[string]any `json:"properties"`
			} `json:"features"`
		} `json:"moorings"`
	}
	decode(t, admin.get("/api/v1/map"), &m)
	found := false
	for _, f := range m.Moorings.Features {
		if f.Properties["label"] == "NM-1" && f.Properties["status"] == "assigned" {
			found = true
		}
	}
	if !found {
		t.Fatalf("the new mooring, assigned and named by its permit number, is on the map: %+v", m.Moorings.Features)
	}
}

// TestIssuePermitPhoneOnlyCustomerE2E: a person with a phone and no email gets a permit in person.
// The permit issues with payment paid, with an invoice and with no charge. No email goes out,
// the person already existed, and the legacy new-customer path with a bad phone is refused.
func TestIssuePermitPhoneOnlyCustomerE2E(t *testing.T) {
	e := setupMapAPI(t)
	admin := e.client(t, "ptown")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	var pt struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 4000, "glCodeId", glCodeID(t, admin, "7300-KAYAK-PO"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
	)), &pt)
	var made struct {
		Person struct {
			Id string `json:"id"`
		} `json:"person"`
	}
	decode(t, admin.post("/api/v1/admin/people", obj("displayName", "Pat Phone", "phone", "508-555-0142")), &made)
	pat := made.Person.Id
	sent := func() int {
		e.mail.mu.Lock()
		defer e.mail.mu.Unlock()
		return len(e.mail.sent)
	}
	before := sent()

	type result struct {
		CustomerUserId string  `json:"customerUserId"`
		NewCustomer    bool    `json:"newCustomer"`
		InvoiceId      *string `json:"invoiceId"`
		Payment        string  `json:"payment"`
		PermitNumber   string  `json:"permitNumber"`
	}
	for i, body := range []map[string]any{
		{"payment": "paid", "method": "cash"},
		{"payment": "invoice"},
		{"payment": "waive"},
	} {
		body["customerUserId"], body["permitTypeId"] = pat, pt.ID
		body["permitNumber"] = []string{"PO-1", "PO-2", "PO-3"}[i]
		r := admin.post("/api/v1/admin/permits/issue", body)
		if r.StatusCode != 200 {
			t.Fatalf("issue %v: %d", body["payment"], r.StatusCode)
		}
		var out result
		decode(t, r, &out)
		want := map[string]string{"paid": "paid", "invoice": "invoice", "waive": "waived"}[body["payment"].(string)]
		if out.NewCustomer || out.CustomerUserId != pat || out.Payment != want {
			t.Fatalf("issue %v: %+v", body["payment"], out)
		}
	}
	if after := sent(); after != before {
		t.Fatalf("a person with no email gets no email: %d sent", after-before)
	}

	// Every other action that can email the person gives no error and sends nothing to them: a
	// message on the application, a revoke, and a message to everyone by email and text.
	var one struct {
		ApplicationId string `json:"applicationId"`
		PermitId      string `json:"permitId"`
	}
	decode(t, admin.post("/api/v1/admin/permits/issue", obj("customerUserId", pat, "permitTypeId", pt.ID,
		"permitNumber", "PO-9", "payment", "waive")), &one)
	if r := admin.post("/api/v1/admin/applications/"+one.ApplicationId+"/messages", obj("body", "Your sticker is ready.")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("message to a person with no email: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/permits/"+one.PermitId+"/revoke", obj("refund", false)); r.StatusCode != 200 {
		t.Fatalf("revoke for a person with no email: %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(context.Background(), `UPDATE users SET permissions='{messages.send}' WHERE id=$1`, e.ownerID); err != nil {
		t.Fatal(err)
	}
	if r := admin.post("/api/v1/admin/messages", obj("subject", "Storm warning", "body", "Secure your kayak.",
		"channels", []string{"email", "in_app"}, "audience", obj("everyone", true))); r.StatusCode != 202 {
		t.Fatalf("broadcast: %d", r.StatusCode)
	}
	if _, err := e.messaging.DeliverPending(context.Background(), e.tenantID); err != nil {
		t.Fatalf("deliver: %v", err)
	}
	var status, detail string
	if err := e.superPool.QueryRow(context.Background(), `SELECT d.status, d.detail FROM broadcast_deliveries d
		JOIN broadcast_recipients r ON r.id = d.recipient_id WHERE r.user_id = $1 AND d.channel = 'email'`, pat).Scan(&status, &detail); err != nil ||
		status != "skipped" || detail != "No email address" {
		t.Fatalf("email delivery to a person with no email: %q %q (%v)", status, detail, err)
	}
	e.mail.mu.Lock()
	for _, m := range e.mail.sent {
		if strings.TrimSpace(m.To) == "" {
			t.Fatalf("an email with no recipient was sent: %q", m.Subject)
		}
	}
	e.mail.mu.Unlock()

	// A person with a phone and no name and no email never shows a blank name: the phone stands in.
	var nameless string
	if err := e.superPool.QueryRow(context.Background(), `WITH i AS (INSERT INTO identities (phone) VALUES ('+15085550177') RETURNING id)
		INSERT INTO users (tenant_id, identity_id, email, role) SELECT $1, id, NULL, 'user' FROM i RETURNING id`, e.tenantID).Scan(&nameless); err != nil {
		t.Fatal(err)
	}
	var nl struct {
		ApplicationId string `json:"applicationId"`
	}
	decode(t, admin.post("/api/v1/admin/permits/issue", obj("customerUserId", nameless, "permitTypeId", pt.ID,
		"permitNumber", "PO-11", "payment", "waive")), &nl)
	var view struct {
		HolderName *string `json:"holderName"`
	}
	decode(t, admin.get("/api/v1/permits/view/"+nl.ApplicationId), &view)
	if view.HolderName == nil || *view.HolderName != "+15085550177" {
		t.Fatalf("the holder name falls back to the phone: %v", view.HolderName)
	}

	// The old path with the email of an account that has a phone: the phone does not change.
	decode(t, admin.post("/api/v1/admin/people", obj("displayName", "Has Phone", "email", "hasphone@x.test", "phone", "508-555-0188")), &made)
	if r := admin.post("/api/v1/admin/permits/issue", obj("email", "hasphone@x.test", "phone", "617-555-0100",
		"permitTypeId", pt.ID, "permitNumber", "PO-5", "payment", "waive")); r.StatusCode != 200 {
		t.Fatalf("issue by email: %d", r.StatusCode)
	}
	var kept string
	if err := e.superPool.QueryRow(context.Background(), `SELECT i.phone FROM identities i JOIN identity_emails ie ON ie.identity_id=i.id WHERE ie.email='hasphone@x.test'`).Scan(&kept); err != nil || kept != "+15085550188" {
		t.Fatalf("a harbormaster must not change the phone of an account: %q %v", kept, err)
	}

	// The old path: a new customer typed by email with a phone that is not a phone is refused.
	r := admin.post("/api/v1/admin/permits/issue", obj("email", "badphone@x.test", "name", "B", "phone", "555-0199",
		"permitTypeId", pt.ID, "permitNumber", "PO-4", "payment", "waive"))
	if r.StatusCode != 400 {
		t.Fatalf("bad phone: want 400, got %d", r.StatusCode)
	}
	r.Body.Close()
}
