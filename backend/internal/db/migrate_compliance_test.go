package db_test

import (
	"context"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// TestComplianceMigration applies 0101: Pete becomes a super user, the program names Arel and
// Pete and Menantic Aviation LLC, the down refuses while a record exists, then round-trips.
func TestComplianceMigration(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	m, closeM := depthMigrator(t, superDSN)
	defer closeM()
	if err := m.Migrate(100); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 100: %v", err)
	}
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var arel, pete string
	if err := pool.QueryRow(ctx, `INSERT INTO identities (email, status, is_platform_admin) VALUES ('arelenglish@gmail.com','active',true) RETURNING id::text`).Scan(&arel); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO identities (email, status) VALUES ('Peter.Whinn@gmail.com','active') RETURNING id::text`).Scan(&pete); err != nil {
		t.Fatal(err)
	}
	if err := m.Migrate(101); err != nil {
		t.Fatalf("0101 up: %v", err)
	}
	var super bool
	if err := pool.QueryRow(ctx, `SELECT is_platform_admin FROM identities WHERE id=$1`, pete).Scan(&super); err != nil || !super {
		t.Fatalf("Pete is not a super user: %v %v", super, err)
	}
	var entity, responsible, backup string
	if err := pool.QueryRow(ctx, `SELECT legal_entity, responsible_identity_id::text, backup_identity_id::text FROM compliance_program`).
		Scan(&entity, &responsible, &backup); err != nil {
		t.Fatal(err)
	}
	if entity != "Menantic Aviation LLC" || responsible != arel || backup != pete {
		t.Fatalf("program: %q %s %s", entity, responsible, backup)
	}
	var audits int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log WHERE action='platform.super_user.grant' AND detail->>'identityId'=$1`, pete).Scan(&audits); err != nil || audits != 1 {
		t.Fatalf("grant audit rows: %d %v", audits, err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO compliance_reviews (reviewed_on, next_review_on) VALUES ('2026-11-02','2027-11-02')`); err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err == nil {
		t.Fatal("0101 down must refuse while a compliance record exists")
	}
	if err := m.Force(101); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM compliance_reviews`); err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err != nil {
		t.Fatalf("0101 down: %v", err)
	}
	var has bool
	if err := pool.QueryRow(ctx, `SELECT to_regclass('compliance_program') IS NOT NULL`).Scan(&has); err != nil || has {
		t.Fatal("down must drop the compliance tables")
	}
	if err := m.Steps(1); err != nil {
		t.Fatalf("0101 up again: %v", err)
	}
}
