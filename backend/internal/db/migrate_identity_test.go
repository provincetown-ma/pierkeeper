package db_test

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/golang-migrate/migrate/v4"
	migpg "github.com/golang-migrate/migrate/v4/database/postgres"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/migrations"
)

// TestMigration0045Identities proves migration 0045: the additive identities table is created,
// the email-collapse backfill merges users + platform_admins sharing a lowercased email into one
// identity (most-recent-by-created_at wins the credential/display_name/verification; any
// platform_admin flips is_platform_admin; profile_values merged most-recent-wins per key), and the
// down (drop) is shape-reversible with a clean up -> down -> up round-trip.
//
// Because db.RunMigrations runs the 0045 backfill on an EMPTY DB, the collapse is driven directly:
// migrate to 0044, seed raw rows with controlled created_at values, then step up to 0045 alone.
func TestMigration0045Identities(t *testing.T) {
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

	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	defer superPool.Close()

	// Up to 0044 — before 0045, the identities table must not exist.
	if err := m.Migrate(44); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 44: %v", err)
	}
	if tableExists(ctx, t, superPool, "identities") {
		t.Fatalf("before 0045, identities table already exists")
	}

	// Controlled timestamps: T0 (platform_admin) < T1 (tenant A user) < T2 (tenant B user).
	t0 := time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)
	t1 := time.Date(2021, 6, 15, 12, 0, 0, 0, time.UTC)
	t2 := time.Date(2022, 9, 30, 8, 0, 0, 0, time.UTC)

	// Tenants: A is older, B is newer (created_at order is irrelevant to the collapse, but keeps
	// the fixtures faithful to the task spec).
	var tenantA, tenantB string
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name,created_at) VALUES ('ident-a','Alpha',$1) RETURNING id`,
		t1).Scan(&tenantA); err != nil {
		t.Fatalf("insert tenant A: %v", err)
	}
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name,created_at) VALUES ('ident-b','Bravo',$1) RETURNING id`,
		t2).Scan(&tenantB); err != nil {
		t.Fatalf("insert tenant B: %v", err)
	}

	// users: same email across two tenants; B is most recent.
	if _, err := superPool.Exec(ctx,
		`INSERT INTO users (tenant_id, email, role, password_hash, display_name, status, profile_values, created_at)
		 VALUES ($1,'sam@x.io','user','HASH_OLD','Sam Old','active','{"phone":"111","full_name":"Sam"}',$2)`,
		tenantA, t1); err != nil {
		t.Fatalf("insert user A: %v", err)
	}
	if _, err := superPool.Exec(ctx,
		`INSERT INTO users (tenant_id, email, role, password_hash, display_name, status, profile_values, created_at)
		 VALUES ($1,'sam@x.io','user','HASH_NEW','Sam New','active','{"phone":"222"}',$2)`,
		tenantB, t2); err != nil {
		t.Fatalf("insert user B: %v", err)
	}

	// platform_admins: same email, oldest source — folds is_platform_admin true.
	if _, err := superPool.Exec(ctx,
		`INSERT INTO platform_admins (email, password_hash, display_name, status, created_at)
		 VALUES ('sam@x.io','HASH_PA','Sam PA','active',$1)`,
		t0); err != nil {
		t.Fatalf("insert platform_admin: %v", err)
	}

	// platform_admins: an email with NO matching users row — exercises the platform-admin-only
	// UNION leg (and its COALESCE('{}') profile path, since platform_admins carry no profile_values).
	if _, err := superPool.Exec(ctx,
		`INSERT INTO platform_admins (email, password_hash, display_name, status, created_at)
		 VALUES ('super@x.io','HASH_SUPER','Super Only','active',$1)`,
		t0); err != nil {
		t.Fatalf("insert platform-admin-only: %v", err)
	}

	// Step up to 0045 — runs the backfill against the seeded rows.
	if err := m.Steps(1); err != nil {
		t.Fatalf("step up 0045: %v", err)
	}
	if !tableExists(ctx, t, superPool, "identities") {
		t.Fatalf("after 0045 up, identities table does not exist")
	}

	// Exactly one identity for the shared email, with the collapsed values.
	var (
		count           int
		passwordHash    string
		displayName     string
		isPlatformAdmin bool
		status          string
		phone           string
		fullName        string
	)
	if err := superPool.QueryRow(ctx,
		`SELECT count(*) FROM identities WHERE email='sam@x.io'`).Scan(&count); err != nil {
		t.Fatalf("count identities: %v", err)
	}
	if count != 1 {
		t.Fatalf("expected exactly 1 identity for sam@x.io, got %d", count)
	}
	if err := superPool.QueryRow(ctx,
		`SELECT password_hash, display_name, is_platform_admin, status,
		        profile_values->>'phone', profile_values->>'full_name'
		   FROM identities WHERE email='sam@x.io'`).Scan(
		&passwordHash, &displayName, &isPlatformAdmin, &status, &phone, &fullName); err != nil {
		t.Fatalf("read identity: %v", err)
	}
	if passwordHash != "HASH_NEW" {
		t.Fatalf("password_hash: want HASH_NEW (most-recent source), got %q", passwordHash)
	}
	if displayName != "Sam New" {
		t.Fatalf("display_name: want 'Sam New', got %q", displayName)
	}
	if !isPlatformAdmin {
		t.Fatalf("is_platform_admin: want true (a platform_admin shares the email), got false")
	}
	if status != "active" {
		t.Fatalf("status: want 'active', got %q", status)
	}
	if phone != "222" {
		t.Fatalf("profile_values.phone: want '222' (newer wins the conflicting key), got %q", phone)
	}
	if fullName != "Sam" {
		t.Fatalf("profile_values.full_name: want 'Sam' (only A had it -> preserved), got %q", fullName)
	}

	// Platform-admin-only email: no matching users row. Proves the platform-admin-only UNION leg
	// + the COALESCE('{}') profile path (a platform_admin has no profile_values).
	var (
		paCount        int
		paHash         string
		paIsAdmin      bool
		paProfileValue string
	)
	if err := superPool.QueryRow(ctx,
		`SELECT count(*) FROM identities WHERE email='super@x.io'`).Scan(&paCount); err != nil {
		t.Fatalf("count platform-admin-only identity: %v", err)
	}
	if paCount != 1 {
		t.Fatalf("expected exactly 1 identity for super@x.io, got %d", paCount)
	}
	if err := superPool.QueryRow(ctx,
		`SELECT password_hash, is_platform_admin, profile_values::text
		   FROM identities WHERE email='super@x.io'`).Scan(
		&paHash, &paIsAdmin, &paProfileValue); err != nil {
		t.Fatalf("read platform-admin-only identity: %v", err)
	}
	if paHash != "HASH_SUPER" {
		t.Fatalf("password_hash: want HASH_SUPER (the platform_admin's hash), got %q", paHash)
	}
	if !paIsAdmin {
		t.Fatalf("is_platform_admin: want true for a platform-admin-only email, got false")
	}
	if paProfileValue != "{}" {
		t.Fatalf("profile_values: want '{}' (COALESCE empty for a platform_admin), got %q", paProfileValue)
	}

	// Structural up -> down -> up reversibility for 0045.
	if err := m.Steps(-1); err != nil {
		t.Fatalf("step down 0045: %v", err)
	}
	if tableExists(ctx, t, superPool, "identities") {
		t.Fatalf("after 0045 down, identities table still exists")
	}
	if err := m.Steps(1); err != nil {
		t.Fatalf("re-apply 0045: %v", err)
	}
	if !tableExists(ctx, t, superPool, "identities") {
		t.Fatalf("after re-applying 0045, identities table does not exist")
	}

	// Idempotency: the backfill is deterministic across the round-trip — the shared email still
	// collapses to exactly one row with the most-recent credential.
	var (
		reCount int
		reHash  string
	)
	if err := superPool.QueryRow(ctx,
		`SELECT count(*) FROM identities WHERE email='sam@x.io'`).Scan(&reCount); err != nil {
		t.Fatalf("re-count identities after round-trip: %v", err)
	}
	if reCount != 1 {
		t.Fatalf("after round-trip: expected exactly 1 identity for sam@x.io, got %d", reCount)
	}
	if err := superPool.QueryRow(ctx,
		`SELECT password_hash FROM identities WHERE email='sam@x.io'`).Scan(&reHash); err != nil {
		t.Fatalf("re-read identity after round-trip: %v", err)
	}
	if reHash != "HASH_NEW" {
		t.Fatalf("after round-trip: password_hash want HASH_NEW (deterministic backfill), got %q", reHash)
	}
}
