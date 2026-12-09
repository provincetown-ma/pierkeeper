package finance

import (
	"context"
	"errors"
)

// PaymentProvider abstracts merchant onboarding, in-app payments, and refunds.
// StripeProvider uses current stable Stripe resources; FakeProvider supports tests.
type PaymentProvider interface {
	// CreateAccount creates an Accounts v2 merchant account and returns its id.
	CreateAccount(ctx context.Context, req AccountRequest) (string, error)
	// RequestBankPayments asks Stripe to add the ach_debit_payments merchant capability
	// to an existing Accounts v2 account, then turns bank (US bank account) ON in the
	// account's own default payment method configuration. A full-Dashboard account owns
	// that setting, and while it is off Stripe refuses every bank Checkout Session, even
	// with the capability active. Both steps state an end state, so a repeat is safe.
	RequestBankPayments(ctx context.Context, accountID string) error
	// CreateAccountSession returns a short-lived secret for embedded onboarding.
	CreateAccountSession(ctx context.Context, accountID string) (string, error)
	// GetAccount fetches the account's onboarding/charge status. Lookup carries
	// optional authentication context from an Accounts v2 thin notification.
	GetAccount(ctx context.Context, accountID string, lookup AccountLookupOptions) (Account, error)
	// CreateCheckoutSession opens an Elements payment session ON the connected account
	// (a direct charge — the municipality is merchant of record).
	CreateCheckoutSession(ctx context.Context, req CheckoutRequest) (CheckoutSession, error)
	// RetrieveCheckoutSession recovers credentials for an authorized pending attempt.
	RetrieveCheckoutSession(ctx context.Context, accountID, sessionID string) (CheckoutSession, error)
	// ExpireCheckoutSession abandons an open session — the cancel-return teardown,
	// since Stripe emits no webhook when a payer backs out of Checkout.
	ExpireCheckoutSession(ctx context.Context, accountID, sessionID string) error
	// CreateRefund fully refunds a payment intent on the connected account. The
	// idempotency key is the durable refund-attempt id, so a retry after a lost
	// provider response recovers the original refund and its authoritative status.
	CreateRefund(ctx context.Context, req RefundRequest) (Refund, error)
	// PaymentCard reads what paid a payment intent (its brand and last four), from the
	// intent's latest charge on the connected account. A bank debit returns brand
	// "us_bank_account" and the bank account's last four. A Link payment has no card number
	// to show, so it returns brand "link" and an empty last four.
	PaymentCard(ctx context.Context, accountID, paymentIntentID string) (PaymentCard, error)
}

// PaymentCard is the card that paid, as a payer recognizes it.
type PaymentCard struct {
	Brand string // "visa", "mastercard", "amex", …, "us_bank_account", or "link"
	Last4 string // "" when the method has no card number to show
}

// AccountRequest contains the stable identity used to create a municipality's
// connected account. IdempotencyKey must be durable across retries so a lost
// Stripe response cannot create a second account.
type AccountRequest struct {
	MunicipalityName string
	ContactEmail     string
	TenantID         string
	IdempotencyKey   string
}

// AccountLookupOptions preserves the authentication and request provenance on
// an Accounts v2 thin event. Both fields are empty for ordinary status reads.
type AccountLookupOptions struct {
	StripeContext string
	EventID       string
}

// CheckoutLine is one line item shown on the in-app payment form.
type CheckoutLine struct {
	Description string
	AmountCents int
}

// CheckoutRequest describes an Elements payment session on a connected account.
type CheckoutRequest struct {
	AccountID           string // the municipality's connected account (direct charge)
	Lines               []CheckoutLine
	ApplicationFeeCents int // platform per-transaction fee in cents (0 omits application_fee_amount)
	// AllowedPaymentMethodTypes is the closed list of methods the session may offer
	// (allowed_payment_method_types, API 2026-09-30.endive). The payer picks card or bank
	// BEFORE the session opens, and the fee line is priced for that method, so the session
	// offers that method only (see allowedMethodsFor). A method a municipality turns on in
	// its own Stripe Dashboard can never appear here with a fee priced for another one.
	AllowedPaymentMethodTypes []string
	// BankVerificationMethod is payment_method_options.us_bank_account.verification_method.
	// "instant" on a bank session, so no payer completes Checkout on an account verified
	// only later by microdeposits. Empty sends nothing.
	BankVerificationMethod string
	IdempotencyKey         string // durable local attempt id; identical retries return one session
	SuccessURL             string
	CancelURL              string
	Email                  string // prefills the payer's email
	// Metadata rides on the session for webhook validation and manual reconciliation.
	Metadata map[string]string
}

// CheckoutSession credentials live only in memory, never in the database.
type CheckoutSession struct {
	ID           string
	ClientSecret string
}

// RefundRequest is one durable whole-payment refund attempt. PaymentID and
// AttemptID are copied to Stripe metadata so thin webhook snapshots can be matched
// back to the exact local attempt without trusting metadata as the tenant boundary.
type RefundRequest struct {
	AccountID       string
	PaymentIntentID string
	PaymentID       string
	AttemptID       string
	IdempotencyKey  string
	AmountCents     int
}

// Refund is the provider's current, authoritative snapshot. A successful create
// request can still return pending/requires_action, and Stripe can later report a
// failed status, so callers must persist both fields before changing the ledger.
type Refund struct {
	ID          string
	Status      string
	AmountCents int
	Currency    string
}

type refundCreateError struct {
	err            error
	refundMayExist bool
}

func (e *refundCreateError) Error() string { return e.err.Error() }
func (e *refundCreateError) Unwrap() error { return e.err }

func wrapRefundCreateError(err error, refundMayExist bool) error {
	if err == nil {
		return nil
	}
	return &refundCreateError{err: err, refundMayExist: refundMayExist}
}

func refundMayExist(err error) bool {
	if createErr, ok := errors.AsType[*refundCreateError](err); ok {
		return createErr.refundMayExist
	}
	return true
}

// checkoutCreateError records whether a failed create may nevertheless have produced a
// provider-side Session. Unknown errors default to ambiguous so cleanup never risks
// orphaning a live payment page.
type checkoutCreateError struct {
	err             error
	sessionMayExist bool
}

func (e *checkoutCreateError) Error() string { return e.err.Error() }
func (e *checkoutCreateError) Unwrap() error { return e.err }

func wrapCheckoutCreateError(err error, sessionMayExist bool) error {
	if err == nil {
		return nil
	}
	return &checkoutCreateError{err: err, sessionMayExist: sessionMayExist}
}

func checkoutSessionMayExist(err error) bool {
	if createErr, ok := errors.AsType[*checkoutCreateError](err); ok {
		return createErr.sessionMayExist
	}
	return true
}

const (
	CapabilityActive      = "active"
	CapabilityPending     = "pending"
	CapabilityRestricted  = "restricted"
	CapabilityUnsupported = "unsupported"
	CapabilityUnknown     = "unknown"
)

// Account is the subset of an Accounts v2 merchant account we track. Capability
// state and requirements are deliberately retained separately: Stripe can allow
// payments during a grace period while still asking the municipality for details.
type Account struct {
	ID                 string
	CardPaymentsStatus string
	PayoutsStatus      string
	// BankPaymentsStatus is the ACH Direct Debit capability (ach_debit_payments). It is
	// an extra: it never changes readiness, which describes card payments.
	BankPaymentsStatus string
	// BankMethodEnabled says bank (US bank account) is ON in the account's own default
	// payment method configuration. The capability alone is not enough: a full-Dashboard
	// account can have it active with the method off, and then Stripe refuses every bank
	// session. false when Stripe did not say (fail closed).
	BankMethodEnabled     bool
	RequirementsDue       int
	FutureRequirementsDue int
	Closed                bool
	// Requirements says WHAT Stripe still needs. Without it, an administrator stuck in
	// the embedded form sees only a count and a Continue button that does nothing, and
	// neither they nor we can tell why.
	Requirements []Requirement
}

// Requirement is one outstanding item on the connected account.
type Requirement struct {
	// Description is Stripe's machine-readable name for the item, for example
	// "individual.verification.document".
	Description string
	// Error is Stripe's human-readable reason, when Stripe gives one: why it needs the
	// item, or why what the municipality sent is not acceptable.
	Error string
}

// CanAcceptPayments reports whether the municipality may take a card payment.
//
// It deliberately does NOT require payouts. Stripe models the two capabilities
// independently, and a newly verified account commonly has card payments active while
// payouts are still being enabled. These are direct charges, so the municipality is the
// merchant of record and the money lands in its OWN Stripe balance; payouts only control
// whether Stripe sweeps that balance to the bank account. Blocking collection would hold
// up a town in a state Stripe considers normal.
//
// The Finances page warns separately while payouts are not active, so nobody believes
// money is reaching the bank when it is not.
func (a Account) CanAcceptPayments() bool {
	return CanAcceptPaymentsWith(a.CardPaymentsStatus, a.Closed)
}

// CanAcceptPaymentsWith is the same rule over the stored columns, for callers that hold a
// database row rather than a provider Account.
//
// It exists because the rule was once written twice and the copies drifted: the status
// read dropped the payouts requirement, the Checkout gate kept it, and a municipality with
// card payments active but payouts still restricted saw a Pay-online button that answered
// 409 every time. State the rule once.
func CanAcceptPaymentsWith(cardPaymentsStatus string, closed bool) bool {
	return !closed && cardPaymentsStatus == CapabilityActive
}

// CanAcceptBankPayments reports whether the municipality may take a bank (ACH) payment.
func (a Account) CanAcceptBankPayments() bool {
	return CanAcceptBankPaymentsWith(a.BankPaymentsStatus, a.BankMethodEnabled, a.Closed)
}

// CanAcceptBankPaymentsWith is the ONE bank rule: the ach_debit_payments capability is
// active, the bank method is ON in the account's payment method settings, and the account
// is open. The method setting is part of the rule because an active capability with the
// method off made the chooser offer bank while Stripe refused every bank session. Payouts are not required, for the same reason as for
// cards. Every caller uses this function, so the status read and the payment gate cannot
// drift apart (see CanAcceptPaymentsWith).
func CanAcceptBankPaymentsWith(bankPaymentsStatus string, methodEnabled, closed bool) bool {
	return !closed && methodEnabled && bankPaymentsStatus == CapabilityActive
}
