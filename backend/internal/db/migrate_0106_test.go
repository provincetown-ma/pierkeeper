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

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/migrations"
)

// Migration 0106: identity_memberships() no longer joins tenant_domains (Postgres does not
// track that dependency, so the drop alone would leave a function that fails at runtime);
// then tenant_domains and auth_handoff_tokens are dropped. Down restores all three.
func TestMigration0106OneHost(t *testing.T) {
	ctx := context.Background()
	dsn := testutil.RequirePostgis(t)
	if err := db.RunMigrations(dsn); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	exists := func(table string) bool {
		var ok bool
		_ = pool.QueryRow(ctx, `SELECT to_regclass($1) IS NOT NULL`, table).Scan(&ok)
		return ok
	}
	if exists("tenant_domains") || exists("auth_handoff_tokens") {
		t.Fatal("the tables must be gone after 0106")
	}

	// The function works without the join and returns slug, not host.
	var tenant, identity string
	if err := pool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('m106','M') RETURNING id`).Scan(&tenant); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO identities (email,status) VALUES ('m106@x.io','active') RETURNING id`).Scan(&identity); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO users (tenant_id,identity_id,email,role) VALUES ($1,$2,'m106@x.io','user')`, tenant, identity); err != nil {
		t.Fatal(err)
	}
	var slug, role string
	if err := pool.QueryRow(ctx, `SELECT slug, role FROM identity_memberships($1)`, identity).Scan(&slug, &role); err != nil {
		t.Fatalf("identity_memberships: %v", err)
	}
	if slug != "m106" || role != "user" {
		t.Fatalf("got %s %s", slug, role)
	}

	// Down restores the tables and the old function shape; up again works.
	sqlDB, err := sql.Open("pgx", dsn)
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
	if err := m.Steps(-1); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("down: %v", err)
	}
	if !exists("tenant_domains") || !exists("auth_handoff_tokens") {
		t.Fatal("down must recreate the tables")
	}
	if _, err := pool.Exec(ctx, `SELECT host FROM identity_memberships($1)`, identity); err != nil {
		t.Fatalf("down must restore the host column: %v", err)
	}
	if err := m.Steps(1); err != nil {
		t.Fatalf("up again: %v", err)
	}
}
