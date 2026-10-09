package api_test

import (
	"context"
	"testing"
	"unicode/utf8"
)

// TestFeedMultibyteNameE2E: a resident whose name starts with a multibyte letter applies. The
// feed sentence once cut the first BYTE of the name, Postgres refused the text (SQLSTATE
// 22021), and the whole application rolled back. The apply must succeed and write a valid row.
func TestFeedMultibyteNameE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	var pt struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 4000, "glCodeId", glCodeID(t, admin, "7400-KAYAK"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none", "fields", []any{},
	)), &pt)
	if pt.ID == "" {
		t.Fatal("create permit type")
	}

	for i, name := range []string{"Élise Dupont", "ørjan Lie"} {
		anon := e.anon(t, ptown)
		profile := reqProfile()
		profile["full_name"] = name
		var app struct{ Id string }
		r := anon.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(), "profile", profile,
			"applicant", obj("email", []string{"elise@x.test", "orjan@x.test"}[i])))
		if r.StatusCode != 200 && r.StatusCode != 201 {
			t.Fatalf("apply as %q: %d", name, r.StatusCode)
		}
		decode(t, r, &app)
		var summary string
		if err := e.superPool.QueryRow(ctx,
			`SELECT summary FROM activity_feed WHERE kind='application.submitted' AND application_id=$1`, app.Id).Scan(&summary); err != nil {
			t.Fatalf("feed row for %q: %v", name, err)
		}
		if !utf8.ValidString(summary) {
			t.Fatalf("summary is not valid UTF-8: %q", summary)
		}
		want := map[string]string{"Élise Dupont": "Élise Dupont applied for a Kayak rack permit",
			"ørjan Lie": "Ørjan Lie applied for a Kayak rack permit"}[name]
		if summary != want {
			t.Fatalf("summary %q, want %q", summary, want)
		}
	}
}
