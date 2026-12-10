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

// TestVesselManagerRolesE2E verifies issue #191 (GH151-V01):
//   - Vessel and AdminVessel reads expose verified Manager roles from vessels.identity_id (never Owner).
//   - Unknown-owner vessels expose an empty roles slice.
//   - Harbormaster reads enforce tenant_vessel_usage inside WithTenantTx; Customer reads enforce identity_id.
//   - Soft-removed vessels stay hidden from Customer reads while remaining visible to authorized harbormasters.
func TestVesselManagerRolesE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	var types []struct {
		Id   string `json:"id"`
		Slug string `json:"slug"`
	}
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

	const boaterEmail = "manager@ptown.test"
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", boaterEmail, "password", "supersecret12", "displayName", "Boater Manager")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}
	e.giveRecord(t, boaterEmail)

	var users []struct {
		Id    string `json:"id"`
		Email string `json:"email"`
	}
	decode(t, admin.get("/api/v1/admin/users?role=user"), &users)
	if len(users) != 1 || users[0].Email != boaterEmail {
		t.Fatalf("expected 1 boater user, got %+v", users)
	}
	boaterMemberID := users[0].Id

	type roleEntry struct {
		Role        string  `json:"role"`
		IdentityId  string  `json:"identityId"`
		UserId      *string `json:"userId"`
		DisplayName *string `json:"displayName"`
		Email       *string `json:"email"`
		Verified    bool    `json:"verified"`
	}
	type vesselResp struct {
		Id        string      `json:"id"`
		Name      string      `json:"name"`
		RemovedAt *string     `json:"removedAt"`
		Roles     []roleEntry `json:"roles"`
	}

	assertSingleManager := func(t *testing.T, roles []roleEntry, wantMemberID *string) {
		t.Helper()
		if len(roles) != 1 {
			t.Fatalf("expected 1 role entry, got %+v", roles)
		}
		r := roles[0]
		if r.Role != "Manager" {
			t.Fatalf("expected role Manager (never Owner), got %q", r.Role)
		}
		if r.Role == "Owner" || !r.Verified || r.IdentityId == "" {
			t.Fatalf("invalid verified Manager role: %+v", r)
		}
		if r.Email == nil || *r.Email != boaterEmail {
			t.Fatalf("expected email %q, got %v", boaterEmail, r.Email)
		}
		if r.DisplayName == nil || *r.DisplayName != "Boater Manager" {
			t.Fatalf("expected displayName Boater Manager, got %v", r.DisplayName)
		}
		if wantMemberID != nil {
			if r.UserId == nil || *r.UserId != *wantMemberID {
				t.Fatalf("expected userId %q, got %v", *wantMemberID, r.UserId)
			}
		}
	}

	// Create two vessels for boater: usedV (linked to ptown) and unusedV (never used at ptown).
	var usedV, unusedV vesselResp
	decode(t, boater.post("/api/v1/vessels", obj("vesselTypeId", kayakID, "name", "Used Yak", "lengthFt", 12, "commercial", false)), &usedV)
	decode(t, boater.post("/api/v1/vessels", obj("vesselTypeId", kayakID, "name", "Unused Yak", "lengthFt", 14, "commercial", false)), &unusedV)

	// Link only usedV at ptown via a permit application.
	var mooringType string
	if err := e.superPool.QueryRow(ctx,
		`SELECT id::text FROM permit_types WHERE tenant_id=$1 AND spatial_mode='mooring'`, e.tenantID).Scan(&mooringType); err != nil {
		t.Fatalf("resolve mooring permit type: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO permit_applications (tenant_id, user_id, permit_type_id, application_number, vessel_id, status)
		 VALUES ($1, $2, $3, 1, $4, 'submitted')`,
		e.tenantID, boaterMemberID, mooringType, usedV.Id); err != nil {
		t.Fatalf("seed usage-link application: %v", err)
	}

	// Create an unknown-owner vessel at ptown.
	var unknownV vesselResp
	rUnk := admin.post("/api/v1/admin/vessels", obj("ownerUnknown", true, "vesselTypeId", kayakID, "name", "Mystery Skiff", "lengthFt", 15, "commercial", false))
	if rUnk.StatusCode != 200 {
		t.Fatalf("create unknown-owner vessel: %d", rUnk.StatusCode)
	}
	decode(t, rUnk, &unknownV)

	t.Run("customer_reads_project_manager_and_enforce_ownership", func(t *testing.T) {
		var mine []vesselResp
		decode(t, boater.get("/api/v1/vessels/mine"), &mine)
		if len(mine) != 2 {
			t.Fatalf("expected 2 vessels in /vessels/mine, got %d", len(mine))
		}
		for _, v := range mine {
			assertSingleManager(t, v.Roles, nil)
		}

		var got vesselResp
		decode(t, boater.get("/api/v1/vessels/"+usedV.Id), &got)
		assertSingleManager(t, got.Roles, nil)

		// Another customer cannot see boater's vessels.
		other := e.client(t, ptown)
		other.ensureCSRF()
		if r := other.post("/api/v1/auth/register", obj("email", "stranger@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
			t.Fatalf("register stranger: %d", r.StatusCode)
		}
		var otherMine []vesselResp
		decode(t, other.get("/api/v1/vessels/mine"), &otherMine)
		if len(otherMine) != 0 {
			t.Fatalf("expected 0 vessels for stranger, got %d", len(otherMine))
		}
		if r := other.get("/api/v1/vessels/" + usedV.Id); r.StatusCode != 403 {
			t.Fatalf("stranger GET /vessels/{id}: want 403, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
	})

	t.Run("admin_reads_project_manager_and_enforce_usage", func(t *testing.T) {
		// /admin/users/{id}/vessels returns only usedV with Manager role.
		var userVessels []vesselResp
		decode(t, admin.get("/api/v1/admin/users/"+boaterMemberID+"/vessels"), &userVessels)
		if len(userVessels) != 1 || userVessels[0].Id != usedV.Id {
			t.Fatalf("expected only usedV in /admin/users/{id}/vessels, got %+v", userVessels)
		}
		assertSingleManager(t, userVessels[0].Roles, &boaterMemberID)

		// /admin/vessels returns usedV (Manager) and unknownV (empty roles), never unusedV.
		var allVessels []vesselResp
		decode(t, admin.get("/api/v1/admin/vessels"), &allVessels)
		if len(allVessels) != 2 {
			t.Fatalf("expected 2 used vessels in /admin/vessels, got %d (%+v)", len(allVessels), allVessels)
		}
		byID := map[string]vesselResp{}
		for _, v := range allVessels {
			byID[v.Id] = v
		}
		assertSingleManager(t, byID[usedV.Id].Roles, &boaterMemberID)
		if len(byID[unknownV.Id].Roles) != 0 {
			t.Fatalf("expected 0 roles for unknown-owner vessel, got %+v", byID[unknownV.Id].Roles)
		}
		if _, ok := byID[unusedV.Id]; ok {
			t.Fatalf("unusedV should not be visible to harbormaster")
		}

		// /admin/vessels/{id} returns 200 with Manager for usedV, 200 with [] for unknownV, and 404 for unusedV.
		var detail vesselResp
		decode(t, admin.get("/api/v1/admin/vessels/"+usedV.Id), &detail)
		assertSingleManager(t, detail.Roles, &boaterMemberID)

		var unkDetail vesselResp
		decode(t, admin.get("/api/v1/admin/vessels/"+unknownV.Id), &unkDetail)
		if len(unkDetail.Roles) != 0 {
			t.Fatalf("expected 0 roles on /admin/vessels/{id} for unknown owner, got %+v", unkDetail.Roles)
		}

		if r := admin.get("/api/v1/admin/vessels/" + unusedV.Id); r.StatusCode != 404 {
			t.Fatalf("unused vessel GET /admin/vessels/{id}: want 404, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
	})

	t.Run("removed_vessel_hidden_from_customer_visible_to_harbormaster", func(t *testing.T) {
		if r := boater.del("/api/v1/vessels/" + usedV.Id); r.StatusCode != 204 {
			t.Fatalf("delete vessel: want 204, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}

		// Hidden from customer reads.
		var mine []vesselResp
		decode(t, boater.get("/api/v1/vessels/mine"), &mine)
		if len(mine) != 1 || mine[0].Id != unusedV.Id {
			t.Fatalf("removed vessel should be hidden from /vessels/mine, got %+v", mine)
		}
		if r := boater.get("/api/v1/vessels/" + usedV.Id); r.StatusCode != 404 {
			t.Fatalf("removed vessel GET /vessels/{id}: want 404, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}

		// Still visible to authorized harbormaster reads with removedAt set and Manager role.
		var userVessels []vesselResp
		decode(t, admin.get("/api/v1/admin/users/"+boaterMemberID+"/vessels"), &userVessels)
		if len(userVessels) != 1 || userVessels[0].Id != usedV.Id || userVessels[0].RemovedAt == nil {
			t.Fatalf("removed vessel should stay visible in /admin/users/{id}/vessels, got %+v", userVessels)
		}
		assertSingleManager(t, userVessels[0].Roles, &boaterMemberID)

		var detail vesselResp
		decode(t, admin.get("/api/v1/admin/vessels/"+usedV.Id), &detail)
		if detail.RemovedAt == nil {
			t.Fatalf("expected removedAt on /admin/vessels/{id}")
		}
		assertSingleManager(t, detail.Roles, &boaterMemberID)
	})
}
