package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

func TestEmailChange_E2E_HTTP(t *testing.T) {
	e := setupAPI(t)

	// Unauthenticated callers get 401.
	anon := e.client(t, "")
	anon.ensureCSRF()
	for _, fn := range []func() *http.Response{
		func() *http.Response {
			return anon.post("/api/v1/me/email-change", obj("currentPassword", "correcthorse1", "newEmail", "x@example.test"))
		},
		func() *http.Response { return anon.post("/api/v1/me/email-change/resend", nil) },
		func() *http.Response { return anon.del("/api/v1/me/email-change") },
	} {
		r := fn()
		if r.StatusCode != http.StatusUnauthorized {
			t.Fatalf("expected 401 for unauthenticated caller, got %d", r.StatusCode)
		}
		_ = r.Body.Close()
	}

	// Register another user to test duplicate email rejection.
	other := e.client(t, "")
	other.ensureCSRF()
	r := other.post("/api/v1/auth/register", obj("email", "taken@example.test", "password", "correcthorse1", "displayName", "Taken"))
	if r.StatusCode != http.StatusOK {
		t.Fatalf("register other: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Register primary user at root.
	c := e.client(t, "")
	c.ensureCSRF()
	r = c.post("/api/v1/auth/register", obj("email", "old-email@example.test", "password", "correcthorse1", "displayName", "Changer"))
	if r.StatusCode != http.StatusOK {
		t.Fatalf("register primary: %d", r.StatusCode)
	}
	_ = r.Body.Close()
	initialOldCount := len(e.mailer.to("old-email@example.test"))

	// Wrong password -> 400 field=currentPassword.
	msg, field := postRefusal(t, c, "/api/v1/me/email-change", obj("currentPassword", "wrongpass123", "newEmail", "new-email@example.test"), http.StatusBadRequest)
	if field != "currentPassword" || msg == "" {
		t.Fatalf("wrong password refusal = (%q, %q)", msg, field)
	}

	// Same email -> 400 field=email.
	_, field = postRefusal(t, c, "/api/v1/me/email-change", obj("currentPassword", "correcthorse1", "newEmail", "old-email@example.test"), http.StatusBadRequest)
	if field != "email" {
		t.Fatalf("same email field = %q, want email", field)
	}

	// Duplicate active email -> 409 field=email.
	msg, field = postRefusal(t, c, "/api/v1/me/email-change", obj("currentPassword", "correcthorse1", "newEmail", "taken@example.test"), http.StatusConflict)
	if field != "email" || msg != "That email is already in use by another account." {
		t.Fatalf("duplicate email refusal = (%q, %q)", msg, field)
	}

	// Valid request from tenant context too.
	ptownClient := e.client(t, "ptown")
	ptownClient.http = c.http
	ptownClient.csrf = c.csrf
	r = ptownClient.post("/api/v1/me/email-change", obj("currentPassword", "correcthorse1", "newEmail", "New-Email@Example.test"))
	if r.StatusCode != http.StatusOK {
		t.Fatalf("request email change: %d", r.StatusCode)
	}
	var pending struct {
		PendingEmail string `json:"pendingEmail"`
		ExpiresAt    string `json:"expiresAt"`
	}
	_ = json.NewDecoder(r.Body).Decode(&pending)
	_ = r.Body.Close()
	if pending.PendingEmail != "new-email@example.test" || pending.ExpiresAt == "" {
		t.Fatalf("unexpected pending response: %+v", pending)
	}

	// /auth/me still shows old email + pendingEmail.
	var me struct {
		Email        string  `json:"email"`
		PendingEmail *string `json:"pendingEmail"`
	}
	me = struct {
		Email        string  `json:"email"`
		PendingEmail *string `json:"pendingEmail"`
	}{}
	decode(t, c.get("/api/v1/auth/me"), &me)
	if me.Email != "old-email@example.test" {
		t.Fatalf("email changed prematurely: %q", me.Email)
	}
	if me.PendingEmail == nil || *me.PendingEmail != "new-email@example.test" {
		t.Fatalf("pendingEmail = %v, want new-email@example.test", me.PendingEmail)
	}

	// Two emails sent: verification to new, security alert to old.
	tokenRe := regexp.MustCompile(`/verify-email-change\?token=([A-Za-z0-9_-]+)`)
	newEmails := e.mailer.to("new-email@example.test")
	if len(newEmails) != 1 {
		t.Fatalf("expected 1 verification email to new-email@example.test, got %d", len(newEmails))
	}
	match := tokenRe.FindStringSubmatch(newEmails[0].TextBody)
	if len(match) != 2 {
		t.Fatalf("verification email missing token: %s", newEmails[0].TextBody)
	}
	firstToken := match[1]

	oldEmails := e.mailer.to("old-email@example.test")
	if len(oldEmails) != initialOldCount+1 {
		t.Fatalf("expected security alert to old-email@example.test, got %d total", len(oldEmails))
	}
	if !strings.Contains(oldEmails[len(oldEmails)-1].TextBody, "new-email@example.test") {
		t.Fatalf("security alert missing new email: %s", oldEmails[len(oldEmails)-1].TextBody)
	}

	// Resend issues a fresh token and invalidates the old token.
	r = c.post("/api/v1/me/email-change/resend", nil)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("resend email change: %d", r.StatusCode)
	}
	_ = r.Body.Close()
	newEmails = e.mailer.to("new-email@example.test")
	if len(newEmails) != 2 {
		t.Fatalf("expected 2 emails to new-email@example.test after resend, got %d", len(newEmails))
	}
	match = tokenRe.FindStringSubmatch(newEmails[1].TextBody)
	if len(match) != 2 {
		t.Fatalf("resent email missing token: %s", newEmails[1].TextBody)
	}
	secondToken := match[1]

	// Old token is rejected.
	r = c.post("/api/v1/auth/confirm-email-change", obj("token", firstToken))
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for superseded token, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Cancel clears pendingEmail and invalidates secondToken.
	r = c.del("/api/v1/me/email-change")
	if r.StatusCode != http.StatusNoContent {
		t.Fatalf("cancel email change: %d", r.StatusCode)
	}
	_ = r.Body.Close()
	me = struct {
		Email        string  `json:"email"`
		PendingEmail *string `json:"pendingEmail"`
	}{}
	decode(t, c.get("/api/v1/auth/me"), &me)
	if me.PendingEmail != nil {
		t.Fatalf("expected pendingEmail nil after cancel, got %q", *me.PendingEmail)
	}
	r = c.post("/api/v1/auth/confirm-email-change", obj("token", secondToken))
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for cancelled token, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Request again and confirm.
	r = c.post("/api/v1/me/email-change", obj("currentPassword", "correcthorse1", "newEmail", "new-email@example.test"))
	if r.StatusCode != http.StatusOK {
		t.Fatalf("re-request email change: %d", r.StatusCode)
	}
	_ = r.Body.Close()
	newEmails = e.mailer.to("new-email@example.test")
	if len(newEmails) != 3 {
		t.Fatalf("expected 3 emails to new-email@example.test, got %d", len(newEmails))
	}
	match = tokenRe.FindStringSubmatch(newEmails[2].TextBody)
	if len(match) != 2 {
		t.Fatalf("missing final token: %s", newEmails[2].TextBody)
	}
	finalToken := match[1]

	r = anon.post("/api/v1/auth/confirm-email-change", obj("token", finalToken))
	if r.StatusCode != http.StatusNoContent {
		t.Fatalf("confirm email change: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// /auth/me now reflects new email and no pendingEmail.
	me = struct {
		Email        string  `json:"email"`
		PendingEmail *string `json:"pendingEmail"`
	}{}
	decode(t, c.get("/api/v1/auth/me"), &me)
	if me.Email != "new-email@example.test" || me.PendingEmail != nil {
		t.Fatalf("after confirm me = %+v", me)
	}

	// Re-using the token fails.
	r = anon.post("/api/v1/auth/confirm-email-change", obj("token", finalToken))
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on token reuse, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Login with old email fails, login with new email succeeds.
	r = anon.post("/api/v1/auth/login", obj("email", "old-email@example.test", "password", "correcthorse1"))
	if r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for old email login, got %d", r.StatusCode)
	}
	_ = r.Body.Close()
	r = anon.post("/api/v1/auth/login", obj("email", "new-email@example.test", "password", "correcthorse1"))
	if r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for new email login, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Audit log recorded auth.email_changed.
	var auditCount int
	if err := e.store.Pool().QueryRow(context.Background(), `SELECT count(*) FROM platform_audit_log WHERE action = 'auth.email_changed'`).Scan(&auditCount); err != nil {
		t.Fatal(err)
	}
	if auditCount != 1 {
		t.Fatalf("expected 1 auth.email_changed audit row, got %d", auditCount)
	}

	// Empty currentPassword -> 400 field=currentPassword.
	_, field = postRefusal(t, c, "/api/v1/me/email-change", obj("currentPassword", "", "newEmail", "another@example.test"), http.StatusBadRequest)
	if field != "currentPassword" {
		t.Fatalf("empty password field = %q, want currentPassword", field)
	}

	// Invalid email -> 400 (rejected by OpenAPI Email format decoder).
	r = c.post("/api/v1/me/email-change", obj("currentPassword", "correcthorse1", "newEmail", "not-an-email"))
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid email, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Resend with no pending change -> 400.
	r = c.post("/api/v1/me/email-change/resend", nil)
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for resend with no pending change, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Confirm with empty token -> 400.
	r = anon.post("/api/v1/auth/confirm-email-change", obj("token", ""))
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty token, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Confirm when email became taken in the meantime -> 409.
	r = c.post("/api/v1/me/email-change", obj("currentPassword", "correcthorse1", "newEmail", "race@example.test"))
	if r.StatusCode != http.StatusOK {
		t.Fatalf("request race email change: %d", r.StatusCode)
	}
	_ = r.Body.Close()
	raceEmails := e.mailer.to("race@example.test")
	raceToken := tokenRe.FindStringSubmatch(raceEmails[len(raceEmails)-1].TextBody)[1]

	r = other.post("/api/v1/auth/register", obj("email", "race@example.test", "password", "correcthorse1", "displayName", "Racer"))
	if r.StatusCode != http.StatusOK {
		t.Fatalf("register racer: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	_, field = postRefusal(t, anon, "/api/v1/auth/confirm-email-change", obj("token", raceToken), http.StatusConflict)
	if field != "email" {
		t.Fatalf("race confirm conflict field = %q, want email", field)
	}

	// Mailer failure is best-effort (logs error and still returns 200).
	e.mailer.setFailTo("fail-mail@example.test", context.DeadlineExceeded)
	e.mailer.setFailTo("new-email@example.test", context.DeadlineExceeded)
	r = c.post("/api/v1/me/email-change", obj("currentPassword", "correcthorse1", "newEmail", "fail-mail@example.test"))
	if r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 even when mailer fails, got %d", r.StatusCode)
	}
	_ = r.Body.Close()
	e.mailer.setFailTo("fail-mail@example.test", nil)
	e.mailer.setFailTo("new-email@example.test", nil)
}
