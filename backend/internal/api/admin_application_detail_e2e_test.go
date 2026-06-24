package api_test

import (
	"testing"
)

// TestAdminApplicationDetailE2E covers Phase 1: GET /admin/applications/{id} returns
// the rich AdminApplicationDetail (applicant + full linked vessel + its insurance +
// the event/audit history; messages is [] until Phase 2).
//
// A boater registers, creates a vessel (with a field value + LOA + draft) and an
// insurance policy linked to it, then submits a mooring application referencing that
// vessel (so vessel_id is set). The admin reads the detail.
func TestAdminApplicationDetailE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	// --- the seeded tenant admin logs in + sets up a harbor + mooring field ---
	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main Harbor", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}

	// --- look up a vessel type from the seeded catalog (powerboat has a registration field) ---
	type vType struct {
		Id   string `json:"id"`
		Slug string `json:"slug"`
	}
	var types []vType
	decode(t, admin.get("/api/v1/vessel-types"), &types)
	var powerboatID string
	for _, vt := range types {
		if vt.Slug == "powerboat" {
			powerboatID = vt.Id
		}
	}
	if powerboatID == "" {
		t.Fatalf("powerboat vessel type not seeded: %+v", types)
	}

	// --- a boater registers, creates an insurance policy + a vessel linked to it ---
	const boaterEmail = "skipper@ptown.test"
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", boaterEmail, "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}
	completeProfile(t, boater)

	var policy struct {
		Id string `json:"id"`
	}
	decode(t, boater.post("/api/v1/insurance-policies", obj(
		"insuredName", "Ahab Fisheries LLC",
		"provider", "Nantucket Mutual",
		"policyNumber", "POL-42",
		"effectiveDate", "2026-01-01",
		"expiryDate", "2026-12-31",
	)), &policy)
	if policy.Id == "" {
		t.Fatalf("create policy returned no id")
	}

	var vessel struct {
		Id string `json:"id"`
	}
	decode(t, boater.post("/api/v1/vessels", obj(
		"vesselTypeId", powerboatID,
		"name", "Pequod",
		"lengthFt", 28.0,
		"commercial", false,
		"insurancePolicyId", policy.Id,
		"fieldValues", obj("registration_number", "MA-1234-AB"),
	)), &vessel)
	if vessel.Id == "" {
		t.Fatalf("create vessel returned no id")
	}

	// --- the boater submits a mooring application referencing that vessel ---
	var app struct {
		Id, Status string
	}
	decode(t, boater.post("/api/v1/applications", obj(
		"kind", "point",
		"point", point(-70.178, 42.046),
		"phone", "555-0100",
		"vessel", obj("name", "Pequod", "type", "powerboat", "loaFt", 28.0),
		"vesselId", vessel.Id,
	)), &app)
	if app.Status != "submitted" || app.Id == "" {
		t.Fatalf("apply: %+v", app)
	}

	// --- ADMIN reads the rich detail ---
	t.Run("admin_rich_detail", func(t *testing.T) {
		var d struct {
			Id        string `json:"id"`
			Status    string `json:"status"`
			Applicant struct {
				UserId        string `json:"userId"`
				Email         string `json:"email"`
				Phone         string `json:"phone"`
				AccountStatus string `json:"accountStatus"`
				EmailVerified bool   `json:"emailVerified"`
				CreatedAt     string `json:"createdAt"`
			} `json:"applicant"`
			Vessel *struct {
				Id          string         `json:"id"`
				Name        string         `json:"name"`
				TypeName    string         `json:"typeName"`
				LengthFt    float64        `json:"lengthFt"`
				Commercial  bool           `json:"commercial"`
				FieldValues map[string]any `json:"fieldValues"`
				Insurance   *struct {
					Id          string `json:"id"`
					InsuredName string `json:"insuredName"`
					Provider    string `json:"provider"`
				} `json:"insurance"`
			} `json:"vessel"`
			VesselSnapshot struct {
				Name string `json:"name"`
			} `json:"vesselSnapshot"`
			Events []struct {
				ToStatus  string `json:"toStatus"`
				ActorKind string `json:"actorKind"`
				CreatedAt string `json:"createdAt"`
			} `json:"events"`
			Messages  []any  `json:"messages"`
			CreatedAt string `json:"createdAt"`
		}
		decode(t, admin.get("/api/v1/admin/applications/"+app.Id), &d)

		if d.Id != app.Id || d.Status != "submitted" {
			t.Fatalf("detail id/status: %+v", d)
		}
		if d.CreatedAt == "" {
			t.Fatalf("detail createdAt empty")
		}
		// applicant
		if d.Applicant.UserId == "" || d.Applicant.Email != boaterEmail {
			t.Fatalf("applicant fields: %+v", d.Applicant)
		}
		if d.Applicant.Phone != "555-0100" {
			t.Fatalf("applicant phone: %q", d.Applicant.Phone)
		}
		if d.Applicant.AccountStatus != "active" {
			t.Fatalf("applicant accountStatus: %q", d.Applicant.AccountStatus)
		}
		if d.Applicant.CreatedAt == "" {
			t.Fatalf("applicant createdAt empty")
		}
		// full vessel
		if d.Vessel == nil {
			t.Fatalf("vessel is nil")
		}
		if d.Vessel.Id != vessel.Id || d.Vessel.Name != "Pequod" || d.Vessel.TypeName == "" {
			t.Fatalf("vessel core: %+v", d.Vessel)
		}
		if d.Vessel.LengthFt != 28.0 {
			t.Fatalf("vessel lengthFt: %v", d.Vessel.LengthFt)
		}
		if got := d.Vessel.FieldValues["registration_number"]; got != "MA-1234-AB" {
			t.Fatalf("vessel fieldValues registration_number: %v", got)
		}
		// vessel insurance
		if d.Vessel.Insurance == nil || d.Vessel.Insurance.InsuredName != "Ahab Fisheries LLC" {
			t.Fatalf("vessel insurance: %+v", d.Vessel.Insurance)
		}
		// snapshot (frozen application columns)
		if d.VesselSnapshot.Name != "Pequod" {
			t.Fatalf("vesselSnapshot.name: %q", d.VesselSnapshot.Name)
		}
		// events: at least the submit
		if len(d.Events) < 1 {
			t.Fatalf("expected >=1 event, got %d", len(d.Events))
		}
		// messages is empty (Phase 1 — Phase 2 fills)
		if len(d.Messages) != 0 {
			t.Fatalf("expected messages == [], got %+v", d.Messages)
		}
	})

	// --- a NON-admin (plain user) -> 403 ---
	t.Run("non_admin_403", func(t *testing.T) {
		other := e.client(t, ptown)
		other.ensureCSRF()
		if r := other.post("/api/v1/auth/register", obj("email", "plain@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
			t.Fatalf("register plain user: %d", r.StatusCode)
		}
		if r := other.get("/api/v1/admin/applications/" + app.Id); r.StatusCode != 403 {
			t.Fatalf("non-admin GET detail: want 403, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
	})

	// --- unknown id -> 404 ---
	t.Run("unknown_404", func(t *testing.T) {
		if r := admin.get("/api/v1/admin/applications/00000000-0000-0000-0000-000000000000"); r.StatusCode != 404 {
			t.Fatalf("unknown id: want 404, got %d", r.StatusCode)
		} else {
			r.Body.Close()
		}
	})
}
