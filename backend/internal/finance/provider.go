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
}

// Account is the subset of a connected account we track.
type Account struct {
	ID               string
	ChargesEnabled   bool
	DetailsSubmitted bool
}
