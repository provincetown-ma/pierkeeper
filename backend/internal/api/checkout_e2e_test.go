package api_test

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/google/uuid"
)

// TestCheckoutE2E drives the whole online-payment loop against the FakeProvider: session
// creation on the connected account, the pass-through convenience fee (including the
// restart case that would otherwise charge a fee on a fee), webhook settlement and its
// idempotency, abandonment teardown, and refunds (card + offline + dashboard-initiated).
func TestCheckoutE2E(t *testing.T) {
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
	mkPricedType := func(name, gl string, price int) permitType {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", name, "priceCents", price, "glCodeId", glCodeID(t, admin, gl), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
		)), &pt)
		if pt.ID == "" {
			t.Fatalf("create type %s: %+v", name, pt)
		}
		return pt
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
	// grantTo applies for pt as c and grants it, returning the resulting open invoice.
	type apiInvoice struct {
		ID           string  `json:"id"`
		Reference    string  `json:"reference"`
		Status       string  `json:"status"`
		TotalCents   int     `json:"totalCents"`
		BalanceCents int     `json:"balanceCents"`
		Payable      bool    `json:"payable"`
		PaymentID    *string `json:"paymentId"`
		Charges      []struct {
			Kind        string  `json:"kind"`
			Description string  `json:"description"`
			AmountCents int     `json:"amountCents"`
			GlCode      string  `json:"glCode"`
			Status      string  `json:"status"`
			Method      string  `json:"method"`
			PaymentID   *string `json:"paymentId"`
		} `json:"charges"`
	}
	grantTo := func(c *client, pt permitType, permitNo string) apiInvoice {
		var res struct{ Id string }
		decode(t, c.post("/api/v1/applications", obj(
			"permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"),
		)), &res)
		if r := admin.post("/api/v1/admin/applications/"+res.Id+"/grant", obj("permitNumber", permitNo)); r.StatusCode != 204 {
			t.Fatalf("grant %s: %d", permitNo, r.StatusCode)
		}
		var mine struct {
			Invoices []apiInvoice `json:"invoices"`
		}
		decode(t, c.get("/api/v1/invoices/mine"), &mine)
		if len(mine.Invoices) == 0 {
			t.Fatalf("no invoice after granting %s", permitNo)
		}
		return mine.Invoices[0] // newest first
	}

	priced := mkPricedType("Dock slip pay", "7500-PAY", 35000)
	holder := mkUser("pay-holder@x.test")

	// --- 1. not connected → 409 (no tenant_stripe_accounts row yet) ---
	inv1 := grantTo(holder, priced, "PAY-1")
	if inv1.Payable {
		t.Fatalf("invoice must not be payable before Stripe onboarding: %+v", inv1)
	}
	if c := holder.post("/api/v1/invoices/"+inv1.ID+"/checkout", nil).StatusCode; c != 409 {
		t.Fatalf("checkout before connect: want 409, got %d", c)
	}

	// --- 2. connect + enable (the status read persists charges_enabled) ---
	var conn struct {
		Url string `json:"url"`
	}
	decode(t, admin.post("/api/v1/admin/finance/connect", obj()), &conn)
	var acctID string
	if err := e.superPool.QueryRow(ctx,
		`SELECT stripe_account_id FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&acctID); err != nil {
		t.Fatalf("account row: %v", err)
	}
	e.fakeStripe.SetFlags(acctID, true, true)
	var st struct {
		ChargesEnabled bool `json:"chargesEnabled"`
	}
	decode(t, admin.get("/api/v1/admin/finance/status"), &st) // persists the flags
	if !st.ChargesEnabled {
		t.Fatal("charges should be enabled after onboarding")
	}

	// --- 3. absorb mode: session lines mirror the invoice exactly, no fee ---
	var start struct {
		Url       string `json:"url"`
		SessionId string `json:"sessionId"`
	}
	decode(t, holder.post("/api/v1/invoices/"+inv1.ID+"/checkout", nil), &start)
	if start.Url == "" || start.SessionId == "" {
		t.Fatalf("checkout start: %+v", start)
	}
	sess := e.fakeStripe.Session(start.SessionId)
	if sess == nil || sess.AccountID != acctID {
		t.Fatalf("session should be created ON the connected account: %+v", sess)
	}
	if len(sess.Lines) != 1 || sess.Lines[0].AmountCents != 35000 {
		t.Fatalf("absorb mode should mirror the invoice lines with no fee: %+v", sess.Lines)
	}
	if sess.Metadata["invoiceId"] != inv1.ID {
		t.Fatalf("session metadata must carry the invoice id: %+v", sess.Metadata)
	}
	var payStatus string
	var payAmount int
	if err := e.superPool.QueryRow(ctx,
		`SELECT status, amount_cents FROM payments WHERE stripe_checkout_session_id=$1`, start.SessionId).
		Scan(&payStatus, &payAmount); err != nil {
		t.Fatalf("pending payment row: %v", err)
	}
	if payStatus != "pending" || payAmount != 35000 {
		t.Fatalf("pending payment: status=%q amount=%d", payStatus, payAmount)
	}

	// --- 4. scoping: stranger + unknown → 404 ---
	stranger := mkUser("pay-stranger@x.test")
	if c := stranger.post("/api/v1/invoices/"+inv1.ID+"/checkout", nil).StatusCode; c != 404 {
		t.Fatalf("stranger checkout: want 404, got %d", c)
	}
	if c := holder.post("/api/v1/invoices/"+uuid.NewString()+"/checkout", nil).StatusCode; c != 404 {
		t.Fatalf("unknown invoice checkout: want 404, got %d", c)
	}
	if c := stranger.get("/api/v1/checkout/status?session=" + start.SessionId).StatusCode; c != 404 {
		t.Fatalf("stranger status: want 404, got %d", c)
	}

	// --- 5. settlement + idempotency ---
	completed := func(sessionID, intent, invoiceID string) []byte {
		return fmt.Appendf(nil,
			`{"id":"evt_%s","type":"checkout.session.completed","account":%q,"data":{"object":{"id":%q,"payment_intent":%q,"metadata":{"invoiceId":%q}}}}`,
			sessionID, acctID, sessionID, intent, invoiceID)
	}
	payload := completed(start.SessionId, "pi_fake_1", inv1.ID)
	if c := postWebhook(t, e, payload); c != http.StatusOK {
		t.Fatalf("settlement webhook: want 200, got %d", c)
	}
	var settled apiInvoice
	decode(t, holder.get("/api/v1/invoices/"+inv1.ID), &settled)
	if settled.Status != "paid" || settled.BalanceCents != 0 {
		t.Fatalf("invoice after settlement: %+v", settled)
	}
	for _, c := range settled.Charges {
		if c.Status != "paid" || c.Method != "card" || c.PaymentID == nil {
			t.Fatalf("line not settled by card: %+v", c)
		}
	}
	var chkStatus struct {
		Status      string  `json:"status"`
		AmountCents int     `json:"amountCents"`
		InvoiceId   *string `json:"invoiceId"`
	}
	decode(t, holder.get("/api/v1/checkout/status?session="+start.SessionId), &chkStatus)
	if chkStatus.Status != "succeeded" || chkStatus.InvoiceId == nil || *chkStatus.InvoiceId != inv1.ID {
		t.Fatalf("status poll after settlement: %+v", chkStatus)
	}
	// Re-delivery changes nothing.
	if c := postWebhook(t, e, payload); c != http.StatusOK {
		t.Fatalf("re-delivered settlement: want 200, got %d", c)
	}
	var paidCount int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM payments WHERE stripe_checkout_session_id=$1 AND status='succeeded'`, start.SessionId).Scan(&paidCount); err != nil {
		t.Fatalf("idempotency check: %v", err)
	}
	if paidCount != 1 {
		t.Fatalf("re-delivery must not duplicate settlement, got %d succeeded rows", paidCount)
	}

	// --- 6. pass-through fee ---
	feeGL := glCodeID(t, admin, "4700-CCFEE")
	if r := putJSON(admin, "/api/v1/admin/finance-settings", obj(
		"convenienceFeeMode", "pass_through", "convenienceFeePercentBp", 290,
		"convenienceFeeFixedCents", 30, "convenienceFeeGlCodeId", feeGL,
	)); r.StatusCode != 200 {
		t.Fatalf("set pass-through: %d", r.StatusCode)
	}
	holder2 := mkUser("pay-fee@x.test")
	inv2 := grantTo(holder2, priced, "PAY-2")
	var feeStart struct {
		SessionId string `json:"sessionId"`
	}
	decode(t, holder2.post("/api/v1/invoices/"+inv2.ID+"/checkout", nil), &feeStart)
	wantFee := 35000*290/10000 + 30 // 1045
	feeSess := e.fakeStripe.Session(feeStart.SessionId)
	if len(feeSess.Lines) != 2 || feeSess.Lines[1].AmountCents != wantFee {
		t.Fatalf("pass-through should append one fee line of %d: %+v", wantFee, feeSess.Lines)
	}
	var feeInv apiInvoice
	decode(t, holder2.get("/api/v1/invoices/"+inv2.ID), &feeInv)
	if feeInv.BalanceCents != 35000+wantFee {
		t.Fatalf("invoice should include the fee: balance=%d want=%d", feeInv.BalanceCents, 35000+wantFee)
	}
	feeLines := 0
	for _, c := range feeInv.Charges {
		if c.Kind == "convenience_fee" && c.Status == "owed" {
			feeLines++
			if c.GlCode != "4700-CCFEE" {
				t.Fatalf("fee line GL: %+v", c)
			}
		}
	}
	if feeLines != 1 {
		t.Fatalf("want exactly 1 owed fee line, got %d", feeLines)
	}

	// --- 6b. RESTART SAFETY: a second session must not charge a fee on a fee ---
	var restart struct {
		SessionId string `json:"sessionId"`
	}
	decode(t, holder2.post("/api/v1/invoices/"+inv2.ID+"/checkout", nil), &restart)
	restartSess := e.fakeStripe.Session(restart.SessionId)
	if len(restartSess.Lines) != 2 || restartSess.Lines[1].AmountCents != wantFee {
		t.Fatalf("restarted checkout must re-price the same fee, not a fee-on-fee: %+v", restartSess.Lines)
	}
	decode(t, holder2.get("/api/v1/invoices/"+inv2.ID), &feeInv)
	owedFees := 0
	for _, c := range feeInv.Charges {
		if c.Kind == "convenience_fee" && c.Status == "owed" {
			owedFees++
		}
	}
	if owedFees != 1 || feeInv.BalanceCents != 35000+wantFee {
		t.Fatalf("restart should leave exactly one owed fee: owed=%d balance=%d", owedFees, feeInv.BalanceCents)
	}
	// An expiry webhook for the ABANDONED first session must not void the newer fee.
	expired := fmt.Appendf(nil,
		`{"id":"evt_exp","type":"checkout.session.expired","account":%q,"data":{"object":{"id":%q,"metadata":{"invoiceId":%q}}}}`,
		acctID, feeStart.SessionId, inv2.ID)
	if c := postWebhook(t, e, expired); c != http.StatusOK {
		t.Fatalf("expiry webhook: want 200, got %d", c)
	}
	decode(t, holder2.get("/api/v1/invoices/"+inv2.ID), &feeInv)
	owedFees = 0
	for _, c := range feeInv.Charges {
		if c.Kind == "convenience_fee" && c.Status == "owed" {
			owedFees++
		}
	}
	if owedFees != 1 {
		t.Fatalf("a stale session's expiry must not void the live fee; owed fees=%d", owedFees)
	}

	// --- 7. abandonment: cancel restores the invoice, real lines stay owed ---
	if r := holder2.post("/api/v1/checkout/cancel", obj("invoiceId", inv2.ID)); r.StatusCode != 204 {
		t.Fatalf("cancel: %d", r.StatusCode)
	}
	decode(t, holder2.get("/api/v1/invoices/"+inv2.ID), &feeInv)
	if feeInv.Status != "open" || feeInv.BalanceCents != 35000 {
		t.Fatalf("after cancel the invoice should be open at its ORIGINAL balance: %+v", feeInv)
	}
	if !e.fakeStripe.Session(restart.SessionId).Expired {
		t.Fatal("cancel should expire the live session at Stripe")
	}
	var failed int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM payments WHERE stripe_checkout_session_id=$1 AND status='failed'`, restart.SessionId).Scan(&failed); err != nil {
		t.Fatalf("cancel payment state: %v", err)
	}
	if failed != 1 {
		t.Fatalf("cancelled payment should be failed, got %d", failed)
	}

	// --- 8. refund (card) + idempotent dashboard-initiated refund ---
	decode(t, admin.get("/api/v1/invoices/"+inv1.ID), &settled)
	if settled.PaymentID == nil {
		t.Fatal("a settled invoice must expose its paymentId for the refund action")
	}
	if r := admin.post("/api/v1/admin/payments/"+*settled.PaymentID+"/refund", nil); r.StatusCode != 204 {
		t.Fatalf("refund: %d", r.StatusCode)
	}
	if got := e.fakeStripe.RefundedIntents(); len(got) != 1 || got[0] != "pi_fake_1" {
		t.Fatalf("card refund should reverse the intent at Stripe: %+v", got)
	}
	decode(t, admin.get("/api/v1/invoices/"+inv1.ID), &settled)
	if settled.Status != "refunded" {
		t.Fatalf("invoice after refund: %+v", settled)
	}
	if c := admin.post("/api/v1/admin/payments/"+*settled.PaymentID+"/refund", nil).StatusCode; c != 409 {
		t.Fatalf("re-refund: want 409, got %d", c)
	}
	if c := stranger.post("/api/v1/admin/payments/"+*settled.PaymentID+"/refund", nil).StatusCode; c != 403 {
		t.Fatalf("non-admin refund: want 403, got %d", c)
	}
	// charge.refunded (e.g. refunded from the Stripe dashboard) is a safe no-op here.
	refunded := fmt.Appendf(nil,
		`{"id":"evt_ref","type":"charge.refunded","account":%q,"data":{"object":{"payment_intent":"pi_fake_1"}}}`, acctID)
	if c := postWebhook(t, e, refunded); c != http.StatusOK {
		t.Fatalf("charge.refunded webhook: want 200, got %d", c)
	}

	// --- 9. offline refund: ledger flips, nothing sent to Stripe ---
	holder3 := mkUser("pay-offline@x.test")
	inv3 := grantTo(holder3, priced, "PAY-3")
	if r := admin.post("/api/v1/admin/invoices/"+inv3.ID+"/record-payment", obj("method", "check", "reference", "#42")); r.StatusCode != 204 {
		t.Fatalf("record offline: %d", r.StatusCode)
	}
	var offline apiInvoice
	decode(t, admin.get("/api/v1/invoices/"+inv3.ID), &offline)
	if offline.PaymentID == nil {
		t.Fatal("offline-paid invoice should expose its paymentId")
	}
	before := len(e.fakeStripe.RefundedIntents())
	if r := admin.post("/api/v1/admin/payments/"+*offline.PaymentID+"/refund", nil); r.StatusCode != 204 {
		t.Fatalf("offline refund: %d", r.StatusCode)
	}
	if after := len(e.fakeStripe.RefundedIntents()); after != before {
		t.Fatal("an offline refund must not call Stripe")
	}
	decode(t, admin.get("/api/v1/invoices/"+inv3.ID), &offline)
	if offline.Status != "refunded" {
		t.Fatalf("offline invoice after refund: %+v", offline)
	}
}

// postWebhook delivers a signed Stripe event to the test server's webhook endpoint,
// using the secret setupMapAPI wires into api.NewServer.
func postWebhook(t *testing.T, e *mapEnv, payload []byte) int {
	t.Helper()
	c := e.client(t, "provincetown.localhost")
	req, _ := http.NewRequest(http.MethodPost, c.base+"/api/v1/webhooks/stripe", bytes.NewReader(payload))
	req.Header.Set("Stripe-Signature", stripeSign("stripe-test-secret", payload))
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		t.Fatalf("webhook post: %v", err)
	}
	defer resp.Body.Close()
	return resp.StatusCode
}
