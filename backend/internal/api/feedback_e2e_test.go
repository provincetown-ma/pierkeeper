package api_test

import (
	"context"
	"strconv"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/tracker"
)

// TestFeedbackE2E drives the feedback button over HTTP (#25): only a signed-in person sends;
// the message becomes a tracker item with source feedback, the municipality of the path and the
// page without its query; the rules refuse with the field; the eleventh message in one hour is
// refused; the item writes a platform audit row.
func TestFeedbackE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()

	// Nobody signed in: 401, at the root and in a town.
	for _, town := range []string{"", "ptown"} {
		if r := e.anon(t, town).post("/api/v1/feedback", obj("kind", "idea", "message", "x", "pageUrl", "https://pierkeeper.com/")); r.StatusCode != 401 {
			t.Fatalf("anonymous feedback (%q): %d, want 401", town, r.StatusCode)
		}
	}

	// A resident signs up in the town and sends a problem from a page with a query and a fragment.
	res := e.anon(t, "ptown")
	if r := res.post("/api/v1/auth/register", obj("email", "fb@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	send := func(body map[string]any) int {
		t.Helper()
		r := res.post("/api/v1/feedback", body)
		r.Body.Close()
		return r.StatusCode
	}
	if c := send(obj("kind", "problem", "message", "  The map is blank on my phone.\nI tried twice.  ",
		"pageUrl", "https://pierkeeper.com/ptown/invoices/1?token=secret#pay",
		"browser", "Mozilla/5.0 (iPhone)", "screenWidth", 390, "screenHeight", 844)); c != 204 {
		t.Fatalf("send a problem: %d, want 204", c)
	}

	// The rules refuse with the field.
	for _, c := range []struct {
		body  map[string]any
		field string
	}{
		{obj("kind", "complaint", "message", "x", "pageUrl", "https://pierkeeper.com/"), "kind"},
		{obj("kind", "idea", "message", "   ", "pageUrl", "https://pierkeeper.com/"), "message"},
		{obj("kind", "idea", "message", strings.Repeat("a", 5001), "pageUrl", "https://pierkeeper.com/"), "message"},
		{obj("kind", "idea", "message", "x", "pageUrl", "javascript:alert(1)"), "pageUrl"},
		{obj("kind", "idea", "message", "x", "pageUrl", "https://pierkeeper.com/", "screenWidth", -1, "screenHeight", 5), "screenWidth"},
	} {
		var bad struct{ Message, Field string }
		decodeStatus(t, res.post("/api/v1/feedback", c.body), 400, &bad)
		if bad.Field != c.field || bad.Message == "" {
			t.Fatalf("refusal for %v: %+v, want field %s", c.body["kind"], bad, c.field)
		}
	}

	// A super user finds the item in the tracker.
	hash, err := auth.Hash("superadminpw12")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `INSERT INTO identities (email,password_hash,email_verified_at,display_name,is_platform_admin,status)
		VALUES ('ops@harbor.app',$1,now(),'Olive Ops',true,'active')`, hash); err != nil {
		t.Fatal(err)
	}
	ops := e.anon(t, "")
	if r := ops.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("super user login: %d", r.StatusCode)
	}
	var rows []trackerItemJSON
	decodeStatus(t, ops.get("/api/v1/admin/tracker/items?q=blank"), 200, &rows)
	if len(rows) != 1 {
		t.Fatalf("tracker search: %d rows, want 1", len(rows))
	}
	var bug trackerItemJSON
	decodeStatus(t, ops.get("/api/v1/admin/tracker/items/"+strconv.Itoa(rows[0].Number)), 200, &bug)
	if bug.Kind != "bug" || bug.Source != "feedback" || bug.Status != "backlog" || bug.ReporterName != "fb@x.test" ||
		bug.Title != "The map is blank on my phone." || bug.Priority != nil {
		t.Fatalf("feedback item: %+v", bug)
	}
	if bug.PageUrl != "https://pierkeeper.com/ptown/invoices/1" {
		t.Fatalf("page: %q, want no query and no fragment", bug.PageUrl)
	}
	if bug.Municipality == nil || bug.Municipality.Slug != "ptown" {
		t.Fatalf("municipality: %+v, want ptown (from the path)", bug.Municipality)
	}
	for _, want := range []string{"The map is blank on my phone.\nI tried twice.", "Sent with the feedback button.", "Browser: Mozilla/5.0 (iPhone)", "Window: 390 × 844 pixels"} {
		if !strings.Contains(bug.WhatHappened, want) {
			t.Fatalf("text %q does not hold %q", bug.WhatHappened, want)
		}
	}
	var audits int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log
		WHERE action = 'tracker.item.create' AND actor_email = 'fb@x.test' AND detail->>'source' = 'feedback'`).Scan(&audits); err != nil || audits != 1 {
		t.Fatalf("audit rows: %d (%v), want 1", audits, err)
	}
	// The history of the item starts with the filing by the sender (#303).
	var tl []trackerEntryJSON
	decodeStatus(t, ops.get("/api/v1/admin/tracker/items/"+strconv.Itoa(bug.Number)+"/timeline"), 200, &tl)
	if len(tl) != 1 || tl[0].Type != "created" || tl[0].ActorName != "fb@x.test" {
		t.Fatalf("feedback timeline: %+v", tl)
	}

	// An idea at the root of the host: a feature with no municipality.
	if r := ops.post("/api/v1/feedback", obj("kind", "idea", "message", "Show the tide on the chart.", "pageUrl", "https://pierkeeper.com/admin/tenants")); r.StatusCode != 204 {
		t.Fatalf("idea at the root: %d", r.StatusCode)
	}
	decodeStatus(t, ops.get("/api/v1/admin/tracker/items?q=tide"), 200, &rows)
	var idea trackerItemJSON
	decodeStatus(t, ops.get("/api/v1/admin/tracker/items/"+strconv.Itoa(rows[0].Number)), 200, &idea)
	if idea.Kind != "feature" || idea.Municipality != nil || !strings.HasPrefix(idea.WhatItDoes, "Show the tide on the chart.") {
		t.Fatalf("idea: %+v", idea)
	}

	// At most tracker.FeedbackPerHour (100) in one hour for one person: the resident sent 1, so
	// the rest pass and the next one fails.
	more := tracker.FeedbackPerHour - 1
	for i := 0; i < more; i++ {
		if c := send(obj("kind", "idea", "message", "More "+strconv.Itoa(i), "pageUrl", "https://pierkeeper.com/ptown/")); c != 204 {
			t.Fatalf("message %d: %d, want 204", i+2, c)
		}
	}
	// The super user got an email about each of the new items (#303).
	fbMail := 0
	for _, m := range e.mail.to("ops@harbor.app") {
		if strings.Contains(m.Subject, "new feature request") && strings.Contains(m.TextBody, "fb@x.test filed a new feature request") {
			fbMail++
		}
	}
	if fbMail != more {
		t.Fatalf("Ops got %d emails about the feedback items, want %d", fbMail, more)
	}
	var tooMany struct{ Message string }
	decodeStatus(t, res.post("/api/v1/feedback", obj("kind", "idea", "message", "One more", "pageUrl", "https://pierkeeper.com/ptown/")), 429, &tooMany)
	if !strings.Contains(tooMany.Message, strconv.Itoa(tracker.FeedbackPerHour)+" messages in the last hour") {
		t.Fatalf("429 message: %q", tooMany.Message)
	}
	// Another person is not limited by the resident's messages.
	if r := ops.post("/api/v1/feedback", obj("kind", "idea", "message", "Another idea", "pageUrl", "https://pierkeeper.com/")); r.StatusCode != 204 {
		t.Fatalf("another person: %d, want 204", r.StatusCode)
	}
	// An hour later the resident can send again.
	if _, err := e.superPool.Exec(ctx, `UPDATE tracker_items SET created_at = created_at - interval '61 minutes' WHERE reporter_name = 'fb@x.test'`); err != nil {
		t.Fatal(err)
	}
	if c := send(obj("kind", "idea", "message", "Back again", "pageUrl", "https://pierkeeper.com/ptown/")); c != 204 {
		t.Fatalf("after an hour: %d, want 204", c)
	}

	// FEEDBACK_PER_HOUR changes the limit (the default is 100). With 2, the resident sends one more.
	limited := tracker.NewService(e.store)
	limited.SetFeedbackPerHour(2)
	e.srv.SetTracker(limited)
	if c := send(obj("kind", "idea", "message", "Second in the hour", "pageUrl", "https://pierkeeper.com/ptown/")); c != 204 {
		t.Fatalf("second under a limit of 2: %d, want 204", c)
	}
	decodeStatus(t, res.post("/api/v1/feedback", obj("kind", "idea", "message", "Third", "pageUrl", "https://pierkeeper.com/ptown/")), 429, &tooMany)
	if !strings.Contains(tooMany.Message, "2 messages in the last hour") {
		t.Fatalf("429 message under a limit of 2: %q", tooMany.Message)
	}
}
