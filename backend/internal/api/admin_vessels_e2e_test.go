package api_test

import (
	"context"
	"testing"
)

// TestAdminVesselsE2E covers the HM read surfaces over GLOBAL (identity-owned) vessels/insurance:
//   - GET /admin/users            — the directory: BOTH users + a global vesselCount
//   - GET /admin/users?role=user  — role filter: only the boater
//   - GET /admin/users/{id}/vessels — one user's vessels, USAGE-SCOPED to this tenant
//   - GET /admin/users/{id}/insurance — a policy linked to a vessel USED here
//   - GET /admin/vessels          — every vessel USED at this tenant + ownerEmail
//   - non-admin GET on the vessel-admin reads -> 403; unauthenticated -> 401.
//
// A global vessel is visible to the HM ONLY through a usage link (an application/permit at this
// tenant referencing it). The boater creates a vessel + a linked policy, then a permit_application
// referencing the vessel is inserted (the usage root); the admin reads then surface them.
func TestAdminVesselsE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// --- look up the kayak vessel type from the seeded catalog ---
	type vType struct {
		Id   string `json:"id"`
		Slug string `json:"slug"`
	}
	var types []vType
	decode(t, admin.get("/api/v1/vessel-types"), &types)
	var kayakID string
	for _, vt := range types {
		if vt.Slug == "kayak" {
			kayakID = vt.Id
		}
	}
	if kayakID == "" {
		t.Fatalf("kayak vessel type not seeded: %+v", types)
	}

	// --- a boater registers, records an insurance policy, and a vessel LINKED to it ---
	const boaterEmail = "boater@ptown.test"
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", boaterEmail, "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}
	e.giveRecord(t, boaterEmail)
	type withID struct {
		Id string `json:"id"`
	}
	var polV withID
	rp := boater.post("/api/v1/insurance-policies", obj(
		"insuredName", "Ahab Fisheries LLC", "provider", "Nantucket Mutual", "policyNumber", "POL-42",
	))
	if rp.StatusCode != 200 {
		t.Fatalf("create policy: %d", rp.StatusCode)
	}
	decode(t, rp, &polV)
	var kayakV withID
	r := boater.post("/api/v1/vessels", obj("vesselTypeId", kayakID, "name", "Lil Yak", "lengthFt", 12, "commercial", false, "insurancePolicyId", polV.Id))
	if r.StatusCode != 200 {
		t.Fatalf("create kayak: %d", r.StatusCode)
	}
	decode(t, r, &kayakV)

	type adminUser struct {
		Id          string `json:"id"`
		Email       string `json:"email"`
		Role        string `json:"role"`
		VesselCount *int   `json:"vesselCount"`
	}

	// --- GET /admin/users (no role): BOTH the admin and the boater, with GLOBAL counts ---
	t.Run("directory_all_with_counts", func(t *testing.T) {
		var users []adminUser
		decode(t, admin.get("/api/v1/admin/users"), &users)
		byEmail := map[string]adminUser{}
		for _, u := range users {
			byEmail[u.Email] = u
		}
		a, hasAdmin := byEmail[e.adminEmail]
		b, hasBoater := byEmail[boaterEmail]
		if !hasAdmin || !hasBoater {
			t.Fatalf("directory should include admin+boater, got %+v", users)
		}
		if a.VesselCount == nil || *a.VesselCount != 0 {
			t.Fatalf("admin vesselCount: want 0, got %v", a.VesselCount)
		}
		if b.VesselCount == nil || *b.VesselCount != 1 {
			t.Fatalf("boater vesselCount: want 1, got %v", b.VesselCount)
		}
	})

	// --- GET /admin/users?role=user: only the boater ---
	var boaterID string
	t.Run("directory_role_user", func(t *testing.T) {
		var users []adminUser
		decode(t, admin.get("/api/v1/admin/users?role=user"), &users)
		if len(users) != 1 || users[0].Email != boaterEmail || users[0].Role != "user" {
			t.Fatalf("role=user should return only the boater, got %+v", users)
		}
		boaterID = users[0].Id
	})

	// --- before the usage link exists, the HM sees NO vessels (the usage root is required) ---
	t.Run("no_usage_no_visibility", func(t *testing.T) {
		var vs []map[string]any
		decode(t, admin.get("/api/v1/admin/vessels"), &vs)
		if len(vs) != 0 {
			t.Fatalf("all-vessels before any usage link: want 0, got %d", len(vs))
		}
	})

	// --- create the USAGE LINK: a permit_application at this tenant referencing the vessel ---
	var mooringType string
	if err := e.superPool.QueryRow(ctx,
		`SELECT id::text FROM permit_types WHERE tenant_id=$1 AND spatial_mode='mooring'`, e.tenantID).Scan(&mooringType); err != nil {
		t.Fatalf("resolve mooring permit type: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO permit_applications (tenant_id, user_id, permit_type_id, application_number, vessel_id, status)
		 VALUES ($1, $2, $3, 1, $4, 'submitted')`,
		e.tenantID, boaterID, mooringType, kayakV.Id); err != nil {
		t.Fatalf("seed usage-link application: %v", err)
	}

	// --- GET /admin/users/{boaterId}/vessels: the boater's one vessel (now used here) ---
	t.Run("user_vessels", func(t *testing.T) {
		type uv struct {
			Id       string `json:"id"`
			TypeName string `json:"typeName"`
		}
		var vs []uv
		decode(t, admin.get("/api/v1/admin/users/"+boaterID+"/vessels"), &vs)
		if len(vs) != 1 || vs[0].Id != kayakV.Id || vs[0].TypeName == "" {
			t.Fatalf("user vessels: want the kayak, got %+v", vs)
		}
	})

	// --- GET /admin/users/{boaterId}/insurance: the policy linked to the used vessel ---
	t.Run("user_insurance", func(t *testing.T) {
		type pol struct {
			Id          string `json:"id"`
			InsuredName string `json:"insuredName"`
		}
		var ps []pol
		decode(t, admin.get("/api/v1/admin/users/"+boaterID+"/insurance"), &ps)
		if len(ps) != 1 || ps[0].InsuredName != "Ahab Fisheries LLC" {
			t.Fatalf("admin user insurance: want the policy, got %+v", ps)
		}
	})

	// --- GET /admin/vessels: every vessel used here + ownerEmail ---
	t.Run("all_vessels", func(t *testing.T) {
		type av struct {
			Id         string `json:"id"`
			OwnerEmail string `json:"ownerEmail"`
			TypeName   string `json:"typeName"`
		}
		var vs []av
		decode(t, admin.get("/api/v1/admin/vessels"), &vs)
		if len(vs) != 1 {
			t.Fatalf("all-vessels: want 1, got %d (%+v)", len(vs), vs)
		}
		if vs[0].Id != kayakV.Id || vs[0].OwnerEmail != boaterEmail || vs[0].TypeName == "" {
			t.Fatalf("all-vessels row: %+v", vs[0])
		}
	})

	// --- a NON-admin -> 403 on the vessel-admin reads; unauthenticated -> 401 ---
	t.Run("guards_403_401", func(t *testing.T) {
		other := e.client(t, ptown)
		other.ensureCSRF()
		if r := other.post("/api/v1/auth/register", obj("email", "plain@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
			t.Fatalf("register plain user: %d", r.StatusCode)
		}
		e.giveRecord(t, "plain@ptown.test")
		for _, path := range []string{"/api/v1/admin/vessels", "/api/v1/admin/users/" + boaterID + "/vessels", "/api/v1/admin/users/" + boaterID + "/insurance"} {
			if r := other.get(path); r.StatusCode != 403 {
				t.Fatalf("non-admin GET %s: want 403, got %d", path, r.StatusCode)
			} else {
				r.Body.Close()
			}
		}
		anon := e.client(t, ptown)
		if r := anon.get("/api/v1/admin/vessels"); r.StatusCode != 401 {
			t.Fatalf("unauth GET /admin/vessels: want 401, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
	})
}
