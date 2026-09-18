package api

import (
	"context"
	"errors"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// ---- service <-> API mapping ----

func invoiceToAPI(inv billing.Invoice, includeHolder bool) Invoice {
	out := Invoice{
		Id: inv.ID, Reference: inv.Reference, Status: InvoiceStatus(inv.Status), Memo: inv.Memo,
		IssuedAt: inv.IssuedAt, PaidAt: inv.PaidAt,
		TotalCents: inv.TotalCents, BalanceCents: inv.BalanceCents,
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
	out := make([]Invoice, 0, len(rows))
	for _, inv := range rows {
		out = append(out, invoiceToAPI(inv, false))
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
	return GetInvoice200JSONResponse(invoiceToAPI(inv, true)), nil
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
	rows, err := s.billing.ListInvoices(ctx, tid, status)
	if err != nil {
		return nil, err
	}
	out := make([]Invoice, 0, len(rows))
	for _, inv := range rows {
		out = append(out, invoiceToAPI(inv, true))
	}
	return ListInvoices200JSONResponse(out), nil
}

// CreateInvoice creates + emails a manual/ad-hoc invoice (admin).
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
	return CreateInvoice200JSONResponse(invoiceToAPI(inv, true)), nil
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
	err := s.billing.RecordInvoicePayment(ctx, tid, req.Id, string(req.Body.Method), strOrEmpty(req.Body.Reference), id.MembershipID)
	switch {
	case errors.Is(err, billing.ErrInvalidMethod):
		return RecordInvoicePayment400Response{}, nil
	case errors.Is(err, billing.ErrInvoiceNotFound):
		return RecordInvoicePayment404Response{}, nil
	case errors.Is(err, billing.ErrNoOwedLines):
		return RecordInvoicePayment409Response{}, nil
	case err != nil:
		return nil, err
	}
	return RecordInvoicePayment204Response{}, nil
}
