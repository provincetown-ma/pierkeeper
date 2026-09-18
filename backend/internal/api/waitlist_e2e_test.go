package api_test

import (
	"context"
	"testing"
)

// TestWaitlistAutoRouteE2E exercises the capacity-driven submit routing on the NEW model: a
// permit type with waitlist_mode='always' (capacity unlimited) waitlists every NEW application
// (status='waitlisted') instead of 'submitted'; a type left at the default waitlist_mode='none'
// routes normally. Setting a type back to 'none' (via PUT, or the HM Waitlist action's inverse)
// routes its next application normally too. GET /admin/permit-types reflects waitlistMode;
// non-admins are 403 on the catalog write.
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
	// mkType builds a none-mode type with one required text field and the given waitlist mode
	// (capacity unlimited so 'always' waitlists every application regardless of count).
	mkType := func(name, gl, waitlistMode string) permitType {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", name, "priceCents", 5000, "glCodeId", glCodeID(t, admin, gl), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"waitlistMode", waitlistMode, "capacityMode", "unlimited",
			"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
		)), &pt)
		if pt.ID == "" || len(pt.Fields) != 1 {
			t.Fatalf("create type %s: %+v", name, pt)
		}
		return pt
	}
	// Type A waitlists always; type B routes normally (default 'none').
	typeA := mkType("Waitlisted permit", "7000-WAIT", "always")
	typeB := mkType("Open permit", "7001-OPEN", "none")

	waitlistModeOf := func(id string) string {
		var types []struct {
			ID           string `json:"id"`
			WaitlistMode string `json:"waitlistMode"`
		}
		decode(t, admin.get("/api/v1/admin/permit-types"), &types)
		for _, tp := range types {
			if tp.ID == id {
				return tp.WaitlistMode
			}
		}
		t.Fatalf("permit type %s not in GET /admin/permit-types", id)
		return ""
	}
	if waitlistModeOf(typeA.ID) != "always" {
		t.Fatalf("type A should have waitlistMode=always, got %q", waitlistModeOf(typeA.ID))
	}
	if waitlistModeOf(typeB.ID) != "none" {
		t.Fatalf("type B should have waitlistMode=none, got %q", waitlistModeOf(typeB.ID))
	}

	// A registered tenant user applies to each type.
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "boater@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, user)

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
	statusOf := func(id string) string {
		var mine []mineApp
		decode(t, user.get("/api/v1/applications/mine"), &mine)
		for _, a := range mine {
			if a.ID == id {
				return a.Status
			}
		}
		return ""
	}
	if got := statusOf(idA); got != "waitlisted" {
		t.Fatalf("type A (waitlist always) expected status 'waitlisted', got %q", got)
	}
	if got := statusOf(idB); got != "submitted" {
		t.Fatalf("type B (waitlist none) expected status 'submitted', got %q", got)
	}

	// HM sets type A back to waitlistMode='none' (full-type PUT) → a NEW application for it
	// now routes normally ('submitted').
	if r := admin.put("/api/v1/admin/permit-types/"+typeA.ID, obj(
		"name", "Waitlisted permit", "priceCents", 5000, "glCodeId", glCodeID(t, admin, "7000-WAIT"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"waitlistMode", "none", "capacityMode", "unlimited",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)); r.StatusCode != 200 {
		t.Fatalf("close waitlist (PUT): %d", r.StatusCode)
	}
	if waitlistModeOf(typeA.ID) != "none" {
		t.Fatalf("GET should reflect type A waitlistMode=none after PUT")
	}
	// The PUT replaced the field set, so re-read type A's (new) field id for the next apply.
	var typesAfter []permitType
	decode(t, admin.get("/api/v1/admin/permit-types"), &typesAfter)
	var typeAFieldID string
	for _, tp := range typesAfter {
		if tp.ID == typeA.ID && len(tp.Fields) == 1 {
			typeAFieldID = tp.Fields[0].ID
		}
	}
	if typeAFieldID == "" {
		t.Fatalf("could not re-read type A field id after PUT")
	}
	user2 := e.client(t, ptown)
	user2.ensureCSRF()
	if r := user2.post("/api/v1/auth/register", obj("email", "boater2@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register user2: %d", r.StatusCode)
	}
	completeProfile(t, user2)
	var afterClose struct{ Id, Status string }
	decode(t, user2.post("/api/v1/applications", obj(
		"permitTypeId", typeA.ID, "fieldValues", obj(typeAFieldID, "later"),
	)), &afterClose)
	if afterClose.Id == "" {
		t.Fatalf("after setting A's waitlistMode=none, apply should succeed: %+v", afterClose)
	}
	// The apply HTTP response always reports 'submitted'; assert the REAL persisted status.
	var afterCloseStatus string
	if err := e.superPool.QueryRow(ctx, `SELECT status FROM permit_applications WHERE id=$1`, afterClose.Id).Scan(&afterCloseStatus); err != nil {
		t.Fatalf("query afterClose status: %v", err)
	}
	if afterCloseStatus != "submitted" {
		t.Fatalf("after setting A's waitlistMode=none, new app should be 'submitted', got %q", afterCloseStatus)
	}

	// Non-admin (the boater) cannot write the catalog → 403.
	if r := user.put("/api/v1/admin/permit-types/"+typeA.ID, obj(
		"name", "x", "priceCents", 0, "glCodeId", glCodeID(t, admin, "x"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "waitlistMode", "always",
	)); r.StatusCode != 403 {
		t.Fatalf("non-admin catalog write want 403, got %d", r.StatusCode)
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

// TestWaitlistOfferCycleE2E exercises Task B2: FIFO position, HM offer-next, applicant
// accept/decline, decline-stay position preservation, and auto-advance to the next in line.
// The type uses the NEW capacity-driven model (waitlist_mode='always', capacity unlimited)
// so both applications auto-waitlist.
func TestWaitlistOfferCycleE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// A none-mode type with one required text field; waitlist always (capacity unlimited) so
	// every application auto-waitlists.
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 5000, "glCodeId", glCodeID(t, admin, "7100-RACK"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none",
		"waitlistMode", "always", "capacityMode", "unlimited",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)
	if pt.ID == "" || len(pt.Fields) != 1 {
		t.Fatalf("create type: %+v", pt)
	}

	// Register two tenant users and apply (both auto-waitlist).
	mkUser := func(email string) *client {
		c := e.client(t, ptown)
		c.ensureCSRF()
		if r := c.post("/api/v1/auth/register", obj("email", email, "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
			t.Fatalf("register %s: %d", email, r.StatusCode)
		}
		completeProfile(t, c)
		return c
	}
	apply := func(c *client) string {
		var res struct{ Id, Status string }
		decode(t, c.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &res)
		if res.Id == "" {
			t.Fatalf("apply: empty id (%+v)", res)
		}
		return res.Id
	}
	userA := mkUser("usera@x.test")
	idA := apply(userA)
	userB := mkUser("userb@x.test")
	idB := apply(userB)

	type mineApp struct {
		ID               string `json:"id"`
		Status           string `json:"status"`
		WaitlistPosition *int   `json:"waitlistPosition"`
		WaitlistSize     *int   `json:"waitlistSize"`
	}
	mineOf := func(c *client) map[string]mineApp {
		var mine []mineApp
		decode(t, c.get("/api/v1/applications/mine"), &mine)
		m := map[string]mineApp{}
		for _, a := range mine {
			m[a.ID] = a
		}
		return m
	}
	wantPos := func(c *client, id string, status string, pos, size int) {
		t.Helper()
		a := mineOf(c)[id]
		if a.Status != status {
			t.Fatalf("app %s: status=%q want %q", id, a.Status, status)
		}
		if a.WaitlistPosition == nil || a.WaitlistSize == nil {
			t.Fatalf("app %s: nil position/size (%+v)", id, a)
		}
		if *a.WaitlistPosition != pos || *a.WaitlistSize != size {
			t.Fatalf("app %s: pos=%d size=%d want pos=%d size=%d", id, *a.WaitlistPosition, *a.WaitlistSize, pos, size)
		}
	}

	// FIFO: A is position 1, B is position 2; size 2.
	wantPos(userA, idA, "waitlisted", 1, 2)
	wantPos(userB, idB, "waitlisted", 2, 2)

	// Admin offer-next → A becomes offered (still position 1 of 2).
	if r := admin.post("/api/v1/admin/permit-types/"+pt.ID+"/offer-next", nil); r.StatusCode != 204 {
		t.Fatalf("offer-next: %d", r.StatusCode)
	}
	wantPos(userA, idA, "offered", 1, 2)

	// A declines but stays → back to waitlisted at position 1 (waitlisted_at preserved) AND
	// B is auto-advanced to offered.
	if r := userA.post("/api/v1/applications/"+idA+"/decline-offer", obj("stay", true)); r.StatusCode != 204 {
		t.Fatalf("A decline-stay: %d", r.StatusCode)
	}
	wantPos(userA, idA, "waitlisted", 1, 2)
	wantPos(userB, idB, "offered", 2, 2)

	// B accepts the offer → granted (none-mode → permit row, no further HM step).
	if r := userB.post("/api/v1/applications/"+idB+"/accept-offer", nil); r.StatusCode != 204 {
		t.Fatalf("B accept-offer: %d", r.StatusCode)
	}
	{
		var status string
		if err := e.superPool.QueryRow(ctx, `SELECT status FROM permit_applications WHERE id=$1`, idB).Scan(&status); err != nil {
			t.Fatalf("B status: %v", err)
		}
		if status != "granted" {
			t.Fatalf("B should be granted, got %q", status)
		}
		var permits int
		if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM permits WHERE application_id=$1`, idB).Scan(&permits); err != nil {
			t.Fatalf("B permit count: %v", err)
		}
		if permits != 1 {
			t.Fatalf("B should have 1 permit, got %d", permits)
		}
	}
	// A is now the only one in line: position 1 of 1.
	wantPos(userA, idA, "waitlisted", 1, 1)

	// Admin GET /admin/waitlist for the type → one entry (A), position 1.
	{
		var entries []struct {
			ID       string `json:"id"`
			Status   string `json:"status"`
			Position int    `json:"position"`
		}
		decode(t, admin.get("/api/v1/admin/waitlist?permitTypeId="+pt.ID), &entries)
		if len(entries) != 1 || entries[0].ID != idA || entries[0].Position != 1 {
			t.Fatalf("admin waitlist: %+v", entries)
		}
	}

	// Now an offered app that declines-to-leave: offer A, then A declines {stay:false} →
	// withdrawn, no one left to advance, size shrinks to 0.
	if r := admin.post("/api/v1/admin/applications/"+idA+"/offer", nil); r.StatusCode != 204 {
		t.Fatalf("offer A: %d", r.StatusCode)
	}
	wantPos(userA, idA, "offered", 1, 1)
	if r := userA.post("/api/v1/applications/"+idA+"/decline-offer", obj("stay", false)); r.StatusCode != 204 {
		t.Fatalf("A decline-leave: %d", r.StatusCode)
	}
	{
		var status string
		_ = e.superPool.QueryRow(ctx, `SELECT status FROM permit_applications WHERE id=$1`, idA).Scan(&status)
		if status != "withdrawn" {
			t.Fatalf("A should be withdrawn, got %q", status)
		}
		var inLine int
		_ = e.superPool.QueryRow(ctx, `SELECT count(*) FROM permit_applications WHERE permit_type_id=$1 AND status IN ('waitlisted','offered')`, pt.ID).Scan(&inLine)
		if inLine != 0 {
			t.Fatalf("waitlist should be empty, got %d in line", inLine)
		}
	}

	// Non-owner accept/decline → 403. C (a third user) targets A's withdrawn app id; the
	// owner check fires before any status check, so 403 regardless of state.
	userC := mkUser("userc@x.test")
	if r := userC.post("/api/v1/applications/"+idA+"/accept-offer", nil); r.StatusCode != 403 {
		t.Fatalf("non-owner accept-offer want 403, got %d", r.StatusCode)
	}
	if r := userC.post("/api/v1/applications/"+idA+"/decline-offer", obj("stay", true)); r.StatusCode != 403 {
		t.Fatalf("non-owner decline-offer want 403, got %d", r.StatusCode)
	}
}
