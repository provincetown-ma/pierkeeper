package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/email"
)

const (
	MFAMethodTOTP     = "totp"
	MFAMethodEmailOTP = "email_otp"
	MFAMethodSMSOTP   = "sms_otp"

	mfaOTPTTL        = 10 * time.Minute
	mfaMaxAttempts   = 5
	mfaResetCooldown = 24 * time.Hour
	MFAPendingTTL    = 10 * time.Minute
)

const (
	AuditMFAEnabled        = "auth.mfa_enabled"
	AuditMFADisabled       = "auth.mfa_disabled"
	AuditMFAResetRequested = "auth.mfa_reset_requested"
	AuditMFAResetScheduled = "auth.mfa_reset_scheduled"
	AuditMFAResetCompleted = "auth.mfa_reset_completed"
	AuditMFAResetCancelled = "auth.mfa_reset_cancelled"
	AuditMFAFailed         = "auth.mfa_failed"
)

var (
	ErrSMSUnavailable     = errors.New("SMS delivery is not configured")
	ErrInvalidMFACode     = errors.New("invalid or expired verification code")
	ErrMFATooManyAttempts = errors.New("too many verification attempts; request a new code")
	ErrMFANotEnabled      = errors.New("multi-factor authentication is not enabled")
	ErrMFANoDestination   = errors.New("missing email or phone for this MFA method")
)

type MFAStatus struct {
	Enabled           bool
	Method            string
	RecommendedMethod string
	SMSAvailable      bool
	ResetPendingUntil *time.Time
}

type MFAChallenge struct {
	Required          bool
	Method            string
	MaskedDestination string
	ResetPendingUntil *time.Time
}

// RecommendedMFAMethod returns TOTP for admins/superusers and Email OTP for customers.
func RecommendedMFAMethod(isAdmin bool) string {
	if isAdmin {
		return MFAMethodTOTP
	}
	return MFAMethodEmailOTP
}

func (s *Service) GetMFAStatus(ctx context.Context, identityID uuid.UUID, isAdmin bool) (MFAStatus, error) {
	row, err := s.store.Queries().GetIdentityMFA(ctx, identityID)
	if err != nil {
		return MFAStatus{}, err
	}
	st := MFAStatus{
		Enabled:           row.MfaMethod != "",
		Method:            row.MfaMethod,
		RecommendedMethod: RecommendedMFAMethod(isAdmin || row.IsPlatformAdmin),
		SMSAvailable:      s.SMSAvailable(),
	}
	if row.MfaResetScheduledAt.Valid {
		t := row.MfaResetScheduledAt.Time
		st.ResetPendingUntil = &t
	}
	return st, nil
}

// EnableTOTP verifies a 6-digit TOTP code against secret, encrypts secret with mfaKey,
// persists TOTP MFA on the identity, and records a platform audit row.
func (s *Service) EnableTOTP(ctx context.Context, identityID uuid.UUID, secret, code string) error {
	if len(s.mfaKey) != 32 {
		return ErrMFAKeyMissing
	}
	if !ValidateTOTP(secret, code, s.now()) {
		return ErrInvalidMFACode
	}
	enc, err := EncryptMFASecret(s.mfaKey, []byte(secret))
	if err != nil {
		return err
	}
	return s.store.WithTx(ctx, func(q *gen.Queries) error {
		row, err := q.GetIdentityMFA(ctx, identityID)
		if err != nil {
			return err
		}
		mfaTotp := MFAMethodTOTP
		if err := q.EnableIdentityMFA(ctx, gen.EnableIdentityMFAParams{
			ID:               identityID,
			MfaMethod:        &mfaTotp,
			MfaTotpSecretEnc: enc,
		}); err != nil {
			return err
		}
		return auditMFA(ctx, q, row.Email, identityID, AuditMFAEnabled, MFAMethodTOTP)
	})
}

// SendOTP generates a 6-digit code, stores its SHA-256 hash, and delivers it via email or SMS.
func (s *Service) SendOTP(ctx context.Context, identityID uuid.UUID, method string, tenantID *uuid.UUID) (string, error) {
	if method == MFAMethodSMSOTP && s.sms == nil {
		return "", ErrSMSUnavailable
	}
	if method != MFAMethodEmailOTP && method != MFAMethodSMSOTP {
		return "", ErrInvalidMFACode
	}
	row, err := s.store.Queries().GetIdentityMFA(ctx, identityID)
	if err != nil {
		return "", err
	}
	var dest, masked string
	switch method {
	case MFAMethodEmailOTP:
		if row.Email == "" {
			return "", ErrMFANoDestination
		}
		dest = row.Email
		masked = maskEmail(dest)
	case MFAMethodSMSOTP:
		if row.Phone == "" {
			return "", ErrMFANoDestination
		}
		dest = row.Phone
		masked = maskPhone(dest)
	}
	code, err := generate6DigitCode()
	if err != nil {
		return "", err
	}
	_, err = s.store.Queries().CreateMFAChallenge(ctx, gen.CreateMFAChallengeParams{
		IdentityID: identityID,
		Method:     method,
		CodeHash:   HashToken(code),
		ExpiresAt:  pgtype.Timestamptz{Time: s.now().Add(mfaOTPTTL), Valid: true},
	})
	if err != nil {
		return "", err
	}
	if method == MFAMethodEmailOTP {
		htmlBody, textBody := email.Render(email.Message{
			Brand:     s.brand(ctx, tenantID),
			Preheader: "Your PierKeeper verification code",
			Heading:   "Your verification code",
			Body: []string{
				"Enter this 6-digit code to verify your sign-in:",
				code,
				"This code expires in 10 minutes. If you did not try to sign in, change your password.",
			},
		})
		if _, err := s.mailer.Send(ctx, Email{
			To:       dest,
			Subject:  "Your verification code",
			HTMLBody: htmlBody,
			TextBody: textBody,
		}); err != nil {
			slog.ErrorContext(ctx, "auth: send mfa email otp", "err", err)
			return "", err
		}
	} else {
		if _, err := s.sms.Send(ctx, dest, "Your PierKeeper verification code is: "+code); err != nil {
			slog.ErrorContext(ctx, "auth: send mfa sms otp", "err", err)
			return "", err
		}
	}
	return masked, nil
}

// ConfirmEnrollmentOTP verifies an OTP code and enables email_otp or sms_otp on the identity.
func (s *Service) ConfirmEnrollmentOTP(ctx context.Context, identityID uuid.UUID, method, code string) error {
	if err := s.verifyOTP(ctx, identityID, method, code); err != nil {
		return err
	}
	return s.store.WithTx(ctx, func(q *gen.Queries) error {
		row, err := q.GetIdentityMFA(ctx, identityID)
		if err != nil {
			return err
		}
		m := method
		if err := q.EnableIdentityMFA(ctx, gen.EnableIdentityMFAParams{
			ID:        identityID,
			MfaMethod: &m,
		}); err != nil {
			return err
		}
		return auditMFA(ctx, q, row.Email, identityID, AuditMFAEnabled, method)
	})
}

// CheckLoginMFA inspects MFA state after password verification. If a 24-hour reset cooldown
// has matured, it completes the reset automatically and returns Required=false. Otherwise,
// if MFA is enabled, it sends an OTP (for email_otp/sms_otp) and returns the challenge.
func (s *Service) CheckLoginMFA(ctx context.Context, identityID uuid.UUID, tenantID *uuid.UUID) (MFAChallenge, error) {
	var ch MFAChallenge
	var resetCompleted bool
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		row, err := q.GetIdentityMFA(ctx, identityID)
		if err != nil {
			return err
		}
		if row.MfaMethod == "" {
			return nil
		}
		now := s.now()
		if row.MfaResetScheduledAt.Valid && !now.Before(row.MfaResetScheduledAt.Time) {
			if err := q.DisableIdentityMFA(ctx, identityID); err != nil {
				return err
			}
			if err := auditMFA(ctx, q, row.Email, identityID, AuditMFAResetCompleted, row.MfaMethod); err != nil {
				return err
			}
			resetCompleted = true
			return nil
		}
		ch.Required = true
		ch.Method = row.MfaMethod
		switch row.MfaMethod {
		case MFAMethodEmailOTP:
			ch.MaskedDestination = maskEmail(row.Email)
		case MFAMethodSMSOTP:
			ch.MaskedDestination = maskPhone(row.Phone)
		}
		if row.MfaResetScheduledAt.Valid {
			t := row.MfaResetScheduledAt.Time
			ch.ResetPendingUntil = &t
		}
		return nil
	})
	if err != nil {
		return MFAChallenge{}, err
	}
	if resetCompleted {
		if err := s.invalidate(identityID); err != nil {
			slog.ErrorContext(ctx, "auth: invalidate sessions after mfa reset", "err", err)
		}
		return MFAChallenge{}, nil
	}
	if ch.Required && (ch.Method == MFAMethodEmailOTP || ch.Method == MFAMethodSMSOTP) {
		masked, err := s.SendOTP(ctx, identityID, ch.Method, tenantID)
		if err != nil {
			return MFAChallenge{}, err
		}
		ch.MaskedDestination = masked
	}
	return ch, nil
}

// VerifyLoginMFA validates the second factor for identityID.
func (s *Service) VerifyLoginMFA(ctx context.Context, identityID uuid.UUID, method, code string) error {
	row, err := s.store.Queries().GetIdentityMFA(ctx, identityID)
	if err != nil {
		return err
	}
	if row.MfaMethod == "" || row.MfaMethod != method {
		return ErrInvalidMFACode
	}
	var verifyErr error
	if method == MFAMethodTOTP {
		secret, err := DecryptMFASecret(s.mfaKey, row.MfaTotpSecretEnc)
		if err != nil {
			return err
		}
		if !ValidateTOTP(string(secret), code, s.now()) {
			verifyErr = ErrInvalidMFACode
		}
	} else {
		verifyErr = s.verifyOTP(ctx, identityID, method, code)
	}
	if verifyErr != nil {
		_ = auditMFA(ctx, s.store.Queries(), row.Email, identityID, AuditMFAFailed, method)
		return verifyErr
	}
	return nil
}

// DisableMFA disables MFA after verifying the account password and current MFA code.
func (s *Service) DisableMFA(ctx context.Context, identityID uuid.UUID, password, code string) error {
	ident, err := s.store.Queries().GetIdentityByID(ctx, identityID)
	if err != nil {
		return err
	}
	if ident.MfaMethod == "" {
		return ErrMFANotEnabled
	}
	ok, err := Verify(password, deref(ident.PasswordHash))
	if err != nil {
		return err
	}
	if !ok {
		return ErrInvalidCredentials
	}
	if err := s.VerifyLoginMFA(ctx, identityID, ident.MfaMethod, code); err != nil {
		return err
	}
	return s.store.WithTx(ctx, func(q *gen.Queries) error {
		if err := q.DisableIdentityMFA(ctx, identityID); err != nil {
			return err
		}
		return auditMFA(ctx, q, ident.Email, identityID, AuditMFADisabled, ident.MfaMethod)
	})
}

// RequestMFAReset issues a self-service reset verification link to the identity's email.
func (s *Service) RequestMFAReset(ctx context.Context, identityID uuid.UUID, baseURL string, tenantID *uuid.UUID) error {
	row, err := s.store.Queries().GetIdentityMFA(ctx, identityID)
	if err != nil {
		return err
	}
	if row.Email == "" || row.MfaMethod == "" {
		return nil
	}
	var raw string
	err = s.store.WithTx(ctx, func(q *gen.Queries) error {
		var e error
		raw, e = s.issueIdentityToken(ctx, q, identityID, kindMFAReset)
		if e != nil {
			return e
		}
		return auditMFA(ctx, q, row.Email, identityID, AuditMFAResetRequested, row.MfaMethod)
	})
	if err != nil {
		return err
	}
	resetLink := s.link(baseURL, "/mfa-reset", raw)
	htmlBody, textBody := email.Render(email.Message{
		Brand:     s.brand(ctx, tenantID),
		Preheader: "Confirm your multi-factor authentication reset",
		Heading:   "Reset multi-factor authentication",
		Body: []string{
			"Someone requested a multi-factor authentication reset for your account.",
			"Confirming this link starts a 24-hour waiting period before multi-factor authentication is removed. If you still have your device, you can cancel the reset at any time.",
		},
		Button: &email.Button{Text: "Confirm MFA reset", URL: resetLink},
	})
	if _, err := s.mailer.Send(ctx, Email{
		To:       row.Email,
		Subject:  "Reset multi-factor authentication",
		HTMLBody: htmlBody,
		TextBody: textBody,
	}); err != nil {
		slog.ErrorContext(ctx, "auth: send mfa reset email", "err", err)
	}
	return nil
}

// RequestMFAResetByCredentials verifies email+password and sends a reset link without enumerating.
func (s *Service) RequestMFAResetByCredentials(ctx context.Context, emailAddr, password, baseURL string, tenantID *uuid.UUID) {
	id, err := s.LoginIdentity(ctx, emailAddr, password)
	if err != nil || id == uuid.Nil {
		return
	}
	if err := s.RequestMFAReset(ctx, id, baseURL, tenantID); err != nil {
		slog.ErrorContext(ctx, "auth: request mfa reset by credentials", "err", err)
	}
}

// ConfirmMFAReset consumes the emailed reset token, schedules MFA removal 24 hours from now,
// and emails a security notice.
func (s *Service) ConfirmMFAReset(ctx context.Context, rawToken string, tenantID *uuid.UUID) (time.Time, error) {
	var resetAt time.Time
	var userEmail string
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		identityID, err := q.ConsumeIdentityAuthToken(ctx, gen.ConsumeIdentityAuthTokenParams{
			TokenHash: HashToken(rawToken),
			Kind:      kindMFAReset,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrInvalidToken
		} else if err != nil {
			return err
		}
		row, err := q.GetIdentityMFA(ctx, identityID)
		if err != nil {
			return err
		}
		if row.MfaMethod == "" {
			return ErrMFANotEnabled
		}
		userEmail = row.Email
		resetAt = s.now().Add(mfaResetCooldown).UTC()
		if err := q.ScheduleIdentityMFAReset(ctx, gen.ScheduleIdentityMFAResetParams{
			ID:                  identityID,
			MfaResetScheduledAt: pgtype.Timestamptz{Time: resetAt, Valid: true},
		}); err != nil {
			return err
		}
		return auditMFA(ctx, q, row.Email, identityID, AuditMFAResetScheduled, row.MfaMethod)
	})
	if err != nil {
		return time.Time{}, err
	}
	if userEmail != "" {
		htmlBody, textBody := email.Render(email.Message{
			Brand:     s.brand(ctx, tenantID),
			Preheader: "A 24-hour MFA reset was scheduled on your account",
			Heading:   "MFA reset scheduled",
			Body: []string{
				"Multi-factor authentication on your account is scheduled to reset after " + resetAt.Format(time.RFC1123) + ".",
				"If you did not request this, sign in to your profile now and cancel the reset, and change your password.",
			},
		})
		if _, err := s.mailer.Send(ctx, Email{
			To:       userEmail,
			Subject:  "MFA reset scheduled on your account",
			HTMLBody: htmlBody,
			TextBody: textBody,
		}); err != nil {
			slog.ErrorContext(ctx, "auth: send mfa reset notice", "err", err)
		}
	}
	return resetAt, nil
}

// CancelMFAReset clears any pending 24-hour MFA reset on the identity.
func (s *Service) CancelMFAReset(ctx context.Context, identityID uuid.UUID) error {
	return s.store.WithTx(ctx, func(q *gen.Queries) error {
		row, err := q.GetIdentityMFA(ctx, identityID)
		if err != nil {
			return err
		}
		if err := q.ClearIdentityMFAReset(ctx, identityID); err != nil {
			return err
		}
		return auditMFA(ctx, q, row.Email, identityID, AuditMFAResetCancelled, row.MfaMethod)
	})
}

func (s *Service) verifyOTP(ctx context.Context, identityID uuid.UUID, method, code string) error {
	clean := strings.TrimSpace(code)
	if len(clean) != 6 {
		return ErrInvalidMFACode
	}
	var verifyErr error
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		ch, err := q.GetLatestMFAChallenge(ctx, gen.GetLatestMFAChallengeParams{
			IdentityID: identityID,
			Method:     method,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			verifyErr = ErrInvalidMFACode
			return nil
		} else if err != nil {
			return err
		}
		if s.now().After(ch.ExpiresAt.Time) {
			verifyErr = ErrInvalidMFACode
			return nil
		}
		if ch.Attempts >= mfaMaxAttempts {
			verifyErr = ErrMFATooManyAttempts
			return nil
		}
		expected := ch.CodeHash
		actual := HashToken(clean)
		if subtle.ConstantTimeCompare([]byte(actual), []byte(expected)) != 1 {
			if err := q.IncrementMFAChallengeAttempts(ctx, ch.ID); err != nil {
				return err
			}
			verifyErr = ErrInvalidMFACode
			return nil
		}
		return q.ConsumeMFAChallenge(ctx, ch.ID)
	})
	if err != nil {
		return err
	}
	return verifyErr
}

func generate6DigitCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func auditMFA(ctx context.Context, q *gen.Queries, actorEmail string, identityID uuid.UUID, action, method string) error {
	detail, _ := json.Marshal(map[string]any{"identity": identityID, "method": method})
	return q.InsertPlatformAudit(ctx, gen.InsertPlatformAuditParams{
		ActorEmail: strings.ToLower(actorEmail),
		Action:     action,
		Detail:     detail,
	})
}

func maskEmail(addr string) string {
	at := strings.IndexByte(addr, '@')
	if at <= 1 {
		return addr
	}
	return addr[:1] + "***" + addr[at:]
}

func maskPhone(phone string) string {
	if len(phone) <= 4 {
		return phone
	}
	return "***" + phone[len(phone)-4:]
}
