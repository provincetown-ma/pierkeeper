package api_test

import (
	"context"
	"testing"
	"time"
)

// TestPermitExpiryAtGrantE2E proves the permit type's expiration policy drives the granted
// permit's period_end (expiry):
//   - calendar_year_end → Dec 31 of the grant year
//   - interval (60 months) → grant date + 5 years
//   - none → NULL period_end (never expires)
//
// All are `none`-spatial types so the grant is a single submitted→granted hop.
func TestPermitExpiryAtGrantE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type permitType struct {
		ID string `json:"id"`
	}
	mkType := func(name, gl, expMode string, intervalMonths int) string {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", name, "priceCents", 0, "glCodeId", glCodeID(t, admin, gl), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"expirationMode", expMode, "expirationIntervalMonths", intervalMonths,
		)), &pt)
		if pt.ID == "" {
			t.Fatalf("create type %s: empty id", name)
		}
		return pt.ID
	}

	calType := mkType("Calendar permit", "4400-CAL", "calendar_year_end", 0)
	intervalType := mkType("Interval permit", "4500-INT", "interval", 60)
	noneType := mkType("Forever permit", "4600-NONE", "none", 0)

	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "expapplicant@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

	// applyAndGrant submits a none-mode application for typeID and grants it; returns the app id.
	applyAndGrant := func(typeID, permitNumber string) string {
		var res struct{ Id, Status string }
		decode(t, user.post("/api/v1/applications", obj("permitTypeId", typeID, "fieldValues", obj())), &res)
		if res.Status != "submitted" || res.Id == "" {
			t.Fatalf("apply (%s): %+v", typeID, res)
		}
		if r := admin.post("/api/v1/admin/applications/"+res.Id+"/grant", obj("permitNumber", permitNumber)); r.StatusCode != 204 {
			t.Fatalf("grant %s expected 204, got %d", permitNumber, r.StatusCode)
		}
		return res.Id
	}

	// period_end reads the granted permit's expiry (date or NULL) via the superuser pool.
	periodEnd := func(appID string) *time.Time {
		var pe *time.Time
		if err := e.superPool.QueryRow(context.Background(),
			`SELECT period_end FROM permits WHERE application_id=$1`, appID).Scan(&pe); err != nil {
			t.Fatalf("period_end lookup: %v", err)
		}
		return pe
	}

	today := time.Now().UTC()

	// calendar_year_end → Dec 31 of this year.
	calApp := applyAndGrant(calType, "CAL-1")
	if pe := periodEnd(calApp); pe == nil {
		t.Fatal("calendar_year_end permit has NULL period_end")
	} else if pe.Year() != today.Year() || pe.Month() != time.December || pe.Day() != 31 {
		t.Fatalf("calendar_year_end period_end=%v, want Dec 31 %d", pe, today.Year())
	}

	// interval 60 months → grant date + 5 years.
	intApp := applyAndGrant(intervalType, "INT-1")
	if pe := periodEnd(intApp); pe == nil {
		t.Fatal("interval permit has NULL period_end")
	} else {
		want := today.AddDate(0, 60, 0)
		if pe.Year() != want.Year() || pe.Month() != want.Month() || pe.Day() != want.Day() {
			t.Fatalf("interval period_end=%v, want %v (+60 months)", pe, want)
		}
	}

	// none → never expires (NULL period_end).
	noneApp := applyAndGrant(noneType, "FOR-1")
	if pe := periodEnd(noneApp); pe != nil {
		t.Fatalf("none expiration permit period_end=%v, want NULL", pe)
	}
}
