package api_test

import (
	"context"
	"strings"
	"testing"
)

type personMsgJSON struct {
	Id           string  `json:"id"`
	AuthorRole   string  `json:"authorRole"`
	AuthorUserId *string `json:"authorUserId"`
	AuthorName   string  `json:"authorName"`
	Body         string  `json:"body"`
	AsksReply    bool    `json:"asksReply"`
	Unread       bool    `json:"unread"`
}

type personThreadJSON struct {
	Id               *string         `json:"id"`
	UserId           *string         `json:"userId"`
	PersonName       string          `json:"personName"`
	PersonEmail      *string         `json:"personEmail"`
	AwaitingPerson   bool            `json:"awaitingPerson"`
	CanSend          bool            `json:"canSend"`
	CannotSendReason *string         `json:"cannotSendReason"`
	Messages         []personMsgJSON `json:"messages"`
}

func TestPersonOfficeThreadE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"
	const glou = "glou"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// Register at apex so the resident has an identity but NO town record in ptown yet.
	const residentEmail = "visitor@glou.test"
	apexClient := e.client(t, "")
	apexClient.ensureCSRF()
	if r := apexClient.post("/api/v1/auth/register", obj("email", residentEmail, "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register: %d", r.StatusCode)
	}

	resident := e.client(t, ptown)
	resident.ensureCSRF()
	if r := resident.post("/api/v1/auth/login", obj("email", residentEmail, "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("resident login in ptown: %d", r.StatusCode)
	}

	// 1. Resident with no town record reads GET /me/office-thread -> 200 empty, canSend=true.
	anon := e.anon(t, ptown)
	if r := anon.get("/api/v1/me/office-thread"); r.StatusCode != 401 {
		t.Fatalf("unauth GET /me/office-thread: %d", r.StatusCode)
	}
	if r := anon.post("/api/v1/me/office-thread/messages", obj("body", "hi")); r.StatusCode != 401 {
		t.Fatalf("unauth POST /me/office-thread/messages: %d", r.StatusCode)
	}
	if r := anon.post("/api/v1/me/office-thread/read", nil); r.StatusCode != 401 {
		t.Fatalf("unauth POST /me/office-thread/read: %d", r.StatusCode)
	}
	if r := apexClient.get("/api/v1/me/office-thread"); r.StatusCode != 404 {
		t.Fatalf("apex GET /me/office-thread: %d", r.StatusCode)
	}
	if r := apexClient.post("/api/v1/me/office-thread/messages", obj("body", "hi")); r.StatusCode != 404 {
		t.Fatalf("apex POST /me/office-thread/messages: %d", r.StatusCode)
	}
	if r := apexClient.post("/api/v1/me/office-thread/read", nil); r.StatusCode != 404 {
		t.Fatalf("apex POST /me/office-thread/read: %d", r.StatusCode)
	}
	if r := resident.post("/api/v1/me/office-thread/read", nil); r.StatusCode != 204 {
		t.Fatalf("read without town record: %d", r.StatusCode)
	}

	var initial personThreadJSON
	r := resident.get("/api/v1/me/office-thread")
	if r.StatusCode != 200 {
		t.Fatalf("GET /me/office-thread without town record: %d", r.StatusCode)
	}
	decode(t, r, &initial)
	if initial.UserId != nil || !initial.CanSend || len(initial.Messages) != 0 {
		t.Fatalf("unexpected initial thread: %+v", initial)
	}

	// 2. Validation: empty and > 5000 chars are refused with 400 field=body.
	if _, field := postRefusal(t, resident, "/api/v1/me/office-thread/messages", obj("body", "   "), 400); field != "body" {
		t.Fatalf("empty body field = %q", field)
	}
	if _, field := postRefusal(t, resident, "/api/v1/me/office-thread/messages", obj("body", strings.Repeat("x", 5001)), 400); field != "body" {
		t.Fatalf("long body field = %q", field)
	}

	// 3. Resident sends first message -> creates active town users record + thread + admin email alert.
	r = resident.post("/api/v1/me/office-thread/messages", obj("body", "Hello harbormaster, where do I pick up my sticker?"))
	if r.StatusCode != 201 {
		t.Fatalf("POST /me/office-thread/messages: %d", r.StatusCode)
	}
	var sent personMsgJSON
	decode(t, r, &sent)
	if sent.AuthorRole != "person" || sent.AuthorUserId == nil {
		t.Fatalf("unexpected sent msg: %+v", sent)
	}
	userID := *sent.AuthorUserId

	// Admin email alert was sent via email.Render.
	sentMails := e.mail.to(e.adminEmail)
	var foundAdminAlert bool
	for _, m := range sentMails {
		if strings.Contains(m.TextBody, "Hello harbormaster, where do I pick up my sticker?") &&
			strings.Contains(m.HTMLBody, "/console/messages/people/"+userID) {
			foundAdminAlert = true
		}
	}
	if !foundAdminAlert {
		t.Fatalf("expected admin email alert to %s, got %+v", e.adminEmail, sentMails)
	}

	// 4. Admin sees office thread in /admin/inbox, /admin/inbox/count, and /admin/action-items.
	var adminInbox inboxPageJSON
	decode(t, admin.get("/api/v1/admin/inbox?kind=office"), &adminInbox)
	if len(adminInbox.Items) != 1 {
		t.Fatalf("admin inbox office items = %d", len(adminInbox.Items))
	}
	conv := adminInbox.Items[0]
	if conv.Kind != "office" || !conv.Unread || conv.Link != "/console/messages/people/"+userID {
		t.Fatalf("unexpected admin inbox item: %+v", conv)
	}

	var adminCount struct {
		Unread int `json:"unread"`
	}
	decode(t, admin.get("/api/v1/admin/inbox/count"), &adminCount)
	if adminCount.Unread < 1 {
		t.Fatalf("expected admin unread >= 1, got %d", adminCount.Unread)
	}

	var adminBell bellJSON
	decode(t, admin.get("/api/v1/admin/action-items"), &adminBell)
	var foundAdminBell bool
	for _, it := range adminBell.Items {
		if it.Kind == "office_message" && it.Href == "/console/messages/people/"+userID {
			foundAdminBell = true
		}
	}
	if !foundAdminBell {
		t.Fatalf("expected office_message in admin bell, got %+v", adminBell.Items)
	}

	// 5. Admin reads thread and marks read, clearing unread count.
	var adminTh personThreadJSON
	decode(t, admin.get("/api/v1/admin/users/"+userID+"/thread"), &adminTh)
	if len(adminTh.Messages) != 1 || !adminTh.Messages[0].Unread {
		t.Fatalf("unexpected admin thread: %+v", adminTh)
	}
	if r := admin.post("/api/v1/admin/users/"+userID+"/thread/read", nil); r.StatusCode != 204 {
		t.Fatalf("admin mark read: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/admin/inbox/count"), &adminCount)
	if adminCount.Unread != 0 {
		t.Fatalf("expected admin unread 0 after read, got %d", adminCount.Unread)
	}

	// 6. Admin replies with asksReply=true -> emails resident and updates resident inbox & bell.
	r = admin.post("/api/v1/admin/users/"+userID+"/thread/messages", obj("body", "Pick it up at Town Pier.", "asksReply", true))
	if r.StatusCode != 201 {
		t.Fatalf("POST admin thread message: %d", r.StatusCode)
	}
	residentMails := e.mail.to(residentEmail)
	var foundResidentMail bool
	for _, m := range residentMails {
		if strings.Contains(m.TextBody, "Pick it up at Town Pier.") &&
			strings.Contains(m.HTMLBody, "/account/messages/office") {
			foundResidentMail = true
		}
	}
	if !foundResidentMail {
		t.Fatalf("expected resident email to %s, got %+v", residentEmail, residentMails)
	}

	// 7. Resident sees unread office conversation in /me/inbox and bell item in /me/action-items.
	var resInbox inboxPageJSON
	decode(t, resident.get("/api/v1/me/inbox?kind=office"), &resInbox)
	if len(resInbox.Items) != 1 || !resInbox.Items[0].Unread || !resInbox.Items[0].NeedsReply || resInbox.Items[0].Link != "/account/messages/office" {
		t.Fatalf("unexpected resident inbox item: %+v", resInbox.Items)
	}
	var resBell bellJSON
	decode(t, resident.get("/api/v1/me/action-items"), &resBell)
	var foundResBell bool
	for _, it := range resBell.Items {
		if it.Kind == "office_message" && it.Href == "/account/messages/office" {
			foundResBell = true
		}
	}
	if !foundResBell {
		t.Fatalf("expected office_message in resident bell, got %+v", resBell.Items)
	}

	// 8. Resident reads thread (staff authorUserId is redacted) and marks read.
	var resTh personThreadJSON
	decode(t, resident.get("/api/v1/me/office-thread"), &resTh)
	if len(resTh.Messages) != 2 || !resTh.AwaitingPerson || resTh.Messages[1].AuthorUserId != nil {
		t.Fatalf("unexpected resident thread: %+v", resTh)
	}
	if r := resident.post("/api/v1/me/office-thread/read", nil); r.StatusCode != 204 {
		t.Fatalf("resident mark read: %d", r.StatusCode)
	}

	// 9. Tenant isolation: resident in glou has an empty office thread.
	if _, err := e.superPool.Exec(ctx, `INSERT INTO tenants (slug, name) VALUES ('glou', 'Gloucester') ON CONFLICT (slug) DO NOTHING`); err != nil {
		t.Fatal(err)
	}
	glouClient := e.client(t, glou)
	glouClient.ensureCSRF()
	if r := glouClient.post("/api/v1/auth/login", obj("email", residentEmail, "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("resident login in glou: %d", r.StatusCode)
	}
	var glouTh personThreadJSON
	decode(t, glouClient.get("/api/v1/me/office-thread"), &glouTh)
	if len(glouTh.Messages) != 0 {
		t.Fatalf("glou thread leaked ptown messages: %+v", glouTh)
	}

	// 10. Blocked resident in ptown cannot send or receive admin messages (409).
	if _, err := e.superPool.Exec(ctx, `UPDATE users SET status = 'deactivated' WHERE id = $1`, userID); err != nil {
		t.Fatal(err)
	}
	if _, field := postRefusal(t, admin, "/api/v1/admin/users/"+userID+"/thread/messages", obj("body", "Are you there?"), 409); field != "body" {
		t.Fatalf("blocked admin send field = %q", field)
	}
	if _, field := postRefusal(t, resident, "/api/v1/me/office-thread/messages", obj("body", "Checking in"), 409); field != "body" {
		t.Fatalf("blocked resident send field = %q", field)
	}

	// 11. Admin endpoint authz, 404, 400, and messaging-disabled checks.
	if r := resident.get("/api/v1/admin/users/" + userID + "/thread"); r.StatusCode != 403 {
		t.Fatalf("resident GET admin thread: %d", r.StatusCode)
	}
	if r := resident.post("/api/v1/admin/users/"+userID+"/thread/messages", obj("body", "hi")); r.StatusCode != 403 {
		t.Fatalf("resident POST admin thread: %d", r.StatusCode)
	}
	if r := resident.post("/api/v1/admin/users/"+userID+"/thread/read", nil); r.StatusCode != 403 {
		t.Fatalf("resident POST admin thread read: %d", r.StatusCode)
	}
	const missingID = "00000000-0000-0000-0000-000000000099"
	if r := admin.get("/api/v1/admin/users/" + missingID + "/thread"); r.StatusCode != 404 {
		t.Fatalf("missing user GET admin thread: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/users/"+missingID+"/thread/messages", obj("body", "hi")); r.StatusCode != 404 {
		t.Fatalf("missing user POST admin thread: %d", r.StatusCode)
	}
	if _, field := postRefusal(t, admin, "/api/v1/admin/users/"+userID+"/thread/messages", obj("body", "   "), 400); field != "body" {
		t.Fatalf("empty admin send field = %q", field)
	}

	// Disable messaging on ptown and verify 403 on send and canSend=false on GET.
	if _, err := e.superPool.Exec(ctx, `UPDATE tenants SET features = jsonb_set(features, '{messaging}', 'false'::jsonb) WHERE id = $1`, e.tenantID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = e.superPool.Exec(context.Background(), `UPDATE tenants SET features = jsonb_set(features, '{messaging}', 'true'::jsonb) WHERE id = $1`, e.tenantID)
	})
	var disabledTh personThreadJSON
	decode(t, resident.get("/api/v1/me/office-thread"), &disabledTh)
	if disabledTh.CanSend || disabledTh.CannotSendReason == nil {
		t.Fatalf("expected canSend=false when messaging disabled, got %+v", disabledTh)
	}
	if _, field := postRefusal(t, resident, "/api/v1/me/office-thread/messages", obj("body", "hello"), 403); field != "messaging" {
		t.Fatalf("disabled resident send field = %q", field)
	}
	if _, field := postRefusal(t, admin, "/api/v1/admin/users/"+userID+"/thread/messages", obj("body", "hello"), 403); field != "messaging" {
		t.Fatalf("disabled admin send field = %q", field)
	}
}
