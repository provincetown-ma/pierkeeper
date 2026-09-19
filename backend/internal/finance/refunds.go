package finance

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

var (
	// ErrPaymentNotFound: unknown payment id in this tenant (→ 404).
	ErrPaymentNotFound = errors.New("payment not found")
	// ErrNotRefundable: the payment isn't in a refundable state, or a card payment has
	// no intent to reverse (→ 409). Partial refunds are out of scope.
	ErrNotRefundable = errors.New("payment is not refundable")
)

// RefundPayment fully refunds one payment (whole-payment only in this slice). A CARD
// payment is reversed at Stripe on the connected account — the money really goes back to
// the payer's card; an OFFLINE payment (cash/check/other) is record-keeping only, since
// the HM returns the money themselves. Either way the ledger flips: payment → refunded,
// its paid charges → refunded, and every invoice they belong to → refunded.
//
// Refunding NEVER revokes a permit — that stays a separate, explicit HM action.
func (s *Service) RefundPayment(ctx context.Context, tid, paymentID, adminID uuid.UUID) error {
	// Load first: the Stripe call must happen BEFORE the ledger flip, so we never claim a
	// refund that didn't happen.
	var method, status, intent string
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		p, e := q.GetPaymentForRefund(ctx, paymentID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrPaymentNotFound
		}
		if e != nil {
			return e
		}
		method, status = p.Method, p.Status
		if p.StripePaymentIntentID != nil {
			intent = *p.StripePaymentIntentID
		}
		return nil
	})
	if err != nil {
		return err
	}
	if status != "succeeded" {
		return ErrNotRefundable
	}
	if method == "card" {
		if s.provider == nil {
			return ErrNotConfigured
		}
		if intent == "" {
			return ErrNotRefundable // nothing at Stripe to reverse
		}
		acct, e := s.connectedAccount(ctx, tid)
		if e != nil {
			return e
		}
		if e := s.provider.CreateRefund(ctx, acct, intent); e != nil {
			return e
		}
	}
	return s.applyRefund(ctx, tid, paymentID, &adminID)
}

// HandleChargeRefunded ingests Stripe's charge.refunded: the idempotent confirmation of
// our own refund AND the path that catches refunds issued straight from the Stripe
// dashboard, so the town's books follow either way. Actor is nil (not our admin).
func (s *Service) HandleChargeRefunded(ctx context.Context, tid uuid.UUID, paymentIntentID string) error {
	var paymentID uuid.UUID
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		p, e := q.GetPaymentByIntent(ctx, strPtr(paymentIntentID))
		if errors.Is(e, pgx.ErrNoRows) {
			return nil // not ours: ack and ignore
		}
		if e != nil {
			return e
		}
		paymentID = p.ID
		return nil
	})
	if err != nil || paymentID == uuid.Nil {
		return err
	}
	return s.applyRefund(ctx, tid, paymentID, nil)
}

// applyRefund is the shared ledger flip, idempotent via the 'succeeded'-guarded update.
// 'refunded' is the one invoice status never derived from lines (invoiceStatusFor won't
// produce it), so it is written explicitly here.
func (s *Service) applyRefund(ctx context.Context, tid, paymentID uuid.UUID, adminID *uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		n, e := q.MarkPaymentRefunded(ctx, gen.MarkPaymentRefundedParams{
			ID: paymentID, RefundedBy: pgUUIDp(adminID),
		})
		if e != nil {
			return e
		}
		if n == 0 {
			return nil // already refunded — idempotent
		}
		invoiceIDs, e := q.MarkPaymentChargesRefunded(ctx, pgUUIDv(paymentID))
		if e != nil {
			return e
		}
		seen := map[uuid.UUID]bool{}
		for _, raw := range invoiceIDs {
			if !raw.Valid {
				continue
			}
			id := uuid.UUID(raw.Bytes)
			if seen[id] {
				continue
			}
			seen[id] = true
			if e := q.SetInvoiceStatus(ctx, gen.SetInvoiceStatusParams{ID: id, Status: "refunded"}); e != nil {
				return e
			}
		}
		return nil
	})
}
