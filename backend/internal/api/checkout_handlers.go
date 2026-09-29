package api

import (
	"context"
	"errors"

	"github.com/arelenglish/harbor_master/backend/internal/applications"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/finance"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// StartInvoiceCheckout opens an in-app Stripe Elements session for the holder's invoice.
func (s *Server) StartInvoiceCheckout(ctx context.Context, req StartInvoiceCheckoutRequestObject) (StartInvoiceCheckoutResponseObject, error) {
	t, okT := tenancy.FromContext(ctx)
	id, okI := auth.IdentityFrom(ctx)
	if !okT || !okI || !id.IsTenantMember() {
		return StartInvoiceCheckout401Response{}, nil
	}
	amount := 0
	if req.Body != nil && req.Body.AmountCents != nil {
		amount = *req.Body.AmountCents
	}
	start, err := s.finance.StartInvoiceCheckout(ctx, t.ID, req.Id, id.MembershipID, id.Email, webOrigin(hostFrom(ctx)), amount)
	switch {
	case errors.Is(err, billing.ErrPaymentTooLarge):
		return StartInvoiceCheckout400JSONResponse{Message: "That is more than the invoice owes.", Field: fieldPtr("amountCents")}, nil
	case errors.Is(err, billing.ErrPaymentTooSmall):
		return StartInvoiceCheckout400JSONResponse{Message: "A part-payment must be at least $1.00.", Field: fieldPtr("amountCents")}, nil
	case errors.Is(err, billing.ErrRemainderTooSmall):
		return StartInvoiceCheckout400JSONResponse{Message: "That would leave less than $1.00 owed. Pay the whole balance instead.", Field: fieldPtr("amountCents")}, nil
	case errors.Is(err, billing.ErrInvoiceNotFound):
		return StartInvoiceCheckout404Response{}, nil
	case errors.Is(err, finance.ErrNothingOwed),
		errors.Is(err, finance.ErrCheckoutUnresolved),
		errors.Is(err, finance.ErrPaymentsUnavailable),
		errors.Is(err, finance.ErrNotConfigured):
		return StartInvoiceCheckout409Response{}, nil
	case err != nil:
		return nil, err
	}
	return StartInvoiceCheckout200JSONResponse(CheckoutStart{ClientSecret: start.ClientSecret, AccountId: start.AccountID, PublishableKey: s.stripePublishableKey, SessionId: start.SessionID}), nil
}

// GetCheckoutStatus is the return page's poll (holder-scoped, no PII).
func (s *Server) GetCheckoutStatus(ctx context.Context, req GetCheckoutStatusRequestObject) (GetCheckoutStatusResponseObject, error) {
	t, okT := tenancy.FromContext(ctx)
	id, okI := auth.IdentityFrom(ctx)
	if !okT || !okI || !id.IsTenantMember() {
		return GetCheckoutStatus401Response{}, nil
	}
	st, err := s.finance.CheckoutStatusFor(ctx, t.ID, id.MembershipID, req.Params.Session)
	if errors.Is(err, billing.ErrInvoiceNotFound) {
		return GetCheckoutStatus404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := CheckoutStatus{Status: CheckoutStatusStatus(st.Status), AmountCents: st.AmountCents}
	if st.InvoiceID != nil {
		invID := *st.InvoiceID
		out.InvoiceId = &invID
	}
	return GetCheckoutStatus200JSONResponse(out), nil
}

// CancelCheckout tears down an abandoned session (Stripe emits no webhook on cancel).
func (s *Server) CancelCheckout(ctx context.Context, req CancelCheckoutRequestObject) (CancelCheckoutResponseObject, error) {
	t, okT := tenancy.FromContext(ctx)
	id, okI := auth.IdentityFrom(ctx)
	if !okT || !okI || !id.IsTenantMember() || req.Body == nil {
		return CancelCheckout401Response{}, nil
	}
	err := s.finance.CancelCheckout(ctx, t.ID, id.MembershipID, req.Body.InvoiceId)
	if errors.Is(err, billing.ErrInvoiceNotFound) {
		return CancelCheckout404Response{}, nil
	}
	if errors.Is(err, finance.ErrCheckoutUnresolved) {
		return CancelCheckout409Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	return CancelCheckout204Response{}, nil
}

// RefundPayment fully refunds a payment (admin). Card reverses at Stripe on the
// connected account; offline payments are record-keeping only.
func (s *Server) RefundPayment(ctx context.Context, req RefundPaymentRequestObject) (RefundPaymentResponseObject, error) {
	tid, ok := adminTenant(ctx)
	id, okI := auth.IdentityFrom(ctx)
	if !ok || !okI {
		return nil, errNoTenant
	}
	// "Refund and cancel": check the payment can be refunded, revoke its permits, THEN refund.
	// Revoking first is what keeps the permit's fee refunded: the ledger re-raises a fee
	// only for a permit that is still active when the refund completes.
	if req.Body != nil && req.Body.CancelPermit != nil && *req.Body.CancelPermit {
		permitIDs, perr := s.finance.PermitsForRefund(ctx, tid, req.Id)
		if resp := refundErrorResponse(perr); resp != nil {
			return resp, nil
		}
		if perr != nil {
			return nil, perr
		}
		for _, pid := range permitIDs {
			rerr := s.apps.RevokePermit(ctx, tid, pid, id.MembershipID)
			if rerr != nil && !errors.Is(rerr, applications.ErrIllegalTransition) {
				return nil, rerr // ErrIllegalTransition = already not active; nothing to cancel
			}
		}
	}
	err := s.finance.RefundPayment(ctx, tid, req.Id, id.MembershipID)
	if resp := refundErrorResponse(err); resp != nil {
		return resp, nil
	}
	if err != nil {
		return nil, err
	}
	return RefundPayment204Response{}, nil
}

// refundErrorResponse maps a known refund refusal to its response, or nil.
func refundErrorResponse(err error) RefundPaymentResponseObject {
	switch {
	case errors.Is(err, billing.ErrCheckoutPending):
		return RefundPayment409Response{}
	case errors.Is(err, finance.ErrPaymentNotFound):
		return RefundPayment404Response{}
	case errors.Is(err, finance.ErrNotRefundable), errors.Is(err, finance.ErrRefundFailed),
		errors.Is(err, finance.ErrRefundReconciliationRequired), errors.Is(err, finance.ErrPaymentsUnavailable):
		return RefundPayment409Response{}
	case errors.Is(err, finance.ErrNotConfigured):
		return RefundPayment503Response{}
	}
	return nil
}
