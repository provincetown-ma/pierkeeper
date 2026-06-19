package spatial_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/spatial"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

func TestGetMapAssemblyAndVisibility(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	var tid, ownerID uuid.UUID
	must := func(e error) {
		if e != nil {
			t.Fatal(e)
		}
	}
	must(pool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('m','M') RETURNING id`).Scan(&tid))
	// The owner's display name lives on the GLOBAL identity (migration 0054 dropped users.display_name).
	must(pool.QueryRow(ctx, fmt.Sprintf(`WITH i AS (INSERT INTO identities (email,status,display_name) VALUES ('owner@m.test','active','Olive Owner') RETURNING id)
		INSERT INTO users (tenant_id,identity_id,email,role,status) SELECT '%s', id, 'owner@m.test','user','active' FROM i RETURNING id`, tid)).Scan(&ownerID))
	for _, s := range []string{
		fmt.Sprintf(`INSERT INTO harbor_settings (tenant_id, ownership_visibility, center_lng, center_lat) VALUES ('%s','occupancy_only',-70.18,42.05)`, tid),
		fmt.Sprintf(`INSERT INTO harbors (tenant_id, name, geom) VALUES ('%s', 'Main', ST_Multi(ST_GeomFromText('POLYGON((-70.190 42.040,-70.170 42.040,-70.170 42.060,-70.190 42.060,-70.190 42.040))',4326)))`, tid),
		// restricted area overlapping the boundary (for approved-waters difference)
		fmt.Sprintf(`INSERT INTO restricted_areas (tenant_id, name, geom) VALUES ('%s','No Wake', ST_GeomFromText('POLYGON((-70.186 42.052,-70.184 42.052,-70.184 42.054,-70.186 42.054,-70.186 42.052))',4326))`, tid),
		// an assigned mooring owned by ownerID
		fmt.Sprintf(`INSERT INTO moorings (tenant_id, geom, status, owner_user_id, label) VALUES ('%s', ST_GeomFromText('POINT(-70.180 42.050)',4326),'assigned','%s','A1')`, tid, ownerID),
		// an EXPIRED mooring — hidden from the public map, visible to admins (slice 3b)
		fmt.Sprintf(`INSERT INTO moorings (tenant_id, geom, status, label) VALUES ('%s', ST_GeomFromText('POINT(-70.181 42.051)',4326),'expired','X1')`, tid),
	} {
		_, err := pool.Exec(ctx, s)
		must(err)
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	must(err)
	t.Cleanup(appPool.Close)
	svc := spatial.NewService(db.NewStore(appPool))

	// admin sees owner identity AND the hidden-status (expired) mooring (slice 3b).
	adminMap, err := svc.GetMap(ctx, tid, true)
	must(err)
	if len(adminMap.Moorings.Features) != 2 {
		t.Fatalf("admin should see both the assigned + the expired mooring, got %d", len(adminMap.Moorings.Features))
	}
	statuses := map[string]bool{}
	for _, f := range adminMap.Moorings.Features {
		statuses[fmt.Sprint(f.Properties["status"])] = true
	}
	if !statuses["expired"] {
		t.Fatalf("admin /map should include the expired mooring, got statuses %v", statuses)
	}
	// the assigned mooring (created first) carries owner identity for the admin.
	ap := adminMap.Moorings.Features[0].Properties
	if ap["ownerName"] != "Olive Owner" || ap["ownerUserId"] == nil {
		t.Fatalf("admin should see owner, got %v", ap)
	}
	if len(adminMap.Harbors.Features) != 1 || len(adminMap.ApprovedWaters) == 0 {
		t.Fatalf("expected 1 harbor + approvedWaters present, got harbors=%d", len(adminMap.Harbors.Features))
	}
	if len(adminMap.RestrictedAreas.Features) != 1 {
		t.Fatalf("expected 1 restricted area, got %d", len(adminMap.RestrictedAreas.Features))
	}

	// anonymous/boater (occupancy_only) sees occupancy but NOT identity, and NOT the
	// expired mooring (hidden from the public map — slice 3b).
	pubMap, err := svc.GetMap(ctx, tid, false)
	must(err)
	if len(pubMap.Moorings.Features) != 1 {
		t.Fatalf("public /map should hide the expired mooring (1 visible), got %d", len(pubMap.Moorings.Features))
	}
	for _, f := range pubMap.Moorings.Features {
		if fmt.Sprint(f.Properties["status"]) == "expired" {
			t.Fatalf("public /map must not include the expired mooring, got %v", f.Properties)
		}
	}
	pp := pubMap.Moorings.Features[0].Properties
	if _, hasName := pp["ownerName"]; hasName {
		t.Fatalf("public must not see ownerName under occupancy_only, got %v", pp)
	}
	if _, hasID := pp["ownerUserId"]; hasID {
		t.Fatalf("public must not see ownerUserId, got %v", pp)
	}
	if pp["occupied"] != true || pp["status"] != "assigned" {
		t.Fatalf("public should see occupancy, got %v", pp)
	}

	// approved waters excludes the restricted area: a point inside the restricted box
	// must NOT be contained by approvedWaters.
	var contained bool
	must(appPool.QueryRow(ctx, `SELECT ST_Contains(ST_GeomFromGeoJSON($1), ST_SetSRID(ST_MakePoint(-70.185,42.053),4326))`,
		string(pubMap.ApprovedWaters)).Scan(&contained))
	if contained {
		t.Fatal("approved waters should exclude the restricted area")
	}
}
