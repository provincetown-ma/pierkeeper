package api_test

import (
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/applications"
	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/google/uuid"
)

func TestPublicWaitlistE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := e.superPool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	var typeID, appID, otherTenant, otherType uuid.UUID
	if err := e.superPool.QueryRow(ctx, `SELECT id FROM permit_types WHERE tenant_id=$1 AND spatial_mode='mooring'`, e.tenantID).Scan(&typeID); err != nil {
		t.Fatal(err)
	}
	// The hidden first record remains in the ranking. Neither record contains real personal data.
	exec(`INSERT INTO permit_applications (tenant_id,user_id,permit_type_id,application_number,status,waitlisted_at) VALUES ($1,$2,$3,1,'offered','2026-01-01')`, e.tenantID, e.ownerID, typeID)
	if err := e.superPool.QueryRow(ctx, `INSERT INTO permit_applications (tenant_id,user_id,permit_type_id,application_number,status,waitlisted_at,vessel_loa_ft,vessel_draft_ft) VALUES ($1,$2,$3,2,'offered','2026-01-02',28,4) RETURNING id`, e.tenantID, e.ownerID, typeID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	anon := e.client(t, "provincetown.localhost")
	path := "/api/v1/public/waitlist?permitTypeId=" + typeID.String()
	indexResponse := anon.get("/api/v1/public/waitlists")
	if indexResponse.StatusCode != 404 {
		t.Fatal("index default gate")
	}
	indexResponse.Body.Close()
	response := anon.get(path)
	if response.StatusCode != 404 {
		t.Fatalf("default gate %d", response.StatusCode)
	}
	response.Body.Close()
	e.srv.SetPublicWaitlistsEnabled(true)
	response = anon.get(path)
	if response.StatusCode != 404 {
		t.Fatalf("town gate %d", response.StatusCode)
	}
	response.Body.Close()
	exec(`INSERT INTO public_waitlist_settings (tenant_id,enabled) VALUES ($1,true)`, e.tenantID)
	indexResponse = anon.get("/api/v1/public/waitlists")
	var lists []map[string]any
	decode(t, indexResponse, &lists)
	if len(lists) != 1 || lists[0]["id"] != typeID.String() {
		t.Fatal("existing queue missing when type waitlist mode is none", lists)
	}
	response = anon.get(path)
	var empty []any
	decode(t, response, &empty)
	if len(empty) != 0 {
		t.Fatal("default suppressed records leaked")
	}
	admin := e.client(t, "provincetown.localhost")
	admin.ensureCSRF()
	response = admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass))
	response.Body.Close()
	details := obj("suppressed", false, "redactedFields", []string{"lastName"}, "firstName", "Ada", "lastName", "Mariner", "town", "Example Town", "vesselWeightLb", 9000, "deferrals", 0)
	endpoint := "/api/v1/admin/applications/" + appID.String() + "/public-waitlist"
	response = admin.put(endpoint, details)
	if response.StatusCode != 204 {
		b, _ := io.ReadAll(response.Body)
		t.Fatalf("save %d %s", response.StatusCode, b)
	}
	response.Body.Close()
	response = anon.get(path)
	if response.Header.Get("Cache-Control") != "no-store" {
		t.Fatal("public data cacheable")
	}
	if response.Header.Get("Referrer-Policy") != "strict-origin" || response.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("public waitlist lost the shared security headers")
	}
	body, _ := io.ReadAll(response.Body)
	response.Body.Close()
	var rows []map[string]any
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0]["position"] != float64(2) || rows[0]["firstName"] != "Ada" || rows[0]["lastName"] != nil {
		t.Fatalf("projection %s", body)
	}
	if len(rows[0]) != 9 {
		t.Fatalf("unexpected public keys %s", body)
	}
	for _, secret := range []string{"email", "street", "vesselName", "userId", "Mariner"} {
		if strings.Contains(string(body), secret) {
			t.Fatalf("leaked %s", secret)
		}
	}
	// A foreign permit type and spoofed tenant parameter cannot select another municipality.
	if err := e.superPool.QueryRow(ctx, `INSERT INTO tenants(slug,name) VALUES ('other-public','Other') RETURNING id`).Scan(&otherTenant); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `WITH g AS (INSERT INTO gl_codes(tenant_id,code) VALUES ($1,'TEST') RETURNING id) INSERT INTO permit_types(tenant_id,name,slug,gl_code_id,price_cents,billing_period,spatial_mode) SELECT $1,'Other','other',id,0,'seasonal','none' FROM g RETURNING id`, otherTenant).Scan(&otherType); err != nil {
		t.Fatal(err)
	}
	var otherApp uuid.UUID
	if err := e.superPool.QueryRow(ctx, `WITH u AS (
 INSERT INTO users(tenant_id,identity_id,email,role,status)
 SELECT $1,identity_id,'foreign@example.test','user','active' FROM users WHERE id=$2 RETURNING id
 ) INSERT INTO permit_applications(tenant_id,user_id,permit_type_id,application_number,status,waitlisted_at,public_waitlist_details)
 SELECT $1,u.id,$3,1,'waitlisted','2026-01-01','{"suppressed":false,"redactedFields":[],"firstName":"Foreign Secret"}' FROM u RETURNING id`, otherTenant, e.ownerID, otherType).Scan(&otherApp); err != nil {
		t.Fatal(err)
	}
	response = admin.put("/api/v1/admin/applications/"+otherApp.String()+"/public-waitlist", details)
	if response.StatusCode != 404 {
		t.Fatalf("foreign publication mutation %d", response.StatusCode)
	}
	response.Body.Close()
	response = anon.get("/api/v1/public/waitlist?permitTypeId=" + otherType.String() + "&tenantId=" + otherTenant.String())
	decode(t, response, &empty)
	if len(empty) != 0 {
		t.Fatal("cross-tenant read")
	}
	// RLS also blocks direct queries with a foreign explicit tenant scope.
	err := e.store.WithTenantTx(ctx, otherTenant, func(q *gen.Queries) error {
		r, err := q.ListPublicWaitlist(ctx, gen.ListPublicWaitlistParams{TenantID: e.tenantID, PermitTypeID: typeID})
		if len(r) != 0 {
			t.Fatal("RLS leak")
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	// Explicit rejection counts once, keeps the original queue timestamp and rejects retries.
	svc := applications.NewService(e.store, e.mail, func(string) string { return "" }, billing.NewService(e.store))
	if err := svc.DeclineOffer(ctx, e.tenantID, appID, e.ownerID, true); err != nil {
		t.Fatal(err)
	}
	if err := svc.DeclineOffer(ctx, e.tenantID, appID, e.ownerID, true); err == nil {
		t.Fatal("duplicate rejection accepted")
	}
	var count int
	var at string
	if err := e.superPool.QueryRow(ctx, `SELECT rejected_mooring_offers,to_char(waitlisted_at,'YYYY-MM-DD') FROM permit_applications WHERE id=$1`, appID).Scan(&count, &at); err != nil || count != 1 || at != "2026-01-02" {
		t.Fatalf("count %d at %s: %v", count, at, err)
	}
	// Anonymous users cannot change publication settings.
	anon.ensureCSRF()
	response = anon.put(endpoint, details)
	if response.StatusCode != 401 {
		t.Fatalf("anonymous write %d", response.StatusCode)
	}
	response.Body.Close()
	response = admin.put(endpoint, obj("redactedFields", []string{}))
	if response.StatusCode != 400 {
		t.Fatalf("missing explicit publication decision accepted: %d", response.StatusCode)
	}
	response.Body.Close()
	exec(`UPDATE permit_applications SET status='offered', rejected_mooring_offers=NULL WHERE id=$1`, appID)
	if err := svc.DeclineOffer(ctx, e.tenantID, appID, e.ownerID, true); err != nil {
		t.Fatal(err)
	}
	var unknown *int
	if err := e.superPool.QueryRow(ctx, `SELECT rejected_mooring_offers FROM permit_applications WHERE id=$1`, appID).Scan(&unknown); err != nil || unknown != nil {
		t.Fatal("invented historical count", err)
	}
	// Non-mooring declines are not mooring deferrals.
	exec(`UPDATE permit_types SET spatial_mode='none' WHERE id=$1`, typeID)
	exec(`UPDATE permit_applications SET status='offered', rejected_mooring_offers=0 WHERE id=$1`, appID)
	if err := svc.DeclineOffer(ctx, e.tenantID, appID, e.ownerID, true); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT rejected_mooring_offers FROM permit_applications WHERE id=$1`, appID).Scan(&count); err != nil || count != 0 {
		t.Fatal("non-mooring offer counted", err)
	}
	details["suppressed"] = true
	response = admin.put(endpoint, details)
	if response.StatusCode != 204 {
		t.Fatal("suppression failed")
	}
	response.Body.Close()
	response = anon.get(path)
	decode(t, response, &empty)
	if len(empty) != 0 {
		t.Fatal("suppressed row visible")
	}
}
