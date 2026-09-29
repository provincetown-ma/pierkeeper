package db_test

import (
	"context"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// Migration 0071 adds payments.channel (online|offline) and ach_failed_at, and widens the
// method and status checks for bank payments. The backfill marks every card payment as
// online and every other payment as offline. The one-pending-attempt index and the charge
// guard then key on the channel. The down migration refuses while a bank or processing
// payment exists, because the old schema cannot hold it.
func TestMigration0071PaymentsChannel(t *testing.T) {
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

	var tenantID, holderID, invoiceID string
	if err := pool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('chan','chan') RETURNING id`).Scan(&tenantID); err != nil {
		t.Fatalf("tenant: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`WITH ident AS (INSERT INTO identities (email,status) VALUES ('chan@example.com','active') RETURNING id)
		 INSERT INTO users (tenant_id,identity_id,email,role)
		 SELECT $1,id,'chan@example.com','user' FROM ident RETURNING id`, tenantID).Scan(&holderID); err != nil {
		t.Fatalf("holder: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`INSERT INTO invoices (tenant_id,invoice_number,holder_user_id) VALUES ($1,1,$2) RETURNING id`,
		tenantID, holderID).Scan(&invoiceID); err != nil {
		t.Fatalf("invoice: %v", err)
	}
	var cardID, cashID string
	if err := pool.QueryRow(ctx,
		`INSERT INTO payments (tenant_id,holder_user_id,amount_cents,method,status,stripe_payment_intent_id)
		 VALUES ($1,$2,1000,'card','succeeded','pi_chan') RETURNING id`, tenantID, holderID).Scan(&cardID); err != nil {
		t.Fatalf("card payment: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`INSERT INTO payments (tenant_id,holder_user_id,amount_cents,method,status)
		 VALUES ($1,$2,500,'cash','succeeded') RETURNING id`, tenantID, holderID).Scan(&cashID); err != nil {
		t.Fatalf("cash payment: %v", err)
	}

	if err := m.Migrate(71); err != nil {
		t.Fatalf("migrate to 71: %v", err)
	}
	channelOf := func(id string) string {
		var c string
		if err := pool.QueryRow(ctx, `SELECT channel FROM payments WHERE id=$1`, id).Scan(&c); err != nil {
			t.Fatalf("channel of %s: %v", id, err)
		}
		return c
	}
	if c := channelOf(cardID); c != "online" {
		t.Fatalf("card payment channel = %q, want online", c)
	}
	if c := channelOf(cashID); c != "offline" {
		t.Fatalf("cash payment channel = %q, want offline", c)
	}
	achColumn := func() int {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns
			WHERE table_name = 'payments' AND column_name IN ('ach_failed_at','channel')`).Scan(&n); err != nil {
			t.Fatalf("columns: %v", err)
		}
		return n
	}
	if achColumn() != 2 {
		t.Fatal("payments.channel and ach_failed_at must exist")
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO payments (tenant_id,holder_user_id,amount_cents,method,channel,status)
		 VALUES ($1,$2,1000,'card','sideways','pending')`, tenantID, holderID); err == nil {
		t.Fatal("an unknown channel must be refused")
	}

	// A bank payment is an online attempt: the one-pending-attempt index covers it.
	var bankID string
	if err := pool.QueryRow(ctx,
		`INSERT INTO payments (tenant_id,holder_user_id,amount_cents,method,channel,status,checkout_invoice_id)
		 VALUES ($1,$2,1000,'us_bank_account','online','pending',$3) RETURNING id`,
		tenantID, holderID, invoiceID).Scan(&bankID); err != nil {
		t.Fatalf("pending bank payment: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO payments (tenant_id,holder_user_id,amount_cents,method,channel,status,checkout_invoice_id)
		 VALUES ($1,$2,1000,'card','online','pending',$3)`, tenantID, holderID, invoiceID); err == nil {
		t.Fatal("a second pending online attempt on one invoice must violate the unique index")
	}
	// The charge guard also keys on the channel: a pending bank attempt freezes the line.
	var chargeID string
	if err := pool.QueryRow(ctx,
		`INSERT INTO charges (tenant_id,holder_user_id,kind,invoice_id,description,amount_cents,gl_code)
		 VALUES ($1,$2,'manual',$3,'Channel probe',1000,'4000-X') RETURNING id`,
		tenantID, holderID, invoiceID).Scan(&chargeID); err != nil {
		t.Fatalf("charge: %v", err)
	}
	// The trigger watches UPDATE and DELETE, so the insert passes; a change does not.
	if _, err := pool.Exec(ctx, `UPDATE charges SET status='void' WHERE id=$1`, chargeID); err == nil {
		t.Fatal("a pending bank attempt must freeze its invoice's charges")
	}
	// Clearing is the new status.
	if _, err := pool.Exec(ctx, `UPDATE payments SET status='processing' WHERE id=$1`, bankID); err != nil {
		t.Fatalf("processing status: %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE charges SET status='void' WHERE id=$1`, chargeID); err != nil {
		t.Fatalf("a processing payment is not a pending attempt: %v", err)
	}
	// An offline 'card' row is not an online attempt, so it freezes nothing.
	if _, err := pool.Exec(ctx,
		`INSERT INTO payments (tenant_id,holder_user_id,amount_cents,method,channel,status,checkout_invoice_id)
		 VALUES ($1,$2,1000,'card','offline','pending',$3)`, tenantID, holderID, invoiceID); err != nil {
		t.Fatalf("offline pending row: %v", err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM charges WHERE id=$1`, chargeID); err != nil {
		t.Fatalf("an offline row must not freeze the charge: %v", err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM payments WHERE channel='offline' AND status='pending'`); err != nil {
		t.Fatalf("clean offline row: %v", err)
	}

	// The down migration refuses while a bank or processing payment exists.
	if err := m.Migrate(70); err == nil {
		t.Fatal("the down migration must refuse while a bank payment exists")
	}
	if err := m.Force(71); err != nil {
		t.Fatalf("clear the expected dirty state: %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE payments SET method='card' WHERE id=$1`, bankID); err != nil {
		t.Fatalf("make it a card row: %v", err)
	}
	if err := m.Migrate(70); err == nil {
		t.Fatal("the down migration must refuse while a processing payment exists")
	}
	if err := m.Force(71); err != nil {
		t.Fatalf("clear the expected dirty state: %v", err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM payments WHERE id=$1`, bankID); err != nil {
		t.Fatalf("remove the processing row: %v", err)
	}
	if err := m.Migrate(70); err != nil {
		t.Fatalf("down to 70: %v", err)
	}
	if achColumn() != 0 {
		t.Fatal("the down migration must drop channel and ach_failed_at")
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO payments (tenant_id,holder_user_id,amount_cents,method,status)
		 VALUES ($1,$2,1,'us_bank_account','succeeded')`, tenantID, holderID); err == nil {
		t.Fatal("after the down migration, us_bank_account must be refused again")
	}
	// The restored 0064 index keys on method = 'card' again.
	if _, err := pool.Exec(ctx,
		`INSERT INTO payments (tenant_id,holder_user_id,amount_cents,method,status,checkout_invoice_id)
		 VALUES ($1,$2,1000,'card','pending',$3)`, tenantID, holderID, invoiceID); err != nil {
		t.Fatalf("first pending card attempt after down: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO payments (tenant_id,holder_user_id,amount_cents,method,status,checkout_invoice_id)
		 VALUES ($1,$2,1000,'card','pending',$3)`, tenantID, holderID, invoiceID); err == nil {
		t.Fatal("the restored index must refuse a second pending card attempt")
	}
}
