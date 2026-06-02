package spatial_test

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// TestMooringRLSIsolation proves a tenant can neither read nor write another tenant's
// spatial rows even with an unscoped query.
func TestMooringRLSIsolation(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatal(err)
	}
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer superPool.Close()

	var tenantA, tenantB uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('a','A') RETURNING id`).Scan(&tenantA); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('b','B') RETURNING id`).Scan(&tenantB); err != nil {
		t.Fatal(err)
	}
	for _, tid := range []uuid.UUID{tenantA, tenantB} {
		if _, err := superPool.Exec(ctx, fmt.Sprintf(
			`INSERT INTO moorings (tenant_id, geom) VALUES ('%s', ST_GeomFromText('POINT(-70.18 42.05)',4326))`, tid)); err != nil {
			t.Fatal(err)
		}
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	defer appPool.Close()
	store := db.NewStore(appPool)

	// (1) Scoped to A, the unscoped ListMoorings returns only A's mooring.
	var count int
	if err := store.WithTenantTx(ctx, tenantA, func(q *gen.Queries) error {
		rows, e := q.ListMoorings(ctx)
		count = len(rows)
		return e
	}); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("RLS leak: expected 1 mooring for tenant A, got %d", count)
	}

	// (2) Scoped to A, inserting a mooring for tenant B is rejected by WITH CHECK.
	err = store.WithTenantTx(ctx, tenantA, func(q *gen.Queries) error {
		_, e := q.CreateMooring(ctx, gen.CreateMooringParams{
			TenantID: tenantB,
			Geom:     `{"type":"Point","coordinates":[-70.18,42.05]}`,
			Status:   "available",
		})
		return e
	})
	if err == nil || (!strings.Contains(strings.ToLower(err.Error()), "row-level security") &&
		!strings.Contains(strings.ToLower(err.Error()), "policy")) {
		t.Fatalf("expected RLS violation inserting cross-tenant mooring, got %v", err)
	}
}
