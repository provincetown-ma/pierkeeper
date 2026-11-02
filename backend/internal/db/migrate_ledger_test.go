package db_test

import (
	"context"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// The migration ledger records each migration that ran. RunMigrations refuses to continue
// when a migration older than the database's version never ran: that is how 0097 and 0098
// were skipped on staging (October 27 to November 2, 2026), and any feature can break that way.
func TestMigrationLedger(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	ledger := func() (n int, applied int) {
		t.Helper()
		if err := pool.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE how='applied') FROM schema_migration_ledger`).Scan(&n, &applied); err != nil {
			t.Fatal(err)
		}
		return n, applied
	}
	latest := int(latestMigration(t))

	// A new database: every migration runs, and each is recorded as applied.
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatal(err)
	}
	if n, applied := ledger(); n != countMigrations(t) || applied != n {
		t.Fatalf("ledger after a fresh run: %d rows, %d applied, want %d", n, applied, countMigrations(t))
	}
	var max int
	if err := pool.QueryRow(ctx, `SELECT max(version) FROM schema_migration_ledger`).Scan(&max); err != nil || max != latest {
		t.Fatalf("latest in ledger: %d %v", max, err)
	}

	// A second run changes nothing.
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("second run: %v", err)
	}

	// A database from before the ledger (staging, production): the first run records the
	// migrations up to its version as the baseline.
	if _, err := pool.Exec(ctx, `DROP TABLE schema_migration_ledger`); err != nil {
		t.Fatal(err)
	}
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("baseline run: %v", err)
	}
	if n, applied := ledger(); n != countMigrations(t) || applied != 0 {
		t.Fatalf("baseline ledger: %d rows, %d applied", n, applied)
	}

	// The skipped case: the database is at the latest version, but 0097 and 0098 never ran
	// (they arrived after a higher migration). The run stops and names them.
	if _, err := pool.Exec(ctx, `DELETE FROM schema_migration_ledger WHERE version IN (97, 98)`); err != nil {
		t.Fatal(err)
	}
	err = db.RunMigrations(superDSN)
	if err == nil {
		t.Fatal("a skipped migration must stop the run")
	}
	for _, want := range []string{"0097", "0098", "never ran", "renumber"} {
		if !strings.Contains(strings.ToLower(err.Error()), want) {
			t.Fatalf("the error must say %q: %v", want, err)
		}
	}
	// Nothing was recorded by the refused run.
	if n, _ := ledger(); n != countMigrations(t)-2 {
		t.Fatalf("a refused run changed the ledger: %d rows", n)
	}
}
