package api_test

import (
	"context"
	"testing"
)

// TestPermitHMAssignedFieldE2E exercises the HM-assigned field type end-to-end:
//   - the builder round-trips hmAssigned on a permit type's field,
//   - SUBMIT does NOT require a (required) hm_assigned field — the applicant omits it and the
//     application is still created,
//   - GRANT with fieldValues stores the HM's value on the granted permit's field_values,
//   - GRANT with a required hm_assigned field missing → 400.
func TestPermitHMAssignedFieldE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type field struct {
		ID         string `json:"id"`
		Label      string `json:"label"`
		HMAssigned bool   `json:"hmAssigned"`
	}
	type permitType struct {
		ID     string  `json:"id"`
		Fields []field `json:"fields"`
	}

	// A none-mode type with one applicant text field and one REQUIRED HM-assigned select
	// field ("Sticker color"). The builder must round-trip hmAssigned.
	var pt permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Beach sticker", "priceCents", 0, "glCodeId", glCodeID(t, admin, "4300-BEACH"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"fields", []any{
			obj("label", "License plate", "type", "text", "requirement", "required_to_submit"),
			obj("label", "Sticker color", "type", "select", "requirement", "required_to_submit",
				"options", []any{"red", "blue"}, "hmAssigned", true),
		},
	)), &pt)
	if pt.ID == "" || len(pt.Fields) != 2 {
		t.Fatalf("permit type create: %+v", pt)
	}
	var plateID, colorID string
	var colorHM bool
	for _, f := range pt.Fields {
		switch f.Label {
		case "License plate":
			plateID = f.ID
			if f.HMAssigned {
				t.Fatalf("plate field should not be hmAssigned")
			}
		case "Sticker color":
			colorID = f.ID
			colorHM = f.HMAssigned
		}
	}
	if !colorHM {
		t.Fatalf("Sticker color field did not round-trip hmAssigned=true: %+v", pt.Fields)
	}

	// --- a registered tenant user applies, OMITTING the (required) hm_assigned field ---
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "sticker@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	// SUBMIT: only the applicant field is provided; the required hm_assigned field is omitted
	// and must NOT block submit.
	var res struct{ Id, Status string }
	decode(t, user.post("/api/v1/applications", obj(
		"permitTypeId", pt.ID,
		"fieldValues", obj(plateID, "ABC-123"),
	)), &res)
	if res.Status != "submitted" || res.Id == "" {
		t.Fatalf("apply omitting the hm_assigned field should still submit: %+v", res)
	}

	// --- GRANT without the required hm_assigned field → 400 ---
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/grant", obj("permitNumber", "BEACH-1")); r.StatusCode != 400 {
		t.Fatalf("grant missing required hm_assigned field expected 400, got %d", r.StatusCode)
	}

	// --- GRANT with the hm_assigned value → 204; it lands on the permit's field_values ---
	if r := admin.post("/api/v1/admin/applications/"+res.Id+"/grant", obj(
		"permitNumber", "BEACH-1",
		"fieldValues", obj(colorID, "blue"),
	)); r.StatusCode != 204 {
		t.Fatalf("grant with hm_assigned value expected 204, got %d", r.StatusCode)
	}

	// The granted permit's field_values carry BOTH the applicant value and the HM value.
	var plate, color string
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT field_values->>$1, field_values->>$2 FROM permits WHERE application_id=$3`,
		plateID, colorID, res.Id).Scan(&plate, &color); err != nil {
		t.Fatalf("permit field_values lookup: %v", err)
	}
	if plate != "ABC-123" {
		t.Fatalf("permit applicant field lost: plate=%q want ABC-123", plate)
	}
	if color != "blue" {
		t.Fatalf("permit hm_assigned field not stored: color=%q want blue", color)
	}
}
