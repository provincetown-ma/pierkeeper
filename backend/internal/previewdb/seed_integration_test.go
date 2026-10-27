package previewdb_test

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/previewdb"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// TestSeedLoadsTheDemoDataOnce: on a migrated, empty database the first Seed loads
// seed.sql, makes the preview host the primary host of the demo municipality, and adds
// the reviewers. harbor_app reads the demo data through RLS. A second Seed (the next
// deploy) loads nothing again and keeps a reviewer's password.
func TestSeedLoadsTheDemoDataOnce(t *testing.T) {
	ctx := context.Background()
	target := testutil.RequirePostgis(t)
	if err := db.RunMigrations(target); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	cfg := previewdb.Config{
		TargetURL:       target,
		EnvironmentName: "harbor-master-pr-7",
		PublicDomain:    "PR-7.example.test",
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
	if err := conn.QueryRow(ctx, `SELECT string_agg(slug, ',' ORDER BY slug) FROM tenants`).Scan(&slugs); err != nil || slugs != "gloucester,ptown" {
		t.Fatalf("tenants = %q, %v", slugs, err)
	}

	// The preview host is ptown's only primary host.
	var primaryHost string
	if err := conn.QueryRow(ctx, `
		SELECT string_agg(d.hostname, ',') FROM tenant_domains d JOIN tenants t ON t.id = d.tenant_id
		WHERE t.slug = 'ptown' AND d.is_primary`).Scan(&primaryHost); err != nil || primaryHost != "pr-7.example.test" {
		t.Fatalf("ptown primary hosts = %q, %v", primaryHost, err)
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

	// harbor_app reads ptown's demo data through RLS.
	var ptown uuid.UUID
	if err := conn.QueryRow(ctx, `SELECT id FROM tenants WHERE slug = 'ptown'`).Scan(&ptown); err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.New(ctx, testutil.AppDSN(t, target))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var moorings int
	if err := db.NewStore(pool).WithTenantTxRaw(ctx, ptown, func(ctx context.Context, tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT count(*) FROM moorings`).Scan(&moorings)
	}); err != nil || moorings != 3 {
		t.Fatalf("ptown moorings through harbor_app = %d, %v; want 3", moorings, err)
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
// on a preview host that is not a host name, and on a reviewer address that is not one
// plain email address.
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
	bad.PublicDomain = "not a host"
	if _, err := previewdb.Seed(ctx, bad); err == nil || !strings.Contains(err.Error(), "is not a host name") {
		t.Fatalf("bad domain: err = %v", err)
	}
	bad = base
	bad.AdminEmails = []string{"Reviewer <r@example.test>"}
	if _, err := previewdb.Seed(ctx, bad); err == nil || !strings.Contains(err.Error(), "PREVIEW_ADMIN_EMAILS") {
		t.Fatalf("bad admin email: err = %v", err)
	}
}
