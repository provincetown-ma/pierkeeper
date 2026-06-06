package api_test

import (
	"context"
	"testing"
)

// TestChargesE2E exercises Task B1: charges raised at lifecycle moments (offline, no UI/service
// yet, so reads go through the superuser pool). Covers:
//   - permit-fee on grant (priced type → one 'owed' permit_fee charge; $0 type → none),
//   - waitlist-fee on auto-join (priced waitlist → one 'owed' waitlist_fee charge),
//   - void of an owed waitlist fee when the application leaves (withdraw),
//   - decline-to-stay does NOT raise a second waitlist fee.
func TestChargesE2E(t *testing.T) {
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
	mkType := func(name, gl string, price int) permitType {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", name, "priceCents", price, "glCode", gl, "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"fields", []any{obj("label", "Notes", "type", "text", "required", true)},
		)), &pt)
		if pt.ID == "" || len(pt.Fields) != 1 {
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
		return c
	}
	apply := func(c *client, pt permitType) string {
		var res struct{ Id, Status string }
		decode(t, c.post("/api/v1/applications", obj(
			"permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"),
		)), &res)
		if res.Id == "" {
			t.Fatalf("apply for %s: empty id (%+v)", pt.ID, res)
		}
		return res.Id
	}

	// --- 1. permit-fee on grant (priced type) ---
	priced := mkType("Priced permit", "7200-PRICE", 0)
	// Set the price authoritatively via the superuser pool (overrides the create value).
	if _, err := e.superPool.Exec(ctx, `UPDATE permit_types SET price_cents=35000 WHERE id=$1`, priced.ID); err != nil {
		t.Fatalf("set price: %v", err)
	}
	pricedUser := mkUser("priced@x.test")
	pricedApp := apply(pricedUser, priced)
	if r := admin.post("/api/v1/admin/applications/"+pricedApp+"/approve", obj("note", "ok")); r.StatusCode != 204 {
		t.Fatalf("approve priced: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/applications/"+pricedApp+"/grant", obj("permitNumber", "PRICE-1")); r.StatusCode != 204 {
		t.Fatalf("grant priced: %d", r.StatusCode)
	}
	{
		// Exactly one 'owed' permit_fee charge for the holder, amount 35000, gl matching.
		var n int
		if err := e.superPool.QueryRow(ctx,
			`SELECT count(*) FROM charges WHERE kind='permit_fee' AND holder_user_id=(SELECT holder_user_id FROM permits WHERE application_id=$1)`,
			pricedApp).Scan(&n); err != nil {
			t.Fatalf("count permit_fee: %v", err)
		}
		if n != 1 {
			t.Fatalf("priced grant: want 1 permit_fee charge, got %d", n)
		}
		var amount int
		var status, gl, permitID string
		if err := e.superPool.QueryRow(ctx,
			`SELECT amount_cents, status, gl_code, permit_id::text FROM charges WHERE kind='permit_fee' AND application_id IS NULL AND permit_id=(SELECT id FROM permits WHERE application_id=$1)`,
			pricedApp).Scan(&amount, &status, &gl, &permitID); err != nil {
			t.Fatalf("read permit_fee charge: %v", err)
		}
		if amount != 35000 || status != "owed" || gl != "7200-PRICE" || permitID == "" {
			t.Fatalf("permit_fee charge: amount=%d status=%q gl=%q permit_id=%q", amount, status, gl, permitID)
		}
	}

	// --- 2. $0 type granted → NO permit_fee charge ---
	free := mkType("Free permit", "7201-FREE", 0)
	freeUser := mkUser("free@x.test")
	freeApp := apply(freeUser, free)
	if r := admin.post("/api/v1/admin/applications/"+freeApp+"/approve", obj("note", "ok")); r.StatusCode != 204 {
		t.Fatalf("approve free: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/applications/"+freeApp+"/grant", obj("permitNumber", "FREE-1")); r.StatusCode != 204 {
		t.Fatalf("grant free: %d", r.StatusCode)
	}
	{
		var n int
		if err := e.superPool.QueryRow(ctx,
			`SELECT count(*) FROM charges WHERE kind='permit_fee' AND permit_id=(SELECT id FROM permits WHERE application_id=$1)`,
			freeApp).Scan(&n); err != nil {
			t.Fatalf("count free permit_fee: %v", err)
		}
		if n != 0 {
			t.Fatalf("free grant: want 0 permit_fee charges, got %d", n)
		}
	}

	// --- 3. waitlist-fee on auto-join, then void on withdraw ---
	wl := mkType("Waitlist permit", "7202-WAIT", 0)
	if _, err := e.superPool.Exec(ctx, `UPDATE permit_types SET waitlist_fee_cents=5000, waitlist_open=true WHERE id=$1`, wl.ID); err != nil {
		t.Fatalf("open waitlist + set fee: %v", err)
	}
	wlUser := mkUser("waitlist@x.test")
	wlApp := apply(wlUser, wl) // auto-waitlists
	{
		var status string
		if err := e.superPool.QueryRow(ctx, `SELECT status FROM permit_applications WHERE id=$1`, wlApp).Scan(&status); err != nil {
			t.Fatalf("wl app status: %v", err)
		}
		if status != "waitlisted" {
			t.Fatalf("wl app should be waitlisted, got %q", status)
		}
		var n, amount int
		var cstatus, gl string
		if err := e.superPool.QueryRow(ctx,
			`SELECT count(*) FROM charges WHERE kind='waitlist_fee' AND application_id=$1`, wlApp).Scan(&n); err != nil {
			t.Fatalf("count waitlist_fee: %v", err)
		}
		if n != 1 {
			t.Fatalf("waitlist join: want 1 waitlist_fee charge, got %d", n)
		}
		if err := e.superPool.QueryRow(ctx,
			`SELECT amount_cents, status, gl_code FROM charges WHERE kind='waitlist_fee' AND application_id=$1 AND permit_id IS NULL`, wlApp).Scan(&amount, &cstatus, &gl); err != nil {
			t.Fatalf("read waitlist_fee charge: %v", err)
		}
		if amount != 5000 || cstatus != "owed" || gl != "7202-WAIT" {
			t.Fatalf("waitlist_fee charge: amount=%d status=%q gl=%q", amount, cstatus, gl)
		}
	}
	// Applicant withdraws → the owed waitlist fee is voided.
	if r := wlUser.post("/api/v1/applications/"+wlApp+"/withdraw", nil); r.StatusCode != 204 {
		t.Fatalf("withdraw wl app: %d", r.StatusCode)
	}
	{
		var status string
		if err := e.superPool.QueryRow(ctx,
			`SELECT status FROM charges WHERE kind='waitlist_fee' AND application_id=$1`, wlApp).Scan(&status); err != nil {
			t.Fatalf("read waitlist_fee after withdraw: %v", err)
		}
		if status != "void" {
			t.Fatalf("waitlist_fee after withdraw should be 'void', got %q", status)
		}
	}

	// --- 4. decline-to-stay does NOT raise a second waitlist fee ---
	wl2 := mkType("Waitlist permit 2", "7203-WAIT2", 0)
	if _, err := e.superPool.Exec(ctx, `UPDATE permit_types SET waitlist_fee_cents=4000, waitlist_open=true WHERE id=$1`, wl2.ID); err != nil {
		t.Fatalf("open waitlist2 + set fee: %v", err)
	}
	stayUser := mkUser("stay@x.test")
	stayApp := apply(stayUser, wl2) // auto-waitlists (1 charge)
	// Offer it, then applicant declines but stays.
	if r := admin.post("/api/v1/admin/applications/"+stayApp+"/offer", nil); r.StatusCode != 204 {
		t.Fatalf("offer stay app: %d", r.StatusCode)
	}
	if r := stayUser.post("/api/v1/applications/"+stayApp+"/decline-offer", obj("stay", true)); r.StatusCode != 204 {
		t.Fatalf("decline-stay: %d", r.StatusCode)
	}
	{
		var n int
		if err := e.superPool.QueryRow(ctx,
			`SELECT count(*) FROM charges WHERE kind='waitlist_fee' AND application_id=$1`, stayApp).Scan(&n); err != nil {
			t.Fatalf("count stay waitlist_fee: %v", err)
		}
		if n != 1 {
			t.Fatalf("decline-stay should not raise a second waitlist fee; got %d charges", n)
		}
		// And the single charge is still owed (decline-stay does not void).
		var status string
		_ = e.superPool.QueryRow(ctx, `SELECT status FROM charges WHERE kind='waitlist_fee' AND application_id=$1`, stayApp).Scan(&status)
		if status != "owed" {
			t.Fatalf("decline-stay waitlist_fee should remain 'owed', got %q", status)
		}
	}
}
