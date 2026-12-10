package auth

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

// Parallel wrong codes get no more checks than the count allows, and the lock holds after
// the burst, even for the right code (security review of #632, finding 1).
func TestParallelWrongCodesGetNoExtraChecks(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f, id := twoFactorFixture(t)
	secret, _ := addAuthenticator(t, f, id)
	f.now = f.now.Add(time.Minute)

	const burst = 20
	var wg sync.WaitGroup
	errs := make([]error, burst)
	for i := range burst {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = f.svc.CheckFactor(ctx, id, MethodTOTP, "000000")
		}()
	}
	wg.Wait()
	wrong := 0
	for _, err := range errs {
		var locked *FactorLockedError
		switch {
		case errors.Is(err, ErrFactorCode):
			wrong++
		case errors.As(err, &locked):
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if wrong > factorMaxFailures-1 {
		t.Fatalf("%d codes were refused as wrong without a lock, want at most %d", wrong, factorMaxFailures-1)
	}
	var failed int
	if err := f.superPool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log WHERE action = $1`, AuditTwoFactorFailed).Scan(&failed); err != nil {
		t.Fatal(err)
	}
	if failed > factorMaxFailures {
		t.Fatalf("%d codes were checked, want at most %d", failed, factorMaxFailures)
	}
	var locked *FactorLockedError
	if _, err := f.svc.CheckFactor(ctx, id, MethodTOTP, codeAt(t, secret, f.now)); !errors.As(err, &locked) {
		t.Fatalf("the right code after the burst: err = %v, want a lock", err)
	}
}

// A correct check never removes a lock that is in force.
func TestCorrectCheckKeepsALockInForce(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f, id := twoFactorFixture(t)
	addAuthenticator(t, f, id)
	until := f.now.Add(factorLockout)
	if err := f.svc.lockFactors(ctx, id, f.now); err == nil {
		t.Fatal("lockFactors returned no error for the person")
	}
	f.svc.attemptPassed(ctx, id, f.now)
	var got time.Time
	if err := f.superPool.QueryRow(ctx, `SELECT locked_until FROM identity_factor_attempts WHERE identity_id = $1`, id).Scan(&got); err != nil {
		t.Fatalf("the lock is gone: %v", err)
	}
	if !got.Equal(until.Truncate(time.Microsecond)) {
		t.Fatalf("locked_until = %v, want %v", got, until)
	}
}

// Parallel requests send one email code, not one each (security review of #632, finding 3).
func TestParallelEmailCodeSendsKeepTheLimit(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f, id := twoFactorFixture(t)

	const burst = 10
	var wg sync.WaitGroup
	errs := make([]error, burst)
	for i := range burst {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = f.svc.SendEmailCode(ctx, id, nil, "setup")
		}()
	}
	wg.Wait()
	sent := 0
	for _, err := range errs {
		switch {
		case err == nil:
			sent++
		case errors.Is(err, ErrEmailCodeTooSoon):
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	var rows int
	if err := f.superPool.QueryRow(ctx, `SELECT count(*) FROM identity_email_codes WHERE identity_id = $1`, id).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if sent != 1 || rows != 1 {
		t.Fatalf("%d sends passed and %d codes are stored, want 1 and 1", sent, rows)
	}
}

// The database keeps a keyed hash of a recovery code: a copy of the database alone cannot
// test guesses (security review of #632, finding 6).
func TestRecoveryCodesUseAKeyedHash(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f, id := twoFactorFixture(t)
	_, codes := addAuthenticator(t, f, id)
	raw := strings.ReplaceAll(codes[0], "-", "")
	var plain, keyed int
	if err := f.superPool.QueryRow(ctx,
		`SELECT count(*) FILTER (WHERE code_hash = $2), count(*) FILTER (WHERE code_hash = $3) FROM identity_recovery_codes WHERE identity_id = $1`,
		id, HashToken(raw), f.svc.recoveryCodeHash(id, raw)).Scan(&plain, &keyed); err != nil {
		t.Fatal(err)
	}
	if plain != 0 || keyed != 1 {
		t.Fatalf("%d plain hashes and %d keyed hashes, want 0 and 1", plain, keyed)
	}
	// Another key gives another hash, so the old codes stop working.
	other := &Service{twoFactorKey: []byte(strings.Repeat("k", 32))}
	if other.recoveryCodeHash(id, raw) == f.svc.recoveryCodeHash(id, raw) {
		t.Fatal("the hash does not depend on the key")
	}
}
