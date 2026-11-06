package previewdb_test

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/previewdb"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/internal/towns"
)

// TestSeedLoadsTheDemoDataOnce: on a migrated, empty database the first Seed loads
// seed.sql and adds the reviewers. harbor_app reads the demo data through RLS. A second
// Seed (the next deploy) loads nothing again and keeps a reviewer's password.
func TestSeedLoadsTheDemoDataOnce(t *testing.T) {
	ctx := context.Background()
	target := testutil.RequirePostgis(t)
	if err := db.RunMigrations(target); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	cfg := previewdb.Config{
		TargetURL:       target,
		EnvironmentName: "harbor-master-pr-7",
		AdminEmails:     []string{"Reviewer@Example.test"},
	}
	r, err := previewdb.Seed(ctx, cfg)
	if err != nil {
		t.Fatalf("Seed: %v", err)
	}
	if !r.Seeded {
		t.Fatalf("Seed = %+v, want Seeded", r)
	}

	conn, err := pgx.Connect(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)

	var slugs string
	if err := conn.QueryRow(ctx, `SELECT string_agg(slug, ',' ORDER BY slug) FROM tenants`).Scan(&slugs); err != nil || slugs != "gloucester,provincetown" {
		t.Fatalf("tenants = %q, %v", slugs, err)
	}

	// The reviewer is a platform admin with no password.
	var admin bool
	var hasPassword bool
	if err := conn.QueryRow(ctx,
		`SELECT is_platform_admin, password_hash IS NOT NULL FROM identities WHERE email = 'reviewer@example.test'`).Scan(&admin, &hasPassword); err != nil {
		t.Fatalf("reviewer: %v", err)
	}
	if !admin || hasPassword {
		t.Fatalf("reviewer admin=%v password=%v; want an admin with no password", admin, hasPassword)
	}

	// harbor_app reads provincetown's demo data through RLS.
	var provincetown uuid.UUID
	if err := conn.QueryRow(ctx, `SELECT id FROM tenants WHERE slug = 'provincetown'`).Scan(&provincetown); err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.New(ctx, testutil.AppDSN(t, target))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var moorings int
	if err := db.NewStore(pool).WithTenantTxRaw(ctx, provincetown, func(ctx context.Context, tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT count(*) FROM moorings`).Scan(&moorings)
	}); err != nil || moorings != 3 {
		t.Fatalf("provincetown moorings through harbor_app = %d, %v; want 3", moorings, err)
	}

	// The next deploy: a reviewer has set a password and removed a mooring. Seed loads
	// nothing again and changes neither.
	if _, err := conn.Exec(ctx, `UPDATE identities SET password_hash = 'x' WHERE email = 'reviewer@example.test'`); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(ctx, `DELETE FROM moorings WHERE label = 'PT-3'`); err != nil {
		t.Fatal(err)
	}
	r, err = previewdb.Seed(ctx, cfg)
	if err != nil || r.Seeded || !strings.Contains(r.Reason, "already") {
		t.Fatalf("second Seed = %+v, %v; want a no-op", r, err)
	}
	var left int
	var hash string
	if err := conn.QueryRow(ctx, `SELECT count(*) FROM moorings WHERE label = 'PT-3'`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("PT-3 came back: %d, %v", left, err)
	}
	if err := conn.QueryRow(ctx, `SELECT password_hash FROM identities WHERE email = 'reviewer@example.test'`).Scan(&hash); err != nil || hash != "x" {
		t.Fatalf("reviewer password = %q, %v; want kept", hash, err)
	}
}

// TestSeedRollsBackAFailedSeed: a seed that fails leaves the database with no
// municipality, so the next deploy tries again.
func TestSeedRollsBackAFailedSeed(t *testing.T) {
	ctx := context.Background()
	target := testutil.RequirePostgis(t)
	if err := db.RunMigrations(target); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	_, err := previewdb.Seed(ctx, previewdb.Config{
		TargetURL:       target,
		EnvironmentName: "harbor-master-pr-8",
		SeedSQL:         `INSERT INTO tenants (slug, name) VALUES ('a', 'A'); SELECT no_such_function();`,
	})
	if err == nil {
		t.Fatal("Seed: want an error")
	}
	conn, err := pgx.Connect(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	var n int
	if err := conn.QueryRow(ctx, `SELECT count(*) FROM tenants`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("tenants after a failed seed = %d, %v; want 0", n, err)
	}
}

// TestSeedRefusesBadState: Seed stops the deploy on a database without the migrations,
// and on a reviewer address that is not one plain email address.
func TestSeedRefusesBadState(t *testing.T) {
	ctx := context.Background()
	target := testutil.RequirePostgis(t)
	base := previewdb.Config{TargetURL: target, EnvironmentName: "harbor-master-pr-9"}

	if _, err := previewdb.Seed(ctx, base); err == nil || !strings.Contains(err.Error(), "run the migrations first") {
		t.Fatalf("unmigrated: err = %v", err)
	}
	if err := db.RunMigrations(target); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	bad := base
	bad.AdminEmails = []string{"Reviewer <r@example.test>"}
	if _, err := previewdb.Seed(ctx, bad); err == nil || !strings.Contains(err.Error(), "PREVIEW_ADMIN_EMAILS") {
		t.Fatalf("bad admin email: err = %v", err)
	}
}

// TestSeedLinksTheDemoTowns: /migrate imports the towns before the seed, and the seed links
// each demo municipality to its town when that town is in the database. The three-town
// fixture has Provincetown and not Gloucester, so Gloucester stays unlinked.
func TestSeedLinksTheDemoTowns(t *testing.T) {
	ctx := context.Background()
	target := testutil.RequirePostgis(t)
	if err := db.RunMigrations(target); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	pool, err := pgxpool.New(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := towns.Sync(ctx, pool, os.DirFS("../towns/testdata"), "three-towns.geojson.gz"); err != nil {
		t.Fatalf("import the towns: %v", err)
	}
	if _, err := previewdb.Seed(ctx, previewdb.Config{TargetURL: target, EnvironmentName: "harbor-master-pr-7"}); err != nil {
		t.Fatalf("Seed: %v", err)
	}
	var links string
	if err := pool.QueryRow(ctx, `SELECT string_agg(slug || '=' || COALESCE(town_geoid, ''), ',' ORDER BY slug) FROM tenants`).Scan(&links); err != nil {
		t.Fatal(err)
	}
	if links != "gloucester=,provincetown=2500155500" {
		t.Fatalf("links %q, want gloucester unlinked and provincetown=2500155500", links)
	}
}
