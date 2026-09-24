package api_test

import (
	"context"
	"testing"
)

// An administrator who connects with the wrong contact email has no other way back: the
// email becomes the Stripe sign-in identity and the account is created only once. This
// test proves the repair works, and that it refuses to detach a merchant that has money.
func TestDisconnectFinanceE2E(t *testing.T) {
	e := setupMapAPI(t)
	admin := e.client(t, "provincetown.localhost")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// Connect with an address the administrator later regrets.
	var conn struct {
		ClientSecret string `json:"clientSecret"`
	}
	decode(t, admin.post("/api/v1/admin/finance/connect", obj("contactEmail", "wrong@example.gov")), &conn)

	var acctID string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT stripe_account_id FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&acctID); err != nil {
		t.Fatalf("account row: %v", err)
	}

	// A live account is never detached by a button.
	if _, err := e.superPool.Exec(context.Background(),
		`UPDATE tenant_stripe_accounts SET card_payments_status='active', payouts_status='active' WHERE tenant_id=$1`,
		e.tenantID); err != nil {
		t.Fatalf("mark live: %v", err)
	}
	if c := admin.post("/api/v1/admin/finance/disconnect", nil).StatusCode; c != 409 {
		t.Fatalf("a live account must not be disconnected: want 409, got %d", c)
	}

	// Not live any more, but the municipality has taken money: the link holds the record.
	if _, err := e.superPool.Exec(context.Background(),
		`UPDATE tenant_stripe_accounts SET card_payments_status='restricted', payouts_status='restricted' WHERE tenant_id=$1`,
		e.tenantID); err != nil {
		t.Fatalf("mark restricted: %v", err)
	}
	var holder string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT id::text FROM users WHERE tenant_id=$1 LIMIT 1`, e.tenantID).Scan(&holder); err != nil {
		t.Fatalf("holder: %v", err)
	}
	if _, err := e.superPool.Exec(context.Background(),
		`INSERT INTO payments (tenant_id, holder_user_id, amount_cents, method, status)
		 VALUES ($1, $2, 500, 'cash', 'succeeded')`, e.tenantID, holder); err != nil {
		t.Fatalf("insert payment: %v", err)
	}
	if c := admin.post("/api/v1/admin/finance/disconnect", nil).StatusCode; c != 409 {
		t.Fatalf("an account with payments must not be disconnected: want 409, got %d", c)
	}

	// Remove the payment: now the repair is allowed.
	if _, err := e.superPool.Exec(context.Background(), `DELETE FROM payments WHERE tenant_id=$1`, e.tenantID); err != nil {
		t.Fatalf("clear payments: %v", err)
	}
	if c := admin.post("/api/v1/admin/finance/disconnect", nil).StatusCode; c != 204 {
		t.Fatalf("disconnect: want 204, got %d", c)
	}
	var rows int
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT count(*) FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&rows); err != nil {
		t.Fatalf("count: %v", err)
	}
	if rows != 0 {
		t.Fatalf("the link must be removed, got %d rows", rows)
	}

	// The municipality connects again with a DIFFERENT email and gets a DIFFERENT
	// account. This is the whole point of the repair. A key fixed per municipality made
	// Stripe answer "Idempotency keys can only be reused with the same parameters they
	// were first used with", and the municipality could never connect again.
	decode(t, admin.post("/api/v1/admin/finance/connect", obj("contactEmail", "finance@provincetown.example.gov")), &conn)
	var newAcct string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT stripe_account_id FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&newAcct); err != nil {
		t.Fatalf("new account row: %v", err)
	}
	if newAcct == "" {
		t.Fatal("connecting again must create a new account")
	}
	if newAcct == acctID {
		t.Fatalf("connecting again must create a DIFFERENT account, got %s twice", newAcct)
	}
	// Each attempt must carry its own idempotency key.
	if len(e.fakeStripe.AccountRequests) != 2 {
		t.Fatalf("expected two account create calls, got %d", len(e.fakeStripe.AccountRequests))
	}
	first, second := e.fakeStripe.AccountRequests[0], e.fakeStripe.AccountRequests[1]
	if first.IdempotencyKey == second.IdempotencyKey {
		t.Fatalf("a new attempt must use a new idempotency key, both were %s", first.IdempotencyKey)
	}
	if first.ContactEmail != "wrong@example.gov" || second.ContactEmail != "finance@provincetown.example.gov" {
		t.Fatalf("each attempt must send its own frozen email: %q then %q", first.ContactEmail, second.ContactEmail)
	}

	// A boater must never be able to do this.
	user := e.client(t, "provincetown.localhost")
	user.ensureCSRF()
	if c := user.post("/api/v1/admin/finance/disconnect", nil).StatusCode; c != 401 && c != 403 {
		t.Fatalf("an unauthenticated caller must be refused, got %d", c)
	}
}
