package api_test

import (
	"context"
	"strings"
	"testing"
	"time"
)

// TestSalesPhoneOnlyCustomerE2E: a person with a phone and no email buys on account (and is
// stopped at the limit), pays now, and cannot take "pay on phone". Billing the accounts makes
// the invoice, sends no email, and says how many invoices it did not email.
func TestSalesPhoneOnlyCustomerE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	admin := e.client(t, "ptown")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE users SET permissions='{sales.record}' WHERE id=$1`, e.ownerID); err != nil {
		t.Fatal(err)
	}
	var ice struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/products", obj("name", "Ice", "unit", "bag", "priceCents", 500, "glCodeId", glCodeID(t, admin, "4500-ICE"))), &ice)
	var made struct {
		Person struct {
			Id string `json:"id"`
		} `json:"person"`
	}
	decode(t, admin.post("/api/v1/admin/people", obj("displayName", "Pat Phone", "phone", "508-555-0142", "accountAllowed", true, "accountLimitCents", 1500)), &made)
	pat := made.Person.Id
	line := func(n int) []any { return []any{obj("productId", ice.ID, "quantity", n)} }
	type saleOut struct {
		Settlement   string  `json:"settlement"`
		CustomerName string  `json:"customerName"`
		InvoiceID    *string `json:"invoiceId"`
		Payment      string  `json:"payment"`
		AccountOwes  *int    `json:"accountUnpaidCents"`
	}

	sentCount := func() int {
		e.mail.mu.Lock()
		defer e.mail.mu.Unlock()
		return len(e.mail.sent)
	}

	// On account: succeeds, appends the account line, names the person in the Logbook.
	var s1 saleOut
	r := admin.post("/api/v1/admin/sales", obj("customerUserId", pat, "lines", line(2), "settlement", "account"))
	if r.StatusCode != 200 {
		t.Fatalf("on account: %d", r.StatusCode)
	}
	decode(t, r, &s1)
	if s1.CustomerName != "Pat Phone" || s1.AccountOwes == nil || *s1.AccountOwes != 1000 {
		t.Fatalf("on account result: %+v", s1)
	}
	var summary string
	if err := e.superPool.QueryRow(ctx, `SELECT summary FROM activity_feed WHERE kind='sale.recorded' AND subject_user_id=$1`, pat).Scan(&summary); err != nil || !strings.Contains(summary, "Pat Phone") {
		t.Fatalf("Logbook summary %q (%v)", summary, err)
	}
	// The limit still refuses.
	r = admin.post("/api/v1/admin/sales", obj("customerUserId", pat, "lines", line(2), "settlement", "account"))
	if r.StatusCode != 409 {
		t.Fatalf("over the limit: want 409, got %d", r.StatusCode)
	}
	r.Body.Close()

	// Pay on phone needs an email.
	r = admin.post("/api/v1/admin/sales", obj("customerUserId", pat, "lines", line(1), "settlement", "pay_on_phone"))
	if r.StatusCode != 400 {
		t.Fatalf("pay on phone: want 400, got %d", r.StatusCode)
	}
	var er struct{ Message, Field string }
	decode(t, r, &er)
	if er.Field != "settlement" || er.Message != "This customer has no email address, so the invoice cannot be sent. Put it on account or take payment now." {
		t.Fatalf("pay on phone refusal: %+v", er)
	}
	if n := 0; e.superPool.QueryRow(ctx, `SELECT count(*) FROM sales WHERE holder_user_id=$1`, pat).Scan(&n) != nil || n != 1 {
		t.Fatalf("a refused sale left a row: %d sales", n)
	}

	// Paid now: the invoice is made and paid; no email goes anywhere.
	mails := sentCount()
	var s2 saleOut
	decode(t, admin.post("/api/v1/admin/sales", obj("customerUserId", pat, "lines", line(1), "settlement", "paid", "method", "cash")), &s2)
	if s2.InvoiceID == nil || s2.Payment != "recorded" {
		t.Fatalf("paid now: %+v", s2)
	}

	// Billing the accounts: one invoice, not emailed, counted.
	var bill struct {
		Invoices   int      `json:"invoices"`
		NotEmailed int      `json:"notEmailed"`
		InvoiceIDs []string `json:"invoiceIds"`
	}
	decode(t, admin.post("/api/v1/admin/sales/bill-accounts", obj()), &bill)
	if bill.Invoices != 1 || len(bill.InvoiceIDs) != 1 || bill.NotEmailed != 1 {
		t.Fatalf("bill accounts: %+v", bill)
	}

	// Sending the invoice again says why nothing went out.
	r = admin.post("/api/v1/admin/invoices/"+bill.InvoiceIDs[0]+"/resend", obj())
	if r.StatusCode != 409 {
		t.Fatalf("resend to a person with no email: want 409, got %d", r.StatusCode)
	}
	r.Body.Close()
	time.Sleep(300 * time.Millisecond) // the billing run emails in the background
	if got := sentCount(); got != mails {
		t.Fatalf("a person with no email was sent %d email(s)", got-mails)
	}
}
