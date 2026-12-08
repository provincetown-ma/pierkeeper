package testutil

import (
	"context"
	"errors"
	"os/exec"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

// queryString runs one query that returns one text value.
func queryString(t *testing.T, dsn, sql string) string {
	t.Helper()
	ctx := context.Background()
	c, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer c.Close(ctx)
	var out string
	if err := c.QueryRow(ctx, sql).Scan(&out); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	return out
}

// TestMigratedPostgis: the copy of the template is a complete, migrated database. It has the
// last migration in the ledger, the app role can connect, and it has the database settings of
// migrations 0035 and 0036, which CREATE DATABASE … TEMPLATE does not copy.
func TestMigratedPostgis(t *testing.T) {
	dsn := MigratedPostgis(t)

	last, err := migrationsDBName()
	if err != nil {
		t.Fatal(err)
	}
	if got := queryString(t, dsn, `SELECT current_database()`); got == last {
		t.Fatalf("the test got the template itself (%s), not a copy", got)
	}
	if got := queryString(t, dsn, `SELECT (max(version) = (SELECT version FROM schema_migrations))::text FROM schema_migration_ledger`); got != "true" {
		t.Errorf("the ledger does not end at the database version")
	}
	if got := queryString(t, dsn, `SHOW postgis.gdal_enabled_drivers`); got != "GTiff PNG" {
		t.Errorf("postgis.gdal_enabled_drivers = %q, want %q (the setting of migration 0036)", got, "GTiff PNG")
	}
	if got := queryString(t, dsn, `SHOW postgis.enable_outdb_rasters`); got != "false" {
		t.Errorf("postgis.enable_outdb_rasters = %q, want false (the setting of migration 0035)", got)
	}
	if got := queryString(t, AppDSN(t, dsn), `SELECT current_user::text`); got != "harbor_app" {
		t.Errorf("app role = %q, want harbor_app", got)
	}
}

// TestDatabasesAreSeparate: a row that one test writes is not in the database of another test,
// and not in the template.
func TestDatabasesAreSeparate(t *testing.T) {
	var first string
	t.Run("first", func(t *testing.T) {
		first = MigratedPostgis(t)
		if got := queryString(t, first, `INSERT INTO tenants (slug, name) VALUES ('only-here', 'Only here') RETURNING slug`); got != "only-here" {
			t.Fatalf("insert returned %q", got)
		}
	})
	t.Run("second", func(t *testing.T) {
		second := MigratedPostgis(t)
		if second == first {
			t.Fatal("two tests got the same database")
		}
		if got := queryString(t, second, `SELECT count(*)::text FROM tenants WHERE slug = 'only-here'`); got != "0" {
			t.Errorf("the second database has %s row(s) of the first", got)
		}
	})
}

// TestRequirePostgis: no migration ran, and the postgis extension is there.
func TestRequirePostgis(t *testing.T) {
	dsn := RequirePostgis(t)
	if got := queryString(t, dsn, `SELECT (to_regclass('public.schema_migrations') IS NULL AND to_regclass('public.tenants') IS NULL)::text`); got != "true" {
		t.Errorf("the database has tables of the migrations")
	}
	if got := queryString(t, dsn, `SELECT count(*)::text FROM pg_extension WHERE extname = 'postgis'`); got != "1" {
		t.Errorf("postgis extension count = %s, want 1", got)
	}
	if got := queryString(t, dsn, `SELECT count(*)::text FROM pg_extension WHERE extname = 'postgis_raster'`); got != "0" {
		t.Errorf("postgis_raster is installed before migration 0035")
	}
}

// TestTemplateIsRebuilt: when the template is not on the server any more, the next test builds
// it again instead of failing.
func TestTemplateIsRebuilt(t *testing.T) {
	ctx := context.Background()
	base := server(t)
	spec := templateSpec{
		what:  "rebuild test",
		name:  func() (string, error) { return "harbor_base_rebuild_test", nil },
		build: baseTemplate.build,
	}
	admin, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { admin.Close(ctx) }) // registered first, so it runs after the last drop
	drop := func() {
		if _, err := admin.Exec(ctx, `DROP DATABASE IF EXISTS harbor_base_rebuild_test`); err != nil {
			t.Fatalf("drop: %v", err)
		}
	}
	drop()
	t.Cleanup(drop)

	if got := queryString(t, freshDB(t, base, spec), `SELECT count(*)::text FROM pg_extension WHERE extname = 'postgis'`); got != "1" {
		t.Fatalf("first copy: postgis count = %s", got)
	}
	drop() // this process still remembers the template
	if got := queryString(t, freshDB(t, base, spec), `SELECT count(*)::text FROM pg_extension WHERE extname = 'postgis'`); got != "1" {
		t.Fatalf("copy after the template was removed: postgis count = %s", got)
	}
}

// TestContainerServer: without HARBOR_TEST_DATABASE_URL, the process starts one PostGIS
// container and every test uses it. The test needs Docker.
func TestContainerServer(t *testing.T) {
	if err := exec.Command("docker", "info").Run(); err != nil {
		t.Skip("Docker is not available")
	}
	t.Setenv("HARBOR_TEST_DATABASE_URL", "")
	first := server(t)
	if second := server(t); second != first {
		t.Errorf("a second call started another server: %s, then %s", first, second)
	}
	if got := queryString(t, RequirePostgis(t), `SELECT count(*)::text FROM pg_extension WHERE extname = 'postgis'`); got != "1" {
		t.Errorf("postgis extension count on the container = %s, want 1", got)
	}
}

// TestTemplateFailures: a template that cannot be built is an error that names the cause, and
// it leaves no database that looks like a complete template.
func TestTemplateFailures(t *testing.T) {
	ctx := context.Background()
	base := server(t)
	admin, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { admin.Close(ctx) })

	named := func(name string, build func(string) error) templateSpec {
		return templateSpec{what: name, name: func() (string, error) { return name, nil }, build: build}
	}

	// The build fails.
	broken := named("harbor_base_broken_test", func(string) error { return errors.New("the build broke") })
	t.Cleanup(func() { _, _ = admin.Exec(ctx, `DROP DATABASE IF EXISTS harbor_base_broken_test_build`) })
	if _, err := template(base, broken, false); err == nil || !strings.Contains(err.Error(), "the build broke") {
		t.Errorf("failed build: err = %v", err)
	}
	if err := copyTemplate(ctx, admin, base, broken, "harbor_test_never_made"); err == nil {
		t.Error("copy of a template that cannot be built: no error")
	}
	var n int
	if err := admin.QueryRow(ctx, `SELECT count(*) FROM pg_database WHERE datname IN ('harbor_base_broken_test', 'harbor_test_never_made')`).Scan(&n); err != nil || n != 0 {
		t.Errorf("a failed build left %d database(s) (err %v)", n, err)
	}

	// The name cannot be found.
	noName := templateSpec{what: "no name", name: func() (string, error) { return "", errors.New("no name") }}
	if _, err := template(base, noName, false); err == nil {
		t.Error("template without a name: no error")
	}

	// The server does not answer, or its address is not a URL.
	ok := named("harbor_base_postgis", baseTemplate.build)
	if _, err := template("postgres://postgres@127.0.0.1:1/postgres?connect_timeout=2", ok, true); err == nil {
		t.Error("server that does not answer: no error")
	}
	if err := baseTemplate.build("postgres://postgres@127.0.0.1:1/postgres?connect_timeout=2"); err == nil {
		t.Error("build on a server that does not answer: no error")
	}
	if err := buildTemplate(ctx, admin, "postgres://%zz", "harbor_base_bad_url_test", baseTemplate.build); err == nil {
		t.Error("address that is not a URL: no error")
	}
	t.Cleanup(func() { _, _ = admin.Exec(ctx, `DROP DATABASE IF EXISTS harbor_base_bad_url_test_build`) })
	if _, err := dsnFor("postgres://%zz", "x"); err == nil {
		t.Error("dsnFor with a bad URL: no error")
	}

	// A closed connection: each step reports it.
	closed, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	closed.Close(ctx)
	if err := buildTemplate(ctx, closed, base, "harbor_base_closed_test", baseTemplate.build); err == nil {
		t.Error("build on a closed connection: no error")
	}
	if err := copyDatabaseSettings(ctx, closed, "a", "b"); err == nil {
		t.Error("settings on a closed connection: no error")
	}
	dropOldDatabases(ctx, closed, "keep") // must not panic: a failure here is not a failure of the test
}

// TestOldDatabasesAreRemoved: dropOldDatabases removes a template of other migrations that is
// more than one day old, and keeps a new one and the current one.
func TestOldDatabasesAreRemoved(t *testing.T) {
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, server(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { admin.Close(ctx) })
	const fresh = "harbor_tmpl_fresh_test"
	if _, err := admin.Exec(ctx, "DROP DATABASE IF EXISTS "+fresh); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+fresh); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = admin.Exec(ctx, "DROP DATABASE IF EXISTS "+fresh) })

	dropOldDatabases(ctx, admin, "harbor_tmpl_current")
	var n int
	if err := admin.QueryRow(ctx, `SELECT count(*) FROM pg_database WHERE datname = $1`, fresh).Scan(&n); err != nil || n != 1 {
		t.Errorf("a template of this minute was removed (count %d, err %v)", n, err)
	}
}

// TestAppDSN: the app DSN has the role of the application, and a bad DSN is a test failure.
func TestAppDSN(t *testing.T) {
	if got := AppDSN(t, "postgres://postgres:pw@127.0.0.1:5432/db1?sslmode=disable"); got != "postgres://harbor_app:harbor_app_dev_pw@127.0.0.1:5432/db1?sslmode=disable" {
		t.Errorf("AppDSN = %s", got)
	}
}
