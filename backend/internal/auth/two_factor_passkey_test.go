package auth

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/alexedwards/scs/v2"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"
)

// The passkey domain of a deployment is its own PLATFORM_HOST, never a parent domain, and a
// Railway deployment never allows an http origin (#633).
func TestPasskeyRelyingParty(t *testing.T) {
	t.Parallel()
	cases := []struct {
		host    string
		railway bool
		rpID    string
		origins []string
	}{
		{"pierkeeper.com", true, "pierkeeper.com", []string{"https://pierkeeper.com"}},
		{"staging.pierkeeper.com", true, "staging.pierkeeper.com", []string{"https://staging.pierkeeper.com"}},
		{"web-harbormaster-pr-325.up.railway.app", true, "web-harbormaster-pr-325.up.railway.app", []string{"https://web-harbormaster-pr-325.up.railway.app"}},
		{"localhost:5173", false, "localhost", []string{"https://localhost:5173", "http://localhost:5173"}},
		// A Railway deployment never allows http, also for localhost.
		{"localhost:5173", true, "localhost", []string{"https://localhost:5173"}},
		// Outside Railway, only localhost gets an http origin.
		{"harbor.app", false, "harbor.app", []string{"https://harbor.app"}},
		{"  Staging.PierKeeper.com ", true, "staging.pierkeeper.com", []string{"https://staging.pierkeeper.com"}},
	}
	for _, c := range cases {
		rpID, origins, err := PasskeyRelyingParty(c.host, c.railway)
		if err != nil {
			t.Fatalf("%q: %v", c.host, err)
		}
		if rpID != c.rpID || !slices.Equal(origins, c.origins) {
			t.Fatalf("%q (railway %v): got %q %v, want %q %v", c.host, c.railway, rpID, origins, c.rpID, c.origins)
		}
	}
	for _, bad := range []string{"", "https://pierkeeper.com", "pierkeeper.com/x", "127.0.0.1:8080", "user@pierkeeper.com"} {
		if _, _, err := PasskeyRelyingParty(bad, true); err == nil {
			t.Fatalf("%q: want an error", bad)
		}
	}
}

// The staging configuration never yields the production passkey domain, and a Railway
// configuration never allows an http origin (#633).
func TestPasskeysStagingNeverUsesProductionDomain(t *testing.T) {
	t.Parallel()
	svc := &Service{}
	if err := svc.SetPasskeys("staging.pierkeeper.com", true, "PierKeeper (Staging)"); err != nil {
		t.Fatal(err)
	}
	if got := svc.PasskeyRPID(); got != "staging.pierkeeper.com" || got == "pierkeeper.com" {
		t.Fatalf("staging RP ID = %q", got)
	}
	for _, o := range svc.passkeys.Config.RPOrigins {
		if !strings.HasPrefix(o, "https://") {
			t.Fatalf("a Railway deployment allows the origin %q", o)
		}
		if o == "https://pierkeeper.com" {
			t.Fatal("staging allows the production origin")
		}
	}
	sel := svc.passkeys.Config.AuthenticatorSelection
	if sel.UserVerification != "required" || sel.ResidentKey != "required" {
		t.Fatalf("authenticator selection: %+v", sel)
	}
}

// The data of a passkey ceremony works one time, for one purpose and one person, for 5 minutes.
func TestPasskeyCeremonySession(t *testing.T) {
	t.Parallel()
	m := scs.New()
	ctx, err := m.Load(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Unix(1_800_000_000, 0)
	person, other := uuid.New(), uuid.New()
	data := &webauthn.SessionData{Challenge: "challenge-value-0123456789"}

	put := func() {
		t.Helper()
		if err := PutPasskeyCeremony(ctx, m, PasskeyCheck, person, data, now); err != nil {
			t.Fatal(err)
		}
	}

	put()
	got, ok := TakePasskeyCeremony(ctx, m, PasskeyCheck, person, now.Add(time.Minute))
	if !ok || got.Challenge != data.Challenge {
		t.Fatalf("take: %v %+v", ok, got)
	}
	if _, ok := TakePasskeyCeremony(ctx, m, PasskeyCheck, person, now.Add(time.Minute)); ok {
		t.Fatal("the same ceremony finished two times")
	}

	put()
	if _, ok := TakePasskeyCeremony(ctx, m, PasskeyCheck, person, now.Add(PasskeyCeremonyTTL+time.Second)); ok {
		t.Fatal("an expired ceremony finished")
	}

	put()
	if _, ok := TakePasskeyCeremony(ctx, m, PasskeyCheck, other, now); ok {
		t.Fatal("a ceremony of one person finished for another person")
	}
	// A refused take also ends the ceremony.
	if _, ok := TakePasskeyCeremony(ctx, m, PasskeyCheck, person, now); ok {
		t.Fatal("a refused ceremony stayed in the session")
	}

	put()
	if _, ok := TakePasskeyCeremony(ctx, m, PasskeySecondStep, person, now); ok {
		t.Fatal("a check ceremony finished a sign-in step")
	}

	put()
	ClearTwoFactorSession(ctx, m)
	if _, ok := TakePasskeyCeremony(ctx, m, PasskeyCheck, person, now); ok {
		t.Fatal("a new sign-in kept the ceremony")
	}
}

// A passkey is never a code: CheckFactor refuses the method before an attempt counts.
func TestCheckFactorRefusesPasskeyMethod(t *testing.T) {
	t.Parallel()
	f, id := twoFactorFixture(t)
	addAuthenticator(t, f, id)
	for range factorMaxFailures + 1 {
		if _, err := f.svc.CheckFactor(context.Background(), id, MethodPasskey, "123456"); err != ErrFactorMethod {
			t.Fatalf("err = %v, want ErrFactorMethod", err)
		}
	}
	att, err := f.store.Queries().GetFactorAttempts(context.Background(), id)
	if err == nil && att.Failures != 0 {
		t.Fatalf("failures = %d, want 0", att.Failures)
	}
}
