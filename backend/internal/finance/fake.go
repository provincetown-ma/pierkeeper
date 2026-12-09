package finance

import (
	"context"
	"fmt"
	"reflect"
	"sync"
)

// FakeProvider is the test PaymentProvider: deterministic ids, in-memory accounts,
// mutable flags so tests can simulate onboarding completing. No automated test ever
// calls Stripe (convention #17 — sandbox smoke is manual).
type FakeProvider struct {
	mu                    sync.Mutex
	n                     int
	sessN                 int
	refundN               int
	Accounts              map[string]*Account
	Sessions              map[string]*FakeSession
	AccountRequests       []AccountRequest
	AccountLookups        []AccountLookupOptions
	accountByKey          map[string]string
	checkoutByKey         map[string]string
	checkoutReqByKey      map[string]CheckoutRequest // the first request per key, to check replays
	refundByKey           map[string]fakeRefund
	Refunds               []string // payment intents CreateRefund was called with
	cards                 map[string]PaymentCard
	ExpireErr             error    // optional injected failure for cancellation-race tests
	GetAccountErr         error    // optional injected failure for account-refresh retry tests
	nextCheckoutResultErr error    // simulates a lost response after provider-side creation
	nextCheckoutRejectErr error    // simulates a definitive rejection before Session creation
	nextRefundResultErr   error    // simulates a lost response after provider-side refund
	nextRefundRejectErr   error    // simulates a definitive rejection before refund creation
	nextRefundStatus      string   // optional initial status; defaults to succeeded
	nextAccountResultErr  error    // simulates a lost response after provider-side creation
	BankRequests          []string // account ids RequestBankPayments was called with
	// EnableBankMethodErr, when set, makes RequestBankPayments fail AFTER the capability
	// request, as a failed payment method configuration update does at Stripe.
	EnableBankMethodErr error
}

func NewFakeProvider() *FakeProvider {
	return &FakeProvider{
		Accounts: map[string]*Account{}, Sessions: map[string]*FakeSession{},
		accountByKey: map[string]string{}, checkoutByKey: map[string]string{}, refundByKey: map[string]fakeRefund{},
	}
}

type fakeRefund struct {
	Refund
	PaymentIntentID string
}

func (f *FakeProvider) CreateAccount(_ context.Context, req AccountRequest) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.accountByKey == nil {
		f.accountByKey = map[string]string{}
	}
	if id, ok := f.accountByKey[req.IdempotencyKey]; req.IdempotencyKey != "" && ok {
		return id, nil
	}
	f.n++
	id := fmt.Sprintf("acct_fake%03d", f.n)
	// A new account requests ach_debit_payments too, so the fake starts it at pending.
	f.Accounts[id] = &Account{
		ID: id, CardPaymentsStatus: CapabilityPending, PayoutsStatus: CapabilityPending,
		BankPaymentsStatus: CapabilityPending,
	}
	f.AccountRequests = append(f.AccountRequests, req)
	if req.IdempotencyKey != "" {
		f.accountByKey[req.IdempotencyKey] = id
	}
	if f.nextAccountResultErr != nil {
		err := f.nextAccountResultErr
		f.nextAccountResultErr = nil
		return "", err
	}
	return id, nil
}

// RequestBankPayments records the call. A status that is not yet requested (unknown)
// moves to pending, as Stripe's does while it reviews; any other status stays, because a
// repeat request changes nothing at Stripe. Use SetBankPaymentsStatus to make it active.
func (f *FakeProvider) RequestBankPayments(_ context.Context, accountID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	a, ok := f.Accounts[accountID]
	if !ok {
		return fmt.Errorf("fake: unknown account %s", accountID)
	}
	f.BankRequests = append(f.BankRequests, accountID)
	if a.BankPaymentsStatus == "" || a.BankPaymentsStatus == CapabilityUnknown {
		a.BankPaymentsStatus = CapabilityPending
	}
	if f.EnableBankMethodErr != nil {
		return f.EnableBankMethodErr
	}
	a.BankMethodEnabled = true
	return nil
}

// SetBankPaymentsStatus sets the ACH capability status that GetAccount returns. It also
// turns the bank method ON in the fake's payment method settings, the usual state of a
// working account. Use SetBankMethodEnabled afterwards to model a town that has it off.
func (f *FakeProvider) SetBankPaymentsStatus(accountID, status string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if a, ok := f.Accounts[accountID]; ok {
		a.BankPaymentsStatus = status
		a.BankMethodEnabled = true
	}
}

// SetEnableBankMethodError makes RequestBankPayments fail after the capability request.
func (f *FakeProvider) SetEnableBankMethodError(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.EnableBankMethodErr = err
}

// SetBankMethodEnabled sets whether bank is ON in the account's default payment method
// configuration. Off models a full-Dashboard account whose own settings have bank off.
func (f *FakeProvider) SetBankMethodEnabled(accountID string, enabled bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if a, ok := f.Accounts[accountID]; ok {
		a.BankMethodEnabled = enabled
	}
}

// BankRequestCount returns how many times RequestBankPayments was called.
func (f *FakeProvider) BankRequestCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.BankRequests)
}

func (f *FakeProvider) CreateAccountSession(_ context.Context, accountID string) (string, error) {
	return accountID + "_secret_onboarding", nil
}

func (f *FakeProvider) GetAccount(_ context.Context, accountID string, lookup AccountLookupOptions) (Account, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.AccountLookups = append(f.AccountLookups, lookup)
	if f.GetAccountErr != nil {
		return Account{}, f.GetAccountErr
	}
	if a, ok := f.Accounts[accountID]; ok {
		return *a, nil
	}
	return Account{}, fmt.Errorf("fake: unknown account %s", accountID)
}

func (f *FakeProvider) LastAccountLookup() AccountLookupOptions {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.AccountLookups) == 0 {
		return AccountLookupOptions{}
	}
	return f.AccountLookups[len(f.AccountLookups)-1]
}

func (f *FakeProvider) SetGetAccountError(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.GetAccountErr = err
}

// FakeSession records a session the fake created so tests can assert line items and
// drive the lifecycle (settle / expire) without Stripe.
type FakeSession struct {
	ID, AccountID, SuccessURL, CancelURL, Email string
	IdempotencyKey                              string
	Lines                                       []CheckoutLine
	ApplicationFeeCents                         int
	AllowedPaymentMethodTypes                   []string
	BankVerificationMethod                      string
	Metadata                                    map[string]string
	Expired                                     bool
}

func (f *FakeProvider) CreateCheckoutSession(_ context.Context, req CheckoutRequest) (CheckoutSession, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.Sessions == nil {
		f.Sessions = map[string]*FakeSession{}
	}
	if f.checkoutByKey == nil {
		f.checkoutByKey = map[string]string{}
	}
	if id, ok := f.checkoutByKey[req.IdempotencyKey]; req.IdempotencyKey != "" && ok {
		// Stripe refuses a key reused with different parameters (idempotency_error). The
		// fake does too, so a resume that rebuilds a different request fails the test.
		if first, seen := f.checkoutReqByKey[req.IdempotencyKey]; seen && !reflect.DeepEqual(first, req) {
			return CheckoutSession{}, wrapCheckoutCreateError(
				fmt.Errorf("fake: idempotency key %s reused with different parameters", req.IdempotencyKey), false)
		}
		s := f.Sessions[id]
		return CheckoutSession{ID: s.ID, ClientSecret: s.ID + "_secret_fake"}, nil
	}
	if f.nextCheckoutRejectErr != nil {
		err := f.nextCheckoutRejectErr
		f.nextCheckoutRejectErr = nil
		return CheckoutSession{}, wrapCheckoutCreateError(err, false)
	}
	f.sessN++
	id := fmt.Sprintf("cs_fake%03d", f.sessN)
	f.Sessions[id] = &FakeSession{
		ID: id, AccountID: req.AccountID, SuccessURL: req.SuccessURL, CancelURL: req.CancelURL,
		Email: req.Email, IdempotencyKey: req.IdempotencyKey, Lines: req.Lines,
		ApplicationFeeCents:       req.ApplicationFeeCents,
		AllowedPaymentMethodTypes: append([]string(nil), req.AllowedPaymentMethodTypes...), Metadata: req.Metadata,
		BankVerificationMethod: req.BankVerificationMethod,
	}
	if req.IdempotencyKey != "" {
		f.checkoutByKey[req.IdempotencyKey] = id
		if f.checkoutReqByKey == nil {
			f.checkoutReqByKey = map[string]CheckoutRequest{}
		}
		f.checkoutReqByKey[req.IdempotencyKey] = req
	}
	if f.nextCheckoutResultErr != nil {
		err := f.nextCheckoutResultErr
		f.nextCheckoutResultErr = nil
		return CheckoutSession{}, wrapCheckoutCreateError(err, true)
	}
	return CheckoutSession{ID: id, ClientSecret: id + "_secret_fake"}, nil
}

func (f *FakeProvider) RetrieveCheckoutSession(_ context.Context, accountID, sessionID string) (CheckoutSession, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	s, ok := f.Sessions[sessionID]
	if !ok || s.AccountID != accountID || s.Expired {
		return CheckoutSession{}, ErrCheckoutUnresolved
	}
	return CheckoutSession{ID: s.ID, ClientSecret: s.ID + "_secret_fake"}, nil
}

func (f *FakeProvider) ExpireCheckoutSession(_ context.Context, _, sessionID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.ExpireErr != nil {
		return f.ExpireErr
	}
	s, ok := f.Sessions[sessionID]
	if !ok {
		return fmt.Errorf("fake: unknown session %s", sessionID)
	}
	s.Expired = true
	return nil
}

func (f *FakeProvider) CreateRefund(_ context.Context, req RefundRequest) (Refund, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.refundByKey == nil {
		f.refundByKey = map[string]fakeRefund{}
	}
	if existing, ok := f.refundByKey[req.IdempotencyKey]; req.IdempotencyKey != "" && ok {
		return existing.Refund, nil
	}
	if f.nextRefundRejectErr != nil {
		err := f.nextRefundRejectErr
		f.nextRefundRejectErr = nil
		return Refund{}, wrapRefundCreateError(err, false)
	}
	f.refundN++
	status := f.nextRefundStatus
	f.nextRefundStatus = ""
	if status == "" {
		status = "succeeded"
	}
	created := fakeRefund{
		ID: fmt.Sprintf("re_fake%03d", f.refundN), Status: status,
		AmountCents: req.AmountCents, Currency: "usd",
		PaymentIntentID: req.PaymentIntentID,
	}
	if req.IdempotencyKey != "" {
		f.refundByKey[req.IdempotencyKey] = created
	}
	f.Refunds = append(f.Refunds, req.PaymentIntentID)
	if f.nextRefundResultErr != nil {
		err := f.nextRefundResultErr
		f.nextRefundResultErr = nil
		return Refund{}, wrapRefundCreateError(err, true)
	}
	return created.Refund, nil
}

// Session returns a created session for assertions (nil when unknown).
func (f *FakeProvider) Session(id string) *FakeSession {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.Sessions[id]
}

func (f *FakeProvider) SessionCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.Sessions)
}

func (f *FakeProvider) SessionForIdempotencyKey(key string) *FakeSession {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.Sessions[f.checkoutByKey[key]]
}

// RefundedIntents returns the payment intents CreateRefund was called with.
func (f *FakeProvider) RefundedIntents() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.Refunds...)
}

// RefundForIdempotencyKey returns the provider-side intent associated with a refund key.
func (f *FakeProvider) RefundForIdempotencyKey(key string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.refundByKey[key].PaymentIntentID
}

// RefundResultForIdempotencyKey returns the provider snapshot retained for a key.
func (f *FakeProvider) RefundResultForIdempotencyKey(key string) Refund {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.refundByKey[key].Refund
}

// SetExpireError injects/removes an expiry failure for cancellation-race tests.
func (f *FakeProvider) SetExpireError(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.ExpireErr = err
}

// FailNextCheckoutResponse simulates Stripe creating the Session while its response is
// lost. Retrying the same idempotency key returns the already-created Session.
func (f *FakeProvider) FailNextCheckoutResponse(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextCheckoutResultErr = err
}

// RejectNextCheckout simulates a definitive provider rejection that created no Session.
func (f *FakeProvider) RejectNextCheckout(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextCheckoutRejectErr = err
}

// FailNextRefundResponse simulates Stripe creating the refund while its response is
// lost. Retrying the same idempotency key returns the already-created refund.
func (f *FakeProvider) FailNextRefundResponse(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextRefundResultErr = err
}

// RejectNextRefund simulates a definitive 4xx rejection before Stripe creates one.
func (f *FakeProvider) RejectNextRefund(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextRefundRejectErr = err
}

// SetNextRefundStatus makes the next new fake refund return an asynchronous status.
func (f *FakeProvider) SetNextRefundStatus(status string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextRefundStatus = status
}

// FailNextAccountResponse simulates Stripe creating an idempotent account while
// its response is lost. Retrying the same key returns that account.
func (f *FakeProvider) FailNextAccountResponse(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextAccountResultErr = err
}

// SetAccountState updates the Accounts v2 snapshot returned by GetAccount.
func (f *FakeProvider) SetAccountState(accountID, cardStatus, payoutsStatus string, requirementsDue, futureRequirementsDue int, closed bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if a, ok := f.Accounts[accountID]; ok {
		a.CardPaymentsStatus = cardStatus
		a.PayoutsStatus = payoutsStatus
		a.RequirementsDue = requirementsDue
		a.FutureRequirementsDue = futureRequirementsDue
		a.Closed = closed
	}
}

// SetFlags is retained as a compact compatibility helper for payment-flow tests.
func (f *FakeProvider) SetFlags(accountID string, charges, details bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if a, ok := f.Accounts[accountID]; ok {
		if charges {
			a.CardPaymentsStatus, a.PayoutsStatus = CapabilityActive, CapabilityActive
		} else {
			a.CardPaymentsStatus, a.PayoutsStatus = CapabilityPending, CapabilityPending
		}
		if details {
			a.RequirementsDue = 0
		} else {
			a.RequirementsDue = 1
		}
	}
}

// PaymentCard returns the card set for an intent with SetPaymentCard, else a test Visa
// ending 4242, so every automated flow records card details without Stripe.
func (f *FakeProvider) PaymentCard(_ context.Context, _, paymentIntentID string) (PaymentCard, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.cards != nil {
		if c, ok := f.cards[paymentIntentID]; ok {
			return c, nil
		}
	}
	return PaymentCard{Brand: "visa", Last4: "4242"}, nil
}

// SetPaymentCard fixes the card the fake reports for one payment intent.
func (f *FakeProvider) SetPaymentCard(paymentIntentID string, card PaymentCard) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.cards == nil {
		f.cards = map[string]PaymentCard{}
	}
	f.cards[paymentIntentID] = card
}

// SetBankPayment makes the fake report a bank (ACH) debit for one payment intent, as Stripe
// does in payment_method_details.us_bank_account.
func (f *FakeProvider) SetBankPayment(paymentIntentID, last4 string) {
	f.SetPaymentCard(paymentIntentID, PaymentCard{Brand: MethodBank, Last4: last4})
}
