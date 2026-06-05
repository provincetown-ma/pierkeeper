package api_test

import (
	"context"
	"testing"
)

// TestWaitlistAutoRouteE2E exercises Task B1: when a permit type's waitlist_open flag is
// true, a NEW application for it lands on the waitlist (status='waitlisted') instead of
// 'submitted'. A second type with the flag closed routes normally.
//
// The B3 toggle endpoint doesn't exist yet, so the flag is set directly via the test's
// superuser pool (bypassing RLS) — exactly how a future admin toggle will flip it.
func TestWaitlistAutoRouteE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type permitType struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	// Two simple none-mode types, each with one required text field.
	mkType := func(name, gl string) permitType {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", name, "priceCents", 5000, "glCode", gl, "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"fields", []any{obj("label", "Notes", "type", "text", "required", true)},
		)), &pt)
		if pt.ID == "" || len(pt.Fields) != 1 {
			t.Fatalf("create type %s: %+v", name, pt)
		}
		return pt
	}
	typeA := mkType("Waitlisted permit", "7000-WAIT")
	typeB := mkType("Open permit", "7001-OPEN")

	// Open type A's waitlist directly via the superuser pool (B3 toggle endpoint TBD).
	if _, err := e.superPool.Exec(ctx, `UPDATE permit_types SET waitlist_open = true WHERE id = $1`, typeA.ID); err != nil {
		t.Fatalf("open waitlist: %v", err)
	}

	// A registered tenant user applies to each type.
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "boater@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}

	apply := func(pt permitType) string {
		var res struct{ Id, Status string }
		decode(t, user.post("/api/v1/applications", obj(
			"permitTypeId", pt.ID,
			"fieldValues", obj(pt.Fields[0].ID, "hello"),
		)), &res)
		if res.Id == "" {
			t.Fatalf("apply for %s: empty id: %+v", pt.ID, res)
		}
		return res.Id
	}
	idA := apply(typeA)
	idB := apply(typeB)

	// Assert via GET /applications/mine.
	type mineApp struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	}
	var mine []mineApp
	decode(t, user.get("/api/v1/applications/mine"), &mine)
	statusByID := map[string]string{}
	for _, a := range mine {
		statusByID[a.ID] = a.Status
	}
	if got := statusByID[idA]; got != "waitlisted" {
		t.Fatalf("type A (waitlist open) expected status 'waitlisted', got %q", got)
	}
	if got := statusByID[idB]; got != "submitted" {
		t.Fatalf("type B (waitlist closed) expected status 'submitted', got %q", got)
	}

	// The waitlisted application carries waitlisted_at; the closed one does not, and the
	// initial event is recorded as a direct (NULL → waitlisted) hop — confirm via superuser.
	var waitlistedAtSet, closedAtNull bool
	if err := e.superPool.QueryRow(ctx, `SELECT waitlisted_at IS NOT NULL FROM permit_applications WHERE id = $1`, idA).Scan(&waitlistedAtSet); err != nil {
		t.Fatalf("query A waitlisted_at: %v", err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT waitlisted_at IS NULL FROM permit_applications WHERE id = $1`, idB).Scan(&closedAtNull); err != nil {
		t.Fatalf("query B waitlisted_at: %v", err)
	}
	if !waitlistedAtSet {
		t.Fatalf("type A application should have waitlisted_at set")
	}
	if !closedAtNull {
		t.Fatalf("type B application should have waitlisted_at NULL")
	}

	var fromStatusNull bool
	var toStatus string
	if err := e.superPool.QueryRow(ctx,
		`SELECT from_status IS NULL, to_status FROM permit_application_events WHERE application_id = $1 ORDER BY created_at LIMIT 1`,
		idA).Scan(&fromStatusNull, &toStatus); err != nil {
		t.Fatalf("query A initial event: %v", err)
	}
	if !fromStatusNull || toStatus != "waitlisted" {
		t.Fatalf("type A initial event should be NULL → waitlisted, got from_null=%v to=%q", fromStatusNull, toStatus)
	}
}
