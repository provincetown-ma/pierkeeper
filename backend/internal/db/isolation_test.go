package db_test

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	tcpostgres "github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/testcontainers/testcontainers-go/wait"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// appDSN rewrites a superuser DSN to connect as the non-superuser harbor_app role.
func appDSN(t *testing.T, superDSN string) string {
	u, err := url.Parse(superDSN)
	if err != nil {
		t.Fatalf("parse dsn: %v", err)
	}
	u.User = url.UserPassword("harbor_app", "harbor_app_dev_pw")
	return u.String()
}

func startPostgis(t *testing.T) (superDSN string) {
	t.Helper()
	ctx := context.Background()
	c, err := tcpostgres.Run(ctx, "postgis/postgis:16-3.4",
		tcpostgres.WithDatabase("harbor"),
		tcpostgres.WithUsername("postgres"),
		tcpostgres.WithPassword("postgres"),
		testcontainers.WithWaitStrategy(
			wait.ForLog("database system is ready to accept connections").
				WithOccurrence(2).WithStartupTimeout(90*time.Second)),
	)
	if err != nil {
		t.Fatalf("start container: %v", err)
	}
	t.Cleanup(func() { _ = c.Terminate(ctx) })
	dsn, err := c.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		t.Fatalf("conn string: %v", err)
	}
	return dsn
}

func TestCrossTenantIsolation(t *testing.T) {
	ctx := context.Background()
	superDSN := startPostgis(t)

	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("migrations: %v", err)
	}

	// Seed as superuser (bypasses RLS — privileged path, as per spec §4).
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	defer superPool.Close()

	var tenantA, tenantB uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug, name) VALUES ('ptown','Provincetown') RETURNING id`).Scan(&tenantA); err != nil {
		t.Fatalf("seed A: %v", err)
	}
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug, name) VALUES ('gloucester','Gloucester') RETURNING id`).Scan(&tenantB); err != nil {
		t.Fatalf("seed B: %v", err)
	}
	if _, err := superPool.Exec(ctx,
		`INSERT INTO tenant_domains (tenant_id, hostname, is_primary) VALUES ($1,'gloucester.localhost',true)`,
		tenantB); err != nil {
		t.Fatalf("seed domain B: %v", err)
	}
	if _, err := superPool.Exec(ctx,
		`INSERT INTO users (tenant_id, email, role) VALUES ($1,'a@ptown.test','boater'),($2,'b@gloucester.test','boater')`,
		tenantA, tenantB); err != nil {
		t.Fatalf("seed users: %v", err)
	}

	// Runtime app pool: non-superuser, RLS applies.
	appPool, err := pgxpool.New(ctx, appDSN(t, superDSN))
	if err != nil {
		t.Fatalf("app pool: %v", err)
	}
	defer appPool.Close()
	store := db.NewStore(appPool)

	// (1) Unscoped SELECT returns only tenant A's rows when scoped to A.
	var aEmails []string
	if err := store.WithTenantTx(ctx, tenantA, func(q *gen.Queries) error {
		rows, err := q.ListUsers(ctx)
		if err != nil {
			return err
		}
		for _, r := range rows {
			aEmails = append(aEmails, r.Email)
		}
		return nil
	}); err != nil {
		t.Fatalf("scoped read A: %v", err)
	}
	if len(aEmails) != 1 || aEmails[0] != "a@ptown.test" {
		t.Fatalf("RLS leak: expected only a@ptown.test, got %v", aEmails)
	}

	// (2) WITH CHECK rejects inserting a row for tenant B while scoped to A.
	err = store.WithTenantTx(ctx, tenantA, func(q *gen.Queries) error {
		_, e := q.CreateUser(ctx, gen.CreateUserParams{
			TenantID: tenantB, // forging another tenant's id
			Email:    "intruder@evil.test",
			Role:     "boater",
		})
		return e
	})
	if err == nil {
		t.Fatal("expected WITH CHECK violation inserting cross-tenant row, got nil")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "row-level security") &&
		!strings.Contains(strings.ToLower(err.Error()), "policy") {
		t.Fatalf("expected RLS violation, got: %v", err)
	}

	// (3) Scoped to B, the same unscoped SELECT returns only B's rows.
	var bCount int
	if err := store.WithTenantTx(ctx, tenantB, func(q *gen.Queries) error {
		rows, e := q.ListUsers(ctx)
		bCount = len(rows)
		return e
	}); err != nil {
		t.Fatalf("scoped read B: %v", err)
	}
	if bCount != 1 {
		t.Fatalf("expected exactly 1 row for tenant B, got %d", bCount)
	}
}
