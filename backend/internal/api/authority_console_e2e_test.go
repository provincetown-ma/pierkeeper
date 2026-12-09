package api_test

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

func TestAuthorityConsoleResearchReviewE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()

	hash, err := auth.Hash("superadminpw12")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `
		INSERT INTO identities (email, password_hash, email_verified_at, is_platform_admin, status)
		VALUES ('ops@harbor.app', $1, now(), true, 'active')`, hash); err != nil {
		t.Fatal(err)
	}

	const poly = `ST_Multi(ST_GeomFromText('POLYGON((-70.1 41.9,-70.0 41.9,-70.0 42.0,-70.1 42.0,-70.1 41.9))', 4326))`
	if _, err := e.superPool.Exec(ctx, `
		INSERT INTO towns (geoid, name, state, census_kind, suggested_slug, coastal, hidden, website, geom, display_geom) VALUES
		('2500174385', 'Wellfleet', 'MA', 'town', 'wellfleet-ma', true, false, 'https://www.wellfleet-ma.gov', `+poly+`, `+poly+`),
		('2500155500', 'Provincetown', 'MA', 'town', 'provincetown-ma', true, false, 'https://www.provincetown-ma.gov', `+poly+`, `+poly+`),
		('2502782000', 'Worcester', 'MA', 'city', 'worcester-ma', false, false, NULL, `+poly+`, `+poly+`)
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE tenants SET town_geoid = '2500155500' WHERE id = $1`, e.tenantID); err != nil {
		t.Fatal(err)
	}

	ops := e.anon(t, "")
	if r := ops.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("ops login: %d", r.StatusCode)
	}

	// Create research-scoped API key for submissions.
	var researchKey struct {
		Token string
	}
	decodeStatus(t, ops.post("/api/v1/admin/tracker/api-keys", obj("name", "Research bot", "scope", "research")), 201, &researchKey)
	agent := e.client(t, "")
	agent.header("Authorization", "Bearer "+researchKey.Token)

	// 1. Auth guards: anon -> 401, town admin -> 403, unknown slug -> 404.
	anon := e.anon(t, "")
	if r := anon.get("/api/v1/admin/authorities/wellfleet-ma/research"); r.StatusCode != 401 {
		t.Fatalf("anon research workspace: %d, want 401", r.StatusCode)
	}
	if r := anon.get("/api/v1/admin/research/settings"); r.StatusCode != 401 {
		t.Fatalf("anon settings: %d, want 401", r.StatusCode)
	}
	townAdmin := e.anon(t, "ptown")
	if r := townAdmin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("townAdmin login: %d", r.StatusCode)
	}
	if r := townAdmin.get("/api/v1/admin/authorities/wellfleet-ma/research"); r.StatusCode != 403 {
		t.Fatalf("townAdmin research workspace: %d, want 403", r.StatusCode)
	}
	if r := townAdmin.put("/api/v1/admin/research/settings", obj("autoApproveEnabled", true, "autoApproveThreshold", 0.9)); r.StatusCode != 403 {
		t.Fatalf("townAdmin settings: %d, want 403", r.StatusCode)
	}
	if r := ops.get("/api/v1/admin/authorities/no-such-slug/research"); r.StatusCode != 404 {
		t.Fatalf("unknown slug workspace: %d, want 404", r.StatusCode)
	}

	// 2. Research submission creates pending facts + a proposed field on Wellfleet.
	decodeStatus(t, agent.post("/api/v1/research/authorities/wellfleet-ma/submissions", obj(
		"proposedFields", []any{
			obj("key", "moorings.dinghy_permit", "label", "Dinghy permit", "groupKey", "moorings", "valueType", "boolean", "isPublic", true),
		},
		"proposedFacts", []any{
			obj("fieldKey", "office.phone", "value", "(508) 349-0320", "sourceUrl", "https://www.wellfleet-ma.gov/harbor", "confidence", 0.95),
			obj("fieldKey", "office.hours", "value", "8am-4pm", "sourceUrl", "https://www.wellfleet-ma.gov/harbor", "confidence", 0.92),
			obj("fieldKey", "moorings.dinghy_permit", "value", true, "sourceUrl", "https://www.wellfleet-ma.gov/harbor", "confidence", 0.96),
			obj("fieldKey", "transient.booking_link", "value", "https://dockwa.com/wellfleet", "sourceUrl", "https://dockwa.com/wellfleet", "linkedFromUrl", "https://www.wellfleet-ma.gov/harbor", "confidence", 0.99),
		},
	)), 201, &struct{}{})

	// Queue Worcester via research-again so we can test researchStatus priority on GET /admin/authorities.
	decodeStatus(t, ops.post("/api/v1/admin/authorities/worcester-ma/research-again", nil), 200, &struct{}{})

	// 3. GET /admin/authorities includes researchStatus + needsReviewCount and supports ?researchStatus= filter.
	var list []struct {
		Geoid            string `json:"geoid"`
		SuggestedSlug    string `json:"suggestedSlug"`
		Coastal          bool   `json:"coastal"`
		ResearchStatus   string `json:"researchStatus"`
		NeedsReviewCount int32  `json:"needsReviewCount"`
	}
	decodeStatus(t, ops.get("/api/v1/admin/authorities"), 200, &list)
	bySlug := map[string]struct {
		status string
		count  int32
	}{}
	for _, it := range list {
		bySlug[it.SuggestedSlug] = struct {
			status string
			count  int32
		}{it.ResearchStatus, it.NeedsReviewCount}
	}
	if bySlug["wellfleet-ma"].status != "needs_review" || bySlug["wellfleet-ma"].count != 5 {
		t.Fatalf("wellfleet status = %+v, want needs_review/5 (4 facts + 1 proposed field)", bySlug["wellfleet-ma"])
	}
	if bySlug["worcester-ma"].status != "queued" {
		t.Fatalf("worcester status = %+v, want queued", bySlug["worcester-ma"])
	}
	if bySlug["provincetown-ma"].status != "not_researched" {
		t.Fatalf("ptown status = %+v, want not_researched", bySlug["provincetown-ma"])
	}

	var filteredList []map[string]any
	decodeStatus(t, ops.get("/api/v1/admin/authorities?researchStatus=needs_review"), 200, &filteredList)
	if len(filteredList) != 1 || filteredList[0]["suggestedSlug"] != "wellfleet-ma" {
		t.Fatalf("filtered needs_review = %+v", filteredList)
	}
	var badRefusal refusalBody
	decodeStatus(t, ops.get("/api/v1/admin/authorities?researchStatus=bogus"), 400, &badRefusal)
	if badRefusal.Field != "researchStatus" {
		t.Fatalf("bad researchStatus field = %q", badRefusal.Field)
	}

	// 4. GET /admin/authorities/wellfleet-ma/research workspace.
	var ws struct {
		Authority struct {
			Slug             string `json:"slug"`
			Active           bool   `json:"active"`
			Coastal          bool   `json:"coastal"`
			ResearchStatus   string `json:"researchStatus"`
			NeedsReviewCount int32  `json:"needsReviewCount"`
		} `json:"authority"`
		ApprovedFacts []struct {
			ID       string `json:"id"`
			FieldKey string `json:"fieldKey"`
			GroupKey string `json:"groupKey"`
		} `json:"approvedFacts"`
		ProposedFacts []struct {
			ID         string `json:"id"`
			FieldKey   string `json:"fieldKey"`
			FieldState string `json:"fieldState"`
			SourceKind string `json:"sourceKind"`
		} `json:"proposedFacts"`
		ProposedFields []struct {
			Key   string `json:"key"`
			State string `json:"state"`
		} `json:"proposedFields"`
	}
	decodeStatus(t, ops.get("/api/v1/admin/authorities/wellfleet-ma/research"), 200, &ws)
	if ws.Authority.Slug != "wellfleet-ma" || ws.Authority.Active || !ws.Authority.Coastal || len(ws.ProposedFacts) != 4 || len(ws.ProposedFields) != 1 {
		t.Fatalf("wellfleet workspace = %+v", ws)
	}

	// Find proposed fact IDs by fieldKey.
	factIDByKey := map[string]string{}
	for _, f := range ws.ProposedFacts {
		factIDByKey[f.FieldKey] = f.ID
	}

	// 5. Approving fact on unapproved field returns 400 ErrorResponse { field: "fieldKey" }.
	decodeStatus(t, ops.post("/api/v1/admin/authorities/wellfleet-ma/research/facts/"+factIDByKey["moorings.dinghy_permit"]+"/decision", obj("decision", "approve")), 400, &badRefusal)
	if badRefusal.Field != "fieldKey" {
		t.Fatalf("unapproved field refusal = %+v", badRefusal)
	}

	// Approve proposed field, then edit_and_approve the fact.
	decodeStatus(t, ops.post("/api/v1/admin/authorities/wellfleet-ma/research/fields/moorings.dinghy_permit/decision", obj("decision", "approve")), 200, &struct{}{})
	var approvedDinghy struct {
		ID               string `json:"id"`
		EditedByReviewer bool   `json:"editedByReviewer"`
		State            string `json:"state"`
	}
	decodeStatus(t, ops.post("/api/v1/admin/authorities/wellfleet-ma/research/facts/"+factIDByKey["moorings.dinghy_permit"]+"/decision", obj(
		"decision", "edit_and_approve",
		"value", false,
	)), 200, &approvedDinghy)
	if approvedDinghy.State != "approved" || !approvedDinghy.EditedByReviewer {
		t.Fatalf("edit_and_approve result = %+v", approvedDinghy)
	}

	// 6. Bulk approve approves eligible official facts (office.phone, office.hours) and leaves vendor_portal (transient.booking_link).
	var bulkRes struct {
		ApprovedCount int32 `json:"approvedCount"`
	}
	decodeStatus(t, ops.post("/api/v1/admin/authorities/wellfleet-ma/research/facts/bulk-approve", obj("minConfidence", 0.9)), 200, &bulkRes)
	if bulkRes.ApprovedCount != 2 {
		t.Fatalf("bulkRes.ApprovedCount = %d, want 2", bulkRes.ApprovedCount)
	}

	// 7. Manual add + personal-data refusal + edit approved in place + reorder + unpublish.
	decodeStatus(t, ops.post("/api/v1/admin/authorities/wellfleet-ma/research/facts", obj(
		"fieldKey", "office.email",
		"value", "bob@gmail.com",
		"sourceUrl", "https://www.wellfleet-ma.gov/harbor",
	)), 400, &badRefusal)
	if badRefusal.Field != "value" {
		t.Fatalf("personal email refusal = %+v", badRefusal)
	}
	decodeStatus(t, ops.post("/api/v1/admin/authorities/wellfleet-ma/research/facts", obj(
		"fieldKey", "office.hours",
		"value", "9am-5pm",
		"sourceUrl", "ftp://wellfleet-ma.gov/harbor",
	)), 400, &badRefusal)
	if badRefusal.Field != "sourceUrl" {
		t.Fatalf("bad sourceUrl refusal = %+v", badRefusal)
	}

	var addedMooring struct {
		ID    string          `json:"id"`
		Value json.RawMessage `json:"value"`
	}
	decodeStatus(t, ops.post("/api/v1/admin/authorities/wellfleet-ma/research/facts", obj(
		"fieldKey", "moorings.how_to_get",
		"value", "Submit application to harbormaster@wellfleet-ma.gov",
		"sourceUrl", "https://www.wellfleet-ma.gov/harbor",
	)), 201, &addedMooring)

	// Edit approved fact in place (and check personal-data refusal on edit).
	decodeStatus(t, ops.patch("/api/v1/admin/authorities/wellfleet-ma/research/facts/"+addedMooring.ID, obj(
		"value", "Call Capt. Bob",
	)), 400, &badRefusal)
	if badRefusal.Field != "value" {
		t.Fatalf("edit personal data refusal = %+v", badRefusal)
	}
	var editedMooring struct {
		ID               string          `json:"id"`
		Value            json.RawMessage `json:"value"`
		EditedByReviewer bool            `json:"editedByReviewer"`
	}
	decodeStatus(t, ops.patch("/api/v1/admin/authorities/wellfleet-ma/research/facts/"+addedMooring.ID, obj(
		"value", "Apply at Town Hall",
	)), 200, &editedMooring)
	if string(editedMooring.Value) != `"Apply at Town Hall"` || !editedMooring.EditedByReviewer {
		t.Fatalf("editedMooring = %+v", editedMooring)
	}

	// Reorder moorings facts.
	var reordered []struct {
		ID           string `json:"id"`
		DisplayOrder int32  `json:"displayOrder"`
	}
	decodeStatus(t, ops.put("/api/v1/admin/authorities/wellfleet-ma/research/facts/order", obj(
		"groupKey", "moorings",
		"factIds", []string{addedMooring.ID, approvedDinghy.ID},
	)), 200, &reordered)
	if len(reordered) != 2 || reordered[0].ID != addedMooring.ID || reordered[1].ID != approvedDinghy.ID {
		t.Fatalf("reordered = %+v", reordered)
	}

	// Unpublish approved fact (office.hours) without republishing older superseded fact.
	decodeStatus(t, ops.post("/api/v1/admin/authorities/wellfleet-ma/research/facts/"+factIDByKey["office.hours"]+"/decision", obj(
		"decision", "reject",
	)), 200, &struct{}{})

	// Non-customer actions must NOT write authority.* activity_feed rows.
	var feedCount int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE tenant_id = $1 AND kind LIKE 'authority.%'`, e.tenantID).Scan(&feedCount); err != nil || feedCount != 0 {
		t.Fatalf("non-customer mutations unexpectedly wrote activity_feed: %d (%v)", feedCount, err)
	}

	// 8. Settings GET/PUT + auto-approve on new submission.
	decodeStatus(t, ops.put("/api/v1/admin/research/settings", obj("autoApproveEnabled", true, "autoApproveThreshold", 0.85)), 200, &struct{}{})
	var subResp researchSubmissionResp
	decodeStatus(t, agent.post("/api/v1/research/authorities/wellfleet-ma/submissions", obj(
		"proposedFacts", []any{
			obj("fieldKey", "office.vhf_channels", "value", "Ch 9, 16", "sourceUrl", "https://www.wellfleet-ma.gov/harbor", "confidence", 0.90),
			obj("fieldKey", "office.address", "value", "255 Commercial St", "sourceUrl", "https://www.wellfleet-ma.gov/harbor", "confidence", 0.60),
		},
	)), 201, &subResp)
	if subResp.ProposedFacts[0].State != "approved" || subResp.ProposedFacts[1].State != "proposed" {
		t.Fatalf("auto-approve submission states = %+v", subResp.ProposedFacts)
	}

	// 9. Active customer Authority mutations write BOTH platform_audit_log AND activity_feed.
	var ptownFact struct {
		ID string `json:"id"`
	}
	decodeStatus(t, ops.post("/api/v1/admin/authorities/ptown/research/facts", obj(
		"fieldKey", "office.vhf_channels",
		"value", "Ch 12, 16",
		"sourceUrl", "https://www.provincetown-ma.gov/harbor",
	)), 201, &ptownFact)

	var ptownFeedCount, ptownAuditCount int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE tenant_id = $1 AND kind = 'authority.fact_approved'`, e.tenantID).Scan(&ptownFeedCount); err != nil || ptownFeedCount != 1 {
		t.Fatalf("ptownFeedCount = %d (%v), want 1", ptownFeedCount, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log WHERE tenant_id = $1 AND action = 'authority_fact.add'`, e.tenantID).Scan(&ptownAuditCount); err != nil || ptownAuditCount != 1 {
		t.Fatalf("ptownAuditCount = %d (%v), want 1", ptownAuditCount, err)
	}
}
