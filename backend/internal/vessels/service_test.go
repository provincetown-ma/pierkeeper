package vessels_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
)

// setup migrates a fresh DB, seeds one tenant + two global identities (each with a membership),
// seeds the default vessel types, and returns the app-pool store + the ids. Vessels/insurance are
// global (identity-owned), so the acting key the service takes is the IDENTITY id.
func setup(t *testing.T) (context.Context, *db.Store, *pgxpool.Pool, uuid.UUID, uuid.UUID, uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("migrations: %v", err)
	}

	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	t.Cleanup(superPool.Close)

	var tid uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('vessels-svc','Vessels Svc') RETURNING id`).Scan(&tid); err != nil {
		t.Fatalf("seed tenant: %v", err)
	}
	identityA := seedIdentityMember(ctx, t, superPool, tid, "a@svc.test")
	identityB := seedIdentityMember(ctx, t, superPool, tid, "b@svc.test")

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatalf("app pool: %v", err)
	}
	t.Cleanup(appPool.Close)
	store := db.NewStore(appPool)

	svc := vessels.NewService(store)
	if err := svc.SeedDefaults(ctx, tid); err != nil {
		t.Fatalf("seed defaults: %v", err)
	}
	return ctx, store, superPool, tid, identityA, identityB
}

// seedIdentityMember inserts a global identity + a membership at tid, returning the identity id.
func seedIdentityMember(ctx context.Context, t *testing.T, pool *pgxpool.Pool, tid uuid.UUID, email string) uuid.UUID {
	t.Helper()
	var identityID uuid.UUID
	if err := pool.QueryRow(ctx,
		`INSERT INTO identities (email,status) VALUES ($1,'active') RETURNING id`, email).Scan(&identityID); err != nil {
		t.Fatalf("seed identity %s: %v", email, err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO users (tenant_id,identity_id,email,role) VALUES ($1,$2,$3,'user')`, tid, identityID, email); err != nil {
		t.Fatalf("seed membership %s: %v", email, err)
	}
	return identityID
}

// typeIDBySlug resolves a seeded vessel type's id by slug (RLS-scoped).
func typeIDBySlug(ctx context.Context, t *testing.T, store *db.Store, tid uuid.UUID, slug string) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	found := false
	if err := store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListVesselTypes(ctx)
		if e != nil {
			return e
		}
		for _, r := range rows {
			if r.Slug == slug {
				id, found = r.ID, true
			}
		}
		return nil
	}); err != nil {
		t.Fatalf("resolve type %q: %v", slug, err)
	}
	if !found {
		t.Fatalf("no vessel type with slug %q", slug)
	}
	return id
}

func TestService_VesselCRUDAndInsurance(t *testing.T) {
	ctx, store, _, tid, identityA, identityB := setup(t)
	svc := vessels.NewService(store)

	kayak := typeIDBySlug(ctx, t, store, tid, "kayak")
	powerboat := typeIDBySlug(ctx, t, store, tid, "powerboat")

	// A valid kayak (length 12) for identity A succeeds (origin tenant = tid).
	if _, err := svc.Create(ctx, identityA, tid, vessels.VesselWrite{
		VesselTypeID: kayak, Name: "Yellow Yak", LengthFt: 12,
	}); err != nil {
		t.Fatalf("create kayak: %v", err)
	}

	// Length 0 → ErrBadRequest.
	if _, err := svc.Create(ctx, identityA, tid, vessels.VesselWrite{
		VesselTypeID: kayak, LengthFt: 0,
	}); !errors.Is(err, vessels.ErrBadRequest) {
		t.Fatalf("length 0: want ErrBadRequest, got %v", err)
	}

	// A commercial powerboat with no insurance → ErrInsuranceRequired.
	if _, err := svc.Create(ctx, identityA, tid, vessels.VesselWrite{
		VesselTypeID: powerboat, LengthFt: 30, Commercial: true,
		FieldValues: map[string]any{"registration_number": "MA1234", "commercial_use": "charter"},
	}); !errors.Is(err, vessels.ErrInsuranceRequired) {
		t.Fatalf("commercial powerboat no insurance: want ErrInsuranceRequired, got %v", err)
	}

	// Create an insurance policy for A, then link it → succeeds.
	polA, err := svc.CreatePolicy(ctx, identityA, vessels.Policy{InsuredName: "Captain A"})
	if err != nil {
		t.Fatalf("create policy A: %v", err)
	}
	if _, err := svc.Create(ctx, identityA, tid, vessels.VesselWrite{
		VesselTypeID: powerboat, LengthFt: 30, Commercial: true, InsurancePolicyID: &polA,
		FieldValues: map[string]any{"registration_number": "MA1234", "commercial_use": "charter"},
	}); err != nil {
		t.Fatalf("commercial powerboat with insurance: %v", err)
	}

	// Identity B linking A's policy → ErrInvalidInsurance (policies are identity-owned).
	if _, err := svc.Create(ctx, identityB, tid, vessels.VesselWrite{
		VesselTypeID: powerboat, LengthFt: 25, Commercial: true, InsurancePolicyID: &polA,
		FieldValues: map[string]any{"registration_number": "MA9999", "commercial_use": "fishing"},
	}); !errors.Is(err, vessels.ErrInvalidInsurance) {
		t.Fatalf("B links A's policy: want ErrInvalidInsurance, got %v", err)
	}

	// ListMine: A has 2 vessels, B has 0 (holder scope by identity, global — no tenant arg).
	aVessels, err := svc.ListMine(ctx, identityA)
	if err != nil {
		t.Fatalf("list A: %v", err)
	}
	if len(aVessels) != 2 {
		t.Fatalf("identity A vessels: want 2, got %d", len(aVessels))
	}
	bVessels, err := svc.ListMine(ctx, identityB)
	if err != nil {
		t.Fatalf("list B: %v", err)
	}
	if len(bVessels) != 0 {
		t.Fatalf("identity B vessels: want 0, got %d", len(bVessels))
	}

	// An unknown vessel type → ErrVesselTypeUnknown.
	if _, err := svc.Create(ctx, identityA, tid, vessels.VesselWrite{
		VesselTypeID: uuid.New(), LengthFt: 10,
	}); !errors.Is(err, vessels.ErrVesselTypeUnknown) {
		t.Fatalf("unknown type: want ErrVesselTypeUnknown, got %v", err)
	}

	// Get enforces ownership: identity B fetching A's vessel → ErrNotOwner.
	if _, err := svc.Get(ctx, identityB, aVessels[0].ID); !errors.Is(err, vessels.ErrNotOwner) {
		t.Fatalf("B gets A's vessel: want ErrNotOwner, got %v", err)
	}
}

// TestService_GlobalNotVisibleWithoutUsage proves the usage-root invariant at the service layer:
// a global vessel is the OWNER's everywhere (ListMine works with no tenant context), but it is
// INVISIBLE to an HM until it is referenced by an application/permit at that tenant — ListForTenant
// / ListForUser return nothing for vessels with no usage link. (The positive usage-link visibility
// + cross-tenant gate is exercised end-to-end in internal/api/admin_vessels_e2e_test.go.)
func TestService_GlobalNotVisibleWithoutUsage(t *testing.T) {
	ctx, store, _, tid, identityA, identityB := setup(t)
	svc := vessels.NewService(store)

	kayak := typeIDBySlug(ctx, t, store, tid, "kayak")
	if _, err := svc.Create(ctx, identityA, tid, vessels.VesselWrite{VesselTypeID: kayak, Name: "A's Yak", LengthFt: 12}); err != nil {
		t.Fatalf("create A's vessel: %v", err)
	}
	if _, err := svc.Create(ctx, identityB, tid, vessels.VesselWrite{VesselTypeID: kayak, Name: "B's Yak", LengthFt: 13}); err != nil {
		t.Fatalf("create B's vessel: %v", err)
	}

	// Owners see their own vessels globally.
	if vs, err := svc.ListMine(ctx, identityA); err != nil || len(vs) != 1 {
		t.Fatalf("ListMine(A): want 1 vessel, got %d (err %v)", len(vs), err)
	}

	// The HM sees NONE — no application/permit references them at this tenant (the usage root).
	all, err := svc.ListForTenant(ctx, tid)
	if err != nil {
		t.Fatalf("ListForTenant: %v", err)
	}
	if len(all) != 0 {
		t.Fatalf("ListForTenant: a vessel with no usage link must be invisible to the HM, got %d", len(all))
	}
	forA, err := svc.ListForUser(ctx, tid, identityA)
	if err != nil {
		t.Fatalf("ListForUser(A): %v", err)
	}
	if len(forA) != 0 {
		t.Fatalf("ListForUser(A): no usage link → invisible, got %d", len(forA))
	}
}
