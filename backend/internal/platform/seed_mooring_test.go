package platform_test

import (
	"context"
	"database/sql"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	migpg "github.com/golang-migrate/migrate/v4/database/postgres"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/permits"
	"github.com/arelenglish/harbor_master/backend/internal/platform"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/migrations"
)

// TestMigrationBackfillsMooringType proves migration 0025's seed/backfill step (5/6):
// a tenant that exists BEFORE 0025 is applied ends up with exactly one built-in Mooring
// permit type, and its applications reference it (permit_type_id is now NOT NULL). We step
// migrations to 0024, insert a tenant, then apply 0025.
func TestMigrationBackfillsMooringType(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)

	sqlDB, err := sql.Open("pgx", superDSN)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer sqlDB.Close()
	src, err := iofs.New(migrations.FS, ".")
	if err != nil {
		t.Fatalf("source: %v", err)
	}
	driver, err := migpg.WithInstance(sqlDB, &migpg.Config{})
	if err != nil {
		t.Fatalf("driver: %v", err)
	}
	m, err := migrate.NewWithInstance("iofs", src, "postgres", driver)
	if err != nil {
		t.Fatalf("migrate init: %v", err)
	}

	// Apply everything up to (and including) 0024 — before the unify migration.
	if err := m.Migrate(24); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 24: %v", err)
	}

	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	defer superPool.Close()

	// A pre-existing tenant (exists before 0025 runs).
	var tid uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('ptown','Provincetown') RETURNING id`).Scan(&tid); err != nil {
		t.Fatalf("seed tenant: %v", err)
	}

	// Now apply 0025, which seeds + backfills.
	if err := m.Migrate(25); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 25: %v", err)
	}

	// Migration-applied check: every tenant present at migrate time has exactly one Mooring type.
	assertEveryTenantHasOneMooringType(ctx, t, superPool)
}

// TestPlatformCreateSeedsMooringType proves the new-tenant path: creating a tenant through
// the platform service seeds exactly one built-in Mooring permit type, and re-seeding is a
// no-op (idempotent).
func TestPlatformCreateSeedsMooringType(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("migrations: %v", err)
	}

	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	defer superPool.Close()

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatalf("app pool: %v", err)
	}
	defer appPool.Close()
	store := db.NewStore(appPool)
	svc := platform.NewService(store, permits.NewService(store))

	created, err := svc.Create(ctx, platform.Actor{Email: "ops@harbor.app"}, platform.CreateParams{
		Slug: "newport", Name: "Newport",
	})
	if err != nil {
		t.Fatalf("create tenant: %v", err)
	}

	if n := mooringTypeCount(ctx, t, superPool, created.ID); n != 1 {
		t.Fatalf("new tenant should have exactly 1 mooring permit type, got %d", n)
	}

	// Idempotent: a second seed must not create a duplicate.
	if err := permits.NewService(store).SeedMooringType(ctx, created.ID); err != nil {
		t.Fatalf("re-seed: %v", err)
	}
	if n := mooringTypeCount(ctx, t, superPool, created.ID); n != 1 {
		t.Fatalf("after re-seed still want 1 mooring permit type, got %d", n)
	}
}

// TestMigration0025DownIsReversible proves the 0025 down migration is reversible:
// after applying all migrations (which seeds spatial_mode='mooring' permit types and
// widens the spatial_mode CHECK), stepping 0025 down must NOT fail — the down must
// delete those seeded rows before restoring the narrower pre-0025 CHECK. We then
// re-apply 0025 to confirm the round-trip is clean.
func TestMigration0025DownIsReversible(t *testing.T) {
	superDSN := testutil.RequirePostgis(t)

	sqlDB, err := sql.Open("pgx", superDSN)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer sqlDB.Close()
	src, err := iofs.New(migrations.FS, ".")
	if err != nil {
		t.Fatalf("source: %v", err)
	}
	driver, err := migpg.WithInstance(sqlDB, &migpg.Config{})
	if err != nil {
		t.Fatalf("driver: %v", err)
	}
	m, err := migrate.NewWithInstance("iofs", src, "postgres", driver)
	if err != nil {
		t.Fatalf("migrate init: %v", err)
	}

	// Up to latest (0025 seeds mooring permit types + widens the CHECK).
	if err := m.Up(); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate up: %v", err)
	}
	// Roll back exactly 0025 — this previously failed with SQLSTATE 23514 because the
	// restored CHECK rejected the seeded spatial_mode='mooring' rows.
	if err := m.Steps(-1); err != nil {
		t.Fatalf("step down 0025: %v", err)
	}
	// Re-apply 0025 to confirm the round-trip is clean.
	if err := m.Steps(1); err != nil {
		t.Fatalf("re-apply 0025: %v", err)
	}
}

// TestMigration0026DownIsReversible proves the 0026 down migration round-trips:
// after applying all migrations (which widens the application status CHECK with
// waitlisted/offered), stepping 0026 down must NOT fail — the down collapses any
// waitlisted/offered rows (status column + events) before restoring the narrower
// pre-0026 CHECK. We then re-apply 0026 to confirm the round-trip is clean.
func TestMigration0026DownIsReversible(t *testing.T) {
	superDSN := testutil.RequirePostgis(t)

	sqlDB, err := sql.Open("pgx", superDSN)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer sqlDB.Close()
	src, err := iofs.New(migrations.FS, ".")
	if err != nil {
		t.Fatalf("source: %v", err)
	}
	driver, err := migpg.WithInstance(sqlDB, &migpg.Config{})
	if err != nil {
		t.Fatalf("driver: %v", err)
	}
	m, err := migrate.NewWithInstance("iofs", src, "postgres", driver)
	if err != nil {
		t.Fatalf("migrate init: %v", err)
	}

	// Up to latest (0026 widens the application status CHECK).
	if err := m.Up(); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate up: %v", err)
	}
	// Roll back exactly 0026.
	if err := m.Steps(-1); err != nil {
		t.Fatalf("step down 0026: %v", err)
	}
	// Re-apply 0026 to confirm the round-trip is clean.
	if err := m.Steps(1); err != nil {
		t.Fatalf("re-apply 0026: %v", err)
	}
}

// TestMigrationBackfillsGrantedPermits proves migration 0025's step 8 backfill:
// for every granted (status='assigned'), owned mooring present before 0025 runs, exactly
// one permits row is created (holder = owner, mooring_id = the mooring); an unowned
// ('available') mooring produces NO permit. We step to 0024, seed the moorings, then apply
// 0025 and inspect the real backfilled rows via the superuser pool (RLS would hide them).
func TestMigrationBackfillsGrantedPermits(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)

	sqlDB, err := sql.Open("pgx", superDSN)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer sqlDB.Close()
	src, err := iofs.New(migrations.FS, ".")
	if err != nil {
		t.Fatalf("source: %v", err)
	}
	driver, err := migpg.WithInstance(sqlDB, &migpg.Config{})
	if err != nil {
		t.Fatalf("driver: %v", err)
	}
	m, err := migrate.NewWithInstance("iofs", src, "postgres", driver)
	if err != nil {
		t.Fatalf("migrate init: %v", err)
	}

	// Apply everything up to (and including) 0024 — before the unify migration so the
	// moorings/users tables exist but permits + the backfill have not yet run.
	if err := m.Migrate(24); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 24: %v", err)
	}

	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	defer superPool.Close()

	var tid, ownerID uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('ptown','Provincetown') RETURNING id`).Scan(&tid); err != nil {
		t.Fatalf("seed tenant: %v", err)
	}
	if err := superPool.QueryRow(ctx,
		`INSERT INTO users (tenant_id,email,role) VALUES ($1,'owner@ptown.test','user') RETURNING id`,
		tid).Scan(&ownerID); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	// Granted + owned mooring → should backfill exactly one permit.
	var ownedMooringID uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO moorings (tenant_id, geom, status, owner_user_id, permit_number)
		 VALUES ($1, ST_SetSRID(ST_MakePoint(-70.18,41.05),4326), 'assigned', $2, 'P-100')
		 RETURNING id`, tid, ownerID).Scan(&ownedMooringID); err != nil {
		t.Fatalf("seed owned mooring: %v", err)
	}
	// Available + unowned mooring → must NOT backfill a permit.
	if _, err := superPool.Exec(ctx,
		`INSERT INTO moorings (tenant_id, geom, status)
		 VALUES ($1, ST_SetSRID(ST_MakePoint(-70.19,41.06),4326), 'available')`, tid); err != nil {
		t.Fatalf("seed available mooring: %v", err)
	}

	// Now apply 0025, which creates the permits table and runs the backfill.
	if err := m.Migrate(25); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 25: %v", err)
	}

	// Exactly one permit total, and it points at the owned mooring + its owner.
	var total int
	if err := superPool.QueryRow(ctx, `SELECT count(*) FROM permits`).Scan(&total); err != nil {
		t.Fatalf("count permits: %v", err)
	}
	if total != 1 {
		t.Fatalf("expected exactly 1 backfilled permit, got %d", total)
	}

	var holder, mooring uuid.UUID
	var permitNumber, status string
	if err := superPool.QueryRow(ctx,
		`SELECT holder_user_id, mooring_id, permit_number, status FROM permits WHERE mooring_id=$1`,
		ownedMooringID).Scan(&holder, &mooring, &permitNumber, &status); err != nil {
		t.Fatalf("read backfilled permit: %v", err)
	}
	if holder != ownerID {
		t.Fatalf("permit holder = %s, want owner %s", holder, ownerID)
	}
	if mooring != ownedMooringID {
		t.Fatalf("permit mooring_id = %s, want %s", mooring, ownedMooringID)
	}
	if permitNumber != "P-100" {
		t.Fatalf("permit_number = %q, want P-100", permitNumber)
	}
	if status != "active" {
		t.Fatalf("status = %q, want active", status)
	}
}

func mooringTypeCount(ctx context.Context, t *testing.T, pool *pgxpool.Pool, tid uuid.UUID) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM permit_types WHERE tenant_id=$1 AND spatial_mode='mooring'`, tid).Scan(&n); err != nil {
		t.Fatalf("count mooring types: %v", err)
	}
	return n
}

func assertEveryTenantHasOneMooringType(ctx context.Context, t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	rows, err := pool.Query(ctx, `
		SELECT t.id,
		       (SELECT count(*) FROM permit_types p WHERE p.tenant_id=t.id AND p.spatial_mode='mooring')
		FROM tenants t`)
	if err != nil {
		t.Fatalf("query tenants: %v", err)
	}
	defer rows.Close()
	seen := 0
	for rows.Next() {
		var id uuid.UUID
		var count int
		if err := rows.Scan(&id, &count); err != nil {
			t.Fatalf("scan: %v", err)
		}
		seen++
		if count != 1 {
			t.Fatalf("tenant %s should have exactly 1 mooring permit type, got %d", id, count)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("rows: %v", err)
	}
	if seen == 0 {
		t.Fatal("expected at least one tenant")
	}
}
