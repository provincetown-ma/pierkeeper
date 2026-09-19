package billing

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/pgerr"
)

var (
	// ErrInvoiceNotFound: unknown invoice id in this tenant (→ 404).
	ErrInvoiceNotFound = errors.New("invoice not found")
	// ErrNoOwedLines: record-payment on an invoice with nothing owed (→ 409).
	ErrNoOwedLines = errors.New("invoice has no owed lines")
	// ErrInvoiceHasPayments: void on an invoice with a paid line (→ 409; refund is slice 3).
	ErrInvoiceHasPayments = errors.New("invoice has paid lines")
	// ErrBadInvoiceInput: manual-invoice validation failure (→ 400).
	ErrBadInvoiceInput = errors.New("invalid invoice input")
)

// Invoice is the presentment grouping of charges. Reference is the display number
// ("2026-0042" — the applicationReference pattern); the UUID stays the routing key.
type Invoice struct {
	ID           uuid.UUID  `json:"id"`
	Number       int        `json:"number"`
	Reference    string     `json:"reference"`
	Status       string     `json:"status"`
	Memo         string     `json:"memo"`
	IssuedAt     time.Time  `json:"issuedAt"`
	PaidAt       *time.Time `json:"paidAt"`
	HolderUserID uuid.UUID  `json:"holderUserId"`
	HolderEmail  string     `json:"holderEmail"`
	HolderName   *string    `json:"holderName"`
	TotalCents   int        `json:"totalCents"`
	BalanceCents int        `json:"balanceCents"`
	Charges      []Charge   `json:"charges"` // populated on detail reads
}

// ManualLine is one HM-entered ad-hoc invoice line (becomes a kind='manual' charge).
type ManualLine struct {
	Description string
	AmountCents int
	GLCodeID    uuid.UUID
}

// InvoiceReference renders the human-readable per-tenant invoice number as
// "{issued_year}-{NNNN}". The sequence does NOT reset per year.
func InvoiceReference(issuedAt time.Time, n int) string {
	return fmt.Sprintf("%d-%04d", issuedAt.Year(), n)
}

// invoiceStatusFor derives the stored invoice status from its line statuses:
// all-void → void; no owed and ≥1 settled (paid/refunded) → paid; anything else
// (incl. no lines) → open. 'refunded' invoices are only ever written by the slice-3
// refund flow, never derived here.
func invoiceStatusFor(lineStatuses []string) string {
	if len(lineStatuses) == 0 {
		return "open"
	}
	owed, settled, void := 0, 0, 0
	for _, s := range lineStatuses {
		switch s {
		case "owed":
			owed++
		case "paid", "refunded":
			settled++
		case "void":
			void++
		}
	}
	switch {
	case void == len(lineStatuses):
		return "void"
	case owed == 0 && settled > 0:
		return "paid"
	default:
		return "open"
	}
}

// CreateInvoiceTx creates one invoice wrapping the given (already-inserted) charges,
// inside the CALLER'S tenant tx — the lifecycle raise sites (grant/renewal/waitlist)
// and the manual-invoice flow both go through here so numbering lives in one place.
// createdBy nil = system-generated. Returns the invoice id + display reference.
func CreateInvoiceTx(ctx context.Context, q *gen.Queries, tenantID, holderID uuid.UUID, chargeIDs []uuid.UUID, memo string, createdBy *uuid.UUID) (uuid.UUID, string, error) {
	n, err := q.NextInvoiceNumber(ctx)
	if err != nil {
		return uuid.Nil, "", err
	}
	row, err := q.CreateInvoice(ctx, gen.CreateInvoiceParams{
		TenantID: tenantID, InvoiceNumber: n, HolderUserID: holderID,
		Memo: memo, CreatedByUserID: pgUUID(createdBy),
	})
	if err != nil {
		return uuid.Nil, "", err
	}
	for _, cid := range chargeIDs {
		if err := q.AttachChargeToInvoice(ctx, gen.AttachChargeToInvoiceParams{
			ID: cid, InvoiceID: pgUUID(&row.ID),
		}); err != nil {
			return uuid.Nil, "", err
		}
	}
	return row.ID, InvoiceReference(row.IssuedAt.Time, int(row.InvoiceNumber)), nil
}

// SyncInvoiceStatusTx recomputes + stores an invoice's status from its lines. Safe to
// call with uuid.Nil (no-op — e.g. a charge that never got an invoice). Runs in the
// caller's tx; exported for the applications lifecycle (void paths).
func SyncInvoiceStatusTx(ctx context.Context, q *gen.Queries, invoiceID uuid.UUID) error {
	if invoiceID == uuid.Nil {
		return nil
	}
	lines, err := q.ListChargesForInvoice(ctx, pgUUID(&invoiceID))
	if err != nil {
		return err
	}
	statuses := make([]string, 0, len(lines))
	for _, l := range lines {
		statuses = append(statuses, l.Status)
	}
	return q.SetInvoiceStatus(ctx, gen.SetInvoiceStatusParams{ID: invoiceID, Status: invoiceStatusFor(statuses)})
}

// --- service reads/mutations ---

// invoiceChargesToDTO maps invoice line rows to the shared Charge DTO.
func invoiceChargesToDTO(rows []gen.ListChargesForInvoiceRow) ([]Charge, int, int) {
	out := make([]Charge, 0, len(rows))
	total, balance := 0, 0
	for _, r := range rows {
		if r.Status != "void" {
			total += int(r.AmountCents)
		}
		if r.Status == "owed" {
			balance += int(r.AmountCents)
		}
		out = append(out, Charge{
			ID: r.ID, Kind: r.Kind, Description: r.Description, AmountCents: int(r.AmountCents),
			GLCode: r.GlCode, Status: r.Status, Method: r.Method, Reference: r.Reference,
			PaidAt: tsPtr(r.PaidAt), PermitID: uuidPtr(r.PermitID), ApplicationID: uuidPtr(r.ApplicationID),
			InvoiceID: uuidPtr(r.InvoiceID), PaymentID: uuidPtr(r.PaymentID), CreatedAt: r.CreatedAt.Time,
		})
	}
	return out, total, balance
}

// GetInvoiceDetail loads an invoice + its lines (totals computed from the lines).
// Unknown id → ErrInvoiceNotFound. Authorization (holder-or-admin) is the handler's job.
func (s *Service) GetInvoiceDetail(ctx context.Context, tid, id uuid.UUID) (Invoice, error) {
	var out Invoice
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		r, e := q.GetInvoice(ctx, id)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrInvoiceNotFound
		}
		if e != nil {
			return e
		}
		lines, e := q.ListChargesForInvoice(ctx, pgUUID(&id))
		if e != nil {
			return e
		}
		charges, total, balance := invoiceChargesToDTO(lines)
		out = Invoice{
			ID: r.ID, Number: int(r.InvoiceNumber), Reference: InvoiceReference(r.IssuedAt.Time, int(r.InvoiceNumber)),
			Status: r.Status, Memo: r.Memo, IssuedAt: r.IssuedAt.Time, PaidAt: tsPtr(r.PaidAt),
			HolderUserID: r.HolderUserID, HolderEmail: r.HolderEmail, HolderName: r.HolderName,
			TotalCents: total, BalanceCents: balance, Charges: charges,
		}
		return nil
	})
	return out, err
}

// ListInvoices returns every invoice for the tenant (admin), optional status filter.
func (s *Service) ListInvoices(ctx context.Context, tid uuid.UUID, status *string) ([]Invoice, error) {
	out := []Invoice{}
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListInvoicesForTenant(ctx, status)
		if e != nil {
			return e
		}
		for _, r := range rows {
			out = append(out, Invoice{
				ID: r.ID, Number: int(r.InvoiceNumber), Reference: InvoiceReference(r.IssuedAt.Time, int(r.InvoiceNumber)),
				Status: r.Status, Memo: r.Memo, IssuedAt: r.IssuedAt.Time, PaidAt: tsPtr(r.PaidAt),
				HolderUserID: r.HolderUserID, HolderEmail: r.HolderEmail, HolderName: r.HolderName,
				TotalCents: int(r.TotalCents), BalanceCents: int(r.BalanceCents), Charges: []Charge{},
			})
		}
		return nil
	})
	return out, err
}

// ListMyInvoices returns the holder's invoices (no holder join — it's the caller).
func (s *Service) ListMyInvoices(ctx context.Context, tid, holder uuid.UUID) ([]Invoice, error) {
	out := []Invoice{}
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListInvoicesByHolder(ctx, holder)
		if e != nil {
			return e
		}
		for _, r := range rows {
			out = append(out, Invoice{
				ID: r.ID, Number: int(r.InvoiceNumber), Reference: InvoiceReference(r.IssuedAt.Time, int(r.InvoiceNumber)),
				Status: r.Status, Memo: r.Memo, IssuedAt: r.IssuedAt.Time, PaidAt: tsPtr(r.PaidAt),
				HolderUserID: holder,
				TotalCents:   int(r.TotalCents), BalanceCents: int(r.BalanceCents), Charges: []Charge{},
			})
		}
		return nil
	})
	return out, err
}

// CreateManualInvoice creates an HM ad-hoc invoice: one kind='manual' charge per line
// (gl_code = the registry entry's code text — the snapshot rule), wrapped via
// CreateInvoiceTx (createdBy = the acting admin). Validation → ErrBadInvoiceInput.
func (s *Service) CreateManualInvoice(ctx context.Context, tid, holderID uuid.UUID, lines []ManualLine, memo string, adminID uuid.UUID) (Invoice, error) {
	if len(lines) == 0 {
		return Invoice{}, ErrBadInvoiceInput
	}
	for _, l := range lines {
		if l.Description == "" || l.AmountCents <= 0 || l.GLCodeID == uuid.Nil {
			return Invoice{}, ErrBadInvoiceInput
		}
	}
	var invoiceID uuid.UUID
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		chargeIDs := make([]uuid.UUID, 0, len(lines))
		for _, l := range lines {
			gl, e := q.GetGLCode(ctx, l.GLCodeID)
			if errors.Is(e, pgx.ErrNoRows) {
				return ErrBadInvoiceInput
			}
			if e != nil {
				return e
			}
			cid, e := q.CreateCharge(ctx, gen.CreateChargeParams{
				TenantID: tid, HolderUserID: holderID, Kind: "manual",
				Description: l.Description, AmountCents: int32(l.AmountCents), GlCode: gl.Code,
			})
			if e != nil {
				return e
			}
			chargeIDs = append(chargeIDs, cid)
		}
		id, _, e := CreateInvoiceTx(ctx, q, tid, holderID, chargeIDs, memo, &adminID)
		if e != nil {
			return e
		}
		invoiceID = id
		return nil
	})
	// An unknown holder (not a member of this tenant) trips the charges FK/RLS.
	if pgerr.IsForeignKeyViolation(err) {
		return Invoice{}, ErrBadInvoiceInput
	}
	if err != nil {
		return Invoice{}, err
	}
	return s.GetInvoiceDetail(ctx, tid, invoiceID)
}

// VoidInvoice voids an invoice's owed lines; any PAID line blocks it (refund is
// slice 3). Unknown id → ErrInvoiceNotFound.
func (s *Service) VoidInvoice(ctx context.Context, tid, id uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		if _, e := q.GetInvoice(ctx, id); errors.Is(e, pgx.ErrNoRows) {
			return ErrInvoiceNotFound
		} else if e != nil {
			return e
		}
		lines, e := q.ListChargesForInvoice(ctx, pgUUID(&id))
		if e != nil {
			return e
		}
		for _, l := range lines {
			if l.Status == "paid" || l.Status == "refunded" {
				return ErrInvoiceHasPayments
			}
		}
		if e := q.VoidInvoiceCharges(ctx, pgUUID(&id)); e != nil {
			return e
		}
		return SyncInvoiceStatusTx(ctx, q, id)
	})
}

// RecordInvoicePayment records ONE offline payment settling every owed line of the
// invoice: a payments row (succeeded), lines → paid (+payment_id), invoice → paid.
func (s *Service) RecordInvoicePayment(ctx context.Context, tid, id uuid.UUID, method, reference string, adminID uuid.UUID) error {
	switch method {
	case "cash", "check", "other":
	default:
		return ErrInvalidMethod
	}
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		inv, e := q.GetInvoice(ctx, id)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrInvoiceNotFound
		}
		if e != nil {
			return e
		}
		lines, e := q.ListChargesForInvoice(ctx, pgUUID(&id))
		if e != nil {
			return e
		}
		owed := 0
		for _, l := range lines {
			if l.Status == "owed" {
				owed += int(l.AmountCents)
			}
		}
		if owed == 0 {
			return ErrNoOwedLines
		}
		payID, e := q.CreatePayment(ctx, gen.CreatePaymentParams{
			TenantID: tid, HolderUserID: inv.HolderUserID, AmountCents: int32(owed),
			Method: method, Reference: reference, RecordedBy: pgUUID(&adminID),
		})
		if e != nil {
			return e
		}
		if e := q.MarkInvoiceChargesPaid(ctx, gen.MarkInvoiceChargesPaidParams{
			InvoiceID: pgUUID(&id), Method: method, Reference: reference,
			PaymentID: pgUUID(&payID), RecordedBy: pgUUID(&adminID),
		}); e != nil {
			return e
		}
		return SyncInvoiceStatusTx(ctx, q, id)
	})
}
