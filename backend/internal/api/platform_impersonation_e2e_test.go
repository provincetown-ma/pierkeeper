package api_test

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

func TestPlatformImpersonationE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()

	now := time.Now().UTC().Truncate(time.Second)
	e.compliance.SetClock(func() time.Time { return now })

	hash, err := auth.Hash("superadminpw12")
	if err != nil {
		t.Fatal(err)
	}
	var opsID, otherSuperID, janeIdentID, janeUserID, blockedIdentID, phoneIdentID string
	if err := e.superPool.QueryRow(ctx, `INSERT INTO identities (email,password_hash,email_verified_at,display_name,is_platform_admin,status)
		VALUES ('ops@harbor.app',$1,now(),'Olive Ops',true,'active') RETURNING id::text`, hash).Scan(&opsID); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `INSERT INTO identities (email,password_hash,email_verified_at,display_name,is_platform_admin,status)
		VALUES ('other@harbor.app',$1,now(),'Other Super',true,'active') RETURNING id::text`, hash).Scan(&otherSuperID); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `INSERT INTO identities (email,password_hash,email_verified_at,display_name,is_platform_admin,status)
		VALUES ('jane@x.test',$1,now(),'Jane Doe',false,'active') RETURNING id::text`, hash).Scan(&janeIdentID); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `INSERT INTO users (tenant_id,identity_id,email,role,status)
		VALUES ($1,$2,'jane@x.test','user','active') RETURNING id::text`, e.tenantID, janeIdentID).Scan(&janeUserID); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `INSERT INTO identities (email,display_name,is_platform_admin,status)
		VALUES ('blocked@x.test','Bob Blocked',false,'deactivated') RETURNING id::text`).Scan(&blockedIdentID); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `INSERT INTO identities (phone,display_name,is_platform_admin,status)
		VALUES ('+15085550199','Pat Phone',false,'active') RETURNING id::text`).Scan(&phoneIdentID); err != nil {
		t.Fatal(err)
	}

	// Setup a permit type and an admin client to read Logbook later.
	boss := e.anon(t, "ptown")
	if r := boss.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("boss login: %d", r.StatusCode)
	}
	var pt struct {
		ID string `json:"id"`
	}
	decode(t, boss.post("/api/v1/admin/permit-types", obj(
		"name", "Kayak rack", "priceCents", 4000, "glCodeId", glCodeID(t, boss, "7400-KAYAK"),
		"active", true, "billingPeriod", "annual", "spatialMode", "none", "fields", []any{},
	)), &pt)

	// 1. Anonymous and non-Superuser callers are rejected.
	anon := e.anon(t, "")
	if r := anon.post("/api/v1/admin/platform/people/"+janeIdentID+"/impersonate", obj()); r.StatusCode != 401 {
		t.Fatalf("anon impersonate: %d, want 401", r.StatusCode)
	}
	if r := boss.post("/api/v1/admin/platform/people/"+janeIdentID+"/impersonate", obj()); r.StatusCode != 403 {
		t.Fatalf("town admin impersonate: %d, want 403", r.StatusCode)
	}

	// Sign in as Superuser Olive Ops.
	ops := e.anon(t, "")
	if r := ops.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("ops login: %d", r.StatusCode)
	}

	// 2. Superuser cannot impersonate self, another Superuser, or unknown account.
	for _, tc := range []struct {
		name   string
		target string
		want   int
	}{
		{"self", opsID, 403},
		{"other superuser", otherSuperID, 403},
		{"unknown", "00000000-0000-0000-0000-000000000001", 404},
	} {
		r := ops.post("/api/v1/admin/platform/people/"+tc.target+"/impersonate", obj())
		if r.StatusCode != tc.want {
			t.Fatalf("%s: got %d, want %d", tc.name, r.StatusCode, tc.want)
		}
		if tc.want == 403 {
			var er api.ErrorResponse
			decode(t, r, &er)
			if er.Message == "" {
				t.Fatalf("%s: expected structured ErrorResponse message", tc.name)
			}
		}
	}

	// Stopping impersonation when not impersonating fails with 403.
	if r := ops.post("/api/v1/auth/impersonation/stop", obj()); r.StatusCode != 403 {
		t.Fatalf("stop when not impersonating: %d, want 403", r.StatusCode)
	}

	sessionCookie := func(c *client) string {
		u, _ := url.Parse(c.base)
		for _, ck := range c.http.Jar.Cookies(u) {
			if ck.Name == "harbor_session" {
				return ck.Value
			}
		}
		return ""
	}
	beforeTok := sessionCookie(ops)

	// 3. Superuser impersonates active customer Jane Doe.
	var impMe api.Me
	decodeStatus(t, ops.post("/api/v1/admin/platform/people/"+janeIdentID+"/impersonate", obj()), 200, &impMe)
	if impMe.Email != "jane@x.test" || impMe.IsPlatformAdmin || impMe.Impersonation == nil ||
		impMe.Impersonation.ImpersonatorId.String() != opsID ||
		impMe.Impersonation.ImpersonatorName != "Olive Ops" ||
		impMe.Impersonation.TargetName != "Jane Doe" {
		t.Fatalf("impersonated Me mismatch: %+v", impMe)
	}
	if afterTok := sessionCookie(ops); afterTok == "" || afterTok == beforeTok {
		t.Fatalf("impersonation must rotate session token: before=%q after=%q", beforeTok, afterTok)
	}

	// Email notice was sent via email.Render to Jane.
	if mail := e.mail.to("jane@x.test"); len(mail) != 1 ||
		!strings.Contains(mail[0].Subject, "signed in as your account") ||
		!strings.Contains(mail[0].TextBody, "Olive Ops") ||
		!strings.Contains(mail[0].HTMLBody, "<table") ||
		!strings.Contains(mail[0].TextBody, "/reset") {
		t.Fatalf("impersonation notice email: %+v", mail)
	}

	// 4. Permission isolation: Superuser routes and town admin routes must return 403 while impersonating!
	if r := ops.get("/api/v1/admin/platform/people"); r.StatusCode != 403 {
		t.Fatalf("platform people while impersonating: %d, want 403", r.StatusCode)
	}
	if r := ops.post("/api/v1/admin/platform/people/"+blockedIdentID+"/impersonate", obj()); r.StatusCode != 403 {
		t.Fatalf("chaining impersonation must return 403, got %d", r.StatusCode)
	}
	opsTown := *ops
	opsTown.base = ops.base + "/ptown"
	if r := opsTown.get("/api/v1/admin/users"); r.StatusCode != 403 {
		t.Fatalf("town admin users while impersonating customer: %d, want 403", r.StatusCode)
	}
	var townMe api.Me
	decodeStatus(t, opsTown.get("/api/v1/auth/me"), 200, &townMe)
	if townMe.Role != "user" || townMe.IsPlatformAdmin || townMe.Impersonation == nil || townMe.Id.String() != janeUserID {
		t.Fatalf("town Me while impersonating: %+v", townMe)
	}

	// 5. Customer actions during impersonation: profile update, vessel add, application submit, message.
	prof := reqProfile()
	prof["full_name"] = "Jane Doe"
	if r := opsTown.put("/api/v1/me/profile", obj("values", prof)); r.StatusCode != 200 {
		t.Fatalf("impersonated save profile: %d", r.StatusCode)
	}
	var types []struct{ Id string }
	decode(t, opsTown.get("/api/v1/vessel-types"), &types)
	var vessel struct{ Id string }
	decodeStatus(t, opsTown.post("/api/v1/vessels", obj(
		"vesselTypeId", types[0].Id, "name", "Sea Breeze", "lengthFt", 14, "commercial", false,
	)), 200, &vessel)
	var app struct{ Id string }
	decodeStatus(t, opsTown.post("/api/v1/applications", obj(
		"permitTypeId", pt.ID, "vesselId", vessel.Id, "fieldValues", obj(), "profile", prof,
	)), 200, &app)
	if r := opsTown.post("/api/v1/applications/"+app.Id+"/messages", obj("body", "Need help submitting.")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("impersonated message: %d", r.StatusCode)
	}

	// Verify Logbook entries show "Olive Ops on behalf of Jane Doe" and record Olive Ops as actor_identity_id.
	var feedPage struct {
		Items []api.ActivityItem `json:"items"`
	}
	decodeStatus(t, boss.get("/api/v1/admin/activity?limit=50"), 200, &feedPage)
	seenKinds := map[string]api.ActivityItem{}
	for _, it := range feedPage.Items {
		if strings.Contains(it.Summary, "Olive Ops on behalf of Jane Doe") {
			seenKinds[it.Kind] = it
		}
	}
	for _, wantKind := range []string{"person.profile_updated", "vessel.added", "application.submitted", "message.from_resident"} {
		it, ok := seenKinds[wantKind]
		if !ok {
			t.Fatalf("missing impersonated Logbook entry for %s; items=%+v", wantKind, feedPage.Items)
		}
		if it.ActorUserId != nil || it.SubjectUserId == nil || it.SubjectUserId.String() != janeUserID || it.ActorName != "Olive Ops" {
			t.Fatalf("Logbook entry %s attribution mismatch: %+v", wantKind, it)
		}
	}

	// Verify DB actor_identity_id / author_identity_id on activity_feed, permit_application_events, application_messages.
	var feedActorCount, appEventCount, appMsgCount int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE tenant_id = $1 AND actor_identity_id = $2 AND actor_user_id IS NULL`, e.tenantID, opsID).Scan(&feedActorCount); err != nil || feedActorCount < 4 {
		t.Fatalf("activity_feed actor_identity_id count: %d %v", feedActorCount, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM permit_application_events WHERE application_id = $1 AND actor_identity_id = $2`, app.Id, opsID).Scan(&appEventCount); err != nil || appEventCount == 0 {
		t.Fatalf("permit_application_events actor_identity_id count: %d %v", appEventCount, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM application_messages WHERE application_id = $1 AND author_identity_id = $2`, app.Id, opsID).Scan(&appMsgCount); err != nil || appMsgCount == 0 {
		t.Fatalf("application_messages author_identity_id count: %d %v", appMsgCount, err)
	}

	// 6. Return to my account from a town path restores Superuser cleanly.
	var restored api.Me
	decodeStatus(t, opsTown.post("/api/v1/auth/impersonation/stop", obj()), 200, &restored)
	if !restored.IsPlatformAdmin || restored.Email != "ops@harbor.app" || restored.Impersonation != nil {
		t.Fatalf("restored Me mismatch: %+v", restored)
	}
	if r := ops.get("/api/v1/admin/platform/people"); r.StatusCode != 200 {
		t.Fatalf("platform people after stop: %d, want 200", r.StatusCode)
	}

	// Verify platform_audit_log rows for start and end.
	var startAudits, endAudits int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log WHERE action = 'platform.account.impersonate_start' AND actor_admin_id = $1`, opsID).Scan(&startAudits); err != nil || startAudits != 1 {
		t.Fatalf("impersonate_start audit count: %d %v", startAudits, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log WHERE action = 'platform.account.impersonate_end' AND actor_admin_id = $1`, opsID).Scan(&endAudits); err != nil || endAudits != 1 {
		t.Fatalf("impersonate_end audit count: %d %v", endAudits, err)
	}

	// 7. Deactivated non-Superuser account can be impersonated without 401/403.
	var blockedMe api.Me
	decodeStatus(t, ops.post("/api/v1/admin/platform/people/"+blockedIdentID+"/impersonate", obj()), 200, &blockedMe)
	if blockedMe.Id.String() != blockedIdentID || blockedMe.Impersonation == nil || blockedMe.Impersonation.TargetName != "Bob Blocked" {
		t.Fatalf("deactivated target Me: %+v", blockedMe)
	}
	if r := opsTown.get("/api/v1/me/profile"); r.StatusCode != 200 {
		t.Fatalf("deactivated target profile read: %d, want 200", r.StatusCode)
	}
	decodeStatus(t, ops.post("/api/v1/auth/impersonation/stop", obj()), 200, &restored)

	// 8. Phone-only account (#15) can be impersonated cleanly with no email sent.
	mailCount := func() int {
		e.mail.settle()
		e.mail.mu.Lock()
		defer e.mail.mu.Unlock()
		return len(e.mail.sent)
	}
	beforeMailCount := mailCount()
	var phoneMe api.Me
	decodeStatus(t, ops.post("/api/v1/admin/platform/people/"+phoneIdentID+"/impersonate", obj()), 200, &phoneMe)
	if phoneMe.Email != "" || phoneMe.Impersonation == nil || phoneMe.Impersonation.TargetName != "Pat Phone" {
		t.Fatalf("phone-only target Me: %+v", phoneMe)
	}
	if gotMail := mailCount(); gotMail != beforeMailCount {
		t.Fatalf("phone-only impersonation sent unexpected email (%d -> %d)", beforeMailCount, gotMail)
	}
	// Phone-only user saves profile in ptown -> Logbook shows "Olive Ops on behalf of Pat Phone".
	phoneProf := reqProfile()
	phoneProf["full_name"] = "Pat Phone"
	if r := opsTown.put("/api/v1/me/profile", obj("values", phoneProf)); r.StatusCode != 200 {
		t.Fatalf("phone-only profile save: %d", r.StatusCode)
	}
	var phoneFeed struct {
		Items []api.ActivityItem `json:"items"`
	}
	decodeStatus(t, boss.get("/api/v1/admin/activity?q=Pat+Phone"), 200, &phoneFeed)
	foundPhoneLog := false
	for _, it := range phoneFeed.Items {
		if it.Kind == "person.profile_updated" && strings.Contains(it.Summary, "Olive Ops on behalf of Pat Phone") {
			foundPhoneLog = true
		}
	}
	if !foundPhoneLog {
		t.Fatalf("missing phone-only Logbook row: %+v", phoneFeed.Items)
	}

	// 9. Session expires after 1 hour.
	now = now.Add(59*time.Minute + 59*time.Second)
	if r := ops.get("/api/v1/auth/me"); r.StatusCode != 200 {
		t.Fatalf("before 1h expiry: %d, want 200", r.StatusCode)
	}
	now = now.Add(2 * time.Second)
	if r := ops.get("/api/v1/auth/me"); r.StatusCode != 401 {
		t.Fatalf("after 1h expiry: %d, want 401", r.StatusCode)
	}

	// 10. Superuser revocation mid-impersonation terminates the impersonation session.
	ops2 := e.anon(t, "")
	if r := ops2.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("ops2 login: %d", r.StatusCode)
	}
	decodeStatus(t, ops2.post("/api/v1/admin/platform/people/"+janeIdentID+"/impersonate", obj()), 200, &impMe)
	if _, err := e.superPool.Exec(ctx, `UPDATE identities SET is_platform_admin = false WHERE id = $1::uuid`, uuid.MustParse(opsID)); err != nil {
		t.Fatal(err)
	}
	if r := ops2.get("/api/v1/auth/me"); r.StatusCode != 401 {
		t.Fatalf("impersonation session after superuser revocation: %d, want 401", r.StatusCode)
	}
}
