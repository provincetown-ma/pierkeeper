package finance

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/stripe/stripe-go/v87"
)

// StripeProvider is the real PaymentProvider. Connected-account lifecycle uses
// Accounts v2; Checkout and Refunds remain on their stable v1 resources.
type StripeProvider struct{ api *stripe.Client }

func NewStripeProvider(secretKey string) *StripeProvider {
	return &StripeProvider{api: stripe.NewClient(secretKey)}
}

func (p *StripeProvider) CreateAccount(ctx context.Context, req AccountRequest) (string, error) {
	params := &stripe.V2CoreAccountCreateParams{
		Configuration: &stripe.V2CoreAccountCreateConfigurationParams{
			Merchant: &stripe.V2CoreAccountCreateConfigurationMerchantParams{
				Capabilities: &stripe.V2CoreAccountCreateConfigurationMerchantCapabilitiesParams{
					CardPayments: &stripe.V2CoreAccountCreateConfigurationMerchantCapabilitiesCardPaymentsParams{
						Requested: new(true),
					},
					// Bank (ACH Direct Debit) payments. The platform must also have "US bank
					// account" turned on in its Stripe Dashboard; that is an operator step.
					ACHDebitPayments: &stripe.V2CoreAccountCreateConfigurationMerchantCapabilitiesACHDebitPaymentsParams{
						Requested: new(true),
					},
				},
			},
		},
		ContactEmail: stripe.String(req.ContactEmail),
		Dashboard:    stripe.String(stripe.V2CoreAccountDashboardFull),
		Defaults: &stripe.V2CoreAccountCreateDefaultsParams{
			Currency: stripe.String("usd"),
			Profile: &stripe.V2CoreAccountCreateDefaultsProfileParams{
				DoingBusinessAs:    stripe.String(req.MunicipalityName),
				ProductDescription: stripe.String("Municipal harbor permits, moorings, and related fees"),
			},
			Responsibilities: &stripe.V2CoreAccountCreateDefaultsResponsibilitiesParams{
				FeesCollector:   stripe.String(stripe.V2CoreAccountDefaultsResponsibilitiesFeesCollectorStripe),
				LossesCollector: stripe.String(stripe.V2CoreAccountDefaultsResponsibilitiesLossesCollectorStripe),
			},
		},
		DisplayName: stripe.String(req.MunicipalityName),
		Identity:    &stripe.V2CoreAccountCreateIdentityParams{Country: stripe.String("us")},
		Metadata:    map[string]string{"harbor_master_tenant_id": req.TenantID},
	}
	params.SetIdempotencyKey(req.IdempotencyKey)
	acct, err := p.api.V2CoreAccounts.Create(ctx, params)
	if err != nil {
		return "", err
	}
	return acct.ID, nil
}

// RequestBankPayments adds the ach_debit_payments capability to an account that was
// created before bank payments existed, then turns bank ON in the account's own default
// payment method configuration. Stripe treats a repeat request as a no-op, so no
// idempotency key is needed: each update states a wanted end state.
//
// The second step exists because a full-Dashboard account owns its payment method
// settings. The platform's "payment methods for connected accounts" setting does not reach
// it. On staging, an account had the capability active and bank "off" in its own default
// configuration, and Stripe refused every bank session with "No valid payment method
// types for this Checkout Session".
func (p *StripeProvider) RequestBankPayments(ctx context.Context, accountID string) error {
	if err := p.requestBankCapability(ctx, accountID); err != nil {
		return err
	}
	return p.enableBankMethod(ctx, accountID)
}

func (p *StripeProvider) requestBankCapability(ctx context.Context, accountID string) error {
	_, err := p.api.V2CoreAccounts.Update(ctx, accountID, &stripe.V2CoreAccountUpdateParams{
		Configuration: &stripe.V2CoreAccountUpdateConfigurationParams{
			Merchant: &stripe.V2CoreAccountUpdateConfigurationMerchantParams{
				Capabilities: &stripe.V2CoreAccountUpdateConfigurationMerchantCapabilitiesParams{
					ACHDebitPayments: &stripe.V2CoreAccountUpdateConfigurationMerchantCapabilitiesACHDebitPaymentsParams{
						Requested: new(true),
					},
				},
			},
		},
	})
	return err
}

// errNoDefaultPaymentMethodConfiguration: the connected account has no default payment
// method configuration, so there is no setting to switch on.
var errNoDefaultPaymentMethodConfiguration = errors.New("stripe: the connected account has no default payment method configuration")

// defaultPaymentMethodConfiguration returns the connected account's own default payment
// method configuration (the one Checkout uses when a session names none).
func (p *StripeProvider) defaultPaymentMethodConfiguration(ctx context.Context, accountID string) (*stripe.PaymentMethodConfiguration, error) {
	params := &stripe.PaymentMethodConfigurationListParams{}
	params.SetStripeAccount(accountID)
	for pmc, err := range p.api.V1PaymentMethodConfigurations.List(ctx, params).All(ctx) {
		if err != nil {
			return nil, err
		}
		if pmc != nil && pmc.IsDefault {
			return pmc, nil
		}
	}
	return nil, errNoDefaultPaymentMethodConfiguration
}

// bankMethodOn reports whether the configuration's effective bank setting is "on".
func bankMethodOn(pmc *stripe.PaymentMethodConfiguration) bool {
	return pmc != nil && pmc.USBankAccount != nil && pmc.USBankAccount.DisplayPreference != nil &&
		pmc.USBankAccount.DisplayPreference.Value == stripe.PaymentMethodConfigurationUSBankAccountDisplayPreferenceValueOn
}

// enableBankMethod sets the bank display preference to "on" in the account's default
// configuration. It does nothing when the method is already on.
func (p *StripeProvider) enableBankMethod(ctx context.Context, accountID string) error {
	pmc, err := p.defaultPaymentMethodConfiguration(ctx, accountID)
	if err != nil {
		return err
	}
	if bankMethodOn(pmc) {
		return nil
	}
	params := &stripe.PaymentMethodConfigurationUpdateParams{
		USBankAccount: &stripe.PaymentMethodConfigurationUpdateUSBankAccountParams{
			DisplayPreference: &stripe.PaymentMethodConfigurationUpdateUSBankAccountDisplayPreferenceParams{
				Preference: stripe.String("on"),
			},
		},
	}
	params.SetStripeAccount(accountID)
	_, err = p.api.V1PaymentMethodConfigurations.Update(ctx, pmc.ID, params)
	return err
}

// bankMethodEnabled reads the bank setting for a status refresh. A failed read is false
// (fail closed) and does not fail the refresh: the card status is still worth storing.
func (p *StripeProvider) bankMethodEnabled(ctx context.Context, accountID string) bool {
	pmc, err := p.defaultPaymentMethodConfiguration(ctx, accountID)
	if err != nil {
		slog.ErrorContext(ctx, "stripe: read payment method configuration", "detail", fmt.Sprintf("stripe: read payment method configuration for %s", accountID), "err", err)
		return false
	}
	return bankMethodOn(pmc)
}

func (p *StripeProvider) CreateAccountSession(ctx context.Context, accountID string) (string, error) {
	session, err := p.api.V1AccountSessions.Create(ctx, &stripe.AccountSessionCreateParams{
		Account: stripe.String(accountID),
		Components: &stripe.AccountSessionCreateComponentsParams{
			AccountOnboarding: &stripe.AccountSessionCreateComponentsAccountOnboardingParams{Enabled: new(true)},
			// The banner surfaces Stripe's own "action required" prompts (new requirements,
			// a capability about to lapse) inside our Finances page. Features are left at
			// their defaults: these are full-Dashboard accounts where Stripe collects
			// requirements, so Stripe user authentication must stay enabled.
			NotificationBanner: &stripe.AccountSessionCreateComponentsNotificationBannerParams{Enabled: new(true)},
		},
	})
	if err != nil {
		return "", err
	}
	return session.ClientSecret, nil
}

// checkoutIntegrationIdentifier tags every Checkout Session this integration creates so
// the Stripe Dashboard can group and compare them (required on API 2026-03-25.dahlia+).
// The 8-letter suffix is a one-time random tag, NOT per-session — it is deliberately
// stable, because changing it splits this integration's Dashboard history in two.
const checkoutIntegrationIdentifier = "harbor-invoice-itirnfot"

// CreateCheckoutSession opens an Elements payment session ON the connected account
// (SetStripeAccount = a direct charge: the town is merchant of record, its balance pays
// the Stripe fee, funds settle to its bank).
func (p *StripeProvider) CreateCheckoutSession(ctx context.Context, req CheckoutRequest) (CheckoutSession, error) {
	items := make([]*stripe.CheckoutSessionCreateLineItemParams, 0, len(req.Lines))
	for _, l := range req.Lines {
		items = append(items, &stripe.CheckoutSessionCreateLineItemParams{
			Quantity: stripe.Int64(1),
			PriceData: &stripe.CheckoutSessionCreateLineItemPriceDataParams{
				Currency:   stripe.String(string(stripe.CurrencyUSD)),
				UnitAmount: new(int64(l.AmountCents)),
				ProductData: &stripe.CheckoutSessionCreateLineItemPriceDataProductDataParams{
					Name: stripe.String(l.Description),
				},
			},
		})
	}
	params := &stripe.CheckoutSessionCreateParams{
		Mode:                      stripe.String(string(stripe.CheckoutSessionModePayment)),
		IntegrationIdentifier:     stripe.String(checkoutIntegrationIdentifier),
		AdaptivePricing:           &stripe.CheckoutSessionCreateAdaptivePricingParams{Enabled: new(false)},
		LineItems:                 items,
		AllowedPaymentMethodTypes: stripe.StringSlice(req.AllowedPaymentMethodTypes),
		UIMode:                    stripe.String(string(stripe.CheckoutSessionUIModeElements)),
		ReturnURL:                 stripe.String(req.SuccessURL),
	}
	params.SetIdempotencyKey(req.IdempotencyKey)
	if req.ApplicationFeeCents > 0 {
		params.PaymentIntentData = &stripe.CheckoutSessionCreatePaymentIntentDataParams{
			ApplicationFeeAmount: stripe.Int64(int64(req.ApplicationFeeCents)),
		}
	}
	if req.BankVerificationMethod != "" {
		params.PaymentMethodOptions = &stripe.CheckoutSessionCreatePaymentMethodOptionsParams{
			USBankAccount: &stripe.CheckoutSessionCreatePaymentMethodOptionsUSBankAccountParams{
				VerificationMethod: stripe.String(req.BankVerificationMethod),
			},
		}
	}
	if req.Email != "" {
		params.CustomerEmail = stripe.String(req.Email)
	}
	for k, v := range req.Metadata {
		params.AddMetadata(k, v)
	}
	params.SetStripeAccount(req.AccountID)
	sess, err := p.api.V1CheckoutSessions.Create(ctx, params)
	if err != nil {
		return CheckoutSession{}, wrapCheckoutCreateError(err, stripeCheckoutSessionMayExist(err))
	}
	return CheckoutSession{ID: sess.ID, ClientSecret: sess.ClientSecret}, nil
}

func (p *StripeProvider) RetrieveCheckoutSession(ctx context.Context, accountID, sessionID string) (CheckoutSession, error) {
	params := &stripe.CheckoutSessionRetrieveParams{}
	params.SetStripeAccount(accountID)
	session, err := p.api.V1CheckoutSessions.Retrieve(ctx, sessionID, params)
	if err != nil {
		return CheckoutSession{}, err
	}
	if session.Status != stripe.CheckoutSessionStatusOpen || session.UIMode != stripe.CheckoutSessionUIModeElements {
		return CheckoutSession{}, ErrCheckoutUnresolved
	}
	return CheckoutSession{ID: session.ID, ClientSecret: session.ClientSecret}, nil
}

func stripeCheckoutSessionMayExist(err error) bool {
	var stripeErr *stripe.Error
	if !errors.As(err, &stripeErr) {
		return true // transport/context failures can occur after Stripe accepted the request
	}
	status := stripeErr.HTTPStatusCode
	return stripeErr.Type == stripe.ErrorTypeIdempotency || status == http.StatusRequestTimeout ||
		status == http.StatusConflict || status == http.StatusTooManyRequests || status >= http.StatusInternalServerError || status == 0
}

func (p *StripeProvider) ExpireCheckoutSession(ctx context.Context, accountID, sessionID string) error {
	params := &stripe.CheckoutSessionExpireParams{}
	params.SetStripeAccount(accountID)
	_, err := p.api.V1CheckoutSessions.Expire(ctx, sessionID, params)
	return err
}

func (p *StripeProvider) CreateRefund(ctx context.Context, req RefundRequest) (Refund, error) {
	params := &stripe.RefundCreateParams{
		PaymentIntent: stripe.String(req.PaymentIntentID),
		Amount:        new(int64(req.AmountCents)),
	}
	params.SetIdempotencyKey(req.IdempotencyKey)
	params.SetStripeAccount(req.AccountID)
	params.AddMetadata("paymentId", req.PaymentID)
	params.AddMetadata("refundAttemptId", req.AttemptID)
	created, err := p.api.V1Refunds.Create(ctx, params)
	if err != nil {
		return Refund{}, wrapRefundCreateError(err, stripeCheckoutSessionMayExist(err))
	}
	return Refund{
		ID: created.ID, Status: string(created.Status),
		AmountCents: int(created.Amount), Currency: string(created.Currency),
	}, nil
}

func (p *StripeProvider) PaymentCard(ctx context.Context, accountID, paymentIntentID string) (PaymentCard, error) {
	params := &stripe.PaymentIntentRetrieveParams{}
	params.SetStripeAccount(accountID)
	params.AddExpand("latest_charge")
	pi, err := p.api.V1PaymentIntents.Retrieve(ctx, paymentIntentID, params)
	if err != nil {
		return PaymentCard{}, err
	}
	if pi.LatestCharge == nil || pi.LatestCharge.PaymentMethodDetails == nil {
		return PaymentCard{}, nil
	}
	d := pi.LatestCharge.PaymentMethodDetails
	switch {
	case d.Card != nil:
		return PaymentCard{Brand: string(d.Card.Brand), Last4: d.Card.Last4}, nil
	case d.USBankAccount != nil:
		// A bank (ACH) debit: the brand names the instrument, the last four are the account's.
		return PaymentCard{Brand: MethodBank, Last4: d.USBankAccount.Last4}, nil
	case d.Link != nil:
		return PaymentCard{Brand: "link"}, nil
	}
	return PaymentCard{Brand: string(d.Type)}, nil
}

func (p *StripeProvider) GetAccount(ctx context.Context, accountID string, lookup AccountLookupOptions) (Account, error) {
	params := &stripe.V2CoreAccountRetrieveParams{Include: stripe.StringSlice([]string{
		"configuration.merchant", "requirements", "future_requirements",
	})}
	if lookup.StripeContext != "" {
		params.SetStripeContext(lookup.StripeContext)
	}
	if lookup.EventID != "" {
		params.Headers = make(http.Header)
		params.Headers.Set("Stripe-Request-Trigger", "event="+lookup.EventID)
	}
	acct, err := p.api.V2CoreAccounts.Retrieve(ctx, accountID, params)
	if err != nil {
		return Account{}, err
	}
	result := Account{
		ID: acct.ID, CardPaymentsStatus: CapabilityUnknown, PayoutsStatus: CapabilityUnknown,
		BankPaymentsStatus: CapabilityUnknown, Closed: acct.Closed,
	}
	// Closed is terminal and Stripe can omit the include-dependent account trees.
	if acct.Closed {
		result.CardPaymentsStatus, result.PayoutsStatus = CapabilityRestricted, CapabilityRestricted
		result.BankPaymentsStatus = CapabilityRestricted
		return result, nil
	}
	if acct.Configuration != nil && acct.Configuration.Merchant != nil && acct.Configuration.Merchant.Capabilities != nil {
		caps := acct.Configuration.Merchant.Capabilities
		if caps.CardPayments != nil {
			result.CardPaymentsStatus = normalizeCapabilityStatus(string(caps.CardPayments.Status))
		}
		// A missing ACH entry means "not requested" or "Stripe did not say": unknown.
		if caps.ACHDebitPayments != nil {
			result.BankPaymentsStatus = normalizeCapabilityStatus(string(caps.ACHDebitPayments.Status))
		}
		if caps.StripeBalance != nil && caps.StripeBalance.Payouts != nil {
			result.PayoutsStatus = normalizeCapabilityStatus(string(caps.StripeBalance.Payouts.Status))
		}
	}
	// An open account is only a complete, safe-to-persist snapshot when both
	// include-dependent requirement objects were returned. Missing data is not
	// the same thing as an empty requirement list; fail closed as unknown.
	if acct.Requirements == nil || acct.FutureRequirements == nil {
		result.CardPaymentsStatus, result.PayoutsStatus = CapabilityUnknown, CapabilityUnknown
		result.BankPaymentsStatus = CapabilityUnknown
		return result, nil
	}
	for _, entry := range acct.Requirements.Entries {
		// Keep the detail for the administrator, not only the count. Stripe's own error
		// text is the only explanation of a stalled onboarding that we can obtain.
		if entry != nil && entry.AwaitingActionFrom == stripe.V2CoreAccountRequirementsEntryAwaitingActionFromUser {
			r := Requirement{Description: entry.Description}
			for _, e := range entry.Errors {
				if e != nil && e.Description != "" {
					r.Error = e.Description
					break
				}
			}
			result.Requirements = append(result.Requirements, r)
		}
		if currentMerchantRequirement(entry) {
			result.RequirementsDue++
		}
		if eventualMerchantRequirement(entry) {
			result.FutureRequirementsDue++
		}
	}
	for _, entry := range acct.FutureRequirements.Entries {
		if futureMerchantRequirement(entry) {
			result.FutureRequirementsDue++
		}
	}
	result.BankMethodEnabled = p.bankMethodEnabled(ctx, accountID)
	return result, nil
}

func eventualMerchantRequirement(entry *stripe.V2CoreAccountRequirementsEntry) bool {
	if entry == nil || entry.AwaitingActionFrom != stripe.V2CoreAccountRequirementsEntryAwaitingActionFromUser || entry.Impact == nil {
		return false
	}
	for _, restriction := range entry.Impact.RestrictsCapabilities {
		if restriction == nil || restriction.Deadline == nil ||
			restriction.Configuration != stripe.V2CoreAccountRequirementsEntryImpactRestrictsCapabilityConfigurationMerchant {
			continue
		}
		capabilityRelevant := restriction.Capability == stripe.V2CoreAccountRequirementsEntryImpactRestrictsCapabilityCapabilityCardPayments ||
			restriction.Capability == stripe.V2CoreAccountRequirementsEntryImpactRestrictsCapabilityCapabilityStripeBalancePayouts
		if capabilityRelevant && restriction.Deadline.Status == stripe.V2CoreAccountRequirementsEntryImpactRestrictsCapabilityDeadlineStatusEventuallyDue {
			return true
		}
	}
	return false
}

func normalizeCapabilityStatus(status string) string {
	switch status {
	case CapabilityActive, CapabilityPending, CapabilityRestricted, CapabilityUnsupported:
		return status
	case "rejected":
		// API 2026-09-30.endive: Stripe (or the platform) refused the capability for good.
		// Stored as restricted, so it fails closed and the Finances page says to contact
		// Stripe, instead of "checking" forever as an unknown state would.
		return CapabilityRestricted
	default:
		return CapabilityUnknown
	}
}

func currentMerchantRequirement(entry *stripe.V2CoreAccountRequirementsEntry) bool {
	if entry == nil || entry.AwaitingActionFrom != stripe.V2CoreAccountRequirementsEntryAwaitingActionFromUser || entry.Impact == nil {
		return false
	}
	for _, restriction := range entry.Impact.RestrictsCapabilities {
		if restriction == nil || restriction.Deadline == nil ||
			restriction.Configuration != stripe.V2CoreAccountRequirementsEntryImpactRestrictsCapabilityConfigurationMerchant {
			continue
		}
		capabilityRelevant := restriction.Capability == stripe.V2CoreAccountRequirementsEntryImpactRestrictsCapabilityCapabilityCardPayments ||
			restriction.Capability == stripe.V2CoreAccountRequirementsEntryImpactRestrictsCapabilityCapabilityStripeBalancePayouts
		deadlineDue := restriction.Deadline.Status == stripe.V2CoreAccountRequirementsEntryImpactRestrictsCapabilityDeadlineStatusCurrentlyDue ||
			restriction.Deadline.Status == stripe.V2CoreAccountRequirementsEntryImpactRestrictsCapabilityDeadlineStatusPastDue
		if capabilityRelevant && deadlineDue {
			return true
		}
	}
	return false
}

func futureMerchantRequirement(entry *stripe.V2CoreAccountFutureRequirementsEntry) bool {
	if entry == nil || entry.AwaitingActionFrom != stripe.V2CoreAccountFutureRequirementsEntryAwaitingActionFromUser || entry.Impact == nil {
		return false
	}
	for _, restriction := range entry.Impact.RestrictsCapabilities {
		if restriction == nil || restriction.Deadline == nil ||
			restriction.Configuration != stripe.V2CoreAccountFutureRequirementsEntryImpactRestrictsCapabilityConfigurationMerchant {
			continue
		}
		capabilityRelevant := restriction.Capability == stripe.V2CoreAccountFutureRequirementsEntryImpactRestrictsCapabilityCapabilityCardPayments ||
			restriction.Capability == stripe.V2CoreAccountFutureRequirementsEntryImpactRestrictsCapabilityCapabilityStripeBalancePayouts
		if capabilityRelevant && restriction.Deadline.Status == stripe.V2CoreAccountFutureRequirementsEntryImpactRestrictsCapabilityDeadlineStatusEventuallyDue {
			return true
		}
	}
	return false
}
