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
	// Create with a configured waitlistFeeCents (B3 — the builder field drives the B1 charge);
	// the catalog round-trip is asserted in TestPermitTypeWaitlistFeeE2E. Open the waitlist via
	// the admin toggle, leaving the fee set through the catalog API only (no raw UPDATE).
	var wl permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Waitlist permit", "priceCents", 0, "glCode", "7202-WAIT", "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "waitlistFeeCents", 5000,
		"fields", []any{obj("label", "Notes", "type", "text", "required", true)},
	)), &wl)
	if wl.ID == "" || len(wl.Fields) != 1 {
		t.Fatalf("create waitlist type: %+v", wl)
	}
	if r := admin.post("/api/v1/admin/permit-types/"+wl.ID+"/waitlist-open", obj("open", true)); r.StatusCode != 204 {
		t.Fatalf("open waitlist: %d", r.StatusCode)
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
	var wl2 permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Waitlist permit 2", "priceCents", 0, "glCode", "7203-WAIT2", "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "waitlistFeeCents", 4000,
		"fields", []any{obj("label", "Notes", "type", "text", "required", true)},
	)), &wl2)
	if wl2.ID == "" || len(wl2.Fields) != 1 {
		t.Fatalf("create waitlist type 2: %+v", wl2)
	}
	if r := admin.post("/api/v1/admin/permit-types/"+wl2.ID+"/waitlist-open", obj("open", true)); r.StatusCode != 204 {
		t.Fatalf("open waitlist2: %d", r.StatusCode)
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

	// ===== Task B2: charges ledger service + endpoints =====
	// The pricedUser holds one owed permit_fee of 35000 (section 1 above).

	type apiCharge struct {
		ID            string  `json:"id"`
		Kind          string  `json:"kind"`
		AmountCents   int     `json:"amountCents"`
		Status        string  `json:"status"`
		Method        string  `json:"method"`
		Reference     string  `json:"reference"`
		PaidAt        *string `json:"paidAt"`
		PermitID      *string `json:"permitId"`
		ApplicationID *string `json:"applicationId"`
	}
	type mineResp struct {
		Charges      []apiCharge `json:"charges"`
		BalanceCents int         `json:"balanceCents"`
	}

	// --- B2.1: GET /charges/mine — holder sees their charge + balance ---
	var mine mineResp
	decode(t, pricedUser.get("/api/v1/charges/mine"), &mine)
	if len(mine.Charges) != 1 || mine.Charges[0].Kind != "permit_fee" || mine.Charges[0].Status != "owed" {
		t.Fatalf("pricedUser /charges/mine: %+v", mine)
	}
	if mine.BalanceCents != 35000 {
		t.Fatalf("pricedUser balance: want 35000, got %d", mine.BalanceCents)
	}
	chargeID := mine.Charges[0].ID
	if chargeID == "" {
		t.Fatalf("charge id missing: %+v", mine.Charges[0])
	}

	// A DIFFERENT registered user sees no charges and a zero balance.
	other := mkUser("other-charges@x.test")
	var otherMine mineResp
	decode(t, other.get("/api/v1/charges/mine"), &otherMine)
	if len(otherMine.Charges) != 0 || otherMine.BalanceCents != 0 {
		t.Fatalf("other /charges/mine should be empty/0, got %+v", otherMine)
	}

	// --- B2.2: GET /admin/charges — admin lists tenant charges; status filter; non-admin 403 ---
	var allCharges []apiCharge
	decode(t, admin.get("/api/v1/admin/charges"), &allCharges)
	if len(allCharges) < 1 {
		t.Fatalf("admin /charges should list charges, got %d", len(allCharges))
	}
	var owedCharges []apiCharge
	decode(t, admin.get("/api/v1/admin/charges?status=owed"), &owedCharges)
	for _, c := range owedCharges {
		if c.Status != "owed" {
			t.Fatalf("?status=owed returned a %q charge", c.Status)
		}
	}
	// The owed filter must include our permit_fee and exclude the voided waitlist fee.
	foundPriced, foundVoid := false, false
	for _, c := range owedCharges {
		if c.ID == chargeID {
			foundPriced = true
		}
		if c.Status == "void" {
			foundVoid = true
		}
	}
	if !foundPriced || foundVoid {
		t.Fatalf("?status=owed filter wrong: foundPriced=%v foundVoid=%v", foundPriced, foundVoid)
	}
	if r := other.get("/api/v1/admin/charges"); r.StatusCode != 403 {
		t.Fatalf("non-admin GET /admin/charges: want 403, got %d", r.StatusCode)
	}

	// --- B2.3: record-payment → 204; charge becomes paid; holder balance drops to 0 ---
	if r := admin.post("/api/v1/admin/charges/"+chargeID+"/record-payment", obj("method", "check", "reference", "#123")); r.StatusCode != 204 {
		t.Fatalf("record-payment: %d", r.StatusCode)
	}
	decode(t, pricedUser.get("/api/v1/charges/mine"), &mine)
	if len(mine.Charges) != 1 || mine.Charges[0].Status != "paid" {
		t.Fatalf("after record-payment, charge should be paid: %+v", mine.Charges)
	}
	if mine.Charges[0].Method != "check" || mine.Charges[0].Reference != "#123" || mine.Charges[0].PaidAt == nil {
		t.Fatalf("paid charge missing method/reference/paidAt: %+v", mine.Charges[0])
	}
	if mine.BalanceCents != 0 {
		t.Fatalf("after payment, balance should be 0, got %d", mine.BalanceCents)
	}
	// Re-recording the now-paid charge → 204 but no change (only 'owed' transitions).
	if r := admin.post("/api/v1/admin/charges/"+chargeID+"/record-payment", obj("method", "cash")); r.StatusCode != 204 {
		t.Fatalf("re-record-payment: %d", r.StatusCode)
	}
	decode(t, pricedUser.get("/api/v1/charges/mine"), &mine)
	if mine.Charges[0].Method != "check" {
		t.Fatalf("re-recording a paid charge must not change it, got method=%q", mine.Charges[0].Method)
	}

	// --- B2.4: void an owed charge → 204 → status void ---
	// Make a fresh owed charge to void (the priced one is now paid). Use the superuser
	// pool to insert a standalone owed charge for the tenant.
	var voidID string
	if err := e.superPool.QueryRow(ctx,
		`INSERT INTO charges (tenant_id, holder_user_id, kind, description, amount_cents, gl_code)
		 VALUES ($1, (SELECT holder_user_id FROM permits WHERE application_id=$2), 'permit_fee', 'to void', 1000, '9000-X')
		 RETURNING id`, e.tenantID, pricedApp).Scan(&voidID); err != nil {
		t.Fatalf("insert charge to void: %v", err)
	}
	if r := admin.post("/api/v1/admin/charges/"+voidID+"/void", nil); r.StatusCode != 204 {
		t.Fatalf("void: %d", r.StatusCode)
	}
	{
		var st string
		if err := e.superPool.QueryRow(ctx, `SELECT status FROM charges WHERE id=$1`, voidID).Scan(&st); err != nil {
			t.Fatalf("read voided charge: %v", err)
		}
		if st != "void" {
			t.Fatalf("voided charge status: want 'void', got %q", st)
		}
	}

	// --- B2.5: record-payment with a bad method → 400 ---
	if r := admin.post("/api/v1/admin/charges/"+voidID+"/record-payment", obj("method", "bitcoin")); r.StatusCode != 400 {
		t.Fatalf("record-payment bad method: want 400, got %d", r.StatusCode)
	}
}
