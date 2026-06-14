package api_test

import (
	"context"
	"regexp"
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
	// The mooring field is the placement gate: enclose the apply/claim coords.
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}
	var created struct {
		Id string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/moorings", obj("geom", point(-70.182, 42.050), "status", "available", "label", "M-AVAIL")), &created)
	availMooring := created.Id
	// Admin mooring CRUD is exempt from field validation: placing a mooring OUTSIDE every
	// field still succeeds (the field gate only governs the applicant/HM apply→grant flow).
	if r := admin.post("/api/v1/admin/moorings", obj("geom", point(-70.188, 42.050), "status", "available", "label", "M-OUTSIDE")); r.StatusCode != 200 {
		t.Fatalf("admin mooring outside field expected 200 (exempt), got %d", r.StatusCode)
	}

	// --- anonymous point apply ---
	anon := e.client(t, ptown)
	anon.ensureCSRF()
	var res struct {
		Id, Status string
	}
	decode(t, anon.post("/api/v1/applications", obj("kind", "point", "point", point(-70.178, 42.046), "phone", "555-0100", "profile", reqProfile(), "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0), "applicant", obj("email", "bo@x.test", "displayName", "Bo"))), &res)
	if res.Status != "submitted" || res.Id == "" {
		t.Fatalf("apply: %+v", res)
	}

	// invalid point -> 422
	if r := anon.post("/api/v1/applications", obj("kind", "point", "point", point(-70.30, 42.05), "phone", "555-0100", "profile", reqProfile(), "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0), "applicant", obj("email", "x@x.test", "displayName", "X"))); r.StatusCode != 422 {
		t.Fatalf("invalid point expected 422, got %d", r.StatusCode)
	}

	// missing required intake fields -> 400 (vessel omitted; profile complete so the 400 is the
	// mooring vessel-intake gate, not the profile gate)
	if r := anon.post("/api/v1/applications", obj("kind", "point", "point", point(-70.178, 42.047), "profile", reqProfile(), "applicant", obj("email", "z@x.test", "displayName", "Z"))); r.StatusCode != 400 {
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
			// the human-readable reference is "{year}-{NNNN}" — present and well-formed.
			ref, _ := a["reference"].(string)
			if !regexp.MustCompile(`^\d{4}-\d{4}$`).MatchString(ref) {
				t.Fatalf("queue application reference malformed: %q", ref)
			}
		}
	}
	if !found {
		t.Fatalf("submitted application not in queue")
	}
	// single-application detail (workspace) shows the vessel info. This anonymous apply links
	// no first-class vessel, so the submitted vessel lives in the frozen `vesselSnapshot`
	// (the rich `vessel` is populated only when the application carries a vessel_id — see
	// TestAdminApplicationDetailE2E). The applicant + events come back too.
	var detail map[string]any
	decode(t, admin.get("/api/v1/admin/applications/"+res.Id), &detail)
	if v, _ := detail["vesselSnapshot"].(map[string]any); v == nil || v["name"] != "Sea Breeze" {
		t.Fatalf("detail missing vesselSnapshot: %v", detail["vesselSnapshot"])
	}
	if ap, _ := detail["applicant"].(map[string]any); ap == nil || ap["email"] != "bo@x.test" {
		t.Fatalf("detail missing applicant: %v", detail["applicant"])
	}
	if ref, _ := detail["reference"].(string); !regexp.MustCompile(`^\d{4}-\d{4}$`).MatchString(ref) {
		t.Fatalf("detail application reference malformed: %q", ref)
	}
	if evs, _ := detail["events"].([]any); len(evs) < 1 {
		t.Fatalf("detail missing events: %v", detail["events"])
	}
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/approve", obj("note", "ok")); r.StatusCode != 204 {
		t.Fatalf("approve: %d", r.StatusCode)
	}
	// assign to an INVALID moved point -> 422 (HM placement obeys the same rules)
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/grant", obj("point", point(-70.30, 42.05), "permitNumber", "PT-1")); r.StatusCode != 422 {
		t.Fatalf("assign to invalid point expected 422, got %d", r.StatusCode)
	}
	// assign with a permit number (keep requested point) -> mooring snapshots vessel + permit
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/grant", obj("permitNumber", "PT-2025-001")); r.StatusCode != 204 {
		t.Fatalf("assign: %d", r.StatusCode)
	}
	var permit, vesselName, label string
	var fieldID *string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT m.permit_number, m.vessel_name, m.label, a.mooring_field_id::text FROM moorings m
		 JOIN permit_applications a ON a.mooring_id = m.id WHERE a.id=$1`, res.Id).Scan(&permit, &vesselName, &label, &fieldID); err != nil {
		t.Fatalf("mooring lookup: %v", err)
	}
	if permit != "PT-2025-001" || vesselName != "Sea Breeze" {
		t.Fatalf("mooring snapshot wrong: permit=%q vessel=%q", permit, vesselName)
	}
	// A `point` application records the mooring field its point landed in (the gate).
	if fieldID == nil || *fieldID == "" {
		t.Fatalf("granted point application should record mooring_field_id, got nil")
	}
	// assign-created moorings are auto-named so nothing is unnamed (no more blank labels)
	if label == "" {
		t.Fatalf("assigned mooring should have an auto-generated label, got empty")
	}
	// illegal: assign again -> 409
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/grant", nil); r.StatusCode != 409 {
		t.Fatalf("re-assign expected 409, got %d", r.StatusCode)
	}

	// --- single terminal Approve = grant: a mooring point app can be granted DIRECTLY
	// from `submitted` (no Start review / Approve hop). ---
	direct := e.client(t, ptown)
	direct.ensureCSRF()
	var dres struct{ Id, Status string }
	decode(t, direct.post("/api/v1/applications", obj("kind", "point", "point", point(-70.179, 42.045), "phone", "555-0100", "profile", reqProfile(), "vessel", obj("name", "Direct Boat", "type", "sailboat", "loaFt", 24.0), "applicant", obj("email", "direct@x.test", "displayName", "Direct"))), &dres)
	if dres.Status != "submitted" || dres.Id == "" {
		t.Fatalf("direct apply: %+v", dres)
	}
	if r := admin.post("/api/v1/admin/applications/"+dres.Id+"/grant", obj("permitNumber", "PT-DIRECT-1")); r.StatusCode != 204 {
		t.Fatalf("grant from submitted expected 204, got %d", r.StatusCode)
	}
	var dStatus string
	var dMooring, dPermit string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT a.status, m.id::text, m.permit_number FROM permit_applications a
		 JOIN moorings m ON m.id = a.mooring_id WHERE a.id=$1`, dres.Id).Scan(&dStatus, &dMooring, &dPermit); err != nil {
		t.Fatalf("direct-grant lookup: %v", err)
	}
	if dStatus != "granted" || dMooring == "" || dPermit != "PT-DIRECT-1" {
		t.Fatalf("direct grant from submitted wrong: status=%q mooring=%q permit=%q", dStatus, dMooring, dPermit)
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
	if r := c2.post("/api/v1/applications", obj("kind", "claim_existing", "mooringId", availMooring, "phone", "555-0100", "profile", reqProfile(), "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0), "applicant", obj("email", "claimer@x.test", "displayName", "Claimer"))); r.StatusCode != 200 {
		t.Fatalf("claim_existing: %d", r.StatusCode)
	}
	if r := c2.post("/api/v1/applications", obj("kind", "claim_existing", "mooringId", availMooring, "phone", "555-0100", "profile", reqProfile(), "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0), "applicant", obj("email", "other@x.test", "displayName", "Other"))); r.StatusCode != 409 {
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

// TestAppliedForMooringVisibleOnMapE2E proves a submitted `point` application's applied_for
// placeholder mooring is visible on the PUBLIC map (anonymous viewer) with status 'applied_for'
// and a swing (reserved) radius, and that withdrawing the application removes it from the map.
func TestAppliedForMooringVisibleOnMapE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}
	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}

	// A registered boater applies for a NEW mooring at a point in the field.
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	boater.post("/api/v1/auth/register", obj("email", "mapboater@x.test", "password", "supersecret12"))
	completeProfile(t, boater)
	var res struct{ Id, Status string }
	decode(t, boater.post("/api/v1/applications", obj(
		"kind", "point", "point", point(-70.178, 42.046),
		"phone", "555-0100", "vessel", obj("name", "Sea Breeze", "type", "sailboat", "loaFt", 28.0),
	)), &res)
	if res.Status != "submitted" || res.Id == "" {
		t.Fatalf("apply: %+v", res)
	}

	type mapResp struct {
		Moorings struct {
			Features []struct {
				Properties map[string]any `json:"properties"`
			} `json:"features"`
		} `json:"moorings"`
	}
	// The anonymous public map shows the applied_for mooring with a swing radius. Owner/vessel
	// details are NOT exposed for a non-assigned mooring.
	anon := e.client(t, ptown)
	anon.ensureCSRF()
	var mp mapResp
	decode(t, anon.get("/api/v1/map"), &mp)
	foundApplied := 0
	for _, f := range mp.Moorings.Features {
		if f.Properties["status"] == "applied_for" {
			foundApplied++
			if f.Properties["reservedRadiusM"] == nil {
				t.Fatalf("applied_for mooring should carry a swing reservedRadiusM, got nil")
			}
			if f.Properties["ownerName"] != nil || f.Properties["vesselName"] != nil {
				t.Fatalf("applied_for mooring must not expose owner/vessel, got %v", f.Properties)
			}
		}
	}
	if foundApplied != 1 {
		t.Fatalf("expected exactly 1 applied_for mooring on the public map, got %d", foundApplied)
	}

	// Withdraw → the placeholder disappears from the map.
	if r := boater.post("/api/v1/applications/"+res.Id+"/withdraw", nil); r.StatusCode != 204 {
		t.Fatalf("withdraw: %d", r.StatusCode)
	}
	var mp2 mapResp
	decode(t, anon.get("/api/v1/map"), &mp2)
	for _, f := range mp2.Moorings.Features {
		if f.Properties["status"] == "applied_for" {
			t.Fatalf("withdrawn application's placeholder must be removed from the map")
		}
	}
}

func TestCounterProposalE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	pt := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}
	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}
	vessel := map[string]any{"name": "Sea Breeze", "type": "sailboat", "loaFt": 30.0}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	// The mooring field is the placement gate for the apply/propose coords.
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}

	// Each submit reserves an applied_for placeholder mooring at its apply point, so distinct
	// subtests must apply at DISTINCT, well-separated points inside the field (else the second
	// would be rejected too_close_to_mooring).
	submit := func(email string, lng, lat float64) (*client, string) {
		c := e.client(t, ptown)
		c.ensureCSRF()
		c.post("/api/v1/auth/register", obj("email", email, "password", "supersecret12"))
		var res struct{ Id string }
		decode(t, c.post("/api/v1/applications", obj("kind", "point", "point", pt(lng, lat), "phone", "555-0100", "profile", reqProfile(), "vessel", vessel)), &res)
		if res.Id == "" {
			t.Fatalf("submit returned no id")
		}
		return c, res.Id
	}

	t.Run("propose_then_accept_assigns_at_proposed_point", func(t *testing.T) {
		boater, id := submit("accepter@x.test", -70.176, 42.045)
		if r := admin.post("/api/v1/admin/applications/"+id+"/propose", obj("point", pt(-70.182, 42.052), "permitNumber", "PROP-1")); r.StatusCode != 204 {
			t.Fatalf("propose: %d", r.StatusCode)
		}
		if r := boater.post("/api/v1/applications/"+id+"/accept", nil); r.StatusCode != 204 {
			t.Fatalf("accept: %d", r.StatusCode)
		}
		var status, permit string
		if err := e.superPool.QueryRow(context.Background(),
			`SELECT a.status, COALESCE(m.permit_number,'') FROM permit_applications a LEFT JOIN moorings m ON m.id=a.mooring_id WHERE a.id=$1`, id).Scan(&status, &permit); err != nil {
			t.Fatalf("lookup: %v", err)
		}
		if status != "granted" || permit != "PROP-1" {
			t.Fatalf("expected granted + PROP-1, got status=%q permit=%q", status, permit)
		}
	})

	t.Run("propose_then_decline_back_to_under_review", func(t *testing.T) {
		boater, id := submit("decliner@x.test", -70.180, 42.045)
		if r := admin.post("/api/v1/admin/applications/"+id+"/propose", obj("point", pt(-70.183, 42.051))); r.StatusCode != 204 {
			t.Fatalf("propose: %d", r.StatusCode)
		}
		if r := boater.post("/api/v1/applications/"+id+"/decline", nil); r.StatusCode != 204 {
			t.Fatalf("decline: %d", r.StatusCode)
		}
		var status string
		_ = e.superPool.QueryRow(context.Background(), `SELECT status FROM permit_applications WHERE id=$1`, id).Scan(&status)
		if status != "under_review" {
			t.Fatalf("expected under_review after decline, got %q", status)
		}
	})

	t.Run("propose_outside_mooring_field_rejected", func(t *testing.T) {
		_, id := submit("offfield@x.test", -70.184, 42.045)
		// -70.188 is inside the harbor poly but OUTSIDE every mooring field -> 422.
		if r := admin.post("/api/v1/admin/applications/"+id+"/propose", obj("point", pt(-70.188, 42.050))); r.StatusCode != 422 {
			t.Fatalf("propose outside mooring field expected 422, got %d", r.StatusCode)
		}
	})

	t.Run("non_owner_cannot_accept", func(t *testing.T) {
		_, id := submit("owner2@x.test", -70.176, 42.055)
		admin.post("/api/v1/admin/applications/"+id+"/propose", obj("point", pt(-70.182, 42.05)))
		intruder := e.client(t, ptown)
		intruder.ensureCSRF()
		intruder.post("/api/v1/auth/register", obj("email", "intruder@x.test", "password", "supersecret12"))
		if r := intruder.post("/api/v1/applications/"+id+"/accept", nil); r.StatusCode != 403 {
			t.Fatalf("non-owner accept expected 403, got %d", r.StatusCode)
		}
	})
}
