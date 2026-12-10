package api_test

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// TestSoftDeleteInsuranceE2E covers soft delete, active/archived listing, restore,
// cross-user authorization (403/401/404), refusal to link/update archived policies on
// vessels, historical permit & admin vessel reads, and Logbook entries.
func TestSoftDeleteInsuranceE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	owner := e.client(t, ptown)
	owner.ensureCSRF()
	if r := owner.post("/api/v1/auth/register", obj("email", "ins-owner@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register owner: %d", r.StatusCode)
	}
	e.giveRecord(t, "ins-owner@ptown.test")

	other := e.client(t, ptown)
	other.ensureCSRF()
	if r := other.post("/api/v1/auth/register", obj("email", "ins-other@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register other: %d", r.StatusCode)
	}

	anon := e.client(t, ptown)

	// Look up kayak and powerboat vessel types.
	var types []struct {
		ID   string `json:"id"`
		Slug string `json:"slug"`
	}
	decode(t, owner.get("/api/v1/vessel-types"), &types)
	var kayakID, powerboatID string
	for _, vt := range types {
		if vt.Slug == "kayak" {
			kayakID = vt.ID
		}
		if vt.Slug == "powerboat" {
			powerboatID = vt.ID
		}
	}
	if kayakID == "" || powerboatID == "" {
		t.Fatalf("missing vessel types: %+v", types)
	}

	// Owner creates an insurance policy and links it to a vessel.
	type policyDTO struct {
		ID          string  `json:"id"`
		InsuredName string  `json:"insuredName"`
		Provider    string  `json:"provider"`
		RemovedAt   *string `json:"removedAt"`
	}
	var pol policyDTO
	decodeStatus(t, owner.post("/api/v1/insurance-policies", obj(
		"insuredName", "Captain Starbuck", "provider", "Nantucket Marine", "policyNumber", "NM-575",
		"effectiveDate", "2026-01-01", "expiryDate", "2027-01-01",
	)), 200, &pol)

	var boat struct {
		ID string `json:"id"`
	}
	decodeStatus(t, owner.post("/api/v1/vessels", obj(
		"vesselTypeId", kayakID, "name", "Pequod", "lengthFt", 14, "commercial", false, "insurancePolicyId", pol.ID,
	)), 200, &boat)

	// Resolve owner's membership ID and create a permit application referencing the vessel
	// so the HM has a usage link and historical permit view.
	var ownerMemberID, mooringTypeID, appID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE tenant_id = $1 AND email = 'ins-owner@ptown.test'`, e.tenantID).Scan(&ownerMemberID); err != nil {
		t.Fatalf("lookup owner member: %v", err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM permit_types WHERE tenant_id = $1 AND spatial_mode = 'mooring'`, e.tenantID).Scan(&mooringTypeID); err != nil {
		t.Fatalf("lookup mooring permit type: %v", err)
	}
	if err := e.superPool.QueryRow(ctx,
		`INSERT INTO permit_applications (tenant_id, user_id, permit_type_id, application_number, vessel_id, status)
		 VALUES ($1, $2, $3, 575, $4, 'submitted') RETURNING id::text`,
		e.tenantID, ownerMemberID, mooringTypeID, boat.ID).Scan(&appID); err != nil {
		t.Fatalf("seed historical application: %v", err)
	}

	// Soft-delete the policy.
	if r := deleteReq(owner, "/api/v1/insurance-policies/"+pol.ID); r.StatusCode != 204 {
		t.Fatalf("soft-delete insurance policy: want 204, got %d", r.StatusCode)
	}
	var removedAtSet bool
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM insurance_policies WHERE id = $1`, pol.ID).Scan(&removedAtSet); err != nil || !removedAtSet {
		t.Fatalf("insurance_policies.removed_at must be set: %v %v", removedAtSet, err)
	}

	// Active list hides the removed policy; archived list returns it with removedAt.
	var activeList, archivedList []policyDTO
	decode(t, owner.get("/api/v1/insurance-policies/mine"), &activeList)
	if len(activeList) != 0 {
		t.Fatalf("active list must hide soft-deleted policy, got %+v", activeList)
	}
	decode(t, owner.get("/api/v1/insurance-policies/mine?archived=true"), &archivedList)
	if len(archivedList) != 1 || archivedList[0].ID != pol.ID || archivedList[0].RemovedAt == nil {
		t.Fatalf("archived list mismatch: got %+v", archivedList)
	}

	// Cross-user isolation: another user cannot list, update, delete, or restore owner's policy.
	var otherArchived []policyDTO
	decode(t, other.get("/api/v1/insurance-policies/mine?archived=true"), &otherArchived)
	if len(otherArchived) != 0 {
		t.Fatalf("other user must see no archived policies, got %+v", otherArchived)
	}
	if r := other.post("/api/v1/insurance-policies/"+pol.ID+"/restore", nil); r.StatusCode != 403 {
		t.Fatalf("other restore: want 403, got %d", r.StatusCode)
	}
	if r := putJSON(other, "/api/v1/insurance-policies/"+pol.ID, obj("insuredName", "Hijacked")); r.StatusCode != 403 {
		t.Fatalf("other update: want 403, got %d", r.StatusCode)
	}
	if r := deleteReq(other, "/api/v1/insurance-policies/"+pol.ID); r.StatusCode != 403 {
		t.Fatalf("other delete: want 403, got %d", r.StatusCode)
	}

	// Unauthenticated requests → 401.
	if r := anon.get("/api/v1/insurance-policies/mine?archived=true"); r.StatusCode != 401 {
		t.Fatalf("anon archived list: want 401, got %d", r.StatusCode)
	}
	anon.ensureCSRF()
	if r := anon.post("/api/v1/insurance-policies/"+pol.ID+"/restore", nil); r.StatusCode != 401 {
		t.Fatalf("anon restore: want 401, got %d", r.StatusCode)
	}

	// Owner cannot update or re-delete an archived policy, nor restore an unknown UUID.
	if r := putJSON(owner, "/api/v1/insurance-policies/"+pol.ID, obj("insuredName", "Mutated")); r.StatusCode != 404 {
		t.Fatalf("update archived policy: want 404, got %d", r.StatusCode)
	}
	if r := deleteReq(owner, "/api/v1/insurance-policies/"+pol.ID); r.StatusCode != 404 {
		t.Fatalf("delete archived policy again: want 404, got %d", r.StatusCode)
	}
	if r := owner.post("/api/v1/insurance-policies/"+uuid.NewString()+"/restore", nil); r.StatusCode != 404 {
		t.Fatalf("restore unknown policy: want 404, got %d", r.StatusCode)
	}

	// Owner cannot link an archived policy when creating or updating a vessel.
	if r := owner.post("/api/v1/vessels", obj(
		"vesselTypeId", powerboatID, "name", "Blocked Boat", "lengthFt", 24, "commercial", true,
		"insurancePolicyId", pol.ID,
		"fieldValues", obj("registration_number", "MA575", "commercial_use", "charter"),
	)); r.StatusCode != 400 {
		t.Fatalf("create vessel with archived policy: want 400, got %d", r.StatusCode)
	}
	if r := putJSON(owner, "/api/v1/vessels/"+boat.ID, obj(
		"vesselTypeId", kayakID, "name", "Pequod", "lengthFt", 14, "commercial", false, "insurancePolicyId", pol.ID,
	)); r.StatusCode != 400 {
		t.Fatalf("update vessel with archived policy: want 400, got %d", r.StatusCode)
	}

	// Historical reads still resolve the linked policy while soft-deleted.
	var adminVessel struct {
		ID        string     `json:"id"`
		Insurance *policyDTO `json:"insurance"`
	}
	decode(t, admin.get("/api/v1/admin/vessels/"+boat.ID), &adminVessel)
	if adminVessel.Insurance == nil || adminVessel.Insurance.ID != pol.ID || adminVessel.Insurance.InsuredName != "Captain Starbuck" {
		t.Fatalf("admin vessel historical insurance read failed: %+v", adminVessel.Insurance)
	}
	var adminUserPolicies []policyDTO
	decode(t, admin.get("/api/v1/admin/users/"+ownerMemberID+"/insurance"), &adminUserPolicies)
	if len(adminUserPolicies) != 1 || adminUserPolicies[0].ID != pol.ID {
		t.Fatalf("admin user historical insurance read failed: %+v", adminUserPolicies)
	}
	var appDetail struct {
		Vessel *struct {
			Insurance *struct {
				ID          string `json:"id"`
				InsuredName string `json:"insuredName"`
			} `json:"insurance"`
		} `json:"vessel"`
	}
	decode(t, admin.get("/api/v1/admin/applications/"+appID), &appDetail)
	if appDetail.Vessel == nil || appDetail.Vessel.Insurance == nil || appDetail.Vessel.Insurance.ID != pol.ID {
		t.Fatalf("admin application historical insurance read failed: %+v", appDetail.Vessel)
	}
	var permitView struct {
		Insurance *struct {
			InsuredName string `json:"insuredName"`
		} `json:"insurance"`
	}
	decode(t, owner.get("/api/v1/permits/view/"+appID), &permitView)
	if permitView.Insurance == nil || permitView.Insurance.InsuredName != "Captain Starbuck" {
		t.Fatalf("permit view historical insurance read failed: %+v", permitView.Insurance)
	}

	// Owner restores the policy.
	var restored policyDTO
	decodeStatus(t, owner.post("/api/v1/insurance-policies/"+pol.ID+"/restore", nil), 200, &restored)
	if restored.ID != pol.ID || restored.RemovedAt != nil {
		t.Fatalf("restored policy mismatch: %+v", restored)
	}
	decode(t, owner.get("/api/v1/insurance-policies/mine"), &activeList)
	if len(activeList) != 1 || activeList[0].ID != pol.ID {
		t.Fatalf("active list after restore: %+v", activeList)
	}
	decode(t, owner.get("/api/v1/insurance-policies/mine?archived=true"), &archivedList)
	if len(archivedList) != 0 {
		t.Fatalf("archived list after restore must be empty, got %+v", archivedList)
	}
	if r := owner.post("/api/v1/insurance-policies/"+pol.ID+"/restore", nil); r.StatusCode != 404 {
		t.Fatalf("restore active policy: want 404, got %d", r.StatusCode)
	}

	// Owner can link the restored policy to a vessel again.
	if r := putJSON(owner, "/api/v1/vessels/"+boat.ID, obj(
		"vesselTypeId", kayakID, "name", "Pequod", "lengthFt", 14, "commercial", false, "insurancePolicyId", pol.ID,
	)); r.StatusCode != 200 {
		t.Fatalf("update vessel with restored policy: want 200, got %d", r.StatusCode)
	}

	// Logbook contains both insurance.removed and insurance.restored entries.
	var feedResp struct {
		Items []struct {
			Kind    string `json:"kind"`
			Summary string `json:"summary"`
		} `json:"items"`
	}
	decode(t, admin.get("/api/v1/admin/activity?limit=200"), &feedResp)
	var sawRemoved, sawRestored bool
	for _, it := range feedResp.Items {
		if it.Kind == "insurance.removed" && strings.Contains(it.Summary, "removed an insurance policy") {
			sawRemoved = true
		}
		if it.Kind == "insurance.restored" && strings.Contains(it.Summary, "restored the insurance policy for Captain Starbuck") {
			sawRestored = true
		}
	}
	if !sawRemoved || !sawRestored {
		t.Fatalf("missing Logbook entries: removed=%v restored=%v", sawRemoved, sawRestored)
	}
}
