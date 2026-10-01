package api_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// seedInventory inserts a root group and n units under it for a tenant, as the superuser
// (bypasses RLS). It returns the root id and the unit ids in order. Older e2e tests use it
// to build the places a permit type sells; the inventory API itself is tested in
// inventory_e2e_test.go. The units are named "Spot 1" … "Spot n".
func seedInventory(t *testing.T, superPool *pgxpool.Pool, tenantID uuid.UUID, rootName string, n int) (uuid.UUID, []uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	root := uuid.New()
	if _, err := superPool.Exec(ctx,
		`INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, position)
		 VALUES ($1, $2, NULL, $1, ARRAY[$1::uuid], 'group', $3, 0)`, root, tenantID, rootName); err != nil {
		t.Fatalf("seed inventory root: %v", err)
	}
	units := make([]uuid.UUID, 0, n)
	for i := 1; i <= n; i++ {
		u := uuid.New()
		if _, err := superPool.Exec(ctx,
			`INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, position, geom)
			 VALUES ($1, $2, $3, $3, ARRAY[$3::uuid, $1::uuid], 'unit', $4, $5,
			         ST_SetSRID(ST_MakePoint(-70.18, 42.05), 4326))`,
			u, tenantID, root, fmt.Sprintf("Spot %d", i), i); err != nil {
			t.Fatalf("seed inventory unit %d: %v", i, err)
		}
		units = append(units, u)
	}
	return root, units
}

// decodeStatus checks the status code and decodes the JSON body into v.
func decodeStatus(t *testing.T, r *http.Response, want int, v any) {
	t.Helper()
	defer r.Body.Close()
	if r.StatusCode != want {
		t.Fatalf("status = %d, want %d", r.StatusCode, want)
	}
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		t.Fatalf("decode: %v", err)
	}
}
