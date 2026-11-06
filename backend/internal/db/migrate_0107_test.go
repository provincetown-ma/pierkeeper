package db_test

import (
	"context"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// slugsAfter0107 migrates a fresh database to 106, inserts the given slugs, steps up to 107
// and returns the slugs, sorted. It then steps down once to check that down runs.
func slugsAfter0107(t *testing.T, insert ...string) string {
	t.Helper()
	ctx := context.Background()
	dsn := testutil.RequirePostgis(t)
	m, closeM := depthMigrator(t, dsn)
	defer closeM()
	if err := m.Migrate(106); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 106: %v", err)
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	for _, s := range insert {
		if _, err := pool.Exec(ctx, `INSERT INTO tenants (slug,name) VALUES ($1,'T')`, s); err != nil {
			t.Fatal(err)
		}
	}
	if err := m.Steps(1); err != nil {
		t.Fatalf("up to 107: %v", err)
	}
	var got string
	if err := pool.QueryRow(ctx, `SELECT string_agg(slug, ',' ORDER BY slug) FROM tenants`).Scan(&got); err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err != nil {
		t.Fatalf("down from 107: %v", err)
	}
	return got
}

// Migration 0107 renames ptown to provincetown when the new slug is free.
func TestMigration0107RenamesPtown(t *testing.T) {
	if got := slugsAfter0107(t, "ptown"); got != "provincetown" {
		t.Fatalf("slugs = %q, want provincetown", got)
	}
}

// Migration 0107 changes nothing when both slugs exist (production-like data).
func TestMigration0107KeepsBothWhenTargetExists(t *testing.T) {
	if got := slugsAfter0107(t, "ptown", "provincetown"); got != "provincetown,ptown" {
		t.Fatalf("slugs = %q, want provincetown,ptown", got)
	}
}
