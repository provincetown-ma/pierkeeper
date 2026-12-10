package api_test

import (
	"encoding/json"
	"net/http"
	"regexp"
	"testing"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

func TestMFA_E2E_HTTP(t *testing.T) {
	e := setupAPI(t)
	c := e.client(t, "ptown")
	c.ensureCSRF()

	// Register a person on ptown.
	r := c.post("/api/v1/auth/register", map[string]any{
		"email":       "mfa-e2e@example.test",
		"password":    "correcthorse1",
		"displayName": "MFA E2E",
	})
	if r.StatusCode != http.StatusOK {
		t.Fatalf("register: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Check initial status (SMS unavailable).
	r = c.get("/api/v1/auth/mfa/status")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("status: %d", r.StatusCode)
	}
	var st struct {
		Enabled           bool   `json:"enabled"`
		RecommendedMethod string `json:"recommendedMethod"`
		SmsAvailable      bool   `json:"smsAvailable"`
	}
	_ = json.NewDecoder(r.Body).Decode(&st)
	_ = r.Body.Close()
	if st.Enabled || st.SmsAvailable || st.RecommendedMethod != "email_otp" {
		t.Fatalf("unexpected status: %+v", st)
	}

	// SMS enable returns 400 when not configured.
	r = c.post("/api/v1/auth/mfa/otp/enable", map[string]any{"method": "sms_otp"})
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for sms_otp, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Setup and enable TOTP.
	r = c.post("/api/v1/auth/mfa/totp/setup", nil)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("totp setup: %d", r.StatusCode)
	}
	var setup struct {
		Secret     string `json:"secret"`
		OtpauthUrl string `json:"otpauthUrl"`
	}
	_ = json.NewDecoder(r.Body).Decode(&setup)
	_ = r.Body.Close()

	code, err := auth.TOTPCodeAt(setup.Secret, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	r = c.post("/api/v1/auth/mfa/totp/enable", map[string]any{"code": code})
	if r.StatusCode != http.StatusOK {
		t.Fatalf("totp enable: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Logout, then login -> 202 MFA challenge.
	r = c.post("/api/v1/auth/logout", nil)
	_ = r.Body.Close()
	c.ensureCSRF()

	r = c.post("/api/v1/auth/login", map[string]any{
		"email":    "mfa-e2e@example.test",
		"password": "correcthorse1",
	})
	if r.StatusCode != http.StatusAccepted {
		t.Fatalf("expected 202 MFA challenge, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Unverified session must still be 401 on /auth/me.
	r = c.get("/api/v1/auth/me")
	if r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 before MFA verify, got %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Request MFA reset from pending session, confirm token, then verify MFA login.
	r = c.post("/api/v1/auth/mfa/reset/request", map[string]any{})
	if r.StatusCode != http.StatusAccepted {
		t.Fatalf("reset request: %d", r.StatusCode)
	}
	_ = r.Body.Close()
	resetToken := e.mailer.token()
	if resetToken == "" {
		t.Fatal("expected reset token")
	}
	r = c.post("/api/v1/auth/mfa/reset/confirm", map[string]any{"token": resetToken})
	if r.StatusCode != http.StatusOK {
		t.Fatalf("reset confirm: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Complete login with TOTP code.
	r = c.post("/api/v1/auth/mfa/verify", map[string]any{"code": code})
	if r.StatusCode != http.StatusOK {
		t.Fatalf("mfa verify: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Cancel pending reset, then disable MFA.
	r = c.post("/api/v1/auth/mfa/reset/cancel", nil)
	if r.StatusCode != http.StatusNoContent {
		t.Fatalf("reset cancel: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	r = c.post("/api/v1/auth/mfa/disable", map[string]any{
		"password": "correcthorse1",
		"code":     code,
	})
	if r.StatusCode != http.StatusOK {
		t.Fatalf("disable mfa: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Also exercise Email OTP enable + confirm + login + resend.
	r = c.post("/api/v1/auth/mfa/otp/enable", map[string]any{"method": "email_otp"})
	if r.StatusCode != http.StatusNoContent {
		t.Fatalf("email otp enable: %d", r.StatusCode)
	}
	_ = r.Body.Close()
	otpCode := regexp.MustCompile(`\b\d{6}\b`).FindString(e.mailer.last.TextBody)
	r = c.post("/api/v1/auth/mfa/otp/confirm", map[string]any{"code": otpCode})
	if r.StatusCode != http.StatusOK {
		t.Fatalf("email otp confirm: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	_ = c.post("/api/v1/auth/logout", nil)
	c.ensureCSRF()
	r = c.post("/api/v1/auth/login", map[string]any{
		"email":    "mfa-e2e@example.test",
		"password": "correcthorse1",
	})
	if r.StatusCode != http.StatusAccepted {
		t.Fatalf("expected 202 for email_otp login, got %d", r.StatusCode)
	}
	_ = r.Body.Close()
	r = c.post("/api/v1/auth/mfa/resend", nil)
	if r.StatusCode != http.StatusNoContent {
		t.Fatalf("resend: %d", r.StatusCode)
	}
	_ = r.Body.Close()
	otpCode2 := regexp.MustCompile(`\b\d{6}\b`).FindString(e.mailer.last.TextBody)
	r = c.post("/api/v1/auth/mfa/verify", map[string]any{"code": otpCode2})
	if r.StatusCode != http.StatusOK {
		t.Fatalf("verify email otp: %d", r.StatusCode)
	}
	_ = r.Body.Close()
}

func TestMFA_E2E_ErrorBranches(t *testing.T) {
	e := setupAPI(t)
	anon := e.client(t, "ptown")
	anon.ensureCSRF()

	// Unauthenticated requests return 401.
	for _, p := range []string{"/api/v1/auth/mfa/status"} {
		r := anon.get(p)
		if r.StatusCode != http.StatusUnauthorized {
			t.Fatalf("GET %s unauth: got %d, want 401", p, r.StatusCode)
		}
		_ = r.Body.Close()
	}
	for _, tc := range []struct {
		path string
		body any
	}{
		{"/api/v1/auth/mfa/verify", map[string]any{"code": "123456"}},
		{"/api/v1/auth/mfa/resend", nil},
		{"/api/v1/auth/mfa/totp/setup", nil},
		{"/api/v1/auth/mfa/totp/enable", map[string]any{"code": "123456"}},
		{"/api/v1/auth/mfa/otp/enable", map[string]any{"method": "email_otp"}},
		{"/api/v1/auth/mfa/otp/confirm", map[string]any{"code": "123456"}},
		{"/api/v1/auth/mfa/disable", map[string]any{"password": "x", "code": "123456"}},
		{"/api/v1/auth/mfa/reset/cancel", nil},
	} {
		r := anon.post(tc.path, tc.body)
		if r.StatusCode != http.StatusUnauthorized {
			t.Fatalf("POST %s unauth: got %d, want 401", tc.path, r.StatusCode)
		}
		_ = r.Body.Close()
	}

	// Empty verify code and bad reset confirm token return 400.
	r := anon.post("/api/v1/auth/mfa/verify", map[string]any{"code": ""})
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("empty verify code: got %d, want 400", r.StatusCode)
	}
	_ = r.Body.Close()
	r = anon.post("/api/v1/auth/mfa/reset/confirm", map[string]any{"token": ""})
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("empty reset token: got %d, want 400", r.StatusCode)
	}
	_ = r.Body.Close()
	r = anon.post("/api/v1/auth/mfa/reset/confirm", map[string]any{"token": "bogus"})
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("bogus reset token: got %d, want 400", r.StatusCode)
	}
	_ = r.Body.Close()

	// Register user and exercise authenticated 400 error branches.
	c := e.client(t, "ptown")
	c.ensureCSRF()
	r = c.post("/api/v1/auth/register", map[string]any{
		"email":    "mfa-err@example.test",
		"password": "correcthorse1",
	})
	if r.StatusCode != http.StatusOK {
		t.Fatalf("register: %d", r.StatusCode)
	}
	_ = r.Body.Close()

	// Enable/confirm without setup, disable when not enabled.
	for _, tc := range []struct {
		path string
		body any
	}{
		{"/api/v1/auth/mfa/totp/enable", map[string]any{"code": ""}},
		{"/api/v1/auth/mfa/totp/enable", map[string]any{"code": "123456"}},
		{"/api/v1/auth/mfa/otp/confirm", map[string]any{"code": ""}},
		{"/api/v1/auth/mfa/otp/confirm", map[string]any{"code": "123456"}},
		{"/api/v1/auth/mfa/disable", map[string]any{"password": "", "code": "123456"}},
		{"/api/v1/auth/mfa/disable", map[string]any{"password": "correcthorse1", "code": ""}},
		{"/api/v1/auth/mfa/disable", map[string]any{"password": "correcthorse1", "code": "123456"}},
	} {
		r := c.post(tc.path, tc.body)
		if r.StatusCode != http.StatusBadRequest {
			t.Fatalf("POST %s: got %d, want 400", tc.path, r.StatusCode)
		}
		_ = r.Body.Close()
	}

	// Setup TOTP, test bad code, then enable.
	r = c.post("/api/v1/auth/mfa/totp/setup", nil)
	var setup struct {
		Secret string `json:"secret"`
	}
	_ = json.NewDecoder(r.Body).Decode(&setup)
	_ = r.Body.Close()

	r = c.post("/api/v1/auth/mfa/totp/enable", map[string]any{"code": "000000"})
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad totp enable code: got %d, want 400", r.StatusCode)
	}
	_ = r.Body.Close()

	code, _ := auth.TOTPCodeAt(setup.Secret, time.Now())
	r = c.post("/api/v1/auth/mfa/totp/enable", map[string]any{"code": code})
	_ = r.Body.Close()

	// Wrong password and wrong code on disable.
	r = c.post("/api/v1/auth/mfa/disable", map[string]any{"password": "wrong", "code": code})
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("disable wrong password: got %d, want 400", r.StatusCode)
	}
	_ = r.Body.Close()
	r = c.post("/api/v1/auth/mfa/disable", map[string]any{"password": "correcthorse1", "code": "000000"})
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("disable wrong code: got %d, want 400", r.StatusCode)
	}
	_ = r.Body.Close()

	// Unauthenticated reset request by credentials returns 202.
	r = anon.post("/api/v1/auth/mfa/reset/request", map[string]any{
		"email":    "mfa-err@example.test",
		"password": "correcthorse1",
	})
	if r.StatusCode != http.StatusAccepted {
		t.Fatalf("reset by creds: got %d, want 202", r.StatusCode)
	}
	_ = r.Body.Close()

	// Login -> 202, test resend on TOTP (400) and bad verify code (401).
	_ = c.post("/api/v1/auth/logout", nil)
	c.ensureCSRF()
	r = c.post("/api/v1/auth/login", map[string]any{"email": "mfa-err@example.test", "password": "correcthorse1"})
	_ = r.Body.Close()
	r = c.post("/api/v1/auth/mfa/resend", nil)
	if r.StatusCode != http.StatusBadRequest {
		t.Fatalf("resend on TOTP: got %d, want 400", r.StatusCode)
	}
	_ = r.Body.Close()
	r = c.post("/api/v1/auth/mfa/verify", map[string]any{"code": "000000"})
	if r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("bad verify code: got %d, want 401", r.StatusCode)
	}
	_ = r.Body.Close()
}
