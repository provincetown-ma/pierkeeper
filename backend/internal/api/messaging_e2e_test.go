package api_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// TestMessagingE2E: the messages.send permission gates the feature (and spreads only from a
// holder); an audience resolves by permit type, by money owed and by hand; a send queues one
// delivery per person per channel; the background sender emails them; the person reads it in
// the app and the bell clears. Text messages are refused until a provider is set up.
func TestMessagingE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	mkUser := func(email string) *client {
		c := e.client(t, ptown)
		c.ensureCSRF()
		if r := c.post("/api/v1/auth/register", obj("email", email, "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
			t.Fatalf("register %s: %d", email, r.StatusCode)
		}
		completeProfile(t, c)
		return c
	}
	memberID := func(email string) string {
		var id string
		e.giveRecord(t, email)
		if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE email=$1`, email).Scan(&id); err != nil {
			t.Fatalf("member %s: %v", email, err)
		}
		return id
	}
	type me struct {
		Permissions []string `json:"permissions"`
	}

	// --- 1. Gated: an admin without the permission cannot open the feature. ---
	var m0 me
	decode(t, admin.get("/api/v1/auth/me"), &m0)
	if len(m0.Permissions) != 0 {
		t.Fatalf("the test admin starts with no permissions: %v", m0.Permissions)
	}
	if c := admin.get("/api/v1/admin/messages/channels").StatusCode; c != 403 {
		t.Fatalf("no permission: want 403, got %d", c)
	}
	adminID := memberID(e.adminEmail)

	// A second admin, created by a tenant admin, starts with no permission either.
	if r := admin.post("/api/v1/admin/users", obj("email", "deputy@ptown.test", "displayName", "Deputy")); r.StatusCode != 200 {
		t.Fatalf("create deputy: %d", r.StatusCode)
	}
	deputyID := memberID("deputy@ptown.test")
	// You can only give a permission you hold.
	if r := admin.put("/api/v1/admin/users/"+deputyID+"/permissions", obj("permissions", []string{"messages.send"})); r.StatusCode != 403 {
		t.Fatalf("grant without holding it: want 403, got %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE users SET permissions='{messages.send}' WHERE id=$1`, adminID); err != nil {
		t.Fatal(err)
	}
	var m1 me
	decode(t, admin.get("/api/v1/auth/me"), &m1)
	if len(m1.Permissions) != 1 || m1.Permissions[0] != "messages.send" {
		t.Fatalf("/auth/me permissions: %v", m1.Permissions)
	}
	type permInfo struct {
		Key       string `json:"key"`
		Granted   bool   `json:"granted"`
		CanChange bool   `json:"canChange"`
	}
	var perms struct {
		Role        string     `json:"role"`
		Permissions []permInfo `json:"permissions"`
	}
	decode(t, admin.put("/api/v1/admin/users/"+deputyID+"/permissions", obj("permissions", []string{"messages.send"})), &perms)
	// The catalog lists every permission; messages.send is the first.
	if len(perms.Permissions) < 1 || perms.Permissions[0].Key != "messages.send" || !perms.Permissions[0].Granted || !perms.Permissions[0].CanChange {
		t.Fatalf("grant to deputy: %+v", perms)
	}
	var audits int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE action='member.permissions' AND target_user_id=$1`, deputyID).Scan(&audits); err != nil || audits != 1 {
		t.Fatalf("the grant is audited: %d %v", audits, err)
	}
	if r := admin.put("/api/v1/admin/users/"+deputyID+"/permissions", obj("permissions", []string{"nope"})); r.StatusCode != 400 {
		t.Fatalf("unknown permission: want 400, got %d", r.StatusCode)
	}

	// --- 2. Customers: a kayak holder, one who owes money, and one with nothing. ---
	kayaker := mkUser("kayaker@x.test")
	debtor := mkUser("debtor@x.test")
	bystander := mkUser("bystander@x.test")
	if r := admin.put("/api/v1/admin/users/"+memberID("debtor@x.test")+"/permissions", obj("permissions", []string{"messages.send"})); r.StatusCode != 400 {
		t.Fatalf("a resident holds no permission: want 400, got %d", r.StatusCode)
	}
	var kayak struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 0, "glCodeId", glCodeID(t, admin, "7400-KAYAK"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "fields", []any{},
	)), &kayak)
	var app struct{ Id string }
	decode(t, kayaker.post("/api/v1/applications", obj("permitTypeId", kayak.ID, "fieldValues", obj())), &app)
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "K-1")); r.StatusCode != 204 {
		t.Fatalf("grant kayak: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/invoices", obj("holderUserId", memberID("debtor@x.test"), "sendEmail", false,
		"lines", []any{obj("description", "Late fee", "amountCents", 500, "glCodeId", glCodeID(t, admin, "6000-MISC"))})); r.StatusCode != 200 {
		t.Fatalf("invoice debtor: %d", r.StatusCode)
	}

	type preview struct {
		Count   int    `json:"count"`
		Summary string `json:"summary"`
		Sample  []struct {
			Email string `json:"email"`
		} `json:"sample"`
	}
	emails := func(p preview) string {
		var out []string
		for _, s := range p.Sample {
			out = append(out, s.Email)
		}
		return strings.Join(out, ",")
	}
	var everyone preview
	decode(t, admin.post("/api/v1/admin/messages/preview", obj("audience", obj("everyone", true))), &everyone)
	var active int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM users WHERE tenant_id=$1 AND status='active'`, e.tenantID).Scan(&active); err != nil {
		t.Fatal(err)
	}
	if everyone.Count != active || everyone.Summary != "Everyone" {
		t.Fatalf("everyone: %+v (want %d)", everyone, active)
	}
	var holders preview
	decode(t, admin.post("/api/v1/admin/messages/preview", obj("audience", obj("permitTypeIds", []string{kayak.ID}))), &holders)
	if holders.Count != 1 || emails(holders) != "kayaker@x.test" || !strings.Contains(holders.Summary, "Kayak rack") {
		t.Fatalf("kayak holders: %+v", holders)
	}
	var owing preview
	decode(t, admin.post("/api/v1/admin/messages/preview", obj("audience", obj("owesMoney", true))), &owing)
	if owing.Count != 1 || emails(owing) != "debtor@x.test" {
		t.Fatalf("owes money: %+v", owing)
	}
	var both preview
	decode(t, admin.post("/api/v1/admin/messages/preview", obj("audience", obj(
		"permitTypeIds", []string{kayak.ID}, "userIds", []string{memberID("bystander@x.test")}))), &both)
	if both.Count != 2 || !strings.Contains(both.Summary, "plus 1 person picked by hand") {
		t.Fatalf("holders plus one by hand: %+v", both)
	}
	var none preview
	decode(t, admin.post("/api/v1/admin/messages/preview", obj("audience", obj("permitTypeIds", []string{kayak.ID}, "owesMoney", true))), &none)
	if none.Count != 0 {
		t.Fatalf("filters combine with AND: %+v", none)
	}
	var refusal struct{ Message, Field string }
	r := admin.post("/api/v1/admin/messages/preview", obj("audience", obj()))
	decode(t, r, &refusal)
	if r.StatusCode != 400 || refusal.Field != "audience" {
		t.Fatalf("empty audience: %d %+v", r.StatusCode, refusal)
	}

	// --- 3. Send. Texts are refused until a provider is set up; nobody → 400. ---
	var chans []struct {
		Key       string `json:"key"`
		Available bool   `json:"available"`
	}
	decode(t, admin.get("/api/v1/admin/messages/channels"), &chans)
	if len(chans) != 3 || chans[2].Key != "sms" || chans[2].Available {
		t.Fatalf("channels: %+v", chans)
	}
	r = admin.post("/api/v1/admin/messages", obj("subject", "Storm", "body", "x", "channels", []string{"sms"}, "audience", obj("everyone", true)))
	decode(t, r, &refusal)
	if r.StatusCode != 400 || refusal.Field != "channels" {
		t.Fatalf("sms not set up: %d %+v", r.StatusCode, refusal)
	}
	if c := admin.post("/api/v1/admin/messages", obj("subject", "Storm", "body", "x", "channels", []string{"email"},
		"audience", obj("permitTypeIds", []string{kayak.ID}, "owesMoney", true))).StatusCode; c != 400 {
		t.Fatalf("nobody matches: want 400, got %d", c)
	}
	var sent struct {
		ID             string `json:"id"`
		RecipientCount int    `json:"recipientCount"`
		Pending        int    `json:"pending"`
		Sent           int    `json:"sent"`
	}
	r = admin.post("/api/v1/admin/messages", obj(
		"subject", "Storm warning: secure your kayak",
		"body", "A nor'easter arrives Thursday.\n\nMove your kayak off the rack by Wednesday night.",
		"channels", []string{"email", "in_app"}, "audience", obj("permitTypeIds", []string{kayak.ID})))
	if r.StatusCode != 202 {
		t.Fatalf("send: %d", r.StatusCode)
	}
	decode(t, r, &sent)
	if sent.RecipientCount != 1 || sent.Pending != 1 || sent.Sent != 1 {
		t.Fatalf("queued: %+v", sent)
	}
	if n := len(e.mail.to("kayaker@x.test")); n != 0 && strings.Contains(e.mail.to("kayaker@x.test")[n-1].Subject, "Storm") {
		t.Fatal("the email is sent by the background sender, not in the request")
	}
	if n, err := e.messaging.DeliverPending(ctx, e.tenantID); err != nil || n != 1 {
		t.Fatalf("deliver: %d %v", n, err)
	}
	mails := e.mail.to("kayaker@x.test")
	last := mails[len(mails)-1]
	if last.Subject != "Storm warning: secure your kayak" || !strings.Contains(last.TextBody, "Move your kayak off the rack") ||
		!strings.Contains(last.TextBody, "/account/messages/"+sent.ID) || !last.Track {
		t.Fatalf("the email: %+v", last)
	}
	for _, other := range []string{"debtor@x.test", "bystander@x.test"} {
		for _, m := range e.mail.to(other) {
			if strings.Contains(m.Subject, "Storm") {
				t.Fatalf("%s must not get the message", other)
			}
		}
	}
	var kinds int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM email_messages WHERE kind='broadcast' AND recipient_email='kayaker@x.test'`).Scan(&kinds); err != nil || kinds != 1 {
		t.Fatalf("the email is recorded for tracking: %d %v", kinds, err)
	}
	if n, _ := e.messaging.DeliverPending(ctx, e.tenantID); n != 0 {
		t.Fatalf("a second run sends nothing: %d", n)
	}

	// --- 4. The admin's record. ---
	var list []struct {
		ID      string `json:"id"`
		Sent    int    `json:"sent"`
		Pending int    `json:"pending"`
	}
	decode(t, admin.get("/api/v1/admin/messages"), &list)
	if len(list) != 1 || list[0].Sent != 2 || list[0].Pending != 0 {
		t.Fatalf("list: %+v", list)
	}
	var detail struct {
		Audience   json.RawMessage `json:"audience"`
		Recipients []struct {
			Email      string `json:"email"`
			Deliveries []struct {
				Channel string `json:"channel"`
				Status  string `json:"status"`
			} `json:"deliveries"`
		} `json:"recipients"`
	}
	decode(t, admin.get("/api/v1/admin/messages/"+sent.ID), &detail)
	if len(detail.Recipients) != 1 || len(detail.Recipients[0].Deliveries) != 2 ||
		detail.Recipients[0].Deliveries[0].Status != "sent" || !strings.Contains(string(detail.Audience), kayak.ID) {
		t.Fatalf("detail: %+v %s", detail.Recipients, detail.Audience)
	}

	// --- 5. The person reads it in the app; the bell clears. Nobody else can mark it. ---
	type items struct {
		Items []struct {
			Kind  string `json:"kind"`
			Title string `json:"title"`
			Href  string `json:"href"`
		} `json:"items"`
	}
	hasAnnouncement := func(c *client) bool {
		var it items
		decode(t, c.get("/api/v1/me/action-items"), &it)
		for _, i := range it.Items {
			if i.Kind == "announcement" && i.Href == "/account/messages/"+sent.ID {
				return true
			}
		}
		return false
	}
	if !hasAnnouncement(kayaker) {
		t.Fatal("the bell shows the unread message")
	}
	var inbox []struct {
		ID     string  `json:"id"`
		ReadAt *string `json:"readAt"`
	}
	decode(t, kayaker.get("/api/v1/me/messages"), &inbox)
	if len(inbox) != 1 || inbox[0].ReadAt != nil {
		t.Fatalf("inbox: %+v", inbox)
	}
	if c := debtor.post("/api/v1/me/messages/"+sent.ID+"/read", nil).StatusCode; c != 404 {
		t.Fatalf("another person marks it read: want 404, got %d", c)
	}
	if c := kayaker.post("/api/v1/me/messages/"+sent.ID+"/read", nil).StatusCode; c != 204 {
		t.Fatalf("mark read: %d", c)
	}
	if c := kayaker.post("/api/v1/me/messages/"+sent.ID+"/read", nil).StatusCode; c != 204 {
		t.Fatalf("mark read again: %d", c)
	}
	if hasAnnouncement(kayaker) {
		t.Fatal("the bell clears once read")
	}
	var empty []any
	decode(t, bystander.get("/api/v1/me/messages"), &empty)
	if len(empty) != 0 {
		t.Fatalf("the bystander has no messages: %v", empty)
	}

	// --- 6. A resident cannot use the admin endpoints. ---
	if c := kayaker.get("/api/v1/admin/messages").StatusCode; c != 403 {
		t.Fatalf("resident: want 403, got %d", c)
	}
}
