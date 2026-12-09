package documents_test

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/config"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/documents"
	"github.com/arelenglish/harbor_master/backend/internal/storage"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

func TestCanVerifyEvidenceRoles(t *testing.T) {
	ctx := context.Background()
	tenantA := uuid.New()
	tenantB := uuid.New()
	assignedMooring := uuid.New()
	unassignedMooring := uuid.New()
	vesselID := uuid.New()

	admin := &auth.Identity{IdentityID: uuid.New(), TenantID: tenantA, Role: auth.RoleAdmin}
	wrongTenantAdmin := &auth.Identity{IdentityID: uuid.New(), TenantID: tenantB, Role: auth.RoleAdmin}
	superuser := &auth.Identity{IdentityID: uuid.New(), IsPlatformAdmin: true}
	customer := &auth.Identity{IdentityID: uuid.New(), TenantID: tenantA, Role: auth.RoleUser}
	servicer := &auth.Identity{IdentityID: uuid.New(), TenantID: tenantA, Role: documents.RoleServicer}

	checker := documents.ServicerAssignmentFunc(func(_ context.Context, tid uuid.UUID, actor *auth.Identity, mooringID uuid.UUID) (bool, error) {
		return tid == tenantA && actor.IdentityID == servicer.IdentityID && mooringID == assignedMooring, nil
	})

	allKinds := []documents.EvidenceKind{
		documents.EvidenceKindInsurance,
		documents.EvidenceKindRegistration,
		documents.EvidenceKindResidency,
		documents.EvidenceKindInspectionReport,
	}

	// Town Admin and Superuser can verify all 4 kinds.
	for _, kind := range allKinds {
		if ok, err := documents.CanVerifyEvidence(ctx, tenantA, admin, kind, documents.SubjectKindVessel, vesselID, checker); err != nil || !ok {
			t.Fatalf("admin should verify %s: ok=%v err=%v", kind, ok, err)
		}
		if ok, err := documents.CanVerifyEvidence(ctx, tenantA, superuser, kind, documents.SubjectKindMooring, unassignedMooring, checker); err != nil || !ok {
			t.Fatalf("superuser should verify %s: ok=%v err=%v", kind, ok, err)
		}
		if ok, err := documents.CanVerifyEvidence(ctx, tenantA, wrongTenantAdmin, kind, documents.SubjectKindVessel, vesselID, checker); err != nil || ok {
			t.Fatalf("wrong-tenant admin must not verify %s: ok=%v err=%v", kind, ok, err)
		}
		if ok, err := documents.CanVerifyEvidence(ctx, tenantA, customer, kind, documents.SubjectKindVessel, vesselID, checker); err != nil || ok {
			t.Fatalf("customer must not verify %s: ok=%v err=%v", kind, ok, err)
		}
		if ok, err := documents.CanVerifyEvidence(ctx, tenantA, nil, kind, documents.SubjectKindVessel, vesselID, checker); err != nil || ok {
			t.Fatalf("nil actor must not verify %s: ok=%v err=%v", kind, ok, err)
		}
	}

	// Servicer seam: allowed ONLY on inspection_report for assigned mooring with non-nil checker.
	if ok, err := documents.CanVerifyEvidence(ctx, tenantA, servicer, documents.EvidenceKindInspectionReport, documents.SubjectKindMooring, assignedMooring, checker); err != nil || !ok {
		t.Fatalf("assigned servicer should verify inspection_report on assigned mooring: ok=%v err=%v", ok, err)
	}
	if ok, err := documents.CanVerifyEvidence(ctx, tenantA, servicer, documents.EvidenceKindInspectionReport, documents.SubjectKindMooring, assignedMooring, nil); err != nil || ok {
		t.Fatalf("servicer with nil checker must fail closed: ok=%v err=%v", ok, err)
	}
	if ok, err := documents.CanVerifyEvidence(ctx, tenantA, servicer, documents.EvidenceKindInspectionReport, documents.SubjectKindMooring, unassignedMooring, checker); err != nil || ok {
		t.Fatalf("servicer must be refused on unassigned mooring: ok=%v err=%v", ok, err)
	}
	if ok, err := documents.CanVerifyEvidence(ctx, tenantA, servicer, documents.EvidenceKindInspectionReport, documents.SubjectKindVessel, vesselID, checker); err != nil || ok {
		t.Fatalf("servicer must be refused on non-mooring subject: ok=%v err=%v", ok, err)
	}
	for _, kind := range []documents.EvidenceKind{documents.EvidenceKindInsurance, documents.EvidenceKindRegistration, documents.EvidenceKindResidency} {
		if ok, err := documents.CanVerifyEvidence(ctx, tenantA, servicer, kind, documents.SubjectKindMooring, assignedMooring, checker); err != nil || ok {
			t.Fatalf("servicer must be refused on %s: ok=%v err=%v", kind, ok, err)
		}
	}
}

type evidenceFixture struct {
	ctx        context.Context
	superPool  *pgxpool.Pool
	appPool    *pgxpool.Pool
	store      *db.Store
	docSvc     *documents.Service
	evSvc      *documents.EvidenceService
	tenantA    uuid.UUID
	tenantB    uuid.UUID
	adminA     *auth.Identity
	adminB     *auth.Identity
	superuser  *auth.Identity
	customerA1 *auth.Identity
	customerA2 *auth.Identity
	servicerA  *auth.Identity
	vesselA1   uuid.UUID
	vesselB    uuid.UUID
	mooringA1  uuid.UUID
	mooringA2  uuid.UUID
	appA1      uuid.UUID
	permitA1   uuid.UUID
	docA1      uuid.UUID
	docA1TownB uuid.UUID
	docA2      uuid.UUID
	docServ    uuid.UUID
	policyA1   uuid.UUID
	policyDoc  uuid.UUID
}

func setupEvidenceFixture(t *testing.T) *evidenceFixture {
	t.Helper()
	ctx := context.Background()
	dsn := testutil.MigratedPostgis(t)
	superPool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	t.Cleanup(superPool.Close)

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, dsn))
	if err != nil {
		t.Fatalf("app pool: %v", err)
	}
	t.Cleanup(appPool.Close)

	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}

	var tA, tB uuid.UUID
	must(superPool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('eva', 'Town A') RETURNING id`).Scan(&tA))
	must(superPool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('evb', 'Town B') RETURNING id`).Scan(&tB))

	mkUser := func(tid uuid.UUID, email, role string) (uuid.UUID, uuid.UUID) {
		var identID, memberID uuid.UUID
		must(superPool.QueryRow(ctx, `INSERT INTO identities (email, status) VALUES ($1, 'active') RETURNING id`, email).Scan(&identID))
		must(superPool.QueryRow(ctx, `INSERT INTO users (tenant_id, identity_id, email, role) VALUES ($1, $2, $3, $4) RETURNING id`, tid, identID, email, role).Scan(&memberID))
		return identID, memberID
	}

	adminAIdent, adminAMember := mkUser(tA, "admin-a@x.test", "admin")
	adminBIdent, adminBMember := mkUser(tB, "admin-b@x.test", "admin")
	custA1Ident, custA1Member := mkUser(tA, "cust-a1@x.test", "user")
	custA2Ident, custA2Member := mkUser(tA, "cust-a2@x.test", "user")

	var superIdent, servIdent uuid.UUID
	must(superPool.QueryRow(ctx, `INSERT INTO identities (email, status, is_platform_admin) VALUES ('super@x.test', 'active', true) RETURNING id`).Scan(&superIdent))
	must(superPool.QueryRow(ctx, `INSERT INTO identities (email, status) VALUES ('servicer@x.test', 'active') RETURNING id`).Scan(&servIdent))

	// Vessel types + gl_code + permit_type in Town A and Town B.
	var vtA, vtB, glA, ptA uuid.UUID
	must(superPool.QueryRow(ctx, `INSERT INTO vessel_types (tenant_id, name, slug, position, built_in, active, insurance_show, insurance_required)
		VALUES ($1, 'Powerboat', 'powerboat', 0, true, true, 'always', 'optional') RETURNING id`, tA).Scan(&vtA))
	must(superPool.QueryRow(ctx, `INSERT INTO vessel_types (tenant_id, name, slug, position, built_in, active, insurance_show, insurance_required)
		VALUES ($1, 'Powerboat', 'powerboat', 0, true, true, 'always', 'optional') RETURNING id`, tB).Scan(&vtB))
	must(superPool.QueryRow(ctx, `INSERT INTO gl_codes (tenant_id, code) VALUES ($1, '4000-MOOR') RETURNING id`, tA).Scan(&glA))
	must(superPool.QueryRow(ctx, `INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code_id, active, billing_period, spatial_mode, requires_vessel)
		VALUES ($1, 'Mooring', 'mooring', '', 10000, $2, true, 'annual', 'mooring', true) RETURNING id`, tA, glA).Scan(&ptA))

	var vA1, vB uuid.UUID
	must(superPool.QueryRow(ctx, `INSERT INTO vessels (identity_id, origin_tenant_id, vessel_type_id, vessel_type_name, vessel_type_slug, name, length_ft)
		VALUES ($1, $2, $3, 'Powerboat', 'powerboat', 'Sea Fox', 22) RETURNING id`, custA1Ident, tA, vtA).Scan(&vA1))
	_, err = superPool.Exec(ctx, `INSERT INTO tenant_vessel_registrations (tenant_id, vessel_id) VALUES ($1, $2)`, tA, vA1)
	must(err)

	// vB belongs to custA1 too, but is registered ONLY in Town B.
	must(superPool.QueryRow(ctx, `INSERT INTO vessels (identity_id, origin_tenant_id, vessel_type_id, vessel_type_name, vessel_type_slug, name, length_ft)
		VALUES ($1, $2, $3, 'Powerboat', 'powerboat', 'Other Town Boat', 20) RETURNING id`, custA1Ident, tB, vtB).Scan(&vB))
	_, err = superPool.Exec(ctx, `INSERT INTO tenant_vessel_registrations (tenant_id, vessel_id) VALUES ($1, $2)`, tB, vB)
	must(err)

	var mA1, mA2 uuid.UUID
	must(superPool.QueryRow(ctx, `INSERT INTO moorings (tenant_id, geom, status, owner_user_id, label)
		VALUES ($1, ST_SetSRID(ST_MakePoint(-70.18, 42.05), 4326), 'assigned', $2, 'M-A1') RETURNING id`, tA, custA1Member).Scan(&mA1))
	must(superPool.QueryRow(ctx, `INSERT INTO moorings (tenant_id, geom, status, label)
		VALUES ($1, ST_SetSRID(ST_MakePoint(-70.19, 42.05), 4326), 'available', 'M-A2') RETURNING id`, tA).Scan(&mA2))

	var appA1, permitA1 uuid.UUID
	must(superPool.QueryRow(ctx, `INSERT INTO permit_applications (tenant_id, user_id, permit_type_id, application_number, status, vessel_id)
		VALUES ($1, $2, $3, 1, 'submitted', $4) RETURNING id`, tA, custA1Member, ptA, vA1).Scan(&appA1))
	must(superPool.QueryRow(ctx, `INSERT INTO permits (tenant_id, permit_type_id, application_id, holder_user_id, permit_number, status, mooring_id)
		VALUES ($1, $2, $3, $4, 'M-001', 'active', $5) RETURNING id`, tA, ptA, appA1, custA1Member, mA1).Scan(&permitA1))

	store := db.NewStore(appPool)
	blob, err := storage.New(config.Config{StagingDir: t.TempDir()})
	must(err)
	docSvc := documents.NewService(store, blob)

	upload := func(owner uuid.UUID, tid *uuid.UUID, name string) uuid.UUID {
		d, err := docSvc.Upload(ctx, owner, tid, name, "application/pdf", int64(len("%PDF-1.4 "+name)), "", bytes.NewReader([]byte("%PDF-1.4 "+name)))
		must(err)
		return d.ID
	}

	docA1 := upload(custA1Ident, nil, "cust-a1.pdf")
	docA1TownB := upload(custA1Ident, &tB, "town-b-only.pdf")
	docA2 := upload(custA2Ident, nil, "stranger-a2.pdf")
	docServ := upload(servIdent, nil, "servicer-report.pdf")
	policyDoc := upload(custA1Ident, nil, "coi.pdf")

	var polA1 uuid.UUID
	must(superPool.QueryRow(ctx, `INSERT INTO insurance_policies (identity_id, insured_name, provider, policy_number, document_id)
		VALUES ($1, 'Customer A1', 'Harbor Mutual', 'POL-1', $2) RETURNING id`, custA1Ident, policyDoc).Scan(&polA1))

	evSvc := documents.NewEvidenceService(store).SetServicerChecker(
		documents.ServicerAssignmentFunc(func(_ context.Context, tid uuid.UUID, actor *auth.Identity, mooringID uuid.UUID) (bool, error) {
			return tid == tA && actor.IdentityID == servIdent && mooringID == mA1, nil
		}),
	)

	return &evidenceFixture{
		ctx:        ctx,
		superPool:  superPool,
		appPool:    appPool,
		store:      store,
		docSvc:     docSvc,
		evSvc:      evSvc,
		tenantA:    tA,
		tenantB:    tB,
		adminA:     &auth.Identity{IdentityID: adminAIdent, TenantID: tA, MembershipID: adminAMember, Role: auth.RoleAdmin},
		adminB:     &auth.Identity{IdentityID: adminBIdent, TenantID: tB, MembershipID: adminBMember, Role: auth.RoleAdmin},
		superuser:  &auth.Identity{IdentityID: superIdent, IsPlatformAdmin: true},
		customerA1: &auth.Identity{IdentityID: custA1Ident, TenantID: tA, MembershipID: custA1Member, Role: auth.RoleUser},
		customerA2: &auth.Identity{IdentityID: custA2Ident, TenantID: tA, MembershipID: custA2Member, Role: auth.RoleUser},
		servicerA:  &auth.Identity{IdentityID: servIdent, TenantID: tA, Role: documents.RoleServicer},
		vesselA1:   vA1,
		vesselB:    vB,
		mooringA1:  mA1,
		mooringA2:  mA2,
		appA1:      appA1,
		permitA1:   permitA1,
		docA1:      docA1,
		docA1TownB: docA1TownB,
		docA2:      docA2,
		docServ:    docServ,
		policyA1:   polA1,
		policyDoc:  policyDoc,
	}
}

func TestEvidenceServiceAllKindsAndPermissions(t *testing.T) {
	t.Parallel()
	f := setupEvidenceFixture(t)

	// 1. Customer cannot mark checked on creation.
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.customerA1, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindResidency,
		SubjectKind:  documents.SubjectKindPerson,
		SubjectID:    f.customerA1.MembershipID,
		DocumentID:   &f.docA1,
		Issuer:       "Town Clerk",
		MarkChecked:  true,
	}); !errors.Is(err, documents.ErrEvidenceCheckForbidden) {
		t.Fatalf("customer MarkChecked create: want ErrEvidenceCheckForbidden, got %v", err)
	}

	// 2. Customer submissions across residency (person), registration (vessel), insurance (permit/application) default to unverified.
	resEv, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.customerA1, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindResidency,
		SubjectKind:  documents.SubjectKindPerson,
		SubjectID:    f.customerA1.MembershipID,
		DocumentID:   &f.docA1,
		Issuer:       "Town Clerk",
		EffectiveOn:  "2026-01-01",
		ExpiresOn:    "2026-12-31",
		Notes:        "Utility bill",
	})
	if err != nil {
		t.Fatalf("customer create residency: %v", err)
	}
	if resEv.VerificationState != documents.VerificationUnverified || resEv.CheckedAt != nil || resEv.CheckedByIdentityID != nil {
		t.Fatalf("expected unverified state, got %+v", resEv)
	}

	regEv, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.customerA1, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindRegistration,
		SubjectKind:  documents.SubjectKindVessel,
		SubjectID:    f.vesselA1,
		DocumentID:   &f.docA1,
		Issuer:       "USCG",
		ExpiresOn:    "2027-05-01",
	})
	if err != nil {
		t.Fatalf("customer create registration: %v", err)
	}

	insEv, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.customerA1, documents.CreateEvidenceInput{
		EvidenceKind:      documents.EvidenceKindInsurance,
		SubjectKind:       documents.SubjectKindPermit,
		SubjectID:         f.permitA1,
		InsurancePolicyID: &f.policyA1,
		Issuer:            "Harbor Mutual",
	})
	if err != nil {
		t.Fatalf("customer create insurance: %v", err)
	}

	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.customerA1, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindResidency,
		SubjectKind:  documents.SubjectKindApplication,
		SubjectID:    f.appA1,
		DocumentID:   &f.docA1,
		Issuer:       "RMV",
	}); err != nil {
		t.Fatalf("customer create application evidence: %v", err)
	}

	// Customer cannot verify any evidence row.
	if _, err := f.evSvc.MarkEvidenceChecked(f.ctx, f.tenantA, f.customerA1, resEv.ID); !errors.Is(err, documents.ErrEvidenceCheckForbidden) {
		t.Fatalf("customer MarkEvidenceChecked: want ErrEvidenceCheckForbidden, got %v", err)
	}

	// 3. Town Admin verifies residency, registration, and insurance; Superuser without users row verifies too.
	checkedRes, err := f.evSvc.MarkEvidenceChecked(f.ctx, f.tenantA, f.adminA, resEv.ID)
	if err != nil {
		t.Fatalf("admin mark residency checked: %v", err)
	}
	if checkedRes.VerificationState != documents.VerificationChecked || checkedRes.CheckedAt == nil ||
		checkedRes.CheckedByUserID == nil || *checkedRes.CheckedByUserID != f.adminA.MembershipID ||
		checkedRes.CheckedByIdentityID == nil || *checkedRes.CheckedByIdentityID != f.adminA.IdentityID {
		t.Fatalf("unexpected checked residency row: %+v", checkedRes)
	}

	checkedReg, err := f.evSvc.MarkEvidenceChecked(f.ctx, f.tenantA, f.superuser, regEv.ID)
	if err != nil {
		t.Fatalf("superuser mark registration checked: %v", err)
	}
	if checkedReg.VerificationState != documents.VerificationChecked || checkedReg.CheckedByUserID != nil ||
		checkedReg.CheckedByIdentityID == nil || *checkedReg.CheckedByIdentityID != f.superuser.IdentityID {
		t.Fatalf("unexpected superuser checked row: %+v", checkedReg)
	}

	if _, err := f.evSvc.MarkEvidenceChecked(f.ctx, f.tenantA, f.adminA, insEv.ID); err != nil {
		t.Fatalf("admin mark insurance checked: %v", err)
	}

	// 4. Mooring Servicer seam (#44): assigned mooring + inspection_report succeeds; unassigned or other kinds refused.
	inspEv, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.servicerA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindInspectionReport,
		SubjectKind:  documents.SubjectKindMooring,
		SubjectID:    f.mooringA1,
		DocumentID:   &f.docServ,
		Issuer:       "Cape Mooring Service",
		EffectiveOn:  "2026-06-01",
		ExpiresOn:    "2027-06-01",
		Notes:        "Chain and pennant inspected",
		MarkChecked:  true,
	})
	if err != nil {
		t.Fatalf("assigned servicer create checked inspection_report: %v", err)
	}
	if inspEv.VerificationState != documents.VerificationChecked || inspEv.CheckedByUserID != nil ||
		inspEv.CheckedByIdentityID == nil || *inspEv.CheckedByIdentityID != f.servicerA.IdentityID {
		t.Fatalf("unexpected servicer checked row: %+v", inspEv)
	}

	// Servicer on unassigned mooring -> forbidden.
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.servicerA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindInspectionReport,
		SubjectKind:  documents.SubjectKindMooring,
		SubjectID:    f.mooringA2,
		DocumentID:   &f.docServ,
		MarkChecked:  true,
	}); !errors.Is(err, documents.ErrEvidenceCheckForbidden) {
		t.Fatalf("unassigned servicer create: want ErrEvidenceCheckForbidden, got %v", err)
	}

	// Servicer on assigned mooring with non-inspection kind -> forbidden.
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.servicerA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindInsurance,
		SubjectKind:  documents.SubjectKindMooring,
		SubjectID:    f.mooringA1,
		DocumentID:   &f.docServ,
		MarkChecked:  true,
	}); !errors.Is(err, documents.ErrEvidenceCheckForbidden) {
		t.Fatalf("servicer insurance on assigned mooring: want ErrEvidenceCheckForbidden, got %v", err)
	}

	// Admin can create checked inspection_report on unassigned mooringA2.
	adminDoc := f.docServ
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.adminA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindInspectionReport,
		SubjectKind:  documents.SubjectKindMooring,
		SubjectID:    f.mooringA2,
		DocumentID:   &adminDoc,
		MarkChecked:  false,
	}); !errors.Is(err, documents.ErrNotOwner) {
		t.Fatalf("admin attaching servicer doc to unowned mooring must require staff/owner ownership, got %v", err)
	}

	// Admin creates doc owned by adminA and attaches checked inspection_report to mooringA2.
	adminUploaded, err := f.docSvc.Upload(f.ctx, f.adminA.IdentityID, &f.tenantA, "admin-insp.pdf", "application/pdf", 18, "", bytes.NewReader([]byte("%PDF-1.4 admininsp")))
	if err != nil {
		t.Fatalf("admin upload: %v", err)
	}
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.adminA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindInspectionReport,
		SubjectKind:  documents.SubjectKindMooring,
		SubjectID:    f.mooringA2,
		DocumentID:   &adminUploaded.ID,
		Issuer:       "Harbormaster",
		MarkChecked:  true,
	}); err != nil {
		t.Fatalf("admin create checked inspection_report on mooringA2: %v", err)
	}

	// Validation errors.
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.adminA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindResidency,
		SubjectKind:  documents.SubjectKindPerson,
		SubjectID:    f.customerA1.MembershipID,
	}); !errors.Is(err, documents.ErrInvalidEvidenceInput) {
		t.Fatalf("missing sources: want ErrInvalidEvidenceInput, got %v", err)
	}
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.customerA1, documents.CreateEvidenceInput{
		EvidenceKind:      documents.EvidenceKindRegistration,
		SubjectKind:       documents.SubjectKindVessel,
		SubjectID:         f.vesselA1,
		InsurancePolicyID: &f.policyA1,
	}); !errors.Is(err, documents.ErrInvalidEvidenceInput) {
		t.Fatalf("policy on registration: want ErrInvalidEvidenceInput, got %v", err)
	}
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.customerA1, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindRegistration,
		SubjectKind:  documents.SubjectKindVessel,
		SubjectID:    f.vesselA1,
		DocumentID:   &f.docA1,
		EffectiveOn:  "05/01/2026",
	}); !errors.Is(err, documents.ErrInvalidEvidenceInput) {
		t.Fatalf("invalid date format: want ErrInvalidEvidenceInput, got %v", err)
	}
}

func TestEvidenceSupersessionAndReadOnlyHistory(t *testing.T) {
	t.Parallel()
	f := setupEvidenceFixture(t)

	// Create checked registration row as Admin.
	first, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.adminA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindRegistration,
		SubjectKind:  documents.SubjectKindVessel,
		SubjectID:    f.vesselA1,
		DocumentID:   &f.docA1,
		Issuer:       "MA Env Police",
		EffectiveOn:  "2025-01-01",
		ExpiresOn:    "2026-01-01",
		Notes:        "2025 registration",
		MarkChecked:  true,
	})
	if err != nil {
		t.Fatalf("create first evidence: %v", err)
	}

	// Customer cannot mutate metadata on a checked row directly; must replace it.
	if _, err := f.evSvc.UpdateEvidenceMetadata(f.ctx, f.tenantA, f.customerA1, first.ID, documents.UpdateEvidenceMetadataInput{
		Issuer: "Tampered",
	}); !errors.Is(err, documents.ErrEvidenceCheckForbidden) {
		t.Fatalf("customer edit checked metadata: want ErrEvidenceCheckForbidden, got %v", err)
	}

	// Admin updates metadata on active row without altering the underlying document row.
	edited, err := f.evSvc.UpdateEvidenceMetadata(f.ctx, f.tenantA, f.adminA, first.ID, documents.UpdateEvidenceMetadataInput{
		Issuer:      "MA Environmental Police",
		EffectiveOn: "2025-01-02",
		ExpiresOn:   "2026-01-02",
		Notes:       "Corrected issuer spelling",
	})
	if err != nil {
		t.Fatalf("admin update metadata: %v", err)
	}
	if edited.Issuer != "MA Environmental Police" || edited.Notes != "Corrected issuer spelling" {
		t.Fatalf("metadata update did not persist: %+v", edited)
	}

	// Customer replaces the expired/checked registration with a new upload (stays unverified).
	newDoc, err := f.docSvc.Upload(f.ctx, f.customerA1.IdentityID, nil, "reg-2026.pdf", "application/pdf", 18, "", bytes.NewReader([]byte("%PDF-1.4 reg2026")))
	if err != nil {
		t.Fatalf("upload replacement doc: %v", err)
	}
	second, err := f.evSvc.ReplaceEvidence(f.ctx, f.tenantA, f.customerA1, first.ID, documents.ReplaceEvidenceInput{
		DocumentID:  &newDoc.ID,
		Issuer:      "MA Environmental Police",
		EffectiveOn: "2026-01-01",
		ExpiresOn:   "2027-01-01",
		Notes:       "2026 renewal",
		MarkChecked: false,
	})
	if err != nil {
		t.Fatalf("customer replace evidence: %v", err)
	}
	if second.VerificationState != documents.VerificationUnverified || second.DocumentID == nil || *second.DocumentID != newDoc.ID {
		t.Fatalf("unexpected replacement row: %+v", second)
	}

	// Active list shows only the new row; history list shows both with superseded link.
	active, err := f.evSvc.ListEvidence(f.ctx, f.tenantA, f.adminA, documents.SubjectKindVessel, f.vesselA1, nil, false)
	if err != nil {
		t.Fatalf("list active: %v", err)
	}
	if len(active) != 1 || active[0].ID != second.ID {
		t.Fatalf("expected only active replacement row, got %+v", active)
	}

	all, err := f.evSvc.ListEvidence(f.ctx, f.tenantA, f.adminA, documents.SubjectKindVessel, f.vesselA1, nil, true)
	if err != nil {
		t.Fatalf("list history: %v", err)
	}
	if len(all) != 2 {
		t.Fatalf("expected 2 rows in history, got %d", len(all))
	}
	priorRead, err := f.evSvc.GetEvidence(f.ctx, f.tenantA, f.adminA, first.ID)
	if err != nil {
		t.Fatalf("get superseded row: %v", err)
	}
	if priorRead.SupersededAt == nil || priorRead.SupersededByID == nil || *priorRead.SupersededByID != second.ID {
		t.Fatalf("prior row missing supersession pointers: %+v", priorRead)
	}

	// Superseded row is strictly read-only: refuse re-supersession, check, and metadata update.
	if _, err := f.evSvc.ReplaceEvidence(f.ctx, f.tenantA, f.adminA, first.ID, documents.ReplaceEvidenceInput{
		DocumentID:  &newDoc.ID,
		MarkChecked: true,
	}); !errors.Is(err, documents.ErrEvidenceSuperseded) {
		t.Fatalf("re-supersede: want ErrEvidenceSuperseded, got %v", err)
	}
	if _, err := f.evSvc.MarkEvidenceChecked(f.ctx, f.tenantA, f.adminA, first.ID); !errors.Is(err, documents.ErrEvidenceSuperseded) {
		t.Fatalf("check superseded: want ErrEvidenceSuperseded, got %v", err)
	}
	if _, err := f.evSvc.UpdateEvidenceMetadata(f.ctx, f.tenantA, f.adminA, first.ID, documents.UpdateEvidenceMetadataInput{
		Issuer: "Should Fail",
	}); !errors.Is(err, documents.ErrEvidenceSuperseded) {
		t.Fatalf("edit superseded: want ErrEvidenceSuperseded, got %v", err)
	}

	// Original documents row remains untouched.
	origMeta, err := f.docSvc.Meta(f.ctx, f.docA1)
	if err != nil || origMeta.OriginalFilename != "cust-a1.pdf" {
		t.Fatalf("original document mutated or missing: meta=%+v err=%v", origMeta, err)
	}
}

func TestEvidenceCrossTenantAndBinaryAuth(t *testing.T) {
	t.Parallel()
	f := setupEvidenceFixture(t)

	// 1. Customer cannot attach stranger's document or someone else's subject.
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.customerA1, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindResidency,
		SubjectKind:  documents.SubjectKindPerson,
		SubjectID:    f.customerA1.MembershipID,
		DocumentID:   &f.docA2,
	}); !errors.Is(err, documents.ErrNotOwner) {
		t.Fatalf("attach stranger doc: want ErrNotOwner, got %v", err)
	}
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.customerA2, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindRegistration,
		SubjectKind:  documents.SubjectKindVessel,
		SubjectID:    f.vesselA1,
		DocumentID:   &f.docA2,
	}); !errors.Is(err, documents.ErrNotOwner) {
		t.Fatalf("attach to stranger vessel: want ErrNotOwner, got %v", err)
	}

	// 2. Town A Admin cannot attach Town B-scoped document or Town B-only vessel.
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.adminA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindResidency,
		SubjectKind:  documents.SubjectKindPerson,
		SubjectID:    f.customerA1.MembershipID,
		DocumentID:   &f.docA1TownB,
	}); !errors.Is(err, documents.ErrNotOwner) {
		t.Fatalf("cross-town scoped document: want ErrNotOwner, got %v", err)
	}
	if _, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.adminA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindRegistration,
		SubjectKind:  documents.SubjectKindVessel,
		SubjectID:    f.vesselB,
		DocumentID:   &f.docA1,
	}); !errors.Is(err, documents.ErrSubjectNotFound) {
		t.Fatalf("unused cross-town vessel: want ErrSubjectNotFound, got %v", err)
	}

	// 3. Authorized evidence records make DocumentReferencedInTenant true ONLY in the owning tenant.
	servEv, err := f.evSvc.CreateEvidence(f.ctx, f.tenantA, f.servicerA, documents.CreateEvidenceInput{
		EvidenceKind: documents.EvidenceKindInspectionReport,
		SubjectKind:  documents.SubjectKindMooring,
		SubjectID:    f.mooringA1,
		DocumentID:   &f.docServ,
		MarkChecked:  true,
	})
	if err != nil {
		t.Fatalf("create servicer inspection: %v", err)
	}
	if ok, err := f.docSvc.ReferencedInTenant(f.ctx, f.tenantA, f.docServ); err != nil || !ok {
		t.Fatalf("expected docServ referenced in tenantA: ok=%v err=%v", ok, err)
	}
	if ok, err := f.docSvc.ReferencedInTenant(f.ctx, f.tenantB, f.docServ); err != nil || ok {
		t.Fatalf("cross-tenant leak in ReferencedInTenant(tenantB, docServ): ok=%v err=%v", ok, err)
	}

	// Cross-tenant admin cannot read or list tenantA's evidence record.
	if _, err := f.evSvc.GetEvidence(f.ctx, f.tenantB, f.adminB, servEv.ID); !errors.Is(err, documents.ErrEvidenceNotFound) {
		t.Fatalf("cross-tenant GetEvidence: want ErrEvidenceNotFound, got %v", err)
	}
	if _, err := f.evSvc.ListEvidence(f.ctx, f.tenantB, f.adminB, documents.SubjectKindMooring, f.mooringA1, nil, true); !errors.Is(err, documents.ErrSubjectNotFound) {
		t.Fatalf("cross-tenant ListEvidence: want ErrSubjectNotFound, got %v", err)
	}

	// 4. Even if a raw SQL insert forges an evidence_records row pointing to stranger docA2 under adminA,
	// DocumentReferencedInTenant refuses to expose docA2 bytes.
	if _, err := f.superPool.Exec(f.ctx, `
		INSERT INTO evidence_records (tenant_id, evidence_kind, subject_kind, subject_id, document_id, submitted_by_identity_id)
		VALUES ($1, 'residency', 'person', $2, $3, $4)`,
		f.tenantA, f.customerA1.MembershipID, f.docA2, f.adminA.IdentityID); err != nil {
		t.Fatalf("insert forged evidence row: %v", err)
	}
	if ok, err := f.docSvc.ReferencedInTenant(f.ctx, f.tenantA, f.docA2); err != nil || ok {
		t.Fatalf("forged evidence row leaked stranger docA2 via ReferencedInTenant: ok=%v err=%v", ok, err)
	}
}
