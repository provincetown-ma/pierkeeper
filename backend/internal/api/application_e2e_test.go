package api_test

import (
	"context"
	"testing"
)

func TestApplicationLifecycleE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	const apex = "harbor.app"

	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	// admin sets up a harbor with one available mooring.
	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main Harbor", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	var created struct {
		Id string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/moorings", obj("geom", point(-70.182, 42.050), "status", "available", "label", "M-AVAIL")), &created)
	availMooring := created.Id

	// --- anonymous point apply ---
	anon := e.client(t, ptown)
	anon.ensureCSRF()
	var res struct {
		Id, Status string
	}
	decode(t, anon.post("/api/v1/applications", obj("kind", "point", "point", point(-70.178, 42.046), "phone", "555-0100", "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0), "applicant", obj("email", "bo@x.test", "displayName", "Bo"))), &res)
	if res.Status != "submitted" || res.Id == "" {
		t.Fatalf("apply: %+v", res)
	}

	// invalid point -> 422
	if r := anon.post("/api/v1/applications", obj("kind", "point", "point", point(-70.30, 42.05), "phone", "555-0100", "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0), "applicant", obj("email", "x@x.test", "displayName", "X"))); r.StatusCode != 422 {
		t.Fatalf("invalid point expected 422, got %d", r.StatusCode)
	}

	// missing required intake fields -> 400 (phone/vessel omitted)
	if r := anon.post("/api/v1/applications", obj("kind", "point", "point", point(-70.178, 42.047), "applicant", obj("email", "z@x.test", "displayName", "Z"))); r.StatusCode != 400 {
		t.Fatalf("missing intake fields expected 400, got %d", r.StatusCode)
	}

	// --- admin queue shows it (with vessel info); approve then assign ---
	var queue []map[string]any
	decode(t, admin.get("/api/v1/admin/applications"), &queue)
	if len(queue) < 1 {
		t.Fatalf("expected queue >=1, got %d", len(queue))
	}
	var found bool
	for _, a := range queue {
		if a["id"] == res.Id {
			found = true
			if a["phone"] != "555-0100" {
				t.Fatalf("queue missing phone: %v", a["phone"])
			}
			v, _ := a["vessel"].(map[string]any)
			if v == nil || v["name"] != "Sea Breeze" || v["type"] != "sailboat" {
				t.Fatalf("queue missing vessel info: %v", a["vessel"])
			}
		}
	}
	if !found {
		t.Fatalf("submitted application not in queue")
	}
	// single-application detail (workspace) shows the vessel info
	var detail map[string]any
	decode(t, admin.get("/api/v1/admin/applications/"+res.Id), &detail)
	if v, _ := detail["vessel"].(map[string]any); v == nil || v["name"] != "Sea Breeze" {
		t.Fatalf("detail missing vessel: %v", detail["vessel"])
	}
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
		t.Fatalf("approve: %d", r.StatusCode)
	}
	// assign to an INVALID moved point -> 422 (HM placement obeys the same rules)
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/assign", obj("point", point(-70.30, 42.05), "permitNumber", "PT-1")); r.StatusCode != 422 {
		t.Fatalf("assign to invalid point expected 422, got %d", r.StatusCode)
	}
	// assign with a permit number (keep requested point) -> mooring snapshots vessel + permit
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/assign", obj("permitNumber", "PT-2025-001")); r.StatusCode != 204 {
		t.Fatalf("assign: %d", r.StatusCode)
	}
	var permit, vesselName string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT m.permit_number, m.vessel_name FROM moorings m
		 JOIN mooring_applications a ON a.mooring_id = m.id WHERE a.id=$1`, res.Id).Scan(&permit, &vesselName); err != nil {
		t.Fatalf("mooring lookup: %v", err)
	}
	if permit != "PT-2025-001" || vesselName != "Sea Breeze" {
		t.Fatalf("mooring snapshot wrong: permit=%q vessel=%q", permit, vesselName)
	}
	// illegal: assign again -> 409
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/assign", nil); r.StatusCode != 409 {
		t.Fatalf("re-assign expected 409, got %d", r.StatusCode)
	}

	// --- /map now has an assigned mooring (the seeded available one + the new one) ---
	var mp struct {
		Moorings struct {
			Features []struct {
				Properties map[string]any `json:"properties"`
			} `json:"features"`
		} `json:"moorings"`
	}
	decode(t, anon.get("/api/v1/map"), &mp)
	assigned := 0
	for _, f := range mp.Moorings.Features {
		if f.Properties["status"] == "assigned" || f.Properties["occupied"] == true {
			assigned++
		}
	}
	if assigned < 1 {
		t.Fatalf("expected >=1 assigned mooring after assign, got %d (of %d)", assigned, len(mp.Moorings.Features))
	}

	// --- claim_existing: claim the available mooring, double-claim 409 ---
	c2 := e.client(t, ptown)
	c2.ensureCSRF()
	if r := c2.post("/api/v1/applications", obj("kind", "claim_existing", "mooringId", availMooring, "phone", "555-0100", "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0), "applicant", obj("email", "claimer@x.test", "displayName", "Claimer"))); r.StatusCode != 200 {
		t.Fatalf("claim_existing: %d", r.StatusCode)
	}
	if r := c2.post("/api/v1/applications", obj("kind", "claim_existing", "mooringId", availMooring, "phone", "555-0100", "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0), "applicant", obj("email", "other@x.test", "displayName", "Other"))); r.StatusCode != 409 {
		t.Fatalf("double-claim expected 409, got %d", r.StatusCode)
	}

	// --- role enforcement: a plain user can't see the admin queue ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	user.post("/api/v1/auth/register", obj("email", "plain@x.test", "password", "supersecret12"))
	if r := user.get("/api/v1/admin/applications"); r.StatusCode != 403 {
		t.Fatalf("user hitting admin queue expected 403, got %d", r.StatusCode)
	}

	// --- apex apply -> 404 (platform context) ---
	ax := e.client(t, apex)
	ax.ensureCSRF()
	if r := ax.post("/api/v1/applications", obj("kind", "point", "point", point(-70.178, 42.046), "applicant", obj("email", "a@x.test"))); r.StatusCode != 404 {
		t.Fatalf("apex apply expected 404, got %d", r.StatusCode)
	}
}
