package api_test

import (
	"testing"
)

// TestAdminVesselsE2E covers the HM read surfaces (vessels Phase 1b):
//   - GET /admin/users            — the broadened directory: BOTH users + vesselCount
//   - GET /admin/users?role=user  — role filter: only the boater
//   - GET /admin/users/{id}/vessels — one user's vessels
//   - GET /admin/vessels          — every vessel in the tenant + ownerEmail
//   - non-admin GET on both vessel-admin reads -> 403; unauthenticated -> 401.
//
// setupMapAPI seeds the 7 vessel types AND a tenant admin (e.adminEmail/e.adminPass),
// so the admin logs in directly and a registered boater creates a vessel — one tenant.
func TestAdminVesselsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	// --- the seeded tenant admin logs in ---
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

	// --- a boater registers (logged in immediately) and creates one vessel ---
	const boaterEmail = "boater@ptown.test"
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", boaterEmail, "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}
	type vessel struct {
		Id string `json:"id"`
	}
	var kayakV vessel
	r := boater.post("/api/v1/vessels", obj("vesselTypeId", kayakID, "name", "Lil Yak", "lengthFt", 12, "commercial", false))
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

	// --- GET /admin/users (no role): BOTH the admin and the boater, with counts ---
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

	// --- GET /admin/users/{boaterId}/vessels: the boater's one vessel ---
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

	// --- the boater records one insurance policy (for the admin-insurance read) ---
	t.Run("user_insurance", func(t *testing.T) {
		boater.ensureCSRF()
		if r := boater.post("/api/v1/insurance-policies", obj(
			"insuredName", "Ahab Fisheries LLC",
			"provider", "Nantucket Mutual",
			"policyNumber", "POL-42",
		)); r.StatusCode != 200 {
			t.Fatalf("create policy: %d", r.StatusCode)
		}

		// As the ADMIN: GET /admin/users/{boaterId}/insurance -> 200 with the policy.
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

	// --- a NON-admin -> 403; unauthenticated -> 401 on the insurance read ---
	t.Run("insurance_403_401", func(t *testing.T) {
		other := e.client(t, ptown)
		other.ensureCSRF()
		if r := other.post("/api/v1/auth/register", obj("email", "plain2@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
			t.Fatalf("register plain user: %d", r.StatusCode)
		}
		if r := other.get("/api/v1/admin/users/" + boaterID + "/insurance"); r.StatusCode != 403 {
			t.Fatalf("non-admin GET /admin/users/{id}/insurance: want 403, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
		anon := e.client(t, ptown)
		if r := anon.get("/api/v1/admin/users/" + boaterID + "/insurance"); r.StatusCode != 401 {
			t.Fatalf("unauth GET /admin/users/{id}/insurance: want 401, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
	})

	// --- GET /admin/vessels: every vessel + ownerEmail ---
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

	// --- a NON-admin (a second plain user) -> 403 on both vessel-admin reads ---
	t.Run("non_admin_403", func(t *testing.T) {
		other := e.client(t, ptown)
		other.ensureCSRF()
		if r := other.post("/api/v1/auth/register", obj("email", "plain@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
			t.Fatalf("register plain user: %d", r.StatusCode)
		}
		if r := other.get("/api/v1/admin/vessels"); r.StatusCode != 403 {
			t.Fatalf("non-admin GET /admin/vessels: want 403, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
		if r := other.get("/api/v1/admin/users/" + boaterID + "/vessels"); r.StatusCode != 403 {
			t.Fatalf("non-admin GET /admin/users/{id}/vessels: want 403, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
	})

	// --- unauthenticated GET /admin/vessels -> 401 (GETs need no CSRF; RequireAdmin rejects) ---
	t.Run("unauth_401", func(t *testing.T) {
		anon := e.client(t, ptown)
		if r := anon.get("/api/v1/admin/vessels"); r.StatusCode != 401 {
			t.Fatalf("unauth GET /admin/vessels: want 401, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
	})
}
