package api_test

import (
	"context"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

// TestAuthorityTiersDefaultsAndListingE2E verifies that:
//   - Non-activated listed towns report the default free tier, $1 transaction fee,
//     and listed chart / TownSheet features while permits remain off.
//   - Superuser activation enables permits directly on the free tier ($1 per
//     transaction, all features on) without requiring a subscription contract.
func TestAuthorityTiersDefaultsAndListingE2E(t *testing.T) {
	e := setupAPI(t)
	importTowns(t, e)
	sa := e.superAdmin(t)

	// 1. Non-activated listed town (Truro) keeps free-tier defaults with permits off.
	var list []api.AuthorityTown
	decodeStatus(t, sa.get("/api/v1/admin/authorities"), 200, &list)
	var truro *api.AuthorityTown
	for i := range list {
		if list[i].Geoid == "2500170605" {
			truro = &list[i]
			break
		}
	}
	if truro == nil {
		t.Fatal("Truro missing from GET /admin/authorities")
	}
	if truro.Active || truro.Tier != api.Free || truro.TransactionFeeCents != 100 {
		t.Fatalf("unexpected non-activated Truro tier/fee: %+v", *truro)
	}
	if !truro.Features.Chart || !truro.Features.TownSheet || truro.Features.Messaging || truro.Features.Waitlists || truro.Features.Permits {
		t.Fatalf("unexpected non-activated Truro features: %+v", truro.Features)
	}

	var ws api.AuthorityResearchWorkspace
	decodeStatus(t, sa.get("/api/v1/admin/authorities/truro-ma/research"), 200, &ws)
	if ws.Authority.Tier != api.Free || ws.Authority.TransactionFeeCents != 100 {
		t.Fatalf("research header tier/fee = %+v", ws.Authority)
	}
	if !ws.Authority.Features.Chart || !ws.Authority.Features.TownSheet || ws.Authority.Features.Permits {
		t.Fatalf("research header features = %+v", ws.Authority.Features)
	}

	// 2. Activate Wellfleet without a subscription contract -> free tier, $1 fee, all features on.
	var activated api.MunicipalityDetail
	decodeStatus(t, sa.post("/api/v1/admin/authorities/activate", obj("townGeoid", "2500174385")), 200, &activated)
	if activated.Tier != api.Free || activated.TransactionFeeCents != 100 {
		t.Fatalf("activated Wellfleet tier/fee = %+v", activated)
	}
	if !activated.Features.Chart || !activated.Features.TownSheet || !activated.Features.Messaging || !activated.Features.Waitlists || !activated.Features.Permits {
		t.Fatalf("activated Wellfleet features = %+v", activated.Features)
	}

	var tenantCfg api.Tenant
	decodeStatus(t, e.client(t, "wellfleet-ma").get("/api/v1/tenant"), 200, &tenantCfg)
	if tenantCfg.Tier == nil || *tenantCfg.Tier != api.Free || tenantCfg.TransactionFeeCents == nil || *tenantCfg.TransactionFeeCents != 100 {
		t.Fatalf("GET /tenant after activation = %+v", tenantCfg)
	}
	if tenantCfg.Features == nil || !tenantCfg.Features.Permits || !tenantCfg.Features.Waitlists {
		t.Fatalf("GET /tenant features = %+v", tenantCfg.Features)
	}
}

// TestAuthorityTiersOverridesAndAuditE2E verifies Superuser tier/fee/feature
// overrides, validation refusals, non-superuser 403, platform audit log rows,
// Logbook activity feed recording, and public towns GeoJSON permitsDisabled flag.
func TestAuthorityTiersOverridesAndAuditE2E(t *testing.T) {
	ctx := context.Background()
	e := setupAPI(t)
	pool := importTowns(t, e)
	sa := e.superAdmin(t)

	// Activate Wellfleet first.
	var wellfleet api.MunicipalityDetail
	decodeStatus(t, sa.post("/api/v1/admin/authorities/activate", obj("townGeoid", "2500174385")), 200, &wellfleet)

	// Non-superuser town admin is refused with 403.
	if r := sa.post("/api/v1/admin/users", obj("email", "admin@ptown.test", "tenantSlug", "ptown")); r.StatusCode != 200 {
		t.Fatalf("seed tenant admin: %d", r.StatusCode)
	}
	townAdmin := e.client(t, "ptown")
	townAdmin.ensureCSRF()
	townAdmin.post("/api/v1/auth/request-password-reset", obj("email", "admin@ptown.test"))
	townAdmin.post("/api/v1/auth/set-password", obj("token", e.mailer.token(), "password", "tenantadminpw12"))
	if r := townAdmin.post("/api/v1/auth/login", obj("email", "admin@ptown.test", "password", "tenantadminpw12")); r.StatusCode != 200 {
		t.Fatalf("town admin login: %d", r.StatusCode)
	}
	if r := townAdmin.patch("/api/v1/admin/tenants/"+e.tenantA.String(), obj("tier", "custom")); r.StatusCode != 403 {
		t.Fatalf("town admin PATCH tenant tier: %d, want 403", r.StatusCode)
	}

	// Validation refusals return 400 ErrorResponse with field.
	var refusal refusalBody
	decodeStatus(t, sa.patch("/api/v1/admin/tenants/"+wellfleet.Id.String(), obj("tier", "enterprise")), 400, &refusal)
	if refusal.Field != "tier" {
		t.Fatalf("invalid tier field = %q, want tier", refusal.Field)
	}
	decodeStatus(t, sa.patch("/api/v1/admin/tenants/"+wellfleet.Id.String(), obj("transactionFeeCents", -1)), 400, &refusal)
	if refusal.Field != "transactionFeeCents" {
		t.Fatalf("negative fee field = %q, want transactionFeeCents", refusal.Field)
	}

	// Superuser updates tier, fee, and disables permits + messaging.
	var updated api.MunicipalityDetail
	decodeStatus(t, sa.patch("/api/v1/admin/tenants/"+wellfleet.Id.String(), obj(
		"tier", "custom",
		"transactionFeeCents", 250,
		"features", obj(
			"chart", true,
			"townSheet", true,
			"messaging", false,
			"waitlists", true,
			"permits", false,
		),
	)), 200, &updated)
	if updated.Tier != api.Custom || updated.TransactionFeeCents != 250 {
		t.Fatalf("updated tier/fee = %+v", updated)
	}
	if updated.Features.Permits || updated.Features.Messaging || !updated.Features.Chart || !updated.Features.Waitlists {
		t.Fatalf("updated features = %+v", updated.Features)
	}

	// Verify platform_audit_log and activity_feed recorded the update.
	var auditAction string
	if err := pool.QueryRow(ctx, `SELECT action FROM platform_audit_log WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`, wellfleet.Id).Scan(&auditAction); err != nil {
		t.Fatalf("platform_audit_log query: %v", err)
	}
	if auditAction != "tenant.tier.update" {
		t.Fatalf("audit action = %q, want tenant.tier.update", auditAction)
	}
	var feedCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE tenant_id = $1 AND kind = 'setup.municipality'`, wellfleet.Id).Scan(&feedCount); err != nil || feedCount == 0 {
		t.Fatalf("activity_feed missing setup.municipality row: count=%d err=%v", feedCount, err)
	}

	// Verify public GET /towns sets permitsDisabled=true when active with permits=false.
	var pub townsBody
	decodeStatus(t, e.client(t, "").get("/api/v1/towns"), 200, &pub)
	wfProps := pub.props(t, "2500174385")
	if wfProps["permitsDisabled"] != true {
		t.Fatalf("GET /towns Wellfleet properties = %+v, want permitsDisabled=true", wfProps)
	}

	// Verify GET /admin/authorities and research workspace reflect overrides.
	var list []api.AuthorityTown
	decodeStatus(t, sa.get("/api/v1/admin/authorities"), 200, &list)
	var found *api.AuthorityTown
	for i := range list {
		if list[i].Geoid == "2500174385" {
			found = &list[i]
			break
		}
	}
	if found == nil || found.Tier != api.Custom || found.TransactionFeeCents != 250 || found.Features.Permits {
		t.Fatalf("GET /admin/authorities override mismatch: %+v", found)
	}
}

// TestAuthorityTierFeatureGatesAndFeesE2E verifies backend feature gates (403
// when disabled) and Stripe Connect per-transaction platform application fees.
func TestAuthorityTierFeatureGatesAndFeesE2E(t *testing.T) {
	ctx := context.Background()
	e := setupMapAPI(t)
	const ptown = "ptown"

	hash, err := auth.Hash("superadminpw12")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `
		INSERT INTO identities (email, password_hash, email_verified_at, is_platform_admin, status)
		VALUES ('ops@harbor.app', $1, now(), true, 'active')`, hash); err != nil {
		t.Fatal(err)
	}
	sa := e.anon(t, "")
	if r := sa.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("sa login: %d", r.StatusCode)
	}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// 1. Seed a priced permit type and grant an invoice on default free tier ($1 fee).
	glID := glCodeID(t, admin, "7600-TIER")
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decodeStatus(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Mooring Tier Permit",
		"priceCents", 15000,
		"glCodeId", glID,
		"active", true,
		"billingPeriod", "seasonal",
		"spatialMode", "none",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), 200, &pt)

	holder := e.client(t, ptown)
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", "tier-boater@example.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register holder: %d", r.StatusCode)
	}
	completeProfile(t, holder)

	var appRes struct {
		Id string `json:"id"`
	}
	decodeStatus(t, holder.post("/api/v1/applications", obj(
		"permitTypeId", pt.ID,
		"fieldValues", obj(pt.Fields[0].ID, "notes"),
	)), 200, &appRes)
	if r := admin.post("/api/v1/admin/applications/"+appRes.Id+"/grant", obj("permitNumber", "TIER-1")); r.StatusCode != 204 {
		t.Fatalf("grant permit: %d", r.StatusCode)
	}
	var mine struct {
		Invoices []struct {
			ID string `json:"id"`
		} `json:"invoices"`
	}
	decodeStatus(t, holder.get("/api/v1/invoices/mine"), 200, &mine)
	if len(mine.Invoices) == 0 {
		t.Fatal("expected invoice after grant")
	}
	invoiceID := mine.Invoices[0].ID

	// Connect Stripe and verify default 100-cent ApplicationFeeCents on checkout session.
	if r := admin.post("/api/v1/admin/finance/connect", obj("contactEmail", "finance@ptown.example.gov")); r.StatusCode != 200 {
		t.Fatalf("connect stripe: %d", r.StatusCode)
	}
	var acctID string
	if err := e.superPool.QueryRow(ctx, `SELECT stripe_account_id FROM tenant_stripe_accounts WHERE tenant_id=$1`, e.tenantID).Scan(&acctID); err != nil {
		t.Fatalf("stripe account lookup: %v", err)
	}
	e.fakeStripe.SetFlags(acctID, true, true)
	if r := admin.get("/api/v1/admin/finance/status"); r.StatusCode != 200 {
		t.Fatalf("finance status: %d", r.StatusCode)
	}

	var start1 struct {
		SessionId string `json:"sessionId"`
	}
	decodeStatus(t, holder.post("/api/v1/invoices/"+invoiceID+"/checkout", nil), 200, &start1)
	if got := e.fakeStripe.Sessions[start1.SessionId].ApplicationFeeCents; got != 100 {
		t.Fatalf("default free-tier ApplicationFeeCents = %d, want 100", got)
	}
	if r := holder.post("/api/v1/checkout/cancel", obj("invoiceId", invoiceID)); r.StatusCode != 204 {
		t.Fatalf("cancel checkout: %d", r.StatusCode)
	}

	// Override transactionFeeCents to 250 -> next checkout charges 250 cents.
	if r := sa.patch("/api/v1/admin/tenants/"+e.tenantID.String(), obj("tier", "standard", "transactionFeeCents", 250)); r.StatusCode != 200 {
		t.Fatalf("update transactionFeeCents: %d", r.StatusCode)
	}
	var start2 struct {
		SessionId string `json:"sessionId"`
	}
	decodeStatus(t, holder.post("/api/v1/invoices/"+invoiceID+"/checkout", nil), 200, &start2)
	if got := e.fakeStripe.Sessions[start2.SessionId].ApplicationFeeCents; got != 250 {
		t.Fatalf("overridden ApplicationFeeCents = %d, want 250", got)
	}
	if r := holder.post("/api/v1/checkout/cancel", obj("invoiceId", invoiceID)); r.StatusCode != 204 {
		t.Fatalf("cancel second checkout: %d", r.StatusCode)
	}

	// 2. Disable all optional/gated features -> endpoints return 403.
	if r := sa.patch("/api/v1/admin/tenants/"+e.tenantID.String(), obj(
		"features", obj(
			"chart", false,
			"townSheet", false,
			"messaging", false,
			"waitlists", false,
			"permits", false,
		),
	)); r.StatusCode != 200 {
		t.Fatalf("disable features: %d", r.StatusCode)
	}

	if r := admin.get("/api/v1/map"); r.StatusCode != 403 {
		t.Fatalf("GET /map with chart disabled = %d, want 403", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/permit-types", obj(
		"name", "Blocked Permit", "priceCents", 1000, "glCodeId", glID,
		"active", true, "billingPeriod", "seasonal", "spatialMode", "none",
	)); r.StatusCode != 403 {
		t.Fatalf("POST /admin/permit-types with permits disabled = %d, want 403", r.StatusCode)
	}
	if r := holder.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj())); r.StatusCode != 403 {
		t.Fatalf("POST /applications with permits disabled = %d, want 403", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/permits/issue", obj("permitTypeId", pt.ID, "email", "someone@example.test")); r.StatusCode != 403 {
		t.Fatalf("POST /admin/permits/issue with permits disabled = %d, want 403", r.StatusCode)
	}
	if r := admin.put("/api/v1/admin/waitlist/settings", obj("enabled", true)); r.StatusCode != 403 {
		t.Fatalf("PUT /admin/waitlist/settings with waitlists disabled = %d, want 403", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/permit-types/"+pt.ID+"/offer-next", nil); r.StatusCode != 403 {
		t.Fatalf("POST /admin/permit-types/{id}/offer-next with waitlists disabled = %d, want 403", r.StatusCode)
	}
	if r := admin.get("/api/v1/public/waitlists"); r.StatusCode != 404 {
		t.Fatalf("GET /public/waitlists with waitlists disabled = %d, want 404", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/messages/preview", obj("audience", obj("everyone", true))); r.StatusCode != 403 {
		t.Fatalf("POST /admin/messages/preview with messaging disabled = %d, want 403", r.StatusCode)
	}

	// Re-enable permits -> creating permit types succeeds again.
	if r := sa.patch("/api/v1/admin/tenants/"+e.tenantID.String(), obj(
		"features", obj(
			"chart", true,
			"townSheet", true,
			"messaging", true,
			"waitlists", true,
			"permits", true,
		),
	)); r.StatusCode != 200 {
		t.Fatalf("re-enable features: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/permit-types", obj(
		"name", "Restored Permit", "priceCents", 2000, "glCodeId", glID,
		"active", true, "billingPeriod", "seasonal", "spatialMode", "none",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)); r.StatusCode != 200 {
		t.Fatalf("POST /admin/permit-types after re-enable = %d, want 200", r.StatusCode)
	}
}
