package spatial_test

import (
	"context"
	"errors"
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
	superDSN := testutil.MigratedPostgis(t)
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
		fmt.Sprintf(`INSERT INTO moorings (tenant_id, geom, status, physical_state, owner_user_id, label) VALUES ('%s', ST_GeomFromText('POINT(-70.180 42.050)',4326),'assigned','set_in_service','%s','A1')`, tid, ownerID),
		// expired, removed, and derelict moorings — all visible on both admin and public maps (#159)
		fmt.Sprintf(`INSERT INTO moorings (tenant_id, geom, status, physical_state, label) VALUES ('%s', ST_GeomFromText('POINT(-70.181 42.051)',4326),'expired','unknown','X1')`, tid),
		fmt.Sprintf(`INSERT INTO moorings (tenant_id, geom, status, physical_state, label) VALUES ('%s', ST_GeomFromText('POINT(-70.182 42.052)',4326),'removed','removed','R1')`, tid),
		fmt.Sprintf(`INSERT INTO moorings (tenant_id, geom, status, physical_state, label) VALUES ('%s', ST_GeomFromText('POINT(-70.183 42.053)',4326),'derelict','derelict','D1')`, tid),
	} {
		_, err := pool.Exec(ctx, s)
		must(err)
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	must(err)
	t.Cleanup(appPool.Close)
	svc := spatial.NewService(db.NewStore(appPool))

	// admin sees owner identity AND all mooring statuses (assigned, expired, removed, derelict).
	adminMap, err := svc.GetMap(ctx, tid, true)
	must(err)
	if len(adminMap.Moorings.Features) != 4 {
		t.Fatalf("admin should see all 4 moorings, got %d", len(adminMap.Moorings.Features))
	}
	statuses := map[string]bool{}
	for _, f := range adminMap.Moorings.Features {
		statuses[fmt.Sprint(f.Properties["status"])] = true
	}
	for _, want := range []string{"assigned", "expired", "removed", "derelict"} {
		if !statuses[want] {
			t.Fatalf("admin /map should include %q mooring, got statuses %v", want, statuses)
		}
	}
	// the assigned mooring (created first) carries owner identity and physicalState for the admin.
	ap := adminMap.Moorings.Features[0].Properties
	if ap["ownerName"] != "Olive Owner" || ap["ownerUserId"] == nil || ap["physicalState"] != "set_in_service" {
		t.Fatalf("admin should see owner and physicalState, got %v", ap)
	}
	if len(adminMap.Harbors.Features) != 1 || len(adminMap.ApprovedWaters) == 0 {
		t.Fatalf("expected 1 harbor + approvedWaters present, got harbors=%d", len(adminMap.Harbors.Features))
	}
	if len(adminMap.RestrictedAreas.Features) != 1 {
		t.Fatalf("expected 1 restricted area, got %d", len(adminMap.RestrictedAreas.Features))
	}

	// anonymous/boater (occupancy_only) sees all 4 moorings (expired, removed, and derelict stay
	// visible on the visitor map) with status and physicalState, but NOT owner identity.
	pubMap, err := svc.GetMap(ctx, tid, false)
	must(err)
	if len(pubMap.Moorings.Features) != 4 {
		t.Fatalf("public /map should keep all 4 moorings visible, got %d", len(pubMap.Moorings.Features))
	}
	pubStatuses := map[string]bool{}
	for _, f := range pubMap.Moorings.Features {
		pubStatuses[fmt.Sprint(f.Properties["status"])] = true
		if _, hasName := f.Properties["ownerName"]; hasName {
			t.Fatalf("public must not see ownerName under occupancy_only, got %v", f.Properties)
		}
		if _, hasID := f.Properties["ownerUserId"]; hasID {
			t.Fatalf("public must not see ownerUserId, got %v", f.Properties)
		}
	}
	for _, want := range []string{"assigned", "expired", "removed", "derelict"} {
		if !pubStatuses[want] {
			t.Fatalf("public /map must keep %q mooring visible, got statuses %v", want, pubStatuses)
		}
	}
	pp := pubMap.Moorings.Features[0].Properties
	if pp["occupied"] != true || pp["status"] != "assigned" || pp["physicalState"] != "set_in_service" {
		t.Fatalf("public should see occupancy and physicalState, got %v", pp)
	}

	// Under fully_hidden, public /map keeps all 4 moorings visible but omits status,
	// physicalState, and owner identity.
	_, err = pool.Exec(ctx, `UPDATE harbor_settings SET ownership_visibility = 'fully_hidden' WHERE tenant_id = $1`, tid)
	must(err)
	hiddenMap, err := svc.GetMap(ctx, tid, false)
	must(err)
	if len(hiddenMap.Moorings.Features) != 4 {
		t.Fatalf("fully_hidden public /map should keep all 4 moorings visible, got %d", len(hiddenMap.Moorings.Features))
	}
	for _, f := range hiddenMap.Moorings.Features {
		for _, secret := range []string{"status", "physicalState", "ownerName", "ownerUserId", "occupied"} {
			if _, has := f.Properties[secret]; has {
				t.Fatalf("fully_hidden public /map must omit %q, got %v", secret, f.Properties)
			}
		}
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

func TestGetMooring(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.MigratedPostgis(t)
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	var tenantA, tenantB, ownerID uuid.UUID
	must := func(e error) {
		if e != nil {
			t.Fatal(e)
		}
	}
	must(pool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('a','Town A') RETURNING id`).Scan(&tenantA))
	must(pool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('b','Town B') RETURNING id`).Scan(&tenantB))
	must(pool.QueryRow(ctx, fmt.Sprintf(`WITH i AS (INSERT INTO identities (email,status,display_name) VALUES ('holder@a.test','active','Hannah Holder') RETURNING id)
		INSERT INTO users (tenant_id,identity_id,email,role,status) SELECT '%s', id, 'holder@a.test','user','active' FROM i RETURNING id`, tenantA)).Scan(&ownerID))

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	must(err)
	t.Cleanup(appPool.Close)
	svc := spatial.NewService(db.NewStore(appPool))

	radius := 18.5
	ps := "set_in_service"
	useClass := "recreational"
	season := "2026"
	capFt := 36.0
	transient := true
	created, err := svc.CreateMooring(ctx, tenantA, `{"type":"Point","coordinates":[-70.18,42.05]}`, &radius, "assigned", &ownerID, "M-101", spatial.MooringFieldsInput{
		PhysicalState:   &ps,
		UseClass:        &useClass,
		Season:          &season,
		RatedCapacityFt: &capFt,
		TransientUse:    &transient,
		FieldValues:     &map[string]any{"bottom": "sand"},
	})
	must(err)

	got, err := svc.GetMooring(ctx, tenantA, created.ID)
	must(err)
	if got.ID != created.ID ||
		got.Status != "assigned" ||
		got.PhysicalState != "set_in_service" ||
		got.Label != "M-101" ||
		got.OwnerUserID == nil || *got.OwnerUserID != ownerID.String() ||
		got.ReservedRadiusM == nil || *got.ReservedRadiusM != 18.5 ||
		got.UseClass == nil || *got.UseClass != "recreational" ||
		got.Season == nil || *got.Season != "2026" ||
		got.RatedCapacityFt == nil || *got.RatedCapacityFt != 36.0 ||
		got.TransientUse == nil || !*got.TransientUse ||
		got.FieldValues["bottom"] != "sand" {
		t.Fatalf("GetMooring returned unexpected record: %+v", got)
	}

	if _, err := svc.GetMooring(ctx, tenantA, uuid.New()); !errors.Is(err, spatial.ErrMooringNotFound) {
		t.Fatalf("missing ID got %v, want ErrMooringNotFound", err)
	}
	if _, err := svc.GetMooring(ctx, tenantB, created.ID); !errors.Is(err, spatial.ErrMooringNotFound) {
		t.Fatalf("cross-tenant read got %v, want ErrMooringNotFound", err)
	}
}
