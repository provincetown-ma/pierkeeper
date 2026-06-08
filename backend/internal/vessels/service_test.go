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

// setup migrates a fresh DB, seeds one tenant + two users, seeds the default vessel
// types, and returns the app-pool store + the ids. The super pool (bypasses RLS) is
// used only for fixture inserts.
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
	var userA, userB uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO users (tenant_id,email,role) VALUES ($1,'a@svc.test','user') RETURNING id`, tid).Scan(&userA); err != nil {
		t.Fatalf("seed user A: %v", err)
	}
	if err := superPool.QueryRow(ctx,
		`INSERT INTO users (tenant_id,email,role) VALUES ($1,'b@svc.test','user') RETURNING id`, tid).Scan(&userB); err != nil {
		t.Fatalf("seed user B: %v", err)
	}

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
	return ctx, store, superPool, tid, userA, userB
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
	ctx, store, _, tid, userA, userB := setup(t)
	svc := vessels.NewService(store)

	kayak := typeIDBySlug(ctx, t, store, tid, "kayak")
	powerboat := typeIDBySlug(ctx, t, store, tid, "powerboat")

	// A valid kayak (length 12) for user A succeeds.
	if _, err := svc.Create(ctx, tid, userA, vessels.VesselWrite{
		VesselTypeID: kayak, Name: "Yellow Yak", LengthFt: 12,
	}); err != nil {
		t.Fatalf("create kayak: %v", err)
	}

	// Length 0 → ErrBadRequest.
	if _, err := svc.Create(ctx, tid, userA, vessels.VesselWrite{
		VesselTypeID: kayak, LengthFt: 0,
	}); !errors.Is(err, vessels.ErrBadRequest) {
		t.Fatalf("length 0: want ErrBadRequest, got %v", err)
	}

	// A commercial powerboat with no insurance → ErrInsuranceRequired.
	if _, err := svc.Create(ctx, tid, userA, vessels.VesselWrite{
		VesselTypeID: powerboat, LengthFt: 30, Commercial: true,
		FieldValues: map[string]any{"registration_number": "MA1234", "commercial_use": "charter"},
	}); !errors.Is(err, vessels.ErrInsuranceRequired) {
		t.Fatalf("commercial powerboat no insurance: want ErrInsuranceRequired, got %v", err)
	}

	// Create an insurance policy for A, then link it → succeeds.
	polA, err := svc.CreatePolicy(ctx, tid, userA, vessels.Policy{InsuredName: "Captain A"})
	if err != nil {
		t.Fatalf("create policy A: %v", err)
	}
	if _, err := svc.Create(ctx, tid, userA, vessels.VesselWrite{
		VesselTypeID: powerboat, LengthFt: 30, Commercial: true, InsurancePolicyID: &polA,
		FieldValues: map[string]any{"registration_number": "MA1234", "commercial_use": "charter"},
	}); err != nil {
		t.Fatalf("commercial powerboat with insurance: %v", err)
	}

	// User B linking A's policy → ErrInvalidInsurance.
	if _, err := svc.Create(ctx, tid, userB, vessels.VesselWrite{
		VesselTypeID: powerboat, LengthFt: 25, Commercial: true, InsurancePolicyID: &polA,
		FieldValues: map[string]any{"registration_number": "MA9999", "commercial_use": "fishing"},
	}); !errors.Is(err, vessels.ErrInvalidInsurance) {
		t.Fatalf("B links A's policy: want ErrInvalidInsurance, got %v", err)
	}

	// ListMine: A has 2 vessels, B has 0 (holder scope).
	aVessels, err := svc.ListMine(ctx, tid, userA)
	if err != nil {
		t.Fatalf("list A: %v", err)
	}
	if len(aVessels) != 2 {
		t.Fatalf("user A vessels: want 2, got %d", len(aVessels))
	}
	bVessels, err := svc.ListMine(ctx, tid, userB)
	if err != nil {
		t.Fatalf("list B: %v", err)
	}
	if len(bVessels) != 0 {
		t.Fatalf("user B vessels: want 0, got %d", len(bVessels))
	}

	// An unknown vessel type → ErrVesselTypeUnknown.
	if _, err := svc.Create(ctx, tid, userA, vessels.VesselWrite{
		VesselTypeID: uuid.New(), LengthFt: 10,
	}); !errors.Is(err, vessels.ErrVesselTypeUnknown) {
		t.Fatalf("unknown type: want ErrVesselTypeUnknown, got %v", err)
	}

	// Get enforces ownership: user B fetching A's vessel → ErrNotOwner.
	if _, err := svc.Get(ctx, tid, userB, aVessels[0].ID); !errors.Is(err, vessels.ErrNotOwner) {
		t.Fatalf("B gets A's vessel: want ErrNotOwner, got %v", err)
	}
}

// TestService_AdminReads covers the HM read surfaces: ListForTenant returns every
// user's vessel with the owner email populated, and ListForUser is holder-scoped.
func TestService_AdminReads(t *testing.T) {
	ctx, store, _, tid, userA, userB := setup(t)
	svc := vessels.NewService(store)

	kayak := typeIDBySlug(ctx, t, store, tid, "kayak")

	if _, err := svc.Create(ctx, tid, userA, vessels.VesselWrite{
		VesselTypeID: kayak, Name: "A's Yak", LengthFt: 12,
	}); err != nil {
		t.Fatalf("create A's vessel: %v", err)
	}
	if _, err := svc.Create(ctx, tid, userB, vessels.VesselWrite{
		VesselTypeID: kayak, Name: "B's Yak", LengthFt: 13,
	}); err != nil {
		t.Fatalf("create B's vessel: %v", err)
	}

	// ListForTenant: ALL users' vessels, with owner emails.
	all, err := svc.ListForTenant(ctx, tid)
	if err != nil {
		t.Fatalf("ListForTenant: %v", err)
	}
	if len(all) != 2 {
		t.Fatalf("ListForTenant: want 2 vessels, got %d", len(all))
	}
	emails := map[string]bool{}
	for _, v := range all {
		emails[v.OwnerEmail] = true
		if v.OwnerEmail == "" {
			t.Fatalf("ListForTenant: vessel %q has empty OwnerEmail", v.Name)
		}
	}
	if !emails["a@svc.test"] || !emails["b@svc.test"] {
		t.Fatalf("ListForTenant: want owner emails a@svc.test+b@svc.test, got %v", emails)
	}

	// ListForUser(B): only B's vessel.
	bOnly, err := svc.ListForUser(ctx, tid, userB)
	if err != nil {
		t.Fatalf("ListForUser(B): %v", err)
	}
	if len(bOnly) != 1 {
		t.Fatalf("ListForUser(B): want 1 vessel, got %d", len(bOnly))
	}
	if bOnly[0].Name != "B's Yak" {
		t.Fatalf("ListForUser(B): want B's Yak, got %q", bOnly[0].Name)
	}
}

// TestService_RLSIsolation proves a vessel created under tenant-1 is invisible when
// the tx runs scoped to tenant-2 (mirrors internal/db/isolation_test.go).
func TestService_RLSIsolation(t *testing.T) {
	ctx, store, superPool, tid1, user1, _ := setup(t)
	svc := vessels.NewService(store)

	// A second tenant with its own user + seeded vessel types.
	var tid2, user2 uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('vessels-svc-2','Vessels Svc 2') RETURNING id`).Scan(&tid2); err != nil {
		t.Fatalf("seed tenant2: %v", err)
	}
	if err := superPool.QueryRow(ctx,
		`INSERT INTO users (tenant_id,email,role) VALUES ($1,'c@svc2.test','user') RETURNING id`, tid2).Scan(&user2); err != nil {
		t.Fatalf("seed user2: %v", err)
	}
	if err := svc.SeedDefaults(ctx, tid2); err != nil {
		t.Fatalf("seed tenant2 defaults: %v", err)
	}

	kayak1 := typeIDBySlug(ctx, t, store, tid1, "kayak")
	if _, err := svc.Create(ctx, tid1, user1, vessels.VesselWrite{
		VesselTypeID: kayak1, Name: "T1 boat", LengthFt: 11,
	}); err != nil {
		t.Fatalf("create tenant1 vessel: %v", err)
	}

	// Scoped to tenant-1: visible.
	v1, err := svc.ListMine(ctx, tid1, user1)
	if err != nil {
		t.Fatalf("list tenant1: %v", err)
	}
	if len(v1) != 1 {
		t.Fatalf("tenant1 should see its vessel, got %d", len(v1))
	}

	// Scoped to tenant-2 (its own user): RLS hides tenant-1's vessel.
	v2, err := svc.ListMine(ctx, tid2, user2)
	if err != nil {
		t.Fatalf("list tenant2: %v", err)
	}
	if len(v2) != 0 {
		t.Fatalf("RLS leak: tenant2 sees %d vessels, want 0", len(v2))
	}

	// ListForTenant is RLS-scoped too: tenant-2 sees none of tenant-1's vessels.
	t2All, err := svc.ListForTenant(ctx, tid2)
	if err != nil {
		t.Fatalf("ListForTenant tenant2: %v", err)
	}
	if len(t2All) != 0 {
		t.Fatalf("RLS leak: tenant2 ListForTenant sees %d vessels, want 0", len(t2All))
	}
}
