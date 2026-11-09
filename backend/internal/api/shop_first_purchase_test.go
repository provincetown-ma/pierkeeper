package api_test

import (
	"context"
	"io"
	"testing"
)

// TestShopFirstPurchaseCreatesRecordOnce: a signed-in person with no internal record in the town
// buys. The purchase creates exactly one record. A second purchase reuses it.
func TestShopFirstPurchaseCreatesRecordOnce(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	var conn struct {
		ClientSecret string `json:"clientSecret"`
	}
	decode(t, admin.post("/api/v1/admin/finance/connect", obj("contactEmail", "finance@provincetown.example.gov")), &conn)
	var acctID string
	if err := e.superPool.QueryRow(ctx, `SELECT stripe_account_id FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&acctID); err != nil {
		t.Fatal(err)
	}
	e.fakeStripe.SetFlags(acctID, true, true)
	var ice struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/products", obj("name", "Ice", "unit", "bag", "priceCents", 500,
		"glCodeId", glCodeID(t, admin, "4500-ICE"), "onlineSale", "anyone")), &ice)

	person := e.client(t, ptown)
	person.ensureCSRF()
	if r := person.post("/api/v1/auth/register", obj("email", "norecord@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	// Remove the town record: the person stays signed in with no record here.
	if _, err := e.superPool.Exec(ctx, `DELETE FROM users WHERE email='norecord@x.test'`); err != nil {
		t.Fatal(err)
	}
	count := func() int {
		var n int
		if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM users WHERE email='norecord@x.test'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	buy := func() {
		t.Helper()
		r := person.post("/api/v1/shop/purchases", obj("lines", []any{obj("productId", ice.ID, "quantity", 1)}, "settlement", "pay_now"))
		if r.StatusCode != 201 {
			b, _ := io.ReadAll(r.Body)
			t.Fatalf("purchase: want 201, got %d: %s", r.StatusCode, b)
		}
	}
	buy()
	if n := count(); n != 1 {
		t.Fatalf("the first purchase must create one record, got %d", n)
	}
	buy()
	if n := count(); n != 1 {
		t.Fatalf("the second purchase must reuse it, got %d", n)
	}
}
