package api_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// TestGLCodeRegistryE2E exercises the GL-code registry: find-or-create semantics,
// listing, renaming (which propagates to permit types via the FK), collisions, and
// the admin guard.
func TestGLCodeRegistryE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type glResp struct {
		Id          string `json:"id"`
		Code        string `json:"code"`
		Description string `json:"description"`
		Active      bool   `json:"active"`
	}

	// --- create with a description ---
	var kayak glResp
	decode(t, admin.post("/api/v1/admin/gl-codes", obj("code", "4200-KAYAK", "description", "Kayak fees")), &kayak)
	if kayak.Id == "" || kayak.Code != "4200-KAYAK" || kayak.Description != "Kayak fees" || !kayak.Active {
		t.Fatalf("create gl code: %+v", kayak)
	}

	// --- find-or-create: same code again (no description) returns the SAME row,
	// description preserved ---
	var again glResp
	decode(t, admin.post("/api/v1/admin/gl-codes", obj("code", "4200-KAYAK")), &again)
	if again.Id != kayak.Id || again.Description != "Kayak fees" {
		t.Fatalf("find-or-create should return the existing row: %+v vs %+v", again, kayak)
	}

	// --- empty code -> 400 ---
	if c := admin.post("/api/v1/admin/gl-codes", obj("code", "  ")).StatusCode; c != 400 {
		t.Fatalf("empty code expected 400, got %d", c)
	}

	// --- list is ordered by code and includes the seeded mooring code ---
	var list []glResp
	decode(t, admin.get("/api/v1/admin/gl-codes"), &list)
	if len(list) < 2 {
		t.Fatalf("expected at least 2 registry rows, got %d", len(list))
	}
	for i := 1; i < len(list); i++ {
		if list[i-1].Code > list[i].Code {
			t.Fatalf("list not ordered by code: %q > %q", list[i-1].Code, list[i].Code)
		}
	}
	foundMooring := false
	for _, g := range list {
		if g.Code == "4000-MOORING" {
			foundMooring = true
		}
	}
	if !foundMooring {
		t.Fatal("seeded 4000-MOORING registry entry missing from list")
	}

	// --- a permit type referencing the entry resolves its code text ---
	var pt struct {
		Id     string `json:"id"`
		GlCode string `json:"glCode"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack GL", "priceCents", 100, "glCodeId", kayak.Id, "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
	)), &pt)
	if pt.GlCode != "4200-KAYAK" {
		t.Fatalf("permit type should resolve glCode text: %+v", pt)
	}

	// --- rename propagates to the permit type (FK, resolved at read) ---
	var renamed glResp
	r := putJSON(admin, "/api/v1/admin/gl-codes/"+kayak.Id, obj("code", "4210-KAYAK"))
	if r.StatusCode != 200 {
		t.Fatalf("rename gl code: %d", r.StatusCode)
	}
	decode(t, r, &renamed)
	if renamed.Code != "4210-KAYAK" || renamed.Description != "Kayak fees" {
		t.Fatalf("rename: %+v", renamed)
	}
	var types []struct {
		Id     string `json:"id"`
		GlCode string `json:"glCode"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types"), &types)
	found := false
	for _, x := range types {
		if x.Id == pt.Id {
			found = true
			if x.GlCode != "4210-KAYAK" {
				t.Fatalf("rename did not propagate to permit type: %+v", x)
			}
		}
	}
	if !found {
		t.Fatal("created permit type missing from list")
	}

	// --- rename onto another existing code -> 409; unknown id -> 404; deactivate works ---
	if c := putJSON(admin, "/api/v1/admin/gl-codes/"+kayak.Id, obj("code", "4000-MOORING")).StatusCode; c != 409 {
		t.Fatalf("duplicate rename expected 409, got %d", c)
	}
	if c := putJSON(admin, "/api/v1/admin/gl-codes/"+uuid.NewString(), obj("code", "9999-X")).StatusCode; c != 404 {
		t.Fatalf("unknown id expected 404, got %d", c)
	}
	var off glResp
	r = putJSON(admin, "/api/v1/admin/gl-codes/"+kayak.Id, obj("active", false))
	if r.StatusCode != 200 {
		t.Fatalf("deactivate: %d", r.StatusCode)
	}
	decode(t, r, &off)
	if off.Active || off.Code != "4210-KAYAK" {
		t.Fatalf("deactivate should keep code, flip active: %+v", off)
	}
	// Re-creating a deactivated code reactivates it (find-or-create, never a dead end).
	var revived glResp
	decode(t, admin.post("/api/v1/admin/gl-codes", obj("code", "4210-KAYAK")), &revived)
	if revived.Id != kayak.Id || !revived.Active {
		t.Fatalf("find-or-create should reactivate: %+v", revived)
	}

	// --- non-admin -> 403 ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	user.post("/api/v1/auth/register", obj("email", "glplain@x.test", "password", "supersecret12"))
	if r := user.get("/api/v1/admin/gl-codes"); r.StatusCode != 403 {
		t.Fatalf("non-admin list expected 403, got %d", r.StatusCode)
	}
	if r := user.post("/api/v1/admin/gl-codes", obj("code", "HACK")); r.StatusCode != 403 {
		t.Fatalf("non-admin create expected 403, got %d", r.StatusCode)
	}
}

// TestFinanceSettingsE2E covers the convenience-fee settings round-trip: defaults
// before any save, pass_through validation (needs a GL code), and the resolved fee
// GL text on reads.
func TestFinanceSettingsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type settings struct {
		Mode       string  `json:"convenienceFeeMode"`
		PercentBp  int     `json:"convenienceFeePercentBp"`
		FixedCents int     `json:"convenienceFeeFixedCents"`
		GlCodeId   *string `json:"convenienceFeeGlCodeId"`
		GlCode     *string `json:"convenienceFeeGlCode"`
	}

	// Defaults before any save.
	var got settings
	decode(t, admin.get("/api/v1/admin/finance-settings"), &got)
	if got.Mode != "absorb" || got.PercentBp != 290 || got.FixedCents != 30 || got.GlCodeId != nil {
		t.Fatalf("defaults: %+v", got)
	}

	// pass_through without a GL code -> 400.
	if c := putJSON(admin, "/api/v1/admin/finance-settings", obj(
		"convenienceFeeMode", "pass_through", "convenienceFeePercentBp", 290, "convenienceFeeFixedCents", 30,
	)).StatusCode; c != 400 {
		t.Fatalf("pass_through without GL expected 400, got %d", c)
	}
	// Bad mode / negative values -> 400.
	if c := putJSON(admin, "/api/v1/admin/finance-settings", obj(
		"convenienceFeeMode", "split", "convenienceFeePercentBp", 290, "convenienceFeeFixedCents", 30,
	)).StatusCode; c != 400 {
		t.Fatalf("bad mode expected 400, got %d", c)
	}
	if c := putJSON(admin, "/api/v1/admin/finance-settings", obj(
		"convenienceFeeMode", "absorb", "convenienceFeePercentBp", -1, "convenienceFeeFixedCents", 30,
	)).StatusCode; c != 400 {
		t.Fatalf("negative percent expected 400, got %d", c)
	}

	// Valid pass_through save echoes the resolved GL code text.
	feeGL := glCodeID(t, admin, "4700-CCFEE")
	var saved settings
	r := putJSON(admin, "/api/v1/admin/finance-settings", obj(
		"convenienceFeeMode", "pass_through", "convenienceFeePercentBp", 300, "convenienceFeeFixedCents", 25,
		"convenienceFeeGlCodeId", feeGL,
	))
	if r.StatusCode != 200 {
		t.Fatalf("save settings: %d", r.StatusCode)
	}
	decode(t, r, &saved)
	if saved.Mode != "pass_through" || saved.PercentBp != 300 || saved.FixedCents != 25 ||
		saved.GlCodeId == nil || *saved.GlCodeId != feeGL || saved.GlCode == nil || *saved.GlCode != "4700-CCFEE" {
		t.Fatalf("saved settings: %+v", saved)
	}

	// GET round-trips the saved row.
	decode(t, admin.get("/api/v1/admin/finance-settings"), &got)
	if got.Mode != "pass_through" || got.PercentBp != 300 || got.FixedCents != 25 {
		t.Fatalf("round-trip: %+v", got)
	}

	// Non-admin -> 403.
	user := e.client(t, ptown)
	user.ensureCSRF()
	user.post("/api/v1/auth/register", obj("email", "finplain@x.test", "password", "supersecret12"))
	if r := user.get("/api/v1/admin/finance-settings"); r.StatusCode != 403 {
		t.Fatalf("non-admin settings expected 403, got %d", r.StatusCode)
	}
}

// TestStripeConnectE2E covers onboarding against the FakeProvider: connect creates the
// account once (idempotent), status refreshes flags from the provider and persists them.
func TestStripeConnectE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type status struct {
		Configured       bool `json:"configured"`
		Connected        bool `json:"connected"`
		ChargesEnabled   bool `json:"chargesEnabled"`
		DetailsSubmitted bool `json:"detailsSubmitted"`
	}

	// Before connecting: configured (the test server has a provider), not connected.
	var st status
	decode(t, admin.get("/api/v1/admin/finance/status"), &st)
	if !st.Configured || st.Connected {
		t.Fatalf("pre-connect status: %+v", st)
	}

	// Connect creates the Express account + returns the hosted onboarding URL.
	var conn struct {
		Url string `json:"url"`
	}
	decode(t, admin.post("/api/v1/admin/finance/connect", obj()), &conn)
	if conn.Url == "" {
		t.Fatalf("connect returned no URL")
	}
	var acctID string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT stripe_account_id FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&acctID); err != nil {
		t.Fatalf("account row: %v", err)
	}
	if acctID == "" {
		t.Fatal("connect should insert a tenant_stripe_accounts row")
	}

	// A second connect reuses the SAME account (fresh link, no duplicate row).
	decode(t, admin.post("/api/v1/admin/finance/connect", obj()), &conn)
	var n int
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT count(*) FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&n); err != nil {
		t.Fatalf("count rows: %v", err)
	}
	if n != 1 {
		t.Fatalf("second connect must reuse the account, got %d rows", n)
	}

	// Simulate Stripe-side onboarding completing; status refreshes AND persists.
	e.fakeStripe.SetFlags(acctID, true, true)
	decode(t, admin.get("/api/v1/admin/finance/status"), &st)
	if !st.Connected || !st.ChargesEnabled || !st.DetailsSubmitted {
		t.Fatalf("post-onboarding status: %+v", st)
	}
	var charges bool
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT charges_enabled FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&charges); err != nil {
		t.Fatalf("read persisted flags: %v", err)
	}
	if !charges {
		t.Fatal("status refresh should persist the provider flags")
	}

	// Non-admin -> 403.
	user := e.client(t, ptown)
	user.ensureCSRF()
	user.post("/api/v1/auth/register", obj("email", "connplain@x.test", "password", "supersecret12"))
	if r := user.post("/api/v1/admin/finance/connect", obj()); r.StatusCode != 403 {
		t.Fatalf("non-admin connect expected 403, got %d", r.StatusCode)
	}
}
