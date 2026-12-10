package api_test

import (
	"context"
	"fmt"
	"testing"
	"time"
)

// TestWaitlistAutoRouteE2E exercises the capacity-driven submit routing on the NEW model: a
// permit type with waitlist_mode='always' (capacity unlimited) waitlists every NEW application
// (status='waitlisted') instead of 'submitted'; a type left at the default waitlist_mode='none'
// routes normally. Setting a type back to 'none' (via PUT, or the HM Waitlist action's inverse)
// routes its next application normally too. GET /admin/permit-types reflects waitlistMode;
// non-admins are 403 on the catalog write.
func TestWaitlistAutoRouteE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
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
	const ptown = "ptown"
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

// TestWaitlistPersonPositionsAndDatesE2E verifies multi-queue positions/sizes, waitlistedAt
// round-trip on /applications/mine and /admin/applications?userId=, lifecycle omission on
// withdrawn, missing waitlisted_at omission (no invented dates), and large (>25 row) queues.
func TestWaitlistPersonPositionsAndDatesE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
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
	mkType := func(name, gl string) permitType {
		var pt permitType
		decode(t, admin.post("/api/v1/admin/permit-types", obj(
			"name", name, "priceCents", 5000, "glCodeId", glCodeID(t, admin, gl), "active", true,
			"billingPeriod", "seasonal", "spatialMode", "none",
			"waitlistMode", "always", "capacityMode", "unlimited",
			"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
		)), &pt)
		if pt.ID == "" || len(pt.Fields) != 1 {
			t.Fatalf("create type %s: %+v", name, pt)
		}
		return pt
	}
	queue1 := mkType("Kayak rack", "7100-RACK")
	queue2 := mkType("Dinghy dock", "7101-DINGHY")
	queue3 := mkType("Harbor slip", "7102-SLIP")

	mkUser := func(email string) *client {
		c := e.client(t, ptown)
		c.ensureCSRF()
		if r := c.post("/api/v1/auth/register", obj("email", email, "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
			t.Fatalf("register %s: %d", email, r.StatusCode)
		}
		completeProfile(t, c)
		return c
	}
	apply := func(c *client, pt permitType) string {
		var res struct{ Id string }
		decode(t, c.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &res)
		if res.Id == "" {
			t.Fatalf("apply %s: empty id", pt.ID)
		}
		return res.Id
	}

	userA := mkUser("alpha@x.test")
	userB := mkUser("bravo@x.test")
	userC := mkUser("charlie@x.test")

	// Queue 1: A first, then B (A is #1 of 2).
	appA1 := apply(userA, queue1)
	appB1 := apply(userB, queue1)
	// Queue 2: B first, then A (A is #2 of 2).
	appB2 := apply(userB, queue2)
	appA2 := apply(userA, queue2)

	var userAID, userBID string
	if err := e.superPool.QueryRow(ctx, `SELECT u.id::text FROM users u JOIN identity_emails ie ON ie.identity_id = u.identity_id WHERE u.tenant_id = $1 AND ie.email = 'alpha@x.test'`, e.tenantID).Scan(&userAID); err != nil {
		t.Fatalf("lookup userA id: %v", err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT u.id::text FROM users u JOIN identity_emails ie ON ie.identity_id = u.identity_id WHERE u.tenant_id = $1 AND ie.email = 'bravo@x.test'`, e.tenantID).Scan(&userBID); err != nil {
		t.Fatalf("lookup userB id: %v", err)
	}

	type appDTO struct {
		ID               string  `json:"id"`
		Status           string  `json:"status"`
		PermitTypeName   string  `json:"permitTypeName"`
		WaitlistPosition *int    `json:"waitlistPosition"`
		WaitlistSize     *int    `json:"waitlistSize"`
		WaitlistedAt     *string `json:"waitlistedAt"`
	}

	readMine := func(c *client) map[string]appDTO {
		var list []appDTO
		decode(t, c.get("/api/v1/applications/mine"), &list)
		m := map[string]appDTO{}
		for _, a := range list {
			m[a.ID] = a
		}
		return m
	}
	readAdminUser := func(uid string) map[string]appDTO {
		var list []appDTO
		decode(t, admin.get("/api/v1/admin/applications?userId="+uid), &list)
		m := map[string]appDTO{}
		for _, a := range list {
			m[a.ID] = a
		}
		return m
	}

	assertEntry := func(got appDTO, status string, pos, size int, wantDate bool) {
		t.Helper()
		if got.Status != status {
			t.Fatalf("app %s status=%q want %q", got.ID, got.Status, status)
		}
		if got.WaitlistPosition == nil || got.WaitlistSize == nil || *got.WaitlistPosition != pos || *got.WaitlistSize != size {
			t.Fatalf("app %s pos/size=(%v,%v) want (%d,%d)", got.ID, got.WaitlistPosition, got.WaitlistSize, pos, size)
		}
		if wantDate {
			if got.WaitlistedAt == nil || *got.WaitlistedAt == "" {
				t.Fatalf("app %s expected non-empty waitlistedAt", got.ID)
			}
			if _, err := time.Parse(time.RFC3339, *got.WaitlistedAt); err != nil {
				t.Fatalf("app %s invalid RFC3339 waitlistedAt %q: %v", got.ID, *got.WaitlistedAt, err)
			}
		} else if got.WaitlistedAt != nil {
			t.Fatalf("app %s expected nil waitlistedAt, got %q", got.ID, *got.WaitlistedAt)
		}
	}

	// Both personal and admin reads agree on multi-queue positions and expose only A's applications.
	mineA := readMine(userA)
	adminA := readAdminUser(userAID)
	if len(mineA) != 2 || len(adminA) != 2 {
		t.Fatalf("expected exactly 2 apps for userA (no other applicants), got mine=%d admin=%d", len(mineA), len(adminA))
	}
	assertEntry(mineA[appA1], "waitlisted", 1, 2, true)
	assertEntry(adminA[appA1], "waitlisted", 1, 2, true)
	assertEntry(mineA[appA2], "waitlisted", 2, 2, true)
	assertEntry(adminA[appA2], "waitlisted", 2, 2, true)
	origA2At := *mineA[appA2].WaitlistedAt

	// Offer Queue 2's #1 (B), then B declines to leave (withdrawn) -> A becomes offered (#1 of 1)
	// with original waitlistedAt preserved; B's withdrawn row omits waitlistPosition/Size/At.
	if r := admin.post("/api/v1/admin/permit-types/"+queue2.ID+"/offer-next", nil); r.StatusCode != 204 {
		t.Fatalf("offer-next queue2: %d", r.StatusCode)
	}
	assertEntry(readMine(userB)[appB2], "offered", 1, 2, true)
	assertEntry(readAdminUser(userBID)[appB2], "offered", 1, 2, true)

	if r := userB.post("/api/v1/applications/"+appB2+"/decline-offer", obj("stay", false)); r.StatusCode != 204 {
		t.Fatalf("B decline-leave: %d", r.StatusCode)
	}
	bWithdrawn := readMine(userB)[appB2]
	if bWithdrawn.Status != "withdrawn" || bWithdrawn.WaitlistPosition != nil || bWithdrawn.WaitlistSize != nil || bWithdrawn.WaitlistedAt != nil {
		t.Fatalf("withdrawn app must omit waitlist fields, got %+v", bWithdrawn)
	}
	bWithdrawnAdmin := readAdminUser(userBID)[appB2]
	if bWithdrawnAdmin.Status != "withdrawn" || bWithdrawnAdmin.WaitlistPosition != nil || bWithdrawnAdmin.WaitlistSize != nil || bWithdrawnAdmin.WaitlistedAt != nil {
		t.Fatalf("admin withdrawn app must omit waitlist fields, got %+v", bWithdrawnAdmin)
	}

	aOfferedMine := readMine(userA)[appA2]
	aOfferedAdmin := readAdminUser(userAID)[appA2]
	assertEntry(aOfferedMine, "offered", 1, 1, true)
	assertEntry(aOfferedAdmin, "offered", 1, 1, true)
	if *aOfferedMine.WaitlistedAt != origA2At || *aOfferedAdmin.WaitlistedAt != origA2At {
		t.Fatalf("offered waitlistedAt changed: mine=%q admin=%q orig=%q", *aOfferedMine.WaitlistedAt, *aOfferedAdmin.WaitlistedAt, origA2At)
	}

	// Unknown historical timestamp (waitlisted_at IS NULL) with 2 dated rows: must stay omitted
	// (never invented) and sort NULLS LAST (#3 behind dated #1 and #2), matching ListWaitlistForType.
	appC1 := apply(userC, queue1)
	if _, err := e.superPool.Exec(ctx, `UPDATE permit_applications SET waitlisted_at = NULL WHERE id = $1`, appA1); err != nil {
		t.Fatalf("clear waitlisted_at: %v", err)
	}
	assertEntry(readMine(userB)[appB1], "waitlisted", 1, 3, true)
	assertEntry(readMine(userC)[appC1], "waitlisted", 2, 3, true)
	assertEntry(readMine(userA)[appA1], "waitlisted", 3, 3, false)
	assertEntry(readAdminUser(userAID)[appA1], "waitlisted", 3, 3, false)
	{
		var entries []struct {
			ID           string `json:"id"`
			Position     int    `json:"position"`
			WaitlistedAt string `json:"waitlistedAt"`
		}
		decode(t, admin.get("/api/v1/admin/waitlist?permitTypeId="+queue1.ID), &entries)
		if len(entries) != 3 ||
			entries[0].ID != appB1 || entries[0].Position != 1 ||
			entries[1].ID != appC1 || entries[1].Position != 2 ||
			entries[2].ID != appA1 || entries[2].Position != 3 || entries[2].WaitlistedAt != "" {
			t.Fatalf("ListWaitlistForType must match WaitlistPosition NULLS LAST (1,2,3), got %+v", entries)
		}
	}

	// Large queue (>25 rows): seed 27 earlier waitlisted rows in queue3, then A applies as #28 of 28.
	baseAt := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	for i := 0; i < 27; i++ {
		email := fmt.Sprintf("waiter-%02d@x.test", i)
		var uid string
		if err := e.superPool.QueryRow(ctx,
			`WITH ins AS (
			   INSERT INTO identities (status) VALUES ('active') RETURNING id
			 ),
			 ins_email AS (
			   INSERT INTO identity_emails (identity_id, email, is_primary)
			   SELECT id, lower(trim($1)), true FROM ins
			 )
			 INSERT INTO users (tenant_id, identity_id, email, role, status)
			 SELECT $2, id, $1, 'user', 'active' FROM ins RETURNING id::text`,
			email, e.tenantID).Scan(&uid); err != nil {
			t.Fatalf("seed waiter user %d: %v", i, err)
		}
		if _, err := e.superPool.Exec(ctx,
			`INSERT INTO permit_applications (tenant_id, user_id, permit_type_id, note, applicant_phone, vessel_name, vessel_type, field_values, status, waitlisted_at, application_number)
			 VALUES ($1, $2, $3, '', '', '', '', '{}'::jsonb, 'waitlisted', $4, $5)`,
			e.tenantID, uid, queue3.ID, baseAt.Add(time.Duration(i)*time.Hour), 100+i); err != nil {
			t.Fatalf("seed waiter app %d: %v", i, err)
		}
	}
	appA3 := apply(userA, queue3)
	mineA = readMine(userA)
	adminA = readAdminUser(userAID)
	if len(mineA) != 3 || len(adminA) != 3 {
		t.Fatalf("large queue must expose only A's 3 apps, got mine=%d admin=%d", len(mineA), len(adminA))
	}
	assertEntry(mineA[appA3], "waitlisted", 28, 28, true)
	assertEntry(adminA[appA3], "waitlisted", 28, 28, true)
}

// TestWaitlistCrossTownIsolationE2E verifies that waitlist positions, queue sizes, waitlistedAt,
// and userId-filtered admin reads are strictly isolated per municipality even for a shared identity.
func TestWaitlistCrossTownIsolationE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"
	const glou = "glou"

	var ptownTypeID string
	if err := e.superPool.QueryRow(ctx,
		`WITH g AS (
		   INSERT INTO gl_codes (tenant_id, code) VALUES ($1,'7400-PT')
		   ON CONFLICT (tenant_id, code) WHERE removed_at IS NULL DO UPDATE SET code = EXCLUDED.code RETURNING id
		 )
		 INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code_id, active, billing_period, spatial_mode, waitlist_mode, capacity_mode)
		 SELECT $1, 'Harbor Waitlist', 'harbor-waitlist', '', 0, g.id, true, 'seasonal', 'none', 'always', 'unlimited' FROM g RETURNING id::text`,
		e.tenantID).Scan(&ptownTypeID); err != nil {
		t.Fatalf("seed ptown type: %v", err)
	}

	var gtid, glouTypeID string
	if err := e.superPool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('glou', 'Gloucester') RETURNING id::text`).Scan(&gtid); err != nil {
		t.Fatalf("seed gloucester: %v", err)
	}
	if err := e.superPool.QueryRow(ctx,
		`WITH g AS (
		   INSERT INTO gl_codes (tenant_id, code) VALUES ($1,'7400-GL')
		   ON CONFLICT (tenant_id, code) WHERE removed_at IS NULL DO UPDATE SET code = EXCLUDED.code RETURNING id
		 )
		 INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code_id, active, billing_period, spatial_mode, waitlist_mode, capacity_mode)
		 SELECT $1, 'Harbor Waitlist', 'harbor-waitlist', '', 0, g.id, true, 'seasonal', 'none', 'always', 'unlimited' FROM g RETURNING id::text`,
		gtid).Scan(&glouTypeID); err != nil {
		t.Fatalf("seed glou type: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO profile_fields (tenant_id, field_key, label, field_type, requirement, options, position, built_in) VALUES
		 ($1,'full_name','Full name','text','required_to_submit','[]',0,true),
		 ($1,'mailing_address','Mailing address','address','required_to_submit','[]',1,true)`,
		gtid); err != nil {
		t.Fatalf("seed glou profile schema: %v", err)
	}

	// Someone else joins Gloucester's waitlist first so the shared identity lands at #2 of 2 there.
	glouFirst := e.client(t, glou)
	glouFirst.ensureCSRF()
	if r := glouFirst.post("/api/v1/auth/register", obj("email", "gloufirst@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register gloufirst: %d", r.StatusCode)
	}
	completeProfile(t, glouFirst)
	if r := glouFirst.post("/api/v1/applications", obj("permitTypeId", glouTypeID, "fieldValues", obj())); r.StatusCode != 200 {
		t.Fatalf("gloufirst apply: %d", r.StatusCode)
	}

	// Shared identity registers at ptown (#1 of 1) and applies at glou (#2 of 2).
	atPtown := e.client(t, ptown)
	atPtown.ensureCSRF()
	if r := atPtown.post("/api/v1/auth/register", obj("email", "shared@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register shared: %d", r.StatusCode)
	}
	completeProfile(t, atPtown)
	var ptRes struct{ Id string }
	decode(t, atPtown.post("/api/v1/applications", obj("permitTypeId", ptownTypeID, "fieldValues", obj())), &ptRes)

	atGlou := e.client(t, glou)
	atGlou.ensureCSRF()
	if r := atGlou.post("/api/v1/auth/login", obj("email", "shared@x.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("login shared at glou: %d", r.StatusCode)
	}
	var glRes struct{ Id string }
	decode(t, atGlou.post("/api/v1/applications", obj("permitTypeId", glouTypeID, "fieldValues", obj())), &glRes)

	type mineRow struct {
		ID               string  `json:"id"`
		WaitlistPosition *int    `json:"waitlistPosition"`
		WaitlistSize     *int    `json:"waitlistSize"`
		WaitlistedAt     *string `json:"waitlistedAt"`
	}
	var ptMine, glMine []mineRow
	decode(t, atPtown.get("/api/v1/applications/mine"), &ptMine)
	decode(t, atGlou.get("/api/v1/applications/mine"), &glMine)
	if len(ptMine) != 1 || ptMine[0].ID != ptRes.Id || *ptMine[0].WaitlistPosition != 1 || *ptMine[0].WaitlistSize != 1 || ptMine[0].WaitlistedAt == nil {
		t.Fatalf("ptown /applications/mine unexpected: %+v", ptMine)
	}
	if len(glMine) != 1 || glMine[0].ID != glRes.Id || *glMine[0].WaitlistPosition != 2 || *glMine[0].WaitlistSize != 2 || glMine[0].WaitlistedAt == nil {
		t.Fatalf("glou /applications/mine unexpected: %+v", glMine)
	}

	// Admin at ptown sees only the ptown row for the shared person, and sees nothing for glou's user id.
	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	var ptUserID, glUserID string
	_ = e.superPool.QueryRow(ctx, `SELECT u.id::text FROM users u JOIN identity_emails ie ON ie.identity_id = u.identity_id WHERE u.tenant_id = $1 AND ie.email = 'shared@x.test'`, e.tenantID).Scan(&ptUserID)
	_ = e.superPool.QueryRow(ctx, `SELECT u.id::text FROM users u JOIN identity_emails ie ON ie.identity_id = u.identity_id WHERE u.tenant_id = $1 AND ie.email = 'shared@x.test'`, gtid).Scan(&glUserID)

	var ptAdminApps, crossAdminApps []mineRow
	decode(t, admin.get("/api/v1/admin/applications?userId="+ptUserID), &ptAdminApps)
	decode(t, admin.get("/api/v1/admin/applications?userId="+glUserID), &crossAdminApps)
	if len(ptAdminApps) != 1 || ptAdminApps[0].ID != ptRes.Id || *ptAdminApps[0].WaitlistPosition != 1 || *ptAdminApps[0].WaitlistSize != 1 || ptAdminApps[0].WaitlistedAt == nil {
		t.Fatalf("ptown admin /applications unexpected: %+v", ptAdminApps)
	}
	if len(crossAdminApps) != 0 {
		t.Fatalf("ptown admin must not see glou applications: %+v", crossAdminApps)
	}
}
