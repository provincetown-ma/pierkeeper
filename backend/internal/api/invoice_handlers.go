package api

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// ---- service <-> API mapping ----

// invoiceToAPI maps an invoice for the wire. cardsEnabled is the tenant's Stripe
// readiness, threaded in by the caller (the mapper has no service access) so the web can
// decide whether to offer "Pay online" without a second round-trip.
func invoiceToAPI(inv billing.Invoice, includeHolder, cardsEnabled bool) Invoice {
	payable := inv.Status == "open" && inv.BalanceCents > 0 && cardsEnabled
	out := Invoice{
		Id: inv.ID, Reference: inv.Reference, Status: InvoiceStatus(inv.Status), Memo: inv.Memo,
		IssuedAt: inv.IssuedAt, PaidAt: inv.PaidAt,
		TotalCents: inv.TotalCents, BalanceCents: inv.BalanceCents,
		Payable: &payable, Payments: []InvoicePayment{},
	}
	for _, p := range inv.Payments {
		coverage := make([]PaymentCoverageCharge, 0, len(p.Charges))
		for _, c := range p.Charges {
			coverage = append(coverage, PaymentCoverageCharge{
				Id: c.ID, InvoiceId: c.InvoiceID, InvoiceReference: c.InvoiceReference,
				Description: c.Description, AmountCents: c.AmountCents,
				Status: PaymentCoverageChargeStatus(c.Status),
			})
		}
		out.Payments = append(out.Payments, InvoicePayment{
			Id: p.ID, AmountCents: p.AmountCents, Method: InvoicePaymentMethod(p.Method),
			Status: InvoicePaymentStatus(p.Status), Reference: p.Reference,
			RefundStatus: InvoicePaymentRefundStatus(p.RefundStatus), RefundedAmountCents: p.RefundedAmountCents,
			CardBrand: p.CardBrand, CardLast4: p.CardLast4,
			CreatedAt: timePtrNonZero(p.CreatedAt), AchFailedAt: p.ACHFailedAt,
			Charges: coverage,
		})
	}
	if includeHolder {
		holderID := inv.HolderUserID
		out.HolderUserId = &holderID
		if inv.HolderEmail != "" {
			email := inv.HolderEmail
			out.HolderEmail = &email
		}
		out.HolderName = inv.HolderName
	}
	if len(inv.Charges) > 0 {
		charges := make([]Charge, 0, len(inv.Charges))
		for _, c := range inv.Charges {
			charges = append(charges, chargeToAPI(c))
		}
		out.Charges = &charges
	}
	return out
}

// ListMyInvoices returns the authenticated holder's invoices.
func (s *Server) ListMyInvoices(ctx context.Context, _ ListMyInvoicesRequestObject) (ListMyInvoicesResponseObject, error) {
	t, okT := tenancy.FromContext(ctx)
	id, okI := auth.IdentityFrom(ctx)
	if !okT || !okI || !id.IsTenantMember() {
		return ListMyInvoices401Response{}, nil
	}
	rows, err := s.billing.ListMyInvoices(ctx, t.ID, id.MembershipID)
	if err != nil {
		return nil, err
	}
	cards := s.cardsEnabled(ctx, t.ID)
	out := make([]Invoice, 0, len(rows))
	for _, inv := range rows {
		out = append(out, invoiceToAPI(inv, false, cards))
	}
	return ListMyInvoices200JSONResponse{Invoices: out}, nil
}

// GetInvoice returns one invoice with lines — holder or admin; anything else 404 (no leak).
func (s *Server) GetInvoice(ctx context.Context, req GetInvoiceRequestObject) (GetInvoiceResponseObject, error) {
	t, okT := tenancy.FromContext(ctx)
	id, okI := auth.IdentityFrom(ctx)
	if !okT || !okI {
		return GetInvoice401Response{}, nil
	}
	inv, err := s.billing.GetInvoiceDetail(ctx, t.ID, req.Id)
	if errors.Is(err, billing.ErrInvoiceNotFound) {
		return GetInvoice404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	if !id.IsAdminHere() && inv.HolderUserID != id.MembershipID {
		return GetInvoice404Response{}, nil // not yours: indistinguishable from unknown
	}
	return GetInvoice200JSONResponse(invoiceToAPI(inv, true, s.cardsEnabled(ctx, t.ID))), nil
}

// ListInvoices returns every invoice for the municipality (admin).
func (s *Server) ListInvoices(ctx context.Context, req ListInvoicesRequestObject) (ListInvoicesResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	var status *string
	if req.Params.Status != nil {
		v := string(*req.Params.Status)
		status = &v
	}
	rows, err := s.billing.ListInvoices(ctx, tid, status, req.Params.HolderUserId)
	if err != nil {
		return nil, err
	}
	cards := s.cardsEnabled(ctx, tid)
	out := make([]Invoice, 0, len(rows))
	for _, inv := range rows {
		out = append(out, invoiceToAPI(inv, true, cards))
	}
	return ListInvoices200JSONResponse(out), nil
}

// CreateInvoice creates a manual/ad-hoc invoice and attempts best-effort email delivery.
func (s *Server) CreateInvoice(ctx context.Context, req CreateInvoiceRequestObject) (CreateInvoiceResponseObject, error) {
	tid, ok := adminTenant(ctx)
	id, okI := auth.IdentityFrom(ctx)
	if !ok || !okI || req.Body == nil {
		return nil, errNoTenant
	}
	lines := make([]billing.ManualLine, 0, len(req.Body.Lines))
	for _, l := range req.Body.Lines {
		lines = append(lines, billing.ManualLine{
			Description: l.Description, AmountCents: l.AmountCents, GLCodeID: uuid.UUID(l.GlCodeId),
		})
	}
	inv, err := s.billing.CreateManualInvoice(ctx, tid, req.Body.HolderUserId, lines, strOrEmpty(req.Body.Memo), id.MembershipID)
	if errors.Is(err, billing.ErrBadInvoiceInput) {
		return CreateInvoice400Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	// Best-effort invoice email (the resend endpoint covers a failed send).
	_ = s.apps.SendInvoiceEmail(ctx, tid, inv.ID, hostFrom(ctx))
	return CreateInvoice200JSONResponse(invoiceToAPI(inv, true, s.cardsEnabled(ctx, tid))), nil
}

// ResendInvoice re-sends the invoice email to the holder (admin).
func (s *Server) ResendInvoice(ctx context.Context, req ResendInvoiceRequestObject) (ResendInvoiceResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	err := s.apps.SendInvoiceEmail(ctx, tid, req.Id, hostFrom(ctx))
	if errors.Is(err, billing.ErrInvoiceNotFound) {
		return ResendInvoice404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	return ResendInvoice204Response{}, nil
}

// VoidInvoice voids an invoice's owed lines (admin); paid lines block (→ 409).
func (s *Server) VoidInvoice(ctx context.Context, req VoidInvoiceRequestObject) (VoidInvoiceResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	err := s.billing.VoidInvoice(ctx, tid, req.Id)
	switch {
	case errors.Is(err, billing.ErrInvoiceNotFound):
		return VoidInvoice404Response{}, nil
	case errors.Is(err, billing.ErrInvoiceHasPayments):
		return VoidInvoice409Response{}, nil
	case errors.Is(err, billing.ErrCheckoutPending):
		return VoidInvoice409Response{}, nil
	case err != nil:
		return nil, err
	}
	return VoidInvoice204Response{}, nil
}

// RecordInvoicePayment records one offline payment settling every owed line (admin).
func (s *Server) RecordInvoicePayment(ctx context.Context, req RecordInvoicePaymentRequestObject) (RecordInvoicePaymentResponseObject, error) {
	tid, ok := adminTenant(ctx)
	id, okI := auth.IdentityFrom(ctx)
	if !ok || !okI || req.Body == nil {
		return nil, errNoTenant
	}
	amount := 0
	if req.Body.AmountCents != nil {
		amount = *req.Body.AmountCents
	}
	err := s.billing.RecordInvoicePayment(ctx, tid, req.Id, string(req.Body.Method), strOrEmpty(req.Body.Reference), id.MembershipID, amount)
	switch {
	case errors.Is(err, billing.ErrInvalidMethod):
		return RecordInvoicePayment400JSONResponse{Message: "Choose cash, check or other.", Field: fieldPtr("method")}, nil
	case errors.Is(err, billing.ErrPaymentTooLarge):
		return RecordInvoicePayment400JSONResponse{Message: "That is more than the invoice owes.", Field: fieldPtr("amountCents")}, nil
	case errors.Is(err, billing.ErrPaymentTooSmall):
		return RecordInvoicePayment400JSONResponse{Message: "A part-payment must be at least $1.00.", Field: fieldPtr("amountCents")}, nil
	case errors.Is(err, billing.ErrRemainderTooSmall):
		return RecordInvoicePayment400JSONResponse{Message: "That would leave less than $1.00 owed. Pay the whole balance instead.", Field: fieldPtr("amountCents")}, nil
	case errors.Is(err, billing.ErrInvoiceNotFound):
		return RecordInvoicePayment404Response{}, nil
	case errors.Is(err, billing.ErrNoOwedLines), errors.Is(err, billing.ErrCheckoutPending):
		return RecordInvoicePayment409Response{}, nil
	case err != nil:
		return nil, err
	}
	return RecordInvoicePayment204Response{}, nil
}

// cardsEnabled reports whether this municipality can accept cards right now (Stripe keys
// configured AND its connected account finished onboarding). Best-effort: any error reads
// as "no", which only ever hides the Pay-online button.
func (s *Server) cardsEnabled(ctx context.Context, tid uuid.UUID) bool {
	st, err := s.finance.Status(ctx, tid)
	return err == nil && st.Configured && st.CanAcceptPayments
}

// timePtrNonZero returns nil for the zero time, so an unknown date is omitted.
func timePtrNonZero(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}
