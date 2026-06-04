package api_test

import (
	"fmt"
	"testing"
)

// TestGeometryNamingE2E covers naming + the partial (name-only) update: a rename must
// change ONLY the name and leave geometry/status untouched.
func TestGeometryNamingE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("login: %d", r.StatusCode)
	}

	// --- restricted area: create WITH a name ---
	var created struct {
		Id   string         `json:"id"`
		Name string         `json:"name"`
		Geom map[string]any `json:"geom"`
	}
	decode(t, admin.post("/api/v1/admin/restricted-areas", obj("name", "No-wake zone", "geom", poly)), &created)
	if created.Id == "" || created.Name != "No-wake zone" {
		t.Fatalf("create restricted: %+v", created)
	}

	type area struct {
		Id   string         `json:"id"`
		Name string         `json:"name"`
		Geom map[string]any `json:"geom"`
	}
	var list []area
	decode(t, admin.get("/api/v1/admin/restricted-areas"), &list)
	if len(list) != 1 || list[0].Name != "No-wake zone" {
		t.Fatalf("list after create: %+v", list)
	}
	geomBefore := fmt.Sprintf("%v", list[0].Geom)

	// --- name-only PUT (no geom) — geometry must be preserved (partial update) ---
	if r := putJSON(admin, "/api/v1/admin/restricted-areas/"+created.Id, obj("name", "Renamed zone")); r.StatusCode != 204 {
		t.Fatalf("rename restricted: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/admin/restricted-areas"), &list)
	if list[0].Name != "Renamed zone" {
		t.Fatalf("name not updated: %+v", list[0])
	}
	if geomAfter := fmt.Sprintf("%v", list[0].Geom); geomAfter != geomBefore {
		t.Fatalf("geometry changed on name-only update:\n before=%s\n after =%s", geomBefore, geomAfter)
	}

	// --- mooring: create with a label, then a label-only rename keeps status ---
	var m struct {
		Id    string `json:"id"`
		Label string `json:"label"`
	}
	decode(t, admin.post("/api/v1/admin/moorings", obj(
		"geom", map[string]any{"type": "Point", "coordinates": []float64{-70.18, 42.05}},
		"status", "available", "label", "M1")), &m)
	if m.Id == "" || m.Label != "M1" {
		t.Fatalf("create mooring: %+v", m)
	}
	if r := putJSON(admin, "/api/v1/admin/moorings/"+m.Id, obj("label", "Mooring 7")); r.StatusCode != 204 {
		t.Fatalf("rename mooring: %d", r.StatusCode)
	}
	var ml []struct {
		Id     string `json:"id"`
		Label  string `json:"label"`
		Status string `json:"status"`
	}
	decode(t, admin.get("/api/v1/admin/moorings"), &ml)
	if len(ml) != 1 || ml[0].Label != "Mooring 7" || ml[0].Status != "available" {
		t.Fatalf("mooring label/status after label-only rename: %+v", ml)
	}
}
