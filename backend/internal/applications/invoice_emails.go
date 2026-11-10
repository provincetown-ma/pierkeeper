package applications

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// InvoiceEmail is one email that delivered an invoice, with what the provider reported.
type InvoiceEmail struct {
	ID          uuid.UUID
	Kind        string // invoice | welcome
	To          string
	SentAt      time.Time
	Tracked     bool // the provider reports delivery and opens (false: dev mail, or a claim link)
	DeliveredAt *time.Time
	OpenedAt    *time.Time
	OpenCount   int
	ClickedAt   *time.Time
	BouncedAt   *time.Time
}

// LastInvoiceEmail is when an invoice was last emailed, for the admin invoice list.
type LastInvoiceEmail struct {
	SentAt      time.Time
	DeliveredAt *time.Time
	OpenedAt    *time.Time
	BouncedAt   *time.Time
}

// InvoiceEmails lists every email that delivered one invoice, oldest first.
func (s *Service) InvoiceEmails(ctx context.Context, tenantID, invoiceID uuid.UUID) ([]InvoiceEmail, error) {
	var out []InvoiceEmail
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		rows, e := q.ListEmailMessagesForInvoice(ctx, pgUUID(&invoiceID))
		if e != nil {
			return e
		}
		for _, r := range rows {
			out = append(out, InvoiceEmail{
				ID: r.ID, Kind: r.Kind, To: r.RecipientEmail, SentAt: r.CreatedAt.Time,
				Tracked:     r.ProviderMessageID != nil && *r.ProviderMessageID != "" && r.Kind != "welcome",
				DeliveredAt: tsPtr(r.DeliveredAt), OpenedAt: tsPtr(r.FirstOpenedAt), OpenCount: int(r.OpenCount),
				ClickedAt: tsPtr(r.FirstClickedAt), BouncedAt: tsPtr(r.BouncedAt),
			})
		}
		return nil
	})
	return out, err
}

// LastInvoiceEmails maps each of the tenant's emailed invoices to its newest email.
func (s *Service) LastInvoiceEmails(ctx context.Context, tenantID uuid.UUID) (map[uuid.UUID]LastInvoiceEmail, error) {
	out := map[uuid.UUID]LastInvoiceEmail{}
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		rows, e := q.LastEmailForInvoices(ctx)
		if e != nil {
			return e
		}
		for _, r := range rows {
			out[r.InvoiceID] = LastInvoiceEmail{SentAt: r.CreatedAt.Time, DeliveredAt: tsPtr(r.DeliveredAt), OpenedAt: tsPtr(r.FirstOpenedAt), BouncedAt: tsPtr(r.BouncedAt)}
		}
		return nil
	})
	return out, err
}

// SendOpenInvoicesResult is what a send to every open invoice did.
type SendOpenInvoicesResult struct {
	Sent    int
	Skipped int // emailed within the skip window
	// NotEmailed counts the open invoices of a person with no email address.
	NotEmailed int
}

// SendOpenInvoices emails every open invoice that still has money due, with the same optional
// note on each. An invoice emailed within the last skipWithinDays days is skipped, so pressing
// the button twice does not email a person twice (0 = skip none).
// by is the admin who pressed the button (each email writes an invoice.emailed feed row).
func (s *Service) SendOpenInvoices(ctx context.Context, tenantID, by uuid.UUID, base, note string, skipWithinDays int, now time.Time) (SendOpenInvoicesResult, error) {
	var res SendOpenInvoicesResult
	open := "open"
	invs, err := s.billing.ListInvoices(ctx, tenantID, &open, nil)
	if err != nil {
		return res, err
	}
	last, err := s.LastInvoiceEmails(ctx, tenantID)
	if err != nil {
		return res, err
	}
	cutoff := now.AddDate(0, 0, -skipWithinDays)
	for _, inv := range invs {
		if inv.BalanceCents <= 0 {
			continue
		}
		if l, ok := last[inv.ID]; ok && skipWithinDays > 0 && l.SentAt.After(cutoff) {
			res.Skipped++
			continue
		}
		if err := s.SendInvoice(ctx, tenantID, inv.ID, base, note); errors.Is(err, ErrNoRecipient) {
			res.NotEmailed++
			continue
		} else if err != nil {
			return res, err
		}
		s.RecordInvoiceEmailed(ctx, tenantID, inv.ID, by, note)
		res.Sent++
	}
	return res, nil
}
