package api_test

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

func TestMooringInspectionsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	anon := e.anon(t, ptown)
	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// Lookup Boss Admin's identity_id for document ownership & attribution assertions.
	var bossIdentID uuid.UUID
	if err := e.superPool.QueryRow(ctx, `SELECT identity_id FROM users WHERE id = $1`, e.ownerID).Scan(&bossIdentID); err != nil {
		t.Fatalf("boss identity_id: %v", err)
	}

	// Create a second town (glou), a resident holder, a stranger resident, and a Superuser.
	hash, err := auth.Hash("testpassword12")
	if err != nil {
		t.Fatal(err)
	}
	var tidB uuid.UUID
	if err := e.superPool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('glou', 'Gloucester') RETURNING id`).Scan(&tidB); err != nil {
		t.Fatalf("insert glou: %v", err)
	}
	var adminBIdentID, adminBUserID uuid.UUID
	if err := e.superPool.QueryRow(ctx, `
		INSERT INTO identities (email, password_hash, email_verified_at, display_name, is_platform_admin, status)
		VALUES ('boss@glou.test', $1, now(), 'Glou Admin', false, 'active') RETURNING id`, hash).Scan(&adminBIdentID); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `
		INSERT INTO users (tenant_id, identity_id, email, role, status)
		VALUES ($1, $2, 'boss@glou.test', 'admin', 'active') RETURNING id`, tidB, adminBIdentID).Scan(&adminBUserID); err != nil {
		t.Fatal(err)
	}

	var holderIdentID, holderUserID, strangerIdentID uuid.UUID
	if err := e.superPool.QueryRow(ctx, `
		INSERT INTO identities (email, password_hash, email_verified_at, display_name, is_platform_admin, status)
		VALUES ('holder@ptown.test', $1, now(), 'Holder Harry', false, 'active') RETURNING id`, hash).Scan(&holderIdentID); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `
		INSERT INTO users (tenant_id, identity_id, email, role, status)
		VALUES ($1, $2, 'holder@ptown.test', 'user', 'active') RETURNING id`, e.tenantID, holderIdentID).Scan(&holderUserID); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `
		INSERT INTO identities (email, password_hash, email_verified_at, display_name, is_platform_admin, status)
		VALUES ('stranger@ptown.test', $1, now(), 'Stranger Sam', false, 'active') RETURNING id`, hash).Scan(&strangerIdentID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `
		INSERT INTO users (tenant_id, identity_id, email, role, status)
		VALUES ($1, $2, 'stranger@ptown.test', 'user', 'active')`, e.tenantID, strangerIdentID); err != nil {
		t.Fatal(err)
	}

	var superIdentID uuid.UUID
	if err := e.superPool.QueryRow(ctx, `
		INSERT INTO identities (email, password_hash, email_verified_at, display_name, is_platform_admin, status)
		VALUES ('ops@harbor.app', $1, now(), 'Olive Ops', true, 'active') RETURNING id`, hash).Scan(&superIdentID); err != nil {
		t.Fatal(err)
	}

	resident := e.client(t, ptown)
	resident.ensureCSRF()
	if r := resident.post("/api/v1/auth/login", obj("email", "holder@ptown.test", "password", "testpassword12")); r.StatusCode != 200 {
		t.Fatalf("resident login: %d", r.StatusCode)
	}
	adminB := e.client(t, "glou")
	adminB.ensureCSRF()
	if r := adminB.post("/api/v1/auth/login", obj("email", "boss@glou.test", "password", "testpassword12")); r.StatusCode != 200 {
		t.Fatalf("adminB login: %d", r.StatusCode)
	}

	// Seed moorings in ptown (M1 assigned to holder, M2 available) and glou (MB).
	var m1, m2 api.Mooring
	decodeStatus(t, admin.post("/api/v1/admin/moorings", obj(
		"geom", obj("type", "Point", "coordinates", []float64{-70.180, 42.050}),
		"status", "assigned",
		"ownerUserId", holderUserID.String(),
		"label", "M-1",
	)), 200, &m1)
	decodeStatus(t, admin.post("/api/v1/admin/moorings", obj(
		"geom", obj("type", "Point", "coordinates", []float64{-70.181, 42.051}),
		"status", "available",
		"label", "M-2",
	)), 200, &m2)
	var mB api.Mooring
	decodeStatus(t, adminB.post("/api/v1/admin/moorings", obj(
		"geom", obj("type", "Point", "coordinates", []float64{-70.660, 42.610}),
		"status", "available",
		"label", "G-1",
	)), 200, &mB)

	// Seed documents: admin-owned, holder-owned, stranger-owned, and Town B document.
	docAdmin, docHolder, docStranger, docTenantB := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	if _, err := e.superPool.Exec(ctx, `
		INSERT INTO documents (id, identity_id, tenant_id, storage_key, original_filename, content_type, size_bytes) VALUES
			($1, $5, $9,  'docs/admin.pdf', 'admin-report.pdf', 'application/pdf', 1024),
			($2, $6, $9,  'docs/holder.pdf', 'holder-report.pdf', 'application/pdf', 1024),
			($3, $7, $9,  'docs/stranger.pdf', 'stranger-report.pdf', 'application/pdf', 1024),
			($4, $8, $10, 'docs/glou.pdf', 'glou-report.pdf', 'application/pdf', 1024)`,
		docAdmin, docHolder, docStranger, docTenantB,
		bossIdentID, holderIdentID, strangerIdentID, adminBIdentID,
		e.tenantID, tidB,
	); err != nil {
		t.Fatalf("insert documents: %v", err)
	}

	m1Path := "/api/v1/admin/moorings/" + m1.Id.String() + "/inspections"

	// 1. Auth gates: unauthenticated (401), resident (403), cross-town admin (403).
	if r := anon.get(m1Path); r.StatusCode != 401 {
		t.Fatalf("anon GET inspections = %d, want 401", r.StatusCode)
	}
	if r := anon.post(m1Path, obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "pass")); r.StatusCode != 401 {
		t.Fatalf("anon POST inspection = %d, want 401", r.StatusCode)
	}
	if r := resident.get(m1Path); r.StatusCode != 403 {
		t.Fatalf("resident GET inspections = %d, want 403", r.StatusCode)
	}
	if r := resident.post(m1Path, obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "pass")); r.StatusCode != 403 {
		t.Fatalf("resident POST inspection = %d, want 403", r.StatusCode)
	}
	if r := resident.post(m1Path+"/"+uuid.NewString()+"/correct", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "pass")); r.StatusCode != 403 {
		t.Fatalf("resident POST correct = %d, want 403", r.StatusCode)
	}
	adminBAtPtown := *adminB
	adminBAtPtown.base = "http://harbor.app/ptown"
	if r := adminBAtPtown.get(m1Path); r.StatusCode != 403 {
		t.Fatalf("cross-town admin GET ptown inspections = %d, want 403", r.StatusCode)
	}

	// 2. Cross-tenant mooring IDs return 404 (never leaking existence), and invalid UUIDs return 400.
	mBPath := "/api/v1/admin/moorings/" + mB.Id.String() + "/inspections"
	if r := admin.get(mBPath); r.StatusCode != 404 {
		t.Fatalf("cross-tenant GET inspections = %d, want 404", r.StatusCode)
	}
	if r := admin.post(mBPath, obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "pass")); r.StatusCode != 404 {
		t.Fatalf("cross-tenant POST inspection = %d, want 404", r.StatusCode)
	}
	if r := admin.get("/api/v1/admin/moorings/not-a-uuid/inspections"); r.StatusCode != 400 {
		t.Fatalf("invalid mooring UUID GET = %d, want 400", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/moorings/"+m1.Id.String()+"/inspections/not-a-uuid/correct", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "pass")); r.StatusCode != 400 {
		t.Fatalf("invalid inspection UUID correct = %d, want 400", r.StatusCode)
	}

	// 3. Initial uninspected summary.
	var listRes api.MooringInspectionsResponse
	decodeStatus(t, admin.get(m1Path), 200, &listRes)
	if listRes.Summary.Status != api.MooringInspectionStatusUninspected ||
		listRes.Summary.Passed ||
		listRes.Summary.Compliant ||
		!listRes.Summary.Overdue ||
		listRes.Summary.IntervalMonths != 12 ||
		listRes.Summary.NextDueAt != nil ||
		listRes.Summary.Latest != nil ||
		len(listRes.Inspections) != 0 {
		t.Fatalf("unexpected initial summary: %+v", listRes)
	}

	// 4. Incomplete pass attempts, unknown/future dates, and missing/foreign reportDocumentId fail atomically with 400 ErrorResponse.
	futureTime := time.Now().UTC().Add(48 * time.Hour).Format(time.RFC3339)
	badPayloads := []struct {
		name  string
		body  map[string]any
		field string
	}{
		{"missing_date", obj("inspectorName", "Diver Pat", "result", "pass"), "inspectedAt"},
		{"blank_date", obj("inspectedAt", "  ", "inspectorName", "Diver Pat", "result", "pass"), "inspectedAt"},
		{"unknown_date", obj("inspectedAt", "unknown", "inspectorName", "Diver Pat", "result", "pass"), "inspectedAt"},
		{"zero_date", obj("inspectedAt", "0001-01-01T00:00:00Z", "inspectorName", "Diver Pat", "result", "pass"), "inspectedAt"},
		{"future_date", obj("inspectedAt", futureTime, "inspectorName", "Diver Pat", "result", "pass"), "inspectedAt"},
		{"blank_inspector", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "   ", "result", "pass"), "inspectorName"},
		{"nul_only_inspector", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "\x00", "result", "pass"), "inspectorName"},
		{"nul_in_inspector", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver\x00Pat", "result", "pass"), "inspectorName"},
		{"nul_in_notes", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "pass", "notes", "Chain\x00worn"), "notes"},
		{"invalid_result", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "draft"), "result"},
		{"missing_doc", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "pass", "reportDocumentId", uuid.NewString()), "reportDocumentId"},
		{"foreign_doc", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "pass", "reportDocumentId", docTenantB.String()), "reportDocumentId"},
		{"stranger_doc", obj("inspectedAt", "2026-12-01T12:00:00Z", "inspectorName", "Diver Pat", "result", "pass", "reportDocumentId", docStranger.String()), "reportDocumentId"},
	}
	var missingDocMsg, foreignDocMsg string
	for _, tc := range badPayloads {
		r := admin.post(m1Path, tc.body)
		if r.StatusCode != 400 {
			t.Fatalf("%s status = %d, want 400", tc.name, r.StatusCode)
		}
		var er api.ErrorResponse
		decode(t, r, &er)
		if er.Field == nil || *er.Field != tc.field {
			t.Fatalf("%s field = %v, want %q (msg=%q)", tc.name, er.Field, tc.field, er.Message)
		}
		if tc.name == "missing_doc" {
			missingDocMsg = er.Message
		}
		if tc.name == "foreign_doc" {
			foreignDocMsg = er.Message
		}
	}
	if missingDocMsg != foreignDocMsg {
		t.Fatalf("foreign document error leaked existence: missing=%q foreign=%q", missingDocMsg, foreignDocMsg)
	}

	// Ensure none of the failed attempts were persisted.
	decodeStatus(t, admin.get(m1Path), 200, &listRes)
	if len(listRes.Inspections) != 0 || listRes.Summary.Status != api.MooringInspectionStatusUninspected {
		t.Fatalf("failed validation polluted inspections: %+v", listRes)
	}

	// 5. Record needs_work inspection with admin's reportDocumentId (date-only YYYY-MM-DD format).
	var rec1 api.MooringInspectionRecordResponse
	decodeStatus(t, admin.post(m1Path, obj(
		"inspectedAt", "2026-11-01",
		"inspectorName", "Diver Pat",
		"result", "needs_work",
		"notes", "Top chain worn",
		"reportDocumentId", docAdmin.String(),
	)), 200, &rec1)
	if rec1.Inspection.Result != api.MooringInspectionResultNeedsWork ||
		rec1.Inspection.ReportDocumentId == nil ||
		*rec1.Inspection.ReportDocumentId != docAdmin ||
		rec1.Summary.Status != api.MooringInspectionStatusNeedsWork ||
		rec1.Summary.Passed ||
		rec1.Summary.Compliant ||
		rec1.Summary.Overdue {
		t.Fatalf("unexpected needs_work record/summary: %+v", rec1)
	}

	// 6. Record fail inspection on M2 and confirm fail summary.
	var recFail api.MooringInspectionRecordResponse
	decodeStatus(t, admin.post("/api/v1/admin/moorings/"+m2.Id.String()+"/inspections", obj(
		"inspectedAt", time.Now().UTC().Add(-2*time.Hour).Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "fail",
		"notes", "Missing swivel",
	)), 200, &recFail)
	if recFail.Summary.Status != api.MooringInspectionStatusFail || recFail.Summary.Passed || recFail.Summary.Compliant {
		t.Fatalf("unexpected fail summary: %+v", recFail.Summary)
	}

	// 7. Correct M1 inspection to pass using holder's reportDocumentId.
	// Cross-mooring correction and cross-tenant correction fail with 404.
	if r := admin.post("/api/v1/admin/moorings/"+m2.Id.String()+"/inspections/"+rec1.Inspection.Id.String()+"/correct", obj(
		"inspectedAt", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "pass",
	)); r.StatusCode != 404 {
		t.Fatalf("cross-mooring correct = %d, want 404", r.StatusCode)
	}

	// Seed an inspection in Town B and confirm Town A admin gets 404 trying to correct it.
	var recB api.MooringInspectionRecordResponse
	decodeStatus(t, adminB.post("/api/v1/admin/moorings/"+mB.Id.String()+"/inspections", obj(
		"inspectedAt", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339),
		"inspectorName", "Glou Diver",
		"result", "needs_work",
	)), 200, &recB)
	if r := admin.post(m1Path+"/"+recB.Inspection.Id.String()+"/correct", obj(
		"inspectedAt", time.Now().UTC().Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "pass",
	)); r.StatusCode != 404 {
		t.Fatalf("cross-tenant inspectionId correct = %d, want 404", r.StatusCode)
	}

	// Invalid correction body leaves prior inspection active (atomic rollback).
	if r := admin.post(m1Path+"/"+rec1.Inspection.Id.String()+"/correct", obj(
		"inspectedAt", "unknown",
		"inspectorName", "Diver Pat",
		"result", "pass",
	)); r.StatusCode != 400 {
		t.Fatalf("invalid correction date = %d, want 400", r.StatusCode)
	}

	passTime := time.Now().UTC().Add(-30 * time.Minute).Truncate(time.Second)
	var corr1 api.MooringInspectionRecordResponse
	decodeStatus(t, admin.post(m1Path+"/"+rec1.Inspection.Id.String()+"/correct", obj(
		"inspectedAt", passTime.Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "pass",
		"notes", "Chain replaced",
		"reportDocumentId", docHolder.String(),
	)), 200, &corr1)
	if corr1.Summary.Status != api.MooringInspectionStatusPass ||
		!corr1.Summary.Passed ||
		!corr1.Summary.Compliant ||
		corr1.Summary.Overdue ||
		corr1.Summary.NextDueAt == nil {
		t.Fatalf("unexpected compliant pass summary: %+v", corr1.Summary)
	}

	// Repeat correction on already-superseded inspection returns 409 Conflict.
	if r := admin.post(m1Path+"/"+rec1.Inspection.Id.String()+"/correct", obj(
		"inspectedAt", time.Now().UTC().Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "pass",
	)); r.StatusCode != 409 {
		t.Fatalf("repeat correction = %d, want 409", r.StatusCode)
	}

	// List active only vs includeSuperseded=true.
	decodeStatus(t, admin.get(m1Path), 200, &listRes)
	if len(listRes.Inspections) != 1 || listRes.Inspections[0].Id != corr1.Inspection.Id {
		t.Fatalf("expected 1 active inspection, got %+v", listRes.Inspections)
	}
	var fullRes api.MooringInspectionsResponse
	decodeStatus(t, admin.get(m1Path+"?includeSuperseded=true"), 200, &fullRes)
	if len(fullRes.Inspections) != 2 {
		t.Fatalf("expected 2 total inspections with includeSuperseded=true, got %d", len(fullRes.Inspections))
	}
	if fullRes.Inspections[1].SupersededAt == nil || fullRes.Inspections[1].SupersededById == nil || *fullRes.Inspections[1].SupersededById != corr1.Inspection.Id {
		t.Fatalf("expected prior inspection superseded by %s, got %+v", corr1.Inspection.Id, fullRes.Inspections[1])
	}

	// 8. Overdue pass state: record a pass inspection 14 months ago on M2 (superseding fail).
	oldPassTime := time.Now().UTC().AddDate(0, -14, 0).Truncate(time.Second)
	var overdueCorr api.MooringInspectionRecordResponse
	decodeStatus(t, admin.post("/api/v1/admin/moorings/"+m2.Id.String()+"/inspections/"+recFail.Inspection.Id.String()+"/correct", obj(
		"inspectedAt", oldPassTime.Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "pass",
	)), 200, &overdueCorr)
	if overdueCorr.Summary.Status != api.MooringInspectionStatusPass ||
		!overdueCorr.Summary.Passed ||
		!overdueCorr.Summary.Overdue ||
		overdueCorr.Summary.Compliant {
		t.Fatalf("expected passed=true overdue=true compliant=false, got %+v", overdueCorr.Summary)
	}

	// 9. Standing Superuser (no users row in ptown) + Superuser impersonation real-actor attribution!
	superTown := e.client(t, ptown)
	superTown.ensureCSRF()
	if r := superTown.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "testpassword12")); r.StatusCode != 200 {
		t.Fatalf("super login at town: %d", r.StatusCode)
	}
	var superRec api.MooringInspectionRecordResponse
	decodeStatus(t, superTown.post(m1Path, obj(
		"inspectedAt", time.Now().UTC().Add(-10*time.Minute).Format(time.RFC3339),
		"inspectorName", "Super Diver",
		"result", "pass",
	)), 200, &superRec)
	if superRec.Inspection.RecordedByUserId != nil ||
		superRec.Inspection.RecordedByIdentityId == nil ||
		*superRec.Inspection.RecordedByIdentityId != superIdentID {
		t.Fatalf("standing superuser attribution mismatch: %+v", superRec.Inspection)
	}

	// Superuser impersonating Boss Admin records an inspection on M2.
	superRoot := e.client(t, "")
	superRoot.ensureCSRF()
	if r := superRoot.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "testpassword12")); r.StatusCode != 200 {
		t.Fatalf("super login at root: %d", r.StatusCode)
	}
	if r := superRoot.post("/api/v1/admin/platform/people/"+bossIdentID.String()+"/impersonate", obj()); r.StatusCode != 200 {
		t.Fatalf("impersonate boss admin: %d", r.StatusCode)
	}
	impTown := *superRoot
	impTown.base = "http://harbor.app/ptown"
	var impRec api.MooringInspectionRecordResponse
	decodeStatus(t, impTown.post("/api/v1/admin/moorings/"+m2.Id.String()+"/inspections", obj(
		"inspectedAt", time.Now().UTC().Add(-5*time.Minute).Format(time.RFC3339),
		"inspectorName", "Impersonated Diver",
		"result", "pass",
	)), 200, &impRec)
	if impRec.Inspection.RecordedByUserId != nil ||
		impRec.Inspection.RecordedByIdentityId == nil ||
		*impRec.Inspection.RecordedByIdentityId != superIdentID {
		t.Fatalf("impersonated inspection must attribute real superuser identity and nil user_id, got %+v", impRec.Inspection)
	}

	// Verify admin_audit_log rows & impersonation email/identity attribution.
	var auditRecorded, auditCorrected, impAuditCount int
	if err := e.superPool.QueryRow(ctx, `
		SELECT count(*) FROM admin_audit_log WHERE tenant_id = $1 AND action = 'mooring.inspection.recorded'`,
		e.tenantID).Scan(&auditRecorded); err != nil || auditRecorded != 4 {
		t.Fatalf("expected 4 recorded audit rows, got %d (err=%v)", auditRecorded, err)
	}
	if err := e.superPool.QueryRow(ctx, `
		SELECT count(*) FROM admin_audit_log WHERE tenant_id = $1 AND action = 'mooring.inspection.corrected'`,
		e.tenantID).Scan(&auditCorrected); err != nil || auditCorrected != 2 {
		t.Fatalf("expected 2 corrected audit rows, got %d (err=%v)", auditCorrected, err)
	}
	if err := e.superPool.QueryRow(ctx, `
		SELECT count(*) FROM admin_audit_log
		WHERE tenant_id = $1 AND action = 'mooring.inspection.recorded'
		  AND actor_user_id IS NULL AND actor_identity_id = $2 AND actor_email = 'ops@harbor.app'
		  AND detail->>'inspectionId' = $3`,
		e.tenantID, superIdentID, impRec.Inspection.Id.String()).Scan(&impAuditCount); err != nil || impAuditCount != 1 {
		t.Fatalf("expected 1 impersonated audit row with real actor ops@harbor.app, got %d (err=%v)", impAuditCount, err)
	}

	// Verify Logbook (activity_feed) rows including impersonated "Olive Ops on behalf of Boss Admin".
	var feedPage struct {
		Items []api.ActivityItem `json:"items"`
	}
	decodeStatus(t, admin.get("/api/v1/admin/activity?limit=50"), 200, &feedPage)
	var foundRecorded, foundCorrected, foundImp bool
	for _, it := range feedPage.Items {
		if it.Kind == "mooring.inspection_recorded" {
			foundRecorded = true
			if it.Detail["inspection_id"] == impRec.Inspection.Id.String() {
				foundImp = true
				if it.ActorUserId != nil || it.ActorName != "Olive Ops" || !strings.Contains(it.Summary, "Olive Ops on behalf of Boss Admin") {
					t.Fatalf("impersonated Logbook entry mismatch: %+v", it)
				}
			}
		}
		if it.Kind == "mooring.inspection_corrected" {
			foundCorrected = true
		}
	}
	if !foundRecorded || !foundCorrected || !foundImp {
		t.Fatalf("missing Logbook rows: recorded=%v corrected=%v imp=%v", foundRecorded, foundCorrected, foundImp)
	}

	// Confirm stopping impersonation works cleanly (sanity check).
	if r := superRoot.post("/api/v1/auth/impersonation/stop", obj()); r.StatusCode != http.StatusOK {
		t.Fatalf("stop impersonation = %d, want 200", r.StatusCode)
	}
}

func TestMooringInspectionConcurrentCorrectE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"

	admin1 := e.client(t, ptown)
	admin1.ensureCSRF()
	if r := admin1.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin1 login: %d", r.StatusCode)
	}
	admin2 := e.client(t, ptown)
	admin2.ensureCSRF()
	if r := admin2.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin2 login: %d", r.StatusCode)
	}

	var m api.Mooring
	decodeStatus(t, admin1.post("/api/v1/admin/moorings", obj(
		"geom", obj("type", "Point", "coordinates", []float64{-70.180, 42.050}),
		"status", "available",
		"label", "RACE-1",
	)), 200, &m)

	var base api.MooringInspectionRecordResponse
	decodeStatus(t, admin1.post("/api/v1/admin/moorings/"+m.Id.String()+"/inspections", obj(
		"inspectedAt", time.Now().UTC().Add(-2*time.Hour).Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "needs_work",
	)), 200, &base)

	correctPath := "/api/v1/admin/moorings/" + m.Id.String() + "/inspections/" + base.Inspection.Id.String() + "/correct"
	payload := obj(
		"inspectedAt", time.Now().UTC().Add(-time.Minute).Format(time.RFC3339),
		"inspectorName", "Diver Pat",
		"result", "pass",
	)

	start := make(chan struct{})
	statuses := make(chan int, 2)
	run := func(c *client) {
		<-start
		r := c.post(correctPath, payload)
		_ = r.Body.Close()
		statuses <- r.StatusCode
	}
	go run(admin1)
	go run(admin2)
	close(start)

	s1, s2 := <-statuses, <-statuses
	if !((s1 == 200 && s2 == 409) || (s1 == 409 && s2 == 200)) {
		t.Fatalf("expected one 200 and one 409 on concurrent correction, got %d and %d", s1, s2)
	}

	var listRes api.MooringInspectionsResponse
	decodeStatus(t, admin1.get("/api/v1/admin/moorings/"+m.Id.String()+"/inspections?includeSuperseded=true"), 200, &listRes)
	if len(listRes.Inspections) != 2 {
		t.Fatalf("expected exactly 2 inspection rows (1 active + 1 superseded), got %d", len(listRes.Inspections))
	}
}
