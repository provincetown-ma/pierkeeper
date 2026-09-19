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
	sessN    int
	Accounts map[string]*Account
	Sessions map[string]*FakeSession
	Refunds  []string // payment intents CreateRefund was called with
}

func NewFakeProvider() *FakeProvider {
	return &FakeProvider{Accounts: map[string]*Account{}, Sessions: map[string]*FakeSession{}}
}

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

// FakeSession records a session the fake created so tests can assert line items and
// drive the lifecycle (settle / expire) without Stripe.
type FakeSession struct {
	ID, AccountID, SuccessURL, CancelURL, Email string
	Lines                                       []CheckoutLine
	Metadata                                    map[string]string
	Expired                                     bool
}

func (f *FakeProvider) CreateCheckoutSession(_ context.Context, req CheckoutRequest) (CheckoutSession, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.Sessions == nil {
		f.Sessions = map[string]*FakeSession{}
	}
	f.sessN++
	id := fmt.Sprintf("cs_fake%03d", f.sessN)
	f.Sessions[id] = &FakeSession{
		ID: id, AccountID: req.AccountID, SuccessURL: req.SuccessURL, CancelURL: req.CancelURL,
		Email: req.Email, Lines: req.Lines, Metadata: req.Metadata,
	}
	return CheckoutSession{ID: id, URL: "https://checkout.stripe.example/pay/" + id}, nil
}

func (f *FakeProvider) ExpireCheckoutSession(_ context.Context, _, sessionID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	s, ok := f.Sessions[sessionID]
	if !ok {
		return fmt.Errorf("fake: unknown session %s", sessionID)
	}
	s.Expired = true
	return nil
}

func (f *FakeProvider) CreateRefund(_ context.Context, _, paymentIntentID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Refunds = append(f.Refunds, paymentIntentID)
	return nil
}

// Session returns a created session for assertions (nil when unknown).
func (f *FakeProvider) Session(id string) *FakeSession {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.Sessions[id]
}

// RefundedIntents returns the payment intents CreateRefund was called with.
func (f *FakeProvider) RefundedIntents() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.Refunds...)
}

// SetFlags flips an account's onboarding flags (simulates Stripe-side completion).
func (f *FakeProvider) SetFlags(accountID string, charges, details bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if a, ok := f.Accounts[accountID]; ok {
		a.ChargesEnabled, a.DetailsSubmitted = charges, details
	}
}
