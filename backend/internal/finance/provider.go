package finance

import "context"

// PaymentProvider abstracts the payment platform (Stripe). Slice 1 needs only the
// Connect-onboarding surface; later slices add CreateCheckoutSession /
// ExpireCheckoutSession / CreateRefund per the finance spec
// (docs/superpowers/specs/2026-09-17-finance-stripe-design.md). Implementations:
// StripeProvider (stripe.go) and FakeProvider (fake.go — every automated test).
type PaymentProvider interface {
	// CreateAccount creates an Express connected account and returns its id.
	CreateAccount(ctx context.Context, municipalityName string) (string, error)
	// CreateAccountLink returns the Stripe-hosted onboarding URL for the account.
	CreateAccountLink(ctx context.Context, accountID, refreshURL, returnURL string) (string, error)
	// GetAccount fetches the account's onboarding/charge status.
	GetAccount(ctx context.Context, accountID string) (Account, error)
	// CreateCheckoutSession opens a hosted payment page ON the connected account
	// (a direct charge — the municipality is merchant of record).
	CreateCheckoutSession(ctx context.Context, req CheckoutRequest) (CheckoutSession, error)
	// ExpireCheckoutSession abandons an open session — the cancel-return teardown,
	// since Stripe emits no webhook when a payer backs out of Checkout.
	ExpireCheckoutSession(ctx context.Context, accountID, sessionID string) error
	// CreateRefund fully refunds a payment intent on the connected account.
	CreateRefund(ctx context.Context, accountID, paymentIntentID string) error
}

// CheckoutLine is one line item shown on the Stripe-hosted payment page.
type CheckoutLine struct {
	Description string
	AmountCents int
}

// CheckoutRequest describes a hosted payment session on a connected account.
type CheckoutRequest struct {
	AccountID  string // the municipality's connected account (direct charge)
	Lines      []CheckoutLine
	SuccessURL string
	CancelURL  string
	Email      string // prefills the payer's email
	// Metadata rides on the session: {"invoiceId": …}. The payment id does NOT exist
	// yet at session-create time (the session id is what the payment row is keyed on).
	Metadata map[string]string
}

// CheckoutSession is the created session: its id + the URL to send the payer to.
type CheckoutSession struct {
	ID  string
	URL string
}

// Account is the subset of a connected account we track.
type Account struct {
	ID               string
	ChargesEnabled   bool
	DetailsSubmitted bool
}
