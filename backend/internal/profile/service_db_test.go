package profile_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/profile"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// TestProfileSeedAndSchema proves SeedDefaults seeds the 4 built-in profile fields (idempotent),
// SaveSchema atomically replaces them while preserving built-in integrity (requirement editable,
// dropped built-ins re-added), and SaveProfile validates + merges + syncs display_name +
// clears the conditional flag once the profile is complete.
func TestProfileSeedAndSchema(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("migrations: %v", err)
	}
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	defer superPool.Close()

	var tid, userID, identityID uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('profile-seed','Profile Seed') RETURNING id`).Scan(&tid); err != nil {
		t.Fatalf("seed tenant: %v", err)
	}
	// Profile is GLOBAL (identity-owned): an identity + a membership linking it to the tenant.
	if err := superPool.QueryRow(ctx,
		`INSERT INTO identities (email,status) VALUES ('u@p.test','active') RETURNING id`).Scan(&identityID); err != nil {
		t.Fatalf("seed identity: %v", err)
	}
	if err := superPool.QueryRow(ctx,
		`INSERT INTO users (tenant_id,identity_id,email,role,status) VALUES ($1,$2,'u@p.test','user','active') RETURNING id`, tid, identityID).Scan(&userID); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	// A permit type + a conditional active permit for this user, to assert ProfileComplete clears it.
	var ptID uuid.UUID
	if err := superPool.QueryRow(ctx,
		`WITH g AS (
		   INSERT INTO gl_codes (tenant_id, code) VALUES ($1,'4100')
		   ON CONFLICT (tenant_id, code) DO UPDATE SET code = EXCLUDED.code RETURNING id
		 )
		 INSERT INTO permit_types (tenant_id,name,slug,description,price_cents,gl_code_id,active,billing_period,spatial_mode)
		 SELECT $1,'Kayak rack','kayak-rack','',0,g.id,'t','annual','none' FROM g RETURNING id`, tid).Scan(&ptID); err != nil {
		t.Fatalf("seed permit type: %v", err)
	}
	if _, err := superPool.Exec(ctx,
		`INSERT INTO permits (tenant_id,permit_type_id,holder_user_id,permit_number,status,conditional)
		 VALUES ($1,$2,$3,'P-1','active',true)`, tid, ptID, userID); err != nil {
		t.Fatalf("seed conditional permit: %v", err)
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatalf("app pool: %v", err)
	}
	defer appPool.Close()
	svc := profile.NewService(db.NewStore(appPool))

	// SeedDefaults: 4 built-ins, idempotent.
	if err := svc.SeedDefaults(ctx, tid); err != nil {
		t.Fatalf("seed: %v", err)
	}
	if err := svc.SeedDefaults(ctx, tid); err != nil {
		t.Fatalf("re-seed: %v", err)
	}
	flds, builtIns, err := svc.GetSchema(ctx, tid)
	if err != nil {
		t.Fatalf("get schema: %v", err)
	}
	if len(flds) != 4 || len(builtIns) != 4 {
		t.Fatalf("want 4 seeded + 4 catalog, got %d / %d", len(flds), len(builtIns))
	}

	// SaveSchema: drop everything; built-ins must be re-added.
	saved, err := svc.SaveSchema(ctx, tid, nil)
	if err != nil {
		t.Fatalf("save empty schema: %v", err)
	}
	if len(saved) != 4 {
		t.Fatalf("after dropping all, want 4 built-ins re-added, got %d", len(saved))
	}

	// SaveProfile: incomplete (no mailing_address) → ErrBadRequest. Keyed by IDENTITY.
	if _, err := svc.SaveProfile(ctx, tid, identityID, map[string]any{"full_name": "Cap"}); err == nil {
		t.Fatalf("expected validation error for incomplete profile")
	}
	if conditionalCount(ctx, t, superPool, userID) != 1 {
		t.Fatalf("conditional permit should remain after failed save")
	}

	// SaveProfile: complete → identity display_name synced + conditional cleared (at this tenant).
	full := map[string]any{"street": "1 Main St", "city": "Provincetown", "state": "MA", "zip": "02657"}
	merged, err := svc.SaveProfile(ctx, tid, identityID, map[string]any{"full_name": "Cap Ahab", "mailing_address": full})
	if err != nil {
		t.Fatalf("save complete: %v", err)
	}
	if merged["full_name"] != "Cap Ahab" {
		t.Fatalf("merged: %+v", merged)
	}
	var dn string
	if err := superPool.QueryRow(ctx, `SELECT display_name FROM identities WHERE id=$1`, identityID).Scan(&dn); err != nil {
		t.Fatalf("read identity display_name: %v", err)
	}
	if dn != "Cap Ahab" {
		t.Fatalf("identity display_name not synced: %q", dn)
	}
	// And the global profile values live on the identity.
	var pv string
	if err := superPool.QueryRow(ctx, `SELECT profile_values->>'full_name' FROM identities WHERE id=$1`, identityID).Scan(&pv); err != nil {
		t.Fatalf("read identity profile_values: %v", err)
	}
	if pv != "Cap Ahab" {
		t.Fatalf("global profile_values not stored on identity: %q", pv)
	}
	if conditionalCount(ctx, t, superPool, userID) != 0 {
		t.Fatalf("conditional permit should be cleared once profile is complete")
	}
}

func conditionalCount(ctx context.Context, t *testing.T, pool *pgxpool.Pool, userID uuid.UUID) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM permits WHERE holder_user_id=$1 AND conditional`, userID).Scan(&n); err != nil {
		t.Fatalf("count conditional: %v", err)
	}
	return n
}
