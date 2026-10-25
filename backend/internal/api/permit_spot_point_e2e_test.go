package api_test

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/google/uuid"
)

// TestPermitViewSpotPointE2E: the permit view sends an inventory spot's point, so the permit page
// can draw its locator map. The point is on the unit's own shape, else on the nearest group above
// it that has one; a spot with no shape anywhere on its path has no point.
//
//	Town Beach (root, no shape)
//	  Rack 1 (group, a polygon around -70.200, 42.050)
//	    Slot 1 (unit, its own point -70.190, 42.060)
//	    Slot 2 (unit, no shape)      → Rack 1's polygon
//	Bare Dock (root, no shape)
//	  Slot 3 (unit, no shape)        → no point
func TestPermitViewSpotPointE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	node := func(id, root, parent uuid.UUID, path []uuid.UUID, kind, name, geom string) {
		t.Helper()
		var p any
		if parent != uuid.Nil {
			p = parent
		}
		var g any
		if geom != "" {
			g = geom
		}
		if _, err := e.superPool.Exec(ctx,
			`INSERT INTO inventory_nodes (id, tenant_id, parent_id, root_id, path, kind, name, position, geom)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, 0, ST_SetSRID(ST_GeomFromText($8::text), 4326))`,
			id, e.tenantID, p, root, path, kind, name, g); err != nil {
			t.Fatalf("insert node %s: %v", name, err)
		}
	}
	beach, rack, slot1, slot2 := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	dock, slot3 := uuid.New(), uuid.New()
	node(beach, beach, uuid.Nil, []uuid.UUID{beach}, "group", "Town Beach", "")
	node(rack, beach, beach, []uuid.UUID{beach, rack}, "group", "Rack 1",
		"POLYGON((-70.201 42.049, -70.199 42.049, -70.199 42.051, -70.201 42.051, -70.201 42.049))")
	node(slot1, beach, rack, []uuid.UUID{beach, rack, slot1}, "unit", "Slot 1", "POINT(-70.19 42.06)")
	node(slot2, beach, rack, []uuid.UUID{beach, rack, slot2}, "unit", "Slot 2", "")
	node(dock, dock, uuid.Nil, []uuid.UUID{dock}, "group", "Bare Dock", "")
	node(slot3, dock, dock, []uuid.UUID{dock, slot3}, "unit", "Slot 3", "")

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	gl := glCodeID(t, admin, "4500-BEACH")
	var pt struct{ Id string }
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Beach rack", "slug", "beach-rack", "priceCents", 0, "glCodeId", gl, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "inventory", "capacityMode", "inventory", "waitlistMode", "none",
		"inventoryNodeIds", []string{beach.String(), dock.String()},
	)), &pt)
	if pt.Id == "" {
		t.Fatal("create the permit type failed")
	}

	// locationOf issues a permit on the unit and reads its location from the permit view.
	locationOf := func(unit uuid.UUID, number string) (kind, label string, lngLat []float64) {
		t.Helper()
		if r := admin.post("/api/v1/admin/permits/issue", obj(
			"email", number+"@x.test", "name", "Holder "+number,
			"permitTypeId", pt.Id, "inventoryUnitId", unit.String(), "permitNumber", number, "payment", "waive",
		)); r.StatusCode != 200 {
			t.Fatalf("issue %s: %d", number, r.StatusCode)
		}
		var view struct {
			Location struct{ Kind, Label, Point string } `json:"location"`
		}
		decode(t, admin.get("/api/v1/permits/view/"+number), &view)
		if view.Location.Point != "" {
			var p struct {
				Type        string    `json:"type"`
				Coordinates []float64 `json:"coordinates"`
			}
			if err := json.Unmarshal([]byte(view.Location.Point), &p); err != nil || p.Type != "Point" {
				t.Fatalf("%s: point is not a GeoJSON Point: %q", number, view.Location.Point)
			}
			lngLat = p.Coordinates
		}
		return view.Location.Kind, view.Location.Label, lngLat
	}
	near := func(got []float64, lng, lat float64) bool {
		return len(got) == 2 && got[0] > lng-0.0011 && got[0] < lng+0.0011 && got[1] > lat-0.0011 && got[1] < lat+0.0011
	}

	// --- the unit's own point wins ---
	if kind, label, p := locationOf(slot1, "S-1"); kind != "spot" || label != "Town Beach › Rack 1 › Slot 1" || !near(p, -70.19, 42.06) {
		t.Fatalf("Slot 1: kind=%q label=%q point=%v (want its own point -70.19, 42.06)", kind, label, p)
	}
	// --- no shape of its own: a point on Rack 1's polygon ---
	if kind, _, p := locationOf(slot2, "S-2"); kind != "spot" || !near(p, -70.2, 42.05) {
		t.Fatalf("Slot 2: kind=%q point=%v (want a point on Rack 1, near -70.2, 42.05)", kind, p)
	}
	// --- no shape anywhere on its path: a spot with no point ---
	if kind, label, p := locationOf(slot3, "S-3"); kind != "spot" || label != "Bare Dock › Slot 3" || p != nil {
		t.Fatalf("Slot 3: kind=%q label=%q point=%v (want no point)", kind, label, p)
	}
}
