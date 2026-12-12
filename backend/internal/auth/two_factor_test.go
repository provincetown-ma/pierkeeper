package auth

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/alexedwards/scs/v2"
	"github.com/google/uuid"
	"github.com/pquerna/otp"
	"github.com/pquerna/otp/hotp"
)

// twoFactorFixture is the merge fixture with a two-factor key and one registered person.
func twoFactorFixture(t *testing.T) (*mergeFixture, uuid.UUID) {
	t.Helper()
	f := newMergeFixture(t)
	key := bytes.Repeat([]byte{7}, 32)
	f.svc.SetTwoFactorKey(key, "PierKeeper (Test)")
	ident, err := f.svc.Register(context.Background(), &f.tenantA, "http://harbor.app/ptown", "two@x.test", "correcthorse1", "Two Factor")
	if err != nil {
		t.Fatal(err)
	}
	return f, ident.IdentityID
}

// codeAt is the 6-digit authenticator code of secret at t.
func codeAt(t *testing.T, secret string, at time.Time) string {
	t.Helper()
	code, err := hotp.GenerateCodeCustom(secret, uint64(at.Unix()/totpPeriod), hotp.ValidateOpts{Digits: otp.DigitsSix, Algorithm: otp.AlgorithmSHA1})
	if err != nil {
		t.Fatal(err)
	}
	return code
}

// addAuthenticator adds an authenticator app and returns its secret and the recovery codes.
func addAuthenticator(t *testing.T, f *mergeFixture, id uuid.UUID) (string, []string) {
	t.Helper()
	setup, err := f.svc.BeginTOTP("two@x.test")
	if err != nil {
		t.Fatal(err)
	}
	added, err := f.svc.AddTOTP(context.Background(), id, nil, setup.Secret, codeAt(t, setup.Secret, f.now), "Phone")
	if err != nil {
		t.Fatal(err)
	}
	return setup.Secret, added.RecoveryCodes
}

func TestLoadTwoFactorKey(t *testing.T) {
	t.Parallel()
	if _, err := LoadTwoFactorKey("", true); !errors.Is(err, ErrTwoFactorKeyMissing) {
		t.Fatalf("Railway without a key: err = %v, want ErrTwoFactorKeyMissing", err)
	}
	a, err := LoadTwoFactorKey("", false)
	if err != nil || len(a) != 32 {
		t.Fatalf("local without a key: len %d, err %v", len(a), err)
	}
	b, _ := LoadTwoFactorKey("", false)
	if bytes.Equal(a, b) {
		t.Fatal("two local processes got the same key: the key must be random, never fixed")
	}
	if _, err := LoadTwoFactorKey("not base64!", true); err == nil {
		t.Fatal("a key that is not base64 was accepted")
	}
	if _, err := LoadTwoFactorKey(base64.StdEncoding.EncodeToString(make([]byte, 16)), true); err == nil {
		t.Fatal("a 16-byte key was accepted")
	}
	good := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, 32))
	if k, err := LoadTwoFactorKey(good, true); err != nil || len(k) != 32 {
		t.Fatalf("a good key: len %d, err %v", len(k), err)
	}
}

func TestSealedSecretIsBoundToThePerson(t *testing.T) {
	t.Parallel()
	key := bytes.Repeat([]byte{3}, 32)
	alice, bob := uuid.New(), uuid.New()
	sealed, err := sealSecret(key, alice, []byte("JBSWY3DPEHPK3PXP"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, []byte("JBSWY3DPEHPK3PXP")) {
		t.Fatal("the sealed value holds the secret in the clear")
	}
	if got, err := openSecret(key, alice, sealed); err != nil || string(got) != "JBSWY3DPEHPK3PXP" {
		t.Fatalf("open for the owner: %q, %v", got, err)
	}
	if _, err := openSecret(key, bob, sealed); err == nil {
		t.Fatal("a secret copied to another person opened")
	}
	if _, err := openSecret(bytes.Repeat([]byte{4}, 32), alice, sealed); err == nil {
		t.Fatal("a secret opened with another key")
	}
}

func TestTOTPCodeWorksOnceAndSecretIsEncrypted(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f, id := twoFactorFixture(t)
	secret, codes := addAuthenticator(t, f, id)
	if len(codes) != recoveryCodeCount {
		t.Fatalf("the first strong factor made %d recovery codes, want %d", len(codes), recoveryCodeCount)
	}
	var stored []byte
	if err := f.superPool.QueryRow(ctx, `SELECT secret_enc FROM identity_factors WHERE identity_id = $1`, id).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(stored, []byte(secret)) {
		t.Fatal("the database holds the authenticator secret in the clear")
	}

	// The setup code cannot sign in: its step is already used.
	if _, err := f.svc.CheckFactor(ctx, id, MethodTOTP, codeAt(t, secret, f.now)); !errors.Is(err, ErrFactorCode) {
		t.Fatalf("the setup code was accepted again: err = %v", err)
	}
	f.now = f.now.Add(totpPeriod * time.Second)
	code := codeAt(t, secret, f.now)
	st, err := f.svc.CheckFactor(ctx, id, MethodTOTP, code)
	if err != nil || st != StrengthStrong {
		t.Fatalf("a new code: strength %v, err %v", st, err)
	}
	if _, err := f.svc.CheckFactor(ctx, id, MethodTOTP, code); !errors.Is(err, ErrFactorCode) {
		t.Fatalf("a code was accepted twice: err = %v", err)
	}
	// An older step is refused too, also inside the drift window.
	if _, err := f.svc.CheckFactor(ctx, id, MethodTOTP, codeAt(t, secret, f.now.Add(-totpPeriod*time.Second))); !errors.Is(err, ErrFactorCode) {
		t.Fatalf("an older code was accepted: err = %v", err)
	}
}

func TestFifthWrongCodeLocksEvenTheRightCode(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f, id := twoFactorFixture(t)
	secret, _ := addAuthenticator(t, f, id)
	f.now = f.now.Add(time.Minute)
	for i := 1; i <= factorMaxFailures; i++ {
		_, err := f.svc.CheckFactor(ctx, id, MethodTOTP, "000000")
		var locked *FactorLockedError
		if i < factorMaxFailures && !errors.Is(err, ErrFactorCode) {
			t.Fatalf("wrong code %d: err = %v, want ErrFactorCode", i, err)
		}
		if i == factorMaxFailures && !errors.As(err, &locked) {
			t.Fatalf("wrong code %d: err = %v, want a lock", i, err)
		}
	}
	var locked *FactorLockedError
	if _, err := f.svc.CheckFactor(ctx, id, MethodTOTP, codeAt(t, secret, f.now)); !errors.As(err, &locked) {
		t.Fatalf("the right code during the lock: err = %v, want a lock", err)
	}
	// The password check shares the lock.
	if err := f.svc.CheckPassword(ctx, id, "correcthorse1"); !errors.As(err, &locked) {
		t.Fatalf("the password check during the lock: err = %v, want a lock", err)
	}
	f.now = f.now.Add(factorLockout + time.Second)
	if st, err := f.svc.CheckFactor(ctx, id, MethodTOTP, codeAt(t, secret, f.now)); err != nil || st != StrengthStrong {
		t.Fatalf("after the lock: strength %v, err %v", st, err)
	}
	var failed, lockedRows int
	if err := f.superPool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE action = $1), count(*) FILTER (WHERE action = $2) FROM platform_audit_log`, AuditTwoFactorFailed, AuditTwoFactorLocked).Scan(&failed, &lockedRows); err != nil {
		t.Fatal(err)
	}
	if failed != factorMaxFailures || lockedRows != 1 {
		t.Fatalf("audit: %d failures and %d locks, want %d and 1", failed, lockedRows, factorMaxFailures)
	}
}

var sixDigits = regexp.MustCompile(`\b\d{6}\b`)

func TestEmailCodes(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f, id := twoFactorFixture(t)

	// Setup: the code from the setup email turns on email codes.
	if _, err := f.svc.SendEmailCode(ctx, id, nil, "setup"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.SendEmailCode(ctx, id, nil, "setup"); !errors.Is(err, ErrEmailCodeTooSoon) {
		t.Fatalf("a second code within a minute: err = %v", err)
	}
	setupCode := sixDigits.FindString(f.mailer.last().TextBody)
	if _, err := f.svc.AddEmailFactor(ctx, id, nil, setupCode); err != nil {
		t.Fatal(err)
	}
	st, err := f.svc.TwoFactorState(ctx, id)
	if err != nil || !st.Has(FactorEmail) || st.Strongest() != StrengthWeak {
		t.Fatalf("after setup: %+v, %v", st, err)
	}
	if st.RecoveryCodesLeft != 0 {
		t.Fatal("email codes alone made recovery codes")
	}
	// The used setup code cannot sign in.
	if _, err := f.svc.CheckFactor(ctx, id, MethodEmail, setupCode); !errors.Is(err, ErrFactorCode) {
		t.Fatalf("the setup code was accepted again: err = %v", err)
	}

	// Only the newest code works, and only before it expires.
	f.now = f.now.Add(2 * time.Minute)
	if _, err := f.svc.SendEmailCode(ctx, id, nil, "sign-in"); err != nil {
		t.Fatal(err)
	}
	older := sixDigits.FindString(f.mailer.last().TextBody)
	f.now = f.now.Add(2 * time.Minute)
	if _, err := f.svc.SendEmailCode(ctx, id, nil, "sign-in"); err != nil {
		t.Fatal(err)
	}
	newest := sixDigits.FindString(f.mailer.last().TextBody)
	if older != newest {
		if _, err := f.svc.CheckFactor(ctx, id, MethodEmail, older); !errors.Is(err, ErrFactorCode) {
			t.Fatalf("an older code was accepted: err = %v", err)
		}
	}
	f.now = f.now.Add(emailCodeTTL + time.Second)
	if _, err := f.svc.CheckFactor(ctx, id, MethodEmail, newest); !errors.Is(err, ErrFactorCode) {
		t.Fatalf("an expired code was accepted: err = %v", err)
	}
	if _, err := f.svc.SendEmailCode(ctx, id, nil, "sign-in"); err != nil {
		t.Fatal(err)
	}
	if st, err := f.svc.CheckFactor(ctx, id, MethodEmail, sixDigits.FindString(f.mailer.last().TextBody)); err != nil || st != StrengthWeak {
		t.Fatalf("a fresh code: strength %v, err %v", st, err)
	}

	// At most five codes in one hour.
	for i := 0; i < emailCodesPerHour; i++ {
		f.now = f.now.Add(emailCodeGap + time.Second)
		_, err := f.svc.SendEmailCode(ctx, id, nil, "sign-in")
		if err != nil && !errors.Is(err, ErrEmailCodeTooSoon) {
			t.Fatal(err)
		}
	}
	f.now = f.now.Add(emailCodeGap + time.Second)
	if _, err := f.svc.SendEmailCode(ctx, id, nil, "sign-in"); !errors.Is(err, ErrEmailCodeTooSoon) {
		t.Fatalf("a sixth code in one hour: err = %v", err)
	}
}

func TestRecoveryCodes(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f, id := twoFactorFixture(t)
	_, codes := addAuthenticator(t, f, id)
	if len(codes) != recoveryCodeCount || !strings.Contains(codes[0], "-") {
		t.Fatalf("codes = %v", codes)
	}
	// A code works once, in lower case and without the dash too.
	loose := strings.ToLower(strings.ReplaceAll(codes[0], "-", ""))
	if st, err := f.svc.CheckFactor(ctx, id, MethodRecovery, loose); err != nil || st != StrengthStrong {
		t.Fatalf("recovery code: strength %v, err %v", st, err)
	}
	if _, err := f.svc.CheckFactor(ctx, id, MethodRecovery, codes[0]); !errors.Is(err, ErrFactorCode) {
		t.Fatalf("a recovery code worked twice: err = %v", err)
	}
	// New codes end the old codes.
	fresh, err := f.svc.NewRecoveryCodes(ctx, id, nil)
	if err != nil || len(fresh) != recoveryCodeCount {
		t.Fatalf("new codes: %d, %v", len(fresh), err)
	}
	if _, err := f.svc.CheckFactor(ctx, id, MethodRecovery, codes[1]); !errors.Is(err, ErrFactorCode) {
		t.Fatalf("an old recovery code still worked: err = %v", err)
	}
	// Without a factor, recovery codes go away and do not work.
	st, _ := f.svc.TwoFactorState(ctx, id)
	if err := f.svc.RemoveFactor(ctx, id, st.Factors[0].ID, nil); err != nil {
		t.Fatal(err)
	}
	if st, _ := f.svc.TwoFactorState(ctx, id); len(st.Factors) != 0 || st.RecoveryCodesLeft != 0 {
		t.Fatalf("after the last factor went: %+v", st)
	}
	if _, err := f.svc.CheckFactor(ctx, id, MethodRecovery, fresh[0]); !errors.Is(err, ErrFactorMethod) {
		t.Fatalf("a recovery code without a factor: err = %v", err)
	}
	if _, err := f.svc.NewRecoveryCodes(ctx, id, nil); !errors.Is(err, ErrNoStrongFactor) {
		t.Fatalf("recovery codes without a strong factor: err = %v", err)
	}
}

func TestRandomRecoveryCodeAlphabet(t *testing.T) {
	t.Parallel()
	seen := map[string]bool{}
	for range 200 {
		c, err := randomRecoveryCode()
		if err != nil || len(c) != recoveryCodeLength {
			t.Fatalf("code %q, err %v", c, err)
		}
		for _, r := range c {
			if !strings.ContainsRune(recoveryCodeLetters, r) {
				t.Fatalf("code %q has %q", c, r)
			}
		}
		if seen[c] {
			t.Fatalf("code %q came twice", c)
		}
		seen[c] = true
	}
}

func TestRecentCheck(t *testing.T) {
	t.Parallel()
	m := scs.New()
	ctx, err := m.Load(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if RecentCheck(ctx, m, StrengthNone, now) {
		t.Fatal("a session without a check passed")
	}
	PutSignInStrength(ctx, m, StrengthWeak, now)
	if !RecentCheck(ctx, m, StrengthWeak, now.Add(RecentCheckTTL-time.Second)) {
		t.Fatal("a weak sign-in did not count as a weak check")
	}
	if RecentCheck(ctx, m, StrengthStrong, now) {
		t.Fatal("a weak check passed for a person with a strong factor")
	}
	if RecentCheck(ctx, m, StrengthWeak, now.Add(RecentCheckTTL+time.Second)) {
		t.Fatal("a check older than 10 minutes passed")
	}
	PutCheck(ctx, m, StrengthStrong, now)
	if SessionStrength(ctx, m) != StrengthStrong || !RecentCheck(ctx, m, StrengthStrong, now) {
		t.Fatal("a strong check did not raise the session")
	}
	PutCheck(ctx, m, StrengthWeak, now.Add(time.Minute))
	if SessionStrength(ctx, m) != StrengthStrong {
		t.Fatal("a weak check lowered the session strength")
	}
	if !RecentCheck(ctx, m, StrengthStrong, now.Add(time.Minute)) {
		t.Fatal("a weak check replaced a recent strong check")
	}
	if RecentCheck(ctx, m, StrengthStrong, now.Add(RecentCheckTTL+time.Second)) {
		t.Fatal("the weak check extended the time of the strong check")
	}
	// After the strong check is old, a weak check counts as weak only.
	later := now.Add(RecentCheckTTL + time.Minute)
	PutCheck(ctx, m, StrengthWeak, later)
	if !RecentCheck(ctx, m, StrengthWeak, later) || RecentCheck(ctx, m, StrengthStrong, later) {
		t.Fatal("a weak check after an old strong check is not weak")
	}
}

func TestMergeRefusesAnAccountWithAFactor(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f, secondary := twoFactorFixture(t) // two@x.test
	primary, err := f.svc.Register(ctx, &f.tenantA, "http://harbor.app/ptown", "primary@x.test", "correcthorse1", "Primary")
	if err != nil {
		t.Fatal(err)
	}
	addAuthenticator(t, f, secondary)
	st, err := f.svc.StartMerge(ctx, primary.IdentityID, &f.tenantA, "two@x.test", "email")
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.svc.VerifyMerge(ctx, primary.IdentityID, st.ChallengeToken, extractMergeCode(f.mailer.last().TextBody))
	if me, ok := errors.AsType[*MergeError](err); !ok || me.Status != 409 || !strings.Contains(me.Message, "two-factor") {
		t.Fatalf("merge of an account with a factor: err = %v, want 409", err)
	}
}
