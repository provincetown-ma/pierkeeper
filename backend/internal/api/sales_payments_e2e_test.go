package api_test

import (
	"context"
	"fmt"
	"net/http"
	"testing"
)

// TestSalesPartPaymentsE2E: an invoice of counter-sale lines can be paid in parts, offline and
// by card (settled through the webhook), for a billed account invoice and a pay-on-the-phone
// invoice. A split product line keeps its product, quantity and unit price (the product line
// CHECK). Then one payment of each is refunded, and the rest still owed is voided.
func TestSalesPartPaymentsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE users SET permissions='{sales.record}' WHERE id=$1`, e.ownerID); err != nil {
		t.Fatal(err)
	}
	// Connect Stripe (the fake) so the customer can pay by card. Absorb mode: no fee line.
	if r := admin.post("/api/v1/admin/finance/connect", obj("contactEmail", "finance@provincetown.example.gov")); r.StatusCode != 200 {
		t.Fatalf("connect: %d", r.StatusCode)
	}
	var acctID string
	if err := e.superPool.QueryRow(ctx, `SELECT stripe_account_id FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&acctID); err != nil {
		t.Fatal(err)
	}
	e.fakeStripe.SetFlags(acctID, true, true)
	if r := admin.get("/api/v1/admin/finance/status"); r.StatusCode != 200 {
		t.Fatalf("status: %d", r.StatusCode)
	}

	var ice struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/products", obj("name", "Ice", "unit", "bag", "priceCents", 500, "glCodeId", glCodeID(t, admin, "4500-ICE"))), &ice)
	jane := e.client(t, ptown)
	jane.ensureCSRF()
	if r := jane.post("/api/v1/auth/register", obj("email", "jane-parts@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, jane)
	var janeID string
	e.giveRecord(t, "jane-parts@x.test")
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE email='jane-parts@x.test'`).Scan(&janeID); err != nil {
		t.Fatal(err)
	}
	if r := admin.put("/api/v1/admin/users/"+janeID+"/account", obj("allowed", true)); r.StatusCode != 200 {
		t.Fatalf("allow account: %d", r.StatusCode)
	}

	type invoice struct {
		ID           string `json:"id"`
		Status       string `json:"status"`
		BalanceCents int    `json:"balanceCents"`
		Charges      []struct {
			ID          string `json:"id"`
			Kind        string `json:"kind"`
			Status      string `json:"status"`
			AmountCents int    `json:"amountCents"`
		} `json:"charges"`
		Payments []struct {
			ID          string `json:"id"`
			Method      string `json:"method"`
			AmountCents int    `json:"amountCents"`
			Status      string `json:"status"`
		} `json:"payments"`
	}
	getInvoice := func(id string) invoice {
		t.Helper()
		var inv invoice
		decode(t, admin.get("/api/v1/invoices/"+id), &inv)
		return inv
	}

	// (a) A billed account invoice: $50.00 of ice on account, then billed.
	if r := admin.post("/api/v1/admin/sales", obj("customerUserId", janeID, "settlement", "account",
		"lines", []any{obj("productId", ice.ID, "quantity", 10)})); r.StatusCode != 200 {
		t.Fatalf("account sale: %d", r.StatusCode)
	}
	var bill struct {
		InvoiceIDs []string `json:"invoiceIds"`
	}
	decode(t, admin.post("/api/v1/admin/sales/bill-accounts", obj()), &bill)
	if len(bill.InvoiceIDs) != 1 {
		t.Fatalf("bill accounts: %+v", bill)
	}
	accountInv := bill.InvoiceIDs[0]

	// (b) A pay-on-the-phone invoice: $40.00 of ice.
	var phone struct {
		InvoiceID string `json:"invoiceId"`
	}
	decode(t, admin.post("/api/v1/admin/sales", obj("customerUserId", janeID, "settlement", "pay_on_phone",
		"lines", []any{obj("productId", ice.ID, "quantity", 8)})), &phone)
	if phone.InvoiceID == "" {
		t.Fatal("pay on phone: no invoice")
	}

	n := 0
	payCard := func(invoiceID string, amount int) {
		t.Helper()
		n++
		var start struct {
			SessionId string `json:"sessionId"`
		}
		decode(t, jane.post("/api/v1/invoices/"+invoiceID+"/checkout", obj("amountCents", amount)), &start)
		if start.SessionId == "" {
			t.Fatalf("checkout %s: no session", invoiceID)
		}
		payload := fmt.Appendf(nil,
			`{"id":"evt_%s","object":"event","type":"checkout.session.completed","account":%q,"data":{"object":{"id":%q,"payment_intent":"pi_sale_part_%d","payment_status":"paid","amount_total":%d,"currency":"usd","metadata":{"invoiceId":%q}}}}`,
			start.SessionId, acctID, start.SessionId, n, amount, invoiceID)
		if c := postWebhook(t, e, payload); c != http.StatusOK {
			t.Fatalf("card part-payment settlement: %d", c)
		}
	}

	for _, inv := range []struct {
		id    string
		total int
	}{{accountInv, 5000}, {phone.InvoiceID, 4000}} {
		// Offline part: $20.00 cash.
		if r := admin.post("/api/v1/admin/invoices/"+inv.id+"/record-payment", obj("method", "cash", "amountCents", 2000)); r.StatusCode != 204 {
			t.Fatalf("offline part-payment of %s: %d", inv.id, r.StatusCode)
		}
		// Card part: $10.00, settled through the webhook.
		payCard(inv.id, 1000)
		got := getInvoice(inv.id)
		if got.Status != "open" || got.BalanceCents != inv.total-3000 || len(got.Payments) != 2 {
			t.Fatalf("after two part-payments: %+v", got)
		}
	}
	// Every split portion is a whole product line: product, quantity and unit price are kept.
	var bad int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM charges WHERE kind='product'
		AND (product_id IS NULL OR quantity IS NULL OR unit_price_cents IS NULL OR sale_id IS NULL)`).Scan(&bad); err != nil || bad != 0 {
		t.Fatalf("product lines without their product: %d %v", bad, err)
	}
	var portions int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM charges WHERE kind='product' AND status='paid'`).Scan(&portions); err != nil || portions != 4 {
		t.Fatalf("want 4 paid portions, got %d %v", portions, err)
	}

	// Refund one payment of each: the cash part of (a), the card part of (b).
	refund := func(invoiceID, method string) {
		t.Helper()
		for _, p := range getInvoice(invoiceID).Payments {
			if p.Method == method && p.Status == "succeeded" {
				if r := admin.post("/api/v1/admin/payments/"+p.ID+"/refund", obj("cancelPermit", false)); r.StatusCode != 204 {
					t.Fatalf("refund %s payment: %d", method, r.StatusCode)
				}
				return
			}
		}
		t.Fatalf("no %s payment on %s", method, invoiceID)
	}
	refund(accountInv, "cash")
	refund(phone.InvoiceID, "card")
	for _, id := range []string{accountInv, phone.InvoiceID} {
		got := getInvoice(id)
		refunded := 0
		for _, c := range got.Charges {
			if c.Status == "refunded" {
				refunded++
			}
		}
		if refunded != 1 || got.Status != "open" {
			t.Fatalf("after one refund: %+v", got)
		}
	}

	// Void the part still owed: the invoice is then settled.
	for _, id := range []string{accountInv, phone.InvoiceID} {
		for _, c := range getInvoice(id).Charges {
			if c.Status == "owed" {
				if r := admin.post("/api/v1/admin/charges/"+c.ID+"/void", nil); r.StatusCode != 204 {
					t.Fatalf("void the owed part: %d", r.StatusCode)
				}
			}
		}
		got := getInvoice(id)
		if got.BalanceCents != 0 || got.Status != "paid" {
			t.Fatalf("after voiding the rest: %+v", got)
		}
	}
	var voids int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE action='sale.void_line'`).Scan(&voids); err != nil || voids != 2 {
		t.Fatalf("sale.void_line audits: %d %v", voids, err)
	}
}
