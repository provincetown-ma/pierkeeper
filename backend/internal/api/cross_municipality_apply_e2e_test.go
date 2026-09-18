package api_test

import (
	"context"
	"testing"
)

// TestCrossMunicipalityApplyReusesIdentity proves the unified-identity goal: a person who already
// has an account (with a profile) at one municipality, when they apply at a DIFFERENT municipality,
// is auto-joined to it (no new/duplicate account) and their global profile carries over — they
// don't re-enter information they've already provided.
//
// Uses a non-spatial ("none") permit type at each tenant so the test exercises the profile/identity
// carry-over without mooring-placement geometry. setupMapAPI seeds the primary tenant (provincetown
// + its profile schema); this test adds gloucester with its own required profile schema.
func TestCrossMunicipalityApplyReusesIdentity(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "provincetown.localhost"
	const glou = "gloucester.localhost"

	// A "general permit" (no spatial selection) at provincetown.
	var ptownType string
	if err := e.superPool.QueryRow(ctx,
		`WITH g AS (
		   INSERT INTO gl_codes (tenant_id, code) VALUES ($1,'5000')
		   ON CONFLICT (tenant_id, code) DO UPDATE SET code = EXCLUDED.code RETURNING id
		 )
		 INSERT INTO permit_types (tenant_id,name,slug,description,price_cents,gl_code_id,active,billing_period,spatial_mode)
		 SELECT $1,'General permit','general','',0,g.id,'t','annual','none' FROM g RETURNING id`, e.tenantID).Scan(&ptownType); err != nil {
		t.Fatalf("seed ptown type: %v", err)
	}

	// A second municipality with its own host, a "none" permit type, AND its own required profile
	// schema (full_name + mailing_address) — so the only way the gloucester apply passes WITHOUT
	// re-entering them is the GLOBAL profile carrying over.
	var gtid, glouType string
	if err := e.superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('glou','Gloucester') RETURNING id`).Scan(&gtid); err != nil {
		t.Fatalf("seed gloucester: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO tenant_domains (tenant_id,hostname,is_primary) VALUES ($1,'gloucester.localhost',true)`, gtid); err != nil {
		t.Fatalf("seed gloucester domain: %v", err)
	}
	if err := e.superPool.QueryRow(ctx,
		`WITH g AS (
		   INSERT INTO gl_codes (tenant_id, code) VALUES ($1,'5000')
		   ON CONFLICT (tenant_id, code) DO UPDATE SET code = EXCLUDED.code RETURNING id
		 )
		 INSERT INTO permit_types (tenant_id,name,slug,description,price_cents,gl_code_id,active,billing_period,spatial_mode)
		 SELECT $1,'Gloucester permit','glou-permit','',0,g.id,'t','annual','none' FROM g RETURNING id`, gtid).Scan(&glouType); err != nil {
		t.Fatalf("seed gloucester type: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO profile_fields (tenant_id, field_key, label, field_type, requirement, options, position, built_in) VALUES
		 ($1,'full_name','Full name','text','required_to_submit','[]',0,true),
		 ($1,'mailing_address','Mailing address','address','required_to_submit','[]',1,true)`, gtid); err != nil {
		t.Fatalf("seed gloucester profile schema: %v", err)
	}

	// --- 1. A boater registers at Provincetown and applies, supplying their full profile once. ---
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", "wanderer@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	addr := obj("street", "1 Commercial St", "city", "Provincetown", "state", "MA", "zip", "02657")
	var pres struct {
		Id     string `json:"id"`
		Status string `json:"status"`
	}
	if r := boater.post("/api/v1/applications", obj(
		"permitTypeId", ptownType, "fieldValues", obj(),
		"profile", obj("full_name", "Will Wanderer", "mailing_address", addr),
	)); r.StatusCode != 200 {
		t.Fatalf("provincetown apply: %d", r.StatusCode)
	} else {
		decode(t, r, &pres)
	}
	if pres.Status != "submitted" {
		t.Fatalf("provincetown apply status: %+v", pres)
	}

	// --- 2. The SAME person signs in at Gloucester and applies there WITHOUT re-sending their
	// name/address. It must succeed because their global profile already satisfies the required
	// fields (and it must NOT create a duplicate account). ---
	atGlou := e.client(t, glou)
	atGlou.ensureCSRF()
	if r := atGlou.post("/api/v1/auth/login", obj("email", "wanderer@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("login at gloucester: %d", r.StatusCode)
	}
	var gres struct {
		Status string `json:"status"`
	}
	// NOTE: no "profile" block — the boater does NOT re-enter their name/address.
	if r := atGlou.post("/api/v1/applications", obj("permitTypeId", glouType, "fieldValues", obj())); r.StatusCode != 200 {
		t.Fatalf("gloucester apply (should reuse the global profile, no re-entry): %d", r.StatusCode)
	} else {
		decode(t, r, &gres)
	}
	if gres.Status != "submitted" {
		t.Fatalf("gloucester apply status: %+v", gres)
	}

	// --- 3. Exactly ONE identity, TWO memberships (ptown + glou), profile stored once globally. ---
	var identityCount, membershipCount int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM identities WHERE email='wanderer@x.test'`).Scan(&identityCount); err != nil {
		t.Fatalf("count identities: %v", err)
	}
	if identityCount != 1 {
		t.Fatalf("want exactly 1 global identity, got %d", identityCount)
	}
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM users u JOIN identities i ON i.id=u.identity_id WHERE i.email='wanderer@x.test'`).Scan(&membershipCount); err != nil {
		t.Fatalf("count memberships: %v", err)
	}
	if membershipCount != 2 {
		t.Fatalf("want 2 memberships (ptown+glou) for one identity, got %d", membershipCount)
	}
	var fullName, city string
	if err := e.superPool.QueryRow(ctx,
		`SELECT profile_values->>'full_name', profile_values->'mailing_address'->>'city'
		   FROM identities WHERE email='wanderer@x.test'`).Scan(&fullName, &city); err != nil {
		t.Fatalf("read global profile: %v", err)
	}
	if fullName != "Will Wanderer" || city != "Provincetown" {
		t.Fatalf("global profile not carried over to gloucester: name=%q city=%q", fullName, city)
	}
}
