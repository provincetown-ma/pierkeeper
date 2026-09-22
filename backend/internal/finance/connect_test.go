package finance

import (
	"context"
	"errors"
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
		{"payouts pending", Account{CardPaymentsStatus: CapabilityActive, PayoutsStatus: CapabilityPending}, ReadinessPending, false},
		{"action before restriction", Account{CardPaymentsStatus: CapabilityRestricted, PayoutsStatus: CapabilityActive, RequirementsDue: 1}, ReadinessActionRequired, false},
		{"restricted", Account{CardPaymentsStatus: CapabilityRestricted, PayoutsStatus: CapabilityActive}, ReadinessRestricted, false},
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
