package db_test

import (
	"context"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// Migration 0068 adds charges.reraised_from: the refunded line that an owed line replaces
// when a refund leaves the permit active. The column is nullable (every other charge has
// none) and the down migration removes it.
func TestMigration0068ReraisedFrom(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)

	m, sqlDB := newMigrator(t, superDSN)
	defer sqlDB.Close()
	if err := m.Migrate(68); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 68: %v", err)
	}
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("pool: %v", err)
	}
	defer pool.Close()

	count := func() int {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns
			WHERE table_name = 'charges' AND column_name = 'reraised_from' AND is_nullable = 'YES'`).Scan(&n); err != nil {
			t.Fatalf("column: %v", err)
		}
		return n
	}
	if count() != 1 {
		t.Fatal("charges.reraised_from must exist and be nullable")
	}
	if err := m.Migrate(67); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("down to 67: %v", err)
	}
	if count() != 0 {
		t.Fatal("the down migration must drop reraised_from")
	}
}

// Migration 0069 adds payments.applied_cents: the part of an invoice a payment pays. It is
// nullable (NULL = the whole balance, every older payment), positive when set, and the down
// migration removes it.
func TestMigration0069AppliedCents(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	m, sqlDB := newMigrator(t, superDSN)
	defer sqlDB.Close()
	if err := m.Migrate(69); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 69: %v", err)
	}
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("pool: %v", err)
	}
	defer pool.Close()
	count := func() int {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns
			WHERE table_name = 'payments' AND column_name = 'applied_cents' AND is_nullable = 'YES'`).Scan(&n); err != nil {
			t.Fatalf("column: %v", err)
		}
		return n
	}
	if count() != 1 {
		t.Fatal("payments.applied_cents must exist and be nullable")
	}
	if err := m.Migrate(68); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("down to 68: %v", err)
	}
	if count() != 0 {
		t.Fatal("the down migration must drop applied_cents")
	}
}

// Migration 0070 adds payments.card_brand and card_last4 (nullable), and the down removes them.
func TestMigration0070CardDetails(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	m, sqlDB := newMigrator(t, superDSN)
	defer sqlDB.Close()
	if err := m.Migrate(70); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 70: %v", err)
	}
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("pool: %v", err)
	}
	defer pool.Close()
	count := func() int {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns
			WHERE table_name = 'payments' AND column_name IN ('card_brand','card_last4') AND is_nullable = 'YES'`).Scan(&n); err != nil {
			t.Fatalf("columns: %v", err)
		}
		return n
	}
	if count() != 2 {
		t.Fatal("payments.card_brand and card_last4 must exist and be nullable")
	}
	if err := m.Migrate(69); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("down to 69: %v", err)
	}
	if count() != 0 {
		t.Fatal("the down migration must drop the card columns")
	}
}
