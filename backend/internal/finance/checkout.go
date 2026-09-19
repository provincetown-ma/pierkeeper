package finance

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

var (
	// ErrPaymentsUnavailable: the municipality hasn't finished Stripe onboarding, so it
	// can't accept cards yet (→ 409). Distinct from ErrNotConfigured (no server keys).
	ErrPaymentsUnavailable = errors.New("online payments unavailable for this municipality")
	// ErrNothingOwed: the invoice has no owed lines to pay (→ 409).
	ErrNothingOwed = errors.New("nothing owed on this invoice")
)

// CheckoutStart is what the payer's browser needs: where to send them.
type CheckoutStart struct {
	URL       string `json:"url"`
	SessionID string `json:"sessionId"`
}

// CheckoutStatus is the return page's poll payload (deliberately no PII).
type CheckoutStatus struct {
	Status      string     `json:"status"` // pending | succeeded | failed | refunded
	AmountCents int        `json:"amountCents"`
	InvoiceID   *uuid.UUID `json:"invoiceId"` // nil until the payment settles
}

// connectedAccount resolves the tenant's Stripe account, requiring that it can actually
// accept charges. tenant_stripe_accounts is the non-RLS platform table (Queries()).
func (s *Service) connectedAccount(ctx context.Context, tid uuid.UUID) (string, error) {
	row, err := s.store.Queries().GetStripeAccountForTenant(ctx, tid)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrPaymentsUnavailable
	}
	if err != nil {
		return "", err
	}
	if !row.ChargesEnabled {
		return "", ErrPaymentsUnavailable
	}
	return row.StripeAccountID, nil
}

// StartInvoiceCheckout opens a hosted Stripe Checkout session for one open invoice, ON
// the municipality's connected account (a direct charge: the town is merchant of record
// and the money settles to its bank). Holder-scoped — a non-holder gets the invoice's
// 404, never a hint that it exists.
//
// When the tenant passes the card fee through, a convenience_fee charge is raised on the
// same invoice so the invoice always states what is actually being charged. Restart
// safety: any stale owed fee is voided BEFORE the subtotal is priced, so a re-started
// checkout can never charge a fee on a fee-inflated subtotal.
//
// The provider call happens INSIDE the tenant tx so a Stripe failure rolls back the
// pending payment + fee charge. That deliberately holds a pgx connection across a network
// call — accepted here for atomicity of money rows.
func (s *Service) StartInvoiceCheckout(ctx context.Context, tid, invoiceID, holderID uuid.UUID, email, origin string) (CheckoutStart, error) {
	if s.provider == nil {
		return CheckoutStart{}, ErrNotConfigured
	}
	acct, err := s.connectedAccount(ctx, tid)
	if err != nil {
		return CheckoutStart{}, err
	}

	var out CheckoutStart
	err = s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		inv, e := q.GetInvoice(ctx, invoiceID)
		if errors.Is(e, pgx.ErrNoRows) {
			return billing.ErrInvoiceNotFound
		}
		if e != nil {
			return e
		}
		if inv.HolderUserID != holderID {
			return billing.ErrInvoiceNotFound // not yours: indistinguishable from unknown
		}
		if inv.Status != "open" {
			return ErrNothingOwed
		}

		// Restart safety, BEFORE pricing.
		if e := q.VoidOwedFeeChargesForInvoice(ctx, pgUUIDv(invoiceID)); e != nil {
			return e
		}
		owed, e := q.ListOwedChargesForInvoice(ctx, pgUUIDv(invoiceID))
		if e != nil {
			return e
		}
		if len(owed) == 0 {
			return ErrNothingOwed
		}
		lines := make([]CheckoutLine, 0, len(owed)+1)
		subtotal := 0
		for _, c := range owed {
			subtotal += int(c.AmountCents)
			lines = append(lines, CheckoutLine{Description: c.Description, AmountCents: int(c.AmountCents)})
		}

		// Pass-through fee (absorb mode adds nothing).
		fee, feeGL, feeCode := 0, uuid.Nil, ""
		if fs, e := q.GetFinanceSettings(ctx, tid); e == nil {
			if fs.ConvenienceFeeMode == FeeModePassThrough && fs.ConvenienceFeeGlCodeID.Valid {
				fee = ConvenienceFeeCents(subtotal, int(fs.ConvenienceFeePercentBp), int(fs.ConvenienceFeeFixedCents))
				feeGL = uuid.UUID(fs.ConvenienceFeeGlCodeID.Bytes)
			}
		} else if !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		if fee > 0 {
			gl, e := q.GetGLCode(ctx, feeGL)
			if e != nil {
				return e
			}
			feeCode = gl.Code
			lines = append(lines, CheckoutLine{Description: feeDescription, AmountCents: fee})
		}

		// The provider call needs the final amount, so it follows the fee math.
		sess, e := s.provider.CreateCheckoutSession(ctx, CheckoutRequest{
			AccountID: acct,
			Lines:     lines,
			// Stripe substitutes {CHECKOUT_SESSION_ID} into the SUCCESS url only, so the
			// cancel url carries the invoice id instead — it's known before the session
			// exists, and CancelCheckout resolves the holder's pending payment from it.
			SuccessURL: origin + "/checkout/return?session={CHECKOUT_SESSION_ID}",
			CancelURL:  origin + "/checkout/return?cancel=1&invoice=" + invoiceID.String(),
			Email:      email,
			Metadata:   map[string]string{"invoiceId": invoiceID.String()},
		})
		if e != nil {
			return e
		}

		payID, e := q.CreatePendingCardPayment(ctx, gen.CreatePendingCardPaymentParams{
			TenantID: tid, HolderUserID: holderID, AmountCents: int32(subtotal + fee),
			StripeCheckoutSessionID: strPtr(sess.ID),
		})
		if e != nil {
			return e
		}
		// The fee charge is created AFTER the payment so it carries payment_id — the key
		// that makes abandonment teardown precise (never voids a newer session's fee).
		if fee > 0 {
			if _, e := q.CreateFeeCharge(ctx, gen.CreateFeeChargeParams{
				TenantID: tid, HolderUserID: holderID, InvoiceID: pgUUIDv(invoiceID),
				PaymentID: pgUUIDv(payID), Description: feeDescription,
				AmountCents: int32(fee), GlCode: feeCode,
			}); e != nil {
				return e
			}
		}
		out = CheckoutStart{URL: sess.URL, SessionID: sess.ID}
		return nil
	})
	return out, err
}

// feeDescription is the payer-facing label for the pass-through card fee (also the
// charge's description, so it reads the same on the invoice and the Stripe page).
const feeDescription = "Card processing fee"

// CheckoutStatusFor is the return page's poll: holder-scoped, status only.
func (s *Service) CheckoutStatusFor(ctx context.Context, tid, holderID uuid.UUID, sessionID string) (CheckoutStatus, error) {
	var out CheckoutStatus
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		p, e := q.GetPaymentBySession(ctx, strPtr(sessionID))
		if errors.Is(e, pgx.ErrNoRows) {
			return billing.ErrInvoiceNotFound
		}
		if e != nil {
			return e
		}
		if p.HolderUserID != holderID {
			return billing.ErrInvoiceNotFound
		}
		out = CheckoutStatus{Status: p.Status, AmountCents: int(p.AmountCents)}
		// Nothing links a payment to its invoice while pending; once settled its charges do.
		if inv, e := q.GetInvoiceIDForPayment(ctx, pgUUIDv(p.ID)); e == nil && inv.Valid {
			id := uuid.UUID(inv.Bytes)
			out.InvoiceID = &id
		} else if e != nil && !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		return nil
	})
	return out, err
}

// SettleCheckout records a completed session: the payment succeeds, every owed line of
// its invoice is paid by card, and the invoice status is re-derived. Idempotent — a
// re-delivered webhook updates 0 rows and returns nil.
func (s *Service) SettleCheckout(ctx context.Context, tid uuid.UUID, sessionID, paymentIntentID string, invoiceID uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		p, e := q.GetPaymentBySession(ctx, strPtr(sessionID))
		if errors.Is(e, pgx.ErrNoRows) {
			return nil // unknown session: ack and ignore
		}
		if e != nil {
			return e
		}
		n, e := q.MarkPaymentSucceeded(ctx, gen.MarkPaymentSucceededParams{
			ID: p.ID, StripePaymentIntentID: strPtr(paymentIntentID),
		})
		if e != nil {
			return e
		}
		if n == 0 {
			return nil // already settled — the idempotency gate
		}
		if e := q.MarkPaymentChargesPaid(ctx, gen.MarkPaymentChargesPaidParams{
			PaymentID: pgUUIDv(p.ID), InvoiceID: pgUUIDv(invoiceID), Reference: paymentIntentID,
		}); e != nil {
			return e
		}
		return billing.SyncInvoiceStatusTx(ctx, q, invoiceID)
	})
}

// FailCheckout marks an abandoned session's payment failed and voids ONLY the fee that
// payment raised — the real lines stay owed, because the invoice is still due. Shared by
// the expired webhook and the cancel-return endpoint, so both do identical ledger work.
func (s *Service) FailCheckout(ctx context.Context, tid uuid.UUID, sessionID string, invoiceID uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		p, e := q.GetPaymentBySession(ctx, strPtr(sessionID))
		if errors.Is(e, pgx.ErrNoRows) {
			return nil
		}
		if e != nil {
			return e
		}
		n, e := q.MarkPaymentFailed(ctx, p.ID)
		if e != nil {
			return e
		}
		if n == 0 {
			return nil // already settled or already failed
		}
		if e := q.VoidFeeChargeForPayment(ctx, pgUUIDv(p.ID)); e != nil {
			return e
		}
		if invoiceID == uuid.Nil {
			return nil
		}
		return billing.SyncInvoiceStatusTx(ctx, q, invoiceID)
	})
}

// CancelCheckout is the cancel-return teardown: Stripe emits no webhook when a payer
// backs out of Checkout, so the return page tells us. It is keyed on the invoice (what
// the cancel URL can carry) and resolves the holder's newest pending payment — holder
// scoping means you can only ever tear down your own. Idempotent with the expired webhook.
func (s *Service) CancelCheckout(ctx context.Context, tid, holderID, invoiceID uuid.UUID) error {
	var sessionID string
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		p, e := q.GetPendingPaymentForHolder(ctx, holderID)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil // nothing pending — the webhook already tore it down, or never existed
		}
		if e != nil {
			return e
		}
		if p.StripeCheckoutSessionID != nil {
			sessionID = *p.StripeCheckoutSessionID
		}
		return nil
	})
	if err != nil || sessionID == "" {
		return err
	}
	// Best-effort: the expired webhook is the backstop if Stripe rejects this.
	if acct, e := s.connectedAccount(ctx, tid); e == nil && s.provider != nil {
		_ = s.provider.ExpireCheckoutSession(ctx, acct, sessionID)
	}
	return s.FailCheckout(ctx, tid, sessionID, invoiceID)
}

// --- helpers ---

func pgUUIDv(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func strPtr(s string) *string { return &s }

// pgUUIDp maps an optional actor id to a nullable pg uuid (nil = system/no actor).
func pgUUIDp(id *uuid.UUID) pgtype.UUID {
	if id == nil {
		return pgtype.UUID{}
	}
	return pgtype.UUID{Bytes: *id, Valid: true}
}
