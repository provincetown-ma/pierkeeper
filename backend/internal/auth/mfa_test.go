package auth_test

import (
	"context"
	"errors"
	"regexp"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

type fakeSMSSender struct {
	to   string
	body string
}

func (f *fakeSMSSender) Send(_ context.Context, to, body string) (string, error) {
	f.to = to
	f.body = body
	return "sms-1", nil
}

func extract6DigitCode(body string) string {
	re := regexp.MustCompile(`\b\d{6}\b`)
	return re.FindString(body)
}

func TestMFA_TOTP_And_24hResetLifecycle(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := newFixture(t)
	key, err := auth.ParseMFAKey("", false)
	if err != nil {
		t.Fatal(err)
	}
	f.svc.SetMFAKey(key)

	id, err := f.svc.Register(ctx, &f.tenantA, "http://harbor.app/ptown", "totp@example.test", "correcthorse1", "TOTP User")
	if err != nil {
		t.Fatalf("register: %v", err)
	}

	secret, err := auth.GenerateTOTPSecret()
	if err != nil {
		t.Fatal(err)
	}
	if err := f.svc.EnableTOTP(ctx, id.IdentityID, secret, "000000"); !errors.Is(err, auth.ErrInvalidMFACode) {
		t.Fatalf("expected ErrInvalidMFACode for bad code, got %v", err)
	}
	code, err := auth.TOTPCodeAt(secret, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if err := f.svc.EnableTOTP(ctx, id.IdentityID, secret, code); err != nil {
		t.Fatalf("EnableTOTP: %v", err)
	}

	st, err := f.svc.GetMFAStatus(ctx, id.IdentityID, true)
	if err != nil {
		t.Fatal(err)
	}
	if !st.Enabled || st.Method != auth.MFAMethodTOTP || st.RecommendedMethod != auth.MFAMethodTOTP {
		t.Fatalf("unexpected status: %+v", st)
	}

	ch, err := f.svc.CheckLoginMFA(ctx, id.IdentityID, &f.tenantA)
	if err != nil {
		t.Fatal(err)
	}
	if !ch.Required || ch.Method != auth.MFAMethodTOTP {
		t.Fatalf("expected TOTP challenge, got %+v", ch)
	}
	if err := f.svc.VerifyLoginMFA(ctx, id.IdentityID, auth.MFAMethodTOTP, code); err != nil {
		t.Fatalf("VerifyLoginMFA: %v", err)
	}

	// Self-service reset: request -> confirm -> 24h cooldown -> cancel -> re-confirm -> mature after 24h.
	if err := f.svc.RequestMFAReset(ctx, id.IdentityID, "http://harbor.app/ptown", &f.tenantA); err != nil {
		t.Fatalf("RequestMFAReset: %v", err)
	}
	tok := tokenFromLink(f.mailer.Last().TextBody)
	if tok == "" {
		t.Fatal("expected reset token in email")
	}
	resetAt, err := f.svc.ConfirmMFAReset(ctx, tok, &f.tenantA)
	if err != nil {
		t.Fatalf("ConfirmMFAReset: %v", err)
	}
	if time.Until(resetAt) < 23*time.Hour {
		t.Fatalf("expected ~24h cooldown, got %v", resetAt)
	}

	// Before 24h, MFA is still required and CancelMFAReset clears the pending reset.
	ch, err = f.svc.CheckLoginMFA(ctx, id.IdentityID, &f.tenantA)
	if err != nil || !ch.Required || ch.ResetPendingUntil == nil {
		t.Fatalf("expected pending reset challenge before 24h, got %+v err=%v", ch, err)
	}
	if err := f.svc.CancelMFAReset(ctx, id.IdentityID); err != nil {
		t.Fatalf("CancelMFAReset: %v", err)
	}

	// Re-schedule and backdate mfa_reset_scheduled_at to simulate 24h passing.
	if err := f.svc.RequestMFAReset(ctx, id.IdentityID, "http://harbor.app/ptown", &f.tenantA); err != nil {
		t.Fatal(err)
	}
	tok2 := tokenFromLink(f.mailer.Last().TextBody)
	if _, err := f.svc.ConfirmMFAReset(ctx, tok2, &f.tenantA); err != nil {
		t.Fatal(err)
	}
	superPool, err := pgxpool.New(ctx, f.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer superPool.Close()
	if _, err := superPool.Exec(ctx, `UPDATE identities SET mfa_reset_scheduled_at = now() - interval '1 minute' WHERE id = $1`, id.IdentityID); err != nil {
		t.Fatal(err)
	}
	ch, err = f.svc.CheckLoginMFA(ctx, id.IdentityID, &f.tenantA)
	if err != nil {
		t.Fatal(err)
	}
	if ch.Required {
		t.Fatal("expected matured 24h reset to clear MFA automatically")
	}
}

func TestMFA_EmailOTP_AttemptLimit_And_ScaffoldedSMS(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := newFixture(t)

	id, err := f.svc.Register(ctx, &f.tenantA, "http://harbor.app/ptown", "otp@example.test", "correcthorse1", "OTP User")
	if err != nil {
		t.Fatal(err)
	}

	// SMS is unavailable by default (#70).
	if _, err := f.svc.SendOTP(ctx, id.IdentityID, auth.MFAMethodSMSOTP, &f.tenantA); !errors.Is(err, auth.ErrSMSUnavailable) {
		t.Fatalf("expected ErrSMSUnavailable, got %v", err)
	}

	// Email OTP enrollment + attempt limit.
	masked, err := f.svc.SendOTP(ctx, id.IdentityID, auth.MFAMethodEmailOTP, &f.tenantA)
	if err != nil {
		t.Fatalf("SendOTP email: %v", err)
	}
	if masked == "" {
		t.Fatal("expected masked email destination")
	}
	code := extract6DigitCode(f.mailer.Last().TextBody)
	if len(code) != 6 {
		t.Fatalf("expected 6-digit code in email, got %q", code)
	}
	if err := f.svc.ConfirmEnrollmentOTP(ctx, id.IdentityID, auth.MFAMethodEmailOTP, code); err != nil {
		t.Fatalf("ConfirmEnrollmentOTP: %v", err)
	}

	// Trigger login OTP and exhaust 5 wrong attempts.
	ch, err := f.svc.CheckLoginMFA(ctx, id.IdentityID, &f.tenantA)
	if err != nil || !ch.Required || ch.Method != auth.MFAMethodEmailOTP {
		t.Fatalf("expected email_otp challenge, got %+v err=%v", ch, err)
	}
	for i := 0; i < 5; i++ {
		if err := f.svc.VerifyLoginMFA(ctx, id.IdentityID, auth.MFAMethodEmailOTP, "000000"); !errors.Is(err, auth.ErrInvalidMFACode) {
			t.Fatalf("attempt %d: got %v, want ErrInvalidMFACode", i, err)
		}
	}
	if err := f.svc.VerifyLoginMFA(ctx, id.IdentityID, auth.MFAMethodEmailOTP, "000000"); !errors.Is(err, auth.ErrMFATooManyAttempts) {
		t.Fatalf("attempt 6: got %v, want ErrMFATooManyAttempts", err)
	}

	// Disable MFA requires valid password + fresh OTP.
	if _, err := f.svc.SendOTP(ctx, id.IdentityID, auth.MFAMethodEmailOTP, &f.tenantA); err != nil {
		t.Fatal(err)
	}
	code2 := extract6DigitCode(f.mailer.Last().TextBody)
	if err := f.svc.DisableMFA(ctx, id.IdentityID, "wrongpass", code2); !errors.Is(err, auth.ErrInvalidCredentials) {
		t.Fatalf("expected ErrInvalidCredentials, got %v", err)
	}
	if err := f.svc.DisableMFA(ctx, id.IdentityID, "correcthorse1", code2); err != nil {
		t.Fatalf("DisableMFA: %v", err)
	}

	// With a mock SMSSender wired and a phone set, SMS OTP succeeds.
	superPool, err := pgxpool.New(ctx, f.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer superPool.Close()
	if _, err := superPool.Exec(ctx, `UPDATE identities SET phone = '+15085550199' WHERE id = $1`, id.IdentityID); err != nil {
		t.Fatal(err)
	}
	sms := &fakeSMSSender{}
	f.svc.SetSMSSender(sms)
	if _, err := f.svc.SendOTP(ctx, id.IdentityID, auth.MFAMethodSMSOTP, &f.tenantA); err != nil {
		t.Fatalf("SendOTP sms: %v", err)
	}
	smsCode := extract6DigitCode(sms.body)
	if sms.to != "+15085550199" || len(smsCode) != 6 {
		t.Fatalf("unexpected sms delivery: to=%q body=%q", sms.to, sms.body)
	}
	if err := f.svc.ConfirmEnrollmentOTP(ctx, id.IdentityID, auth.MFAMethodSMSOTP, smsCode); err != nil {
		t.Fatalf("ConfirmEnrollmentOTP sms: %v", err)
	}
	f.svc.RequestMFAResetByCredentials(ctx, "otp@example.test", "wrongpass", "http://harbor.app/ptown", &f.tenantA)
	f.svc.RequestMFAResetByCredentials(ctx, "otp@example.test", "correcthorse1", "http://harbor.app/ptown", &f.tenantA)
	if err := f.svc.VerifyLoginMFA(ctx, id.IdentityID, auth.MFAMethodTOTP, "123456"); !errors.Is(err, auth.ErrInvalidMFACode) {
		t.Fatalf("expected ErrInvalidMFACode for mismatched method, got %v", err)
	}
}
