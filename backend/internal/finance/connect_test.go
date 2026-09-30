package finance

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

// A nil provider means the server has no Stripe keys: Connect must refuse with
// ErrNotConfigured (→ 503) BEFORE touching the store or creating anything.
func TestConnectNotConfigured(t *testing.T) {
	s := &Service{store: nil, provider: nil}
	if _, err := s.Connect(context.Background(), uuid.New(), "Town", "admin@town.test"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("want ErrNotConfigured, got %v", err)
	}
}

func TestConnectStatusReadiness(t *testing.T) {
	tests := []struct {
		name      string
		account   Account
		readiness string
		payable   bool
	}{
		{"ready", Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityActive}, ReadinessReady, true},
		{"grace period", Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityActive, RequirementsDue: 1}, ReadinessActionRequired, true},
		// Payable: card payments are active, so the town may collect while Stripe
		// finishes enabling payouts to the bank.
		{"payouts pending", Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityPending}, ReadinessPending, true},
		{"action before restriction", Account{CardPaymentsStatus: CapabilityRestricted, PayoutsStatus: CapabilityActive, RequirementsDue: 1}, ReadinessActionRequired, false},
		{"restricted", Account{CardPaymentsStatus: CapabilityRestricted, PayoutsStatus: CapabilityActive}, ReadinessRestricted, false},
		// Card active, payouts not yet: the town may collect. Stripe treats the two
		// capabilities independently, and the money sits in the town's own balance until
		// Stripe sweeps it to the bank.
		{"collecting before payouts", Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityRestricted}, ReadinessRestricted, true},
		{"closed never collects", Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityActive, Closed: true}, ReadinessClosed, false},
		// Stripe restricts a capability while it works. With nothing due, the town has no
		// next step, so telling them to review the setup sends them looking for a form
		// that does not exist. This is the state a real onboarding lands in.
		{"still processing", Account{CardPaymentsStatus: CapabilityRestricted, PayoutsStatus: CapabilityPending}, ReadinessPending, false},
		// A requirement outranks both: there IS something to do.
		{"due beats processing", Account{CardPaymentsStatus: CapabilityRestricted, PayoutsStatus: CapabilityPending, RequirementsDue: 2}, ReadinessActionRequired, false},
		{"unsupported", Account{CardPaymentsStatus: CapabilityUnsupported, PayoutsStatus: CapabilityActive, RequirementsDue: 1}, ReadinessUnsupported, false},
		{"closed", Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityActive, Closed: true}, ReadinessClosed, false},
		{"unknown", Account{CardPaymentsStatus: CapabilityUnknown, PayoutsStatus: CapabilityUnknown}, ReadinessUnknown, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			status := connectStatus(true, tt.account)
			if status.Readiness != tt.readiness || status.CanAcceptPayments != tt.payable {
				t.Fatalf("status = %+v; want readiness=%s payable=%t", status, tt.readiness, tt.payable)
			}
		})
	}
}

func TestFakeAccountCreationRecoversLostResponseWithIdempotency(t *testing.T) {
	fake := NewFakeProvider()
	req := AccountRequest{MunicipalityName: "Town", TenantID: "tenant-1", IdempotencyKey: "hm-connect-account:tenant-1"}
	fake.FailNextAccountResponse(errors.New("response lost"))
	if id, err := fake.CreateAccount(context.Background(), req); err == nil || id != "" {
		t.Fatalf("first create = %q, %v", id, err)
	}
	id, err := fake.CreateAccount(context.Background(), req)
	if err != nil || id == "" {
		t.Fatalf("retry = %q, %v", id, err)
	}
	if len(fake.Accounts) != 1 || len(fake.AccountRequests) != 1 {
		t.Fatalf("idempotent retry created duplicates: accounts=%d requests=%d", len(fake.Accounts), len(fake.AccountRequests))
	}
}

func TestAccountCreationIntentExpiresAtIdempotencyBoundary(t *testing.T) {
	now := time.Date(2026, time.September, 22, 12, 0, 0, 0, time.UTC)
	tests := []struct {
		name      string
		createdAt time.Time
		expired   bool
	}{
		{"new intent", now, false},
		{"just inside retry window", now.Add(-accountCreationIdempotencyWindow).Add(time.Nanosecond), false},
		{"exactly at retry boundary", now.Add(-accountCreationIdempotencyWindow), true},
		{"older than retry boundary", now.Add(-accountCreationIdempotencyWindow - time.Second), true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := accountCreationIntentExpired(tt.createdAt, now); got != tt.expired {
				t.Fatalf("expired = %t, want %t", got, tt.expired)
			}
		})
	}
}

// The contact email becomes the municipality's Stripe sign-in identity and cannot be
// changed from Harbor Master once the account exists, so the validator is strict:
// exactly one plain address, never a display-name or multi-address form.
func TestValidContactEmail(t *testing.T) {
	good := []string{
		"finance@town.gov",
		"harbor.master@provincetown.ma.us",
		"a+tag@b.co",
	}
	for _, v := range good {
		if !validContactEmail(v) {
			t.Errorf("validContactEmail(%q) = false, want true", v)
		}
	}
	bad := []string{
		"",                                 // required
		"   ",                              // whitespace only (caller trims, belt and braces)
		"not-an-email",                     // no domain
		"a@b",                              // no TLD-ish dot — net/mail allows it, we do not
		"Town <finance@town.gov>",          // display-name form is not a sign-in identity
		"a@b.c, d@e.f",                     // multiple addresses
		"a@@b.c",                           // two @
		strings.Repeat("a", 250) + "@b.co", // over 254
	}
	for _, v := range bad {
		if validContactEmail(v) {
			t.Errorf("validContactEmail(%q) = true, want false", v)
		}
	}
}

// Bank (ACH) status is an extra. It must never change readiness or card acceptance, and
// canAcceptBankPayments follows the ONE bank rule.
func TestConnectStatusBankPaymentsIsAnExtra(t *testing.T) {
	base := Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityActive, BankMethodEnabled: true}
	for _, bank := range []string{CapabilityActive, CapabilityPending, CapabilityRestricted, CapabilityUnsupported, CapabilityUnknown, ""} {
		acct := base
		acct.BankPaymentsStatus = bank
		st := connectStatus(true, acct)
		if st.Readiness != ReadinessReady || !st.CanAcceptPayments {
			t.Fatalf("bank %q changed card readiness: %+v", bank, st)
		}
		want := bank
		if want == "" {
			want = CapabilityUnknown
		}
		if st.BankPaymentsStatus != want || st.CanAcceptBankPayments != (bank == CapabilityActive) {
			t.Fatalf("bank %q: status=%q accept=%v", bank, st.BankPaymentsStatus, st.CanAcceptBankPayments)
		}
	}
	off := Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityActive, BankPaymentsStatus: CapabilityActive}
	if st := connectStatus(true, off); st.CanAcceptBankPayments || st.BankMethodEnabled || st.BankPaymentsStatus != CapabilityActive {
		t.Fatalf("an active capability with the method off must not take bank payments: %+v", st)
	}
	closed := Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityActive, BankPaymentsStatus: CapabilityActive, BankMethodEnabled: true, Closed: true}
	if connectStatus(true, closed).CanAcceptBankPayments {
		t.Fatal("a closed account must not take bank payments")
	}
	if connectStatus(false, Account{BankPaymentsStatus: CapabilityActive, BankMethodEnabled: true}).CanAcceptBankPayments {
		t.Fatal("a server without Stripe keys must not offer bank payments")
	}
}

func TestCanAcceptBankPaymentsWith(t *testing.T) {
	if !CanAcceptBankPaymentsWith(CapabilityActive, true, false) {
		t.Fatal("active, method on and open must accept")
	}
	for _, s := range []string{CapabilityPending, CapabilityRestricted, CapabilityUnsupported, CapabilityUnknown, ""} {
		if CanAcceptBankPaymentsWith(s, true, false) {
			t.Fatalf("%q must not accept", s)
		}
	}
	if CanAcceptBankPaymentsWith(CapabilityActive, false, false) {
		t.Fatal("the method turned off in Stripe settings must not accept")
	}
	if CanAcceptBankPaymentsWith(CapabilityActive, true, true) {
		t.Fatal("closed must not accept")
	}
}

func TestRequestBankPaymentsNotConfigured(t *testing.T) {
	s := &Service{store: nil, provider: nil}
	if _, err := s.RequestBankPayments(context.Background(), uuid.New()); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("want ErrNotConfigured, got %v", err)
	}
}

func TestFakeRequestBankPayments(t *testing.T) {
	fake := NewFakeProvider()
	id, err := fake.CreateAccount(context.Background(), AccountRequest{IdempotencyKey: "k"})
	if err != nil {
		t.Fatal(err)
	}
	if fake.Accounts[id].BankPaymentsStatus != CapabilityPending || fake.Accounts[id].BankMethodEnabled {
		t.Fatalf("a new account requests bank payments, with the method still off: %+v", fake.Accounts[id])
	}
	fake.SetBankPaymentsStatus(id, CapabilityUnknown)
	if err := fake.RequestBankPayments(context.Background(), id); err != nil {
		t.Fatal(err)
	}
	if fake.Accounts[id].BankPaymentsStatus != CapabilityPending || fake.BankRequestCount() != 1 {
		t.Fatalf("request must move unknown to pending: %+v", fake.Accounts[id])
	}
	fake.SetBankMethodEnabled(id, false)
	if err := fake.RequestBankPayments(context.Background(), id); err != nil || !fake.Accounts[id].BankMethodEnabled {
		t.Fatalf("request must turn the method on: %v %+v", err, fake.Accounts[id])
	}
	fake.SetBankPaymentsStatus(id, CapabilityActive)
	if err := fake.RequestBankPayments(context.Background(), id); err != nil {
		t.Fatal(err)
	}
	if fake.Accounts[id].BankPaymentsStatus != CapabilityActive {
		t.Fatal("a repeat request must not change an active status")
	}
	if err := fake.RequestBankPayments(context.Background(), "acct_missing"); err == nil {
		t.Fatal("an unknown account must fail")
	}
}
