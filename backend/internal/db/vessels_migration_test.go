package db_test

import (
	"context"
	"database/sql"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	migpg "github.com/golang-migrate/migrate/v4/database/postgres"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/migrations"
)

// TestMigration0032VesselsDownIsReversible proves migration 0032 (the four vessel tables —
// vessel_types, vessel_type_fields, insurance_policies, vessels) round-trips. 0032 only
// CREATEs tables — no rows to collapse — so we migrate up to 0032, assert all four tables
// exist with RLS forced on vessels, step it DOWN (dropping the four tables) asserting they
// are gone, then re-apply 0032 to confirm a clean round-trip.
func TestMigration0032VesselsDownIsReversible(t *testing.T) {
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

	// Up to 0032 (creates the four vessel tables).
	if err := m.Migrate(32); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 32: %v", err)
	}

	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	defer superPool.Close()

	vesselTables := []string{"vessel_types", "vessel_type_fields", "insurance_policies", "vessels"}

	// All four tables must exist after the up.
	for _, name := range vesselTables {
		if !tableExists(ctx, t, superPool, name) {
			t.Fatalf("after 0032 up, table %q does not exist", name)
		}
	}

	// RLS must be ENABLED and FORCED on vessels.
	var enabled, forced bool
	if err := superPool.QueryRow(ctx,
		`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname='vessels'`).Scan(&enabled, &forced); err != nil {
		t.Fatalf("read vessels RLS flags: %v", err)
	}
	if !enabled || !forced {
		t.Fatalf("vessels RLS: enabled=%v forced=%v, want both true", enabled, forced)
	}

	// Roll back exactly 0032 (drops the four tables).
	if err := m.Steps(-1); err != nil {
		t.Fatalf("step down 0032: %v", err)
	}

	// All four tables must be gone after the down.
	for _, name := range vesselTables {
		if tableExists(ctx, t, superPool, name) {
			t.Fatalf("after 0032 down, table %q still exists", name)
		}
	}

	// Re-apply 0032 to confirm the round-trip is clean.
	if err := m.Steps(1); err != nil {
		t.Fatalf("re-apply 0032: %v", err)
	}
	for _, name := range vesselTables {
		if !tableExists(ctx, t, superPool, name) {
			t.Fatalf("after re-applying 0032, table %q does not exist", name)
		}
	}
}

func tableExists(ctx context.Context, t *testing.T, pool *pgxpool.Pool, name string) bool {
	t.Helper()
	var exists bool
	if err := pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename=$1)`, name).Scan(&exists); err != nil {
		t.Fatalf("check table %q exists: %v", name, err)
	}
	return exists
}
