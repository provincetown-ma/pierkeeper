package finance

import (
	"context"
	"fmt"
	"sync"
)

// FakeProvider is the test PaymentProvider: deterministic ids, in-memory accounts,
// mutable flags so tests can simulate onboarding completing. No automated test ever
// calls Stripe (convention #17 — sandbox smoke is manual).
type FakeProvider struct {
	mu       sync.Mutex
	n        int
	Accounts map[string]*Account
}

func NewFakeProvider() *FakeProvider { return &FakeProvider{Accounts: map[string]*Account{}} }

func (f *FakeProvider) CreateAccount(_ context.Context, _ string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.n++
	id := fmt.Sprintf("acct_fake%03d", f.n)
	f.Accounts[id] = &Account{ID: id}
	return id, nil
}

func (f *FakeProvider) CreateAccountLink(_ context.Context, accountID, _, returnURL string) (string, error) {
	return "https://connect.stripe.example/onboard/" + accountID + "?return=" + returnURL, nil
}

func (f *FakeProvider) GetAccount(_ context.Context, accountID string) (Account, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if a, ok := f.Accounts[accountID]; ok {
		return *a, nil
	}
	return Account{}, fmt.Errorf("fake: unknown account %s", accountID)
}

// SetFlags flips an account's onboarding flags (simulates Stripe-side completion).
func (f *FakeProvider) SetFlags(accountID string, charges, details bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if a, ok := f.Accounts[accountID]; ok {
		a.ChargesEnabled, a.DetailsSubmitted = charges, details
	}
}
