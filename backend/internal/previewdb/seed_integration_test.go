package previewdb_test

import (
	"context"
	"net/url"
	"os/exec"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/previewdb"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// imageExtensions are the extensions that the postgis/postgis image creates in every new
// database. A PR environment's empty harbor-db already has them, so the test target gets
// them too: without pg_dump --clean the restore fails on "CREATE SCHEMA tiger".
const imageExtensions = `
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS postgis_topology;
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch;
CREATE EXTENSION IF NOT EXISTS postgis_tiger_geocoder;`

func requireClients(t *testing.T) {
	t.Helper()
	for _, bin := range []string{"pg_dump", "psql"} {
		if _, err := exec.LookPath(bin); err != nil {
			t.Skipf("%s is not on PATH; the seed needs the PostgreSQL client programs", bin)
		}
	}
}

func execSQL(t *testing.T, dsn, sql string, args ...any) {
	t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, sql, args...); err != nil {
		t.Fatalf("exec %q: %v", sql, err)
	}
}

// siblingDB makes a second throwaway database on the server of dsn. (Two RequirePostgis
// calls in one test would get the same database name.)
func siblingDB(t *testing.T, dsn string) string {
	t.Helper()
	name := "pv_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:20]
	execSQL(t, dsn, "CREATE DATABASE "+name)
	t.Cleanup(func() {
		ctx := context.Background()
		if c, err := pgx.Connect(ctx, dsn); err == nil {
			_, _ = c.Exec(ctx, "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
			c.Close(ctx)
		}
	})
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	return u.String()
}

// emptyTarget makes a second throwaway database with the image's extensions only.
func emptyTarget(t *testing.T, source string) string {
	target := siblingDB(t, source)
	execSQL(t, target, imageExtensions)
	return target
}

// TestSeedCopiesTheSourceOnce: the first Seed copies a migrated source into an empty
// target; the copy has the data, the migration version, the preview host and working RLS
// for harbor_app. A second Seed changes nothing.
func TestSeedCopiesTheSourceOnce(t *testing.T) {
	requireClients(t)
	ctx := context.Background()

	source := testutil.RequirePostgis(t)
	if err := db.RunMigrations(source); err != nil {
		t.Fatalf("migrate the source: %v", err)
	}
	execSQL(t, source, imageExtensions)

	var tenantID uuid.UUID
	{
		conn, err := pgx.Connect(ctx, source)
		if err != nil {
			t.Fatal(err)
		}
		if err := conn.QueryRow(ctx,
			`INSERT INTO tenants (slug, name) VALUES ('provincetown', 'Provincetown') RETURNING id`).Scan(&tenantID); err != nil {
			t.Fatalf("seed tenant: %v", err)
		}
		if _, err := conn.Exec(ctx,
			`INSERT INTO tenant_domains (tenant_id, hostname, is_primary) VALUES ($1, 'provincetown.staging.example.test', true)`, tenantID); err != nil {
			t.Fatalf("seed domain: %v", err)
		}
		if _, err := conn.Exec(ctx,
			`INSERT INTO gl_codes (tenant_id, code, description) VALUES ($1, '4000-MOORING', 'Moorings')`, tenantID); err != nil {
			t.Fatalf("seed gl code: %v", err)
		}
		if _, err := conn.Exec(ctx,
			`INSERT INTO sessions (token, data, expiry) VALUES ('staging-session', '\x00', now() + interval '1 day')`); err != nil {
			t.Fatalf("seed session: %v", err)
		}
		conn.Close(ctx)
	}

	target := emptyTarget(t, source)
	cfg := previewdb.Config{
		SourceURL:       source,
		TargetURL:       target,
		EnvironmentName: "harbor-master-pr-7",
		PublicDomain:    "pr-7.example.test",
	}
	r, err := previewdb.Seed(ctx, cfg)
	if err != nil {
		t.Fatalf("Seed: %v", err)
	}
	if !r.Seeded {
		t.Fatalf("Seed = %+v, want Seeded", r)
	}

	tconn, err := pgx.Connect(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	defer tconn.Close(ctx)

	// The data and the migration version came across; the sessions did not.
	var code string
	if err := tconn.QueryRow(ctx, `SELECT code FROM gl_codes WHERE tenant_id = $1`, tenantID).Scan(&code); err != nil || code != "4000-MOORING" {
		t.Fatalf("gl code in the target = %q, %v", code, err)
	}
	var sessions int
	if err := tconn.QueryRow(ctx, `SELECT count(*) FROM sessions`).Scan(&sessions); err != nil || sessions != 0 {
		t.Fatalf("sessions in the target = %d, %v; want 0", sessions, err)
	}
	version := func(dsn string) (v int64, dirty bool) {
		c, err := pgx.Connect(ctx, dsn)
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close(ctx)
		if err := c.QueryRow(ctx, `SELECT version, dirty FROM schema_migrations`).Scan(&v, &dirty); err != nil {
			t.Fatalf("schema_migrations: %v", err)
		}
		return v, dirty
	}
	sv, sd := version(source)
	tv, td := version(target)
	if sv != tv || sd != td {
		t.Fatalf("schema_migrations: target %d/%v, source %d/%v", tv, td, sv, sd)
	}

	// The preview host serves the tenant and is not primary.
	var primary bool
	if err := tconn.QueryRow(ctx,
		`SELECT is_primary FROM tenant_domains WHERE hostname = 'pr-7.example.test' AND tenant_id = $1`, tenantID).Scan(&primary); err != nil {
		t.Fatalf("the preview host row: %v", err)
	}
	if primary {
		t.Fatal("the preview host must not be primary")
	}

	// The database settings of migrations 0035/0036 are on the target database.
	var settings string
	if err := tconn.QueryRow(ctx, `
		SELECT coalesce(string_agg(s, ','), '') FROM pg_db_role_setting r
		JOIN pg_database d ON d.oid = r.setdatabase, unnest(r.setconfig) s
		WHERE d.datname = current_database() AND r.setrole = 0`).Scan(&settings); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(settings, "postgis.gdal_enabled_drivers=GTiff PNG") ||
		!strings.Contains(settings, "postgis.enable_outdb_rasters=false") {
		t.Fatalf("database settings = %q", settings)
	}

	// harbor_app keeps its privileges, and RLS still applies to it.
	pool, err := pgxpool.New(ctx, testutil.AppDSN(t, target))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	store := db.NewStore(pool)
	count := func(tid uuid.UUID) int {
		var n int
		if err := store.WithTenantTxRaw(ctx, tid, func(ctx context.Context, tx pgx.Tx) error {
			return tx.QueryRow(ctx, `SELECT count(*) FROM gl_codes`).Scan(&n)
		}); err != nil {
			t.Fatalf("harbor_app read: %v", err)
		}
		return n
	}
	if n := count(tenantID); n != 1 {
		t.Fatalf("harbor_app sees %d gl codes in its tenant, want 1", n)
	}
	if n := count(uuid.New()); n != 0 {
		t.Fatalf("harbor_app sees %d gl codes of another tenant, want 0 (RLS)", n)
	}

	// The migrations of a PR branch can run on the copy: nothing is left to apply.
	if err := db.RunMigrations(target); err != nil {
		t.Fatalf("migrate the copy: %v", err)
	}

	// A second Seed is a no-op.
	r, err = previewdb.Seed(ctx, cfg)
	if err != nil {
		t.Fatalf("second Seed: %v", err)
	}
	if r.Seeded {
		t.Fatalf("second Seed = %+v, want a no-op", r)
	}
	var domains int
	if err := tconn.QueryRow(ctx, `SELECT count(*) FROM tenant_domains`).Scan(&domains); err != nil || domains != 2 {
		t.Fatalf("tenant_domains after the second Seed = %d, %v; want 2", domains, err)
	}
}

// TestSeedFailedDumpLeavesTheTargetEmpty: when pg_dump fails, psql must not commit a part.
// The target stays empty, so the next deploy can try again.
func TestSeedFailedDumpLeavesTheTargetEmpty(t *testing.T) {
	requireClients(t)
	falseBin, err := exec.LookPath("false")
	if err != nil {
		t.Skip("no false program on PATH")
	}
	ctx := context.Background()
	source := testutil.RequirePostgis(t)
	target := emptyTarget(t, source)

	_, err = previewdb.Seed(ctx, previewdb.Config{
		SourceURL:       source,
		TargetURL:       target,
		EnvironmentName: "pr-8",
		PgDump:          falseBin,
	})
	if err == nil || !strings.Contains(err.Error(), "pg_dump failed") {
		t.Fatalf("Seed with a failing pg_dump = %v, want a pg_dump error", err)
	}
	conn, err := pgx.Connect(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	var exists bool
	if err := conn.QueryRow(ctx, `SELECT to_regclass('public.schema_migrations') IS NOT NULL`).Scan(&exists); err != nil {
		t.Fatal(err)
	}
	if exists {
		t.Fatal("a failed seed left schema_migrations in the target")
	}
}

// TestSeedSkipsAMigratedTarget: a target that already has migrations is never overwritten.
func TestSeedSkipsAMigratedTarget(t *testing.T) {
	requireClients(t)
	ctx := context.Background()
	source := testutil.RequirePostgis(t)
	target := siblingDB(t, source)
	if err := db.RunMigrations(target); err != nil {
		t.Fatal(err)
	}
	execSQL(t, target, `INSERT INTO tenants (slug, name) VALUES ('provincetown', 'Provincetown')`)
	r, err := previewdb.Seed(ctx, previewdb.Config{
		SourceURL:       source,
		TargetURL:       target,
		EnvironmentName: "harbor-master-pr-5",
		PublicDomain:    "pr-5.example.test",
		TenantSlug:      "nowhere", // an unknown slug is logged, not an error
	})
	if err != nil || r.Seeded {
		t.Fatalf("Seed on a migrated target = %+v, %v; want a no-op", r, err)
	}
}
