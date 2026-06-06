// Package billing exposes the charges ledger: the per-tenant list of money owed/paid
// (permit fees, waitlist fees). The HM lists charges and records an offline payment
// (cash/check/other) or voids a charge; a boater sees their own charges + balance.
// Offline-only — no Stripe. Charges live in the tenant-scoped, RLS-forced `charges`
// table, so every method runs inside WithTenantTx.
package billing

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// ErrInvalidMethod is returned when RecordPayment is given a method outside the allowed set.
var ErrInvalidMethod = errors.New("invalid payment method")

type Service struct{ store *db.Store }

func NewService(store *db.Store) *Service { return &Service{store: store} }

// Charge is one ledger row: an amount owed (or already paid/void) by a holder.
type Charge struct {
	ID            uuid.UUID  `json:"id"`
	Kind          string     `json:"kind"`
	Description   string     `json:"description"`
	AmountCents   int        `json:"amountCents"`
	GLCode        string     `json:"glCode"`
	Status        string     `json:"status"`
	Method        string     `json:"method"`
	Reference     string     `json:"reference"`
	PaidAt        *time.Time `json:"paidAt"`
	PermitID      *uuid.UUID `json:"permitId"`
	ApplicationID *uuid.UUID `json:"applicationId"`
	CreatedAt     time.Time  `json:"createdAt"`
}

// List returns every charge for the tenant, optionally filtered by status (nil = all).
func (s *Service) List(ctx context.Context, tid uuid.UUID, status *string) ([]Charge, error) {
	var out []Charge
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListChargesForTenant(ctx, status)
		if e != nil {
			return e
		}
		out = make([]Charge, 0, len(rows))
		for _, r := range rows {
			out = append(out, Charge{
				ID: r.ID, Kind: r.Kind, Description: r.Description, AmountCents: int(r.AmountCents),
				GLCode: r.GlCode, Status: r.Status, Method: r.Method, Reference: r.Reference,
				PaidAt: tsPtr(r.PaidAt), PermitID: uuidPtr(r.PermitID), ApplicationID: uuidPtr(r.ApplicationID),
				CreatedAt: r.CreatedAt.Time,
			})
		}
		return nil
	})
	return out, err
}

// ListMine returns the charges belonging to a single holder (the authenticated boater).
func (s *Service) ListMine(ctx context.Context, tid, holder uuid.UUID) ([]Charge, error) {
	var out []Charge
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListChargesByHolder(ctx, holder)
		if e != nil {
			return e
		}
		out = make([]Charge, 0, len(rows))
		for _, r := range rows {
			out = append(out, Charge{
				ID: r.ID, Kind: r.Kind, Description: r.Description, AmountCents: int(r.AmountCents),
				GLCode: r.GlCode, Status: r.Status, Method: r.Method, Reference: r.Reference,
				PaidAt: tsPtr(r.PaidAt), PermitID: uuidPtr(r.PermitID), ApplicationID: uuidPtr(r.ApplicationID),
				CreatedAt: r.CreatedAt.Time,
			})
		}
		return nil
	})
	return out, err
}

// RecordPayment marks an owed charge as paid offline (cash/check/other), stamping the
// method, an optional reference, paid_at=now(), and the recording admin. The update is
// guarded to status='owed', so re-recording a paid/void charge is a safe no-op.
func (s *Service) RecordPayment(ctx context.Context, tid, id uuid.UUID, method, reference string, adminID uuid.UUID) error {
	switch method {
	case "cash", "check", "other":
	default:
		return ErrInvalidMethod
	}
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		return q.RecordChargePayment(ctx, gen.RecordChargePaymentParams{
			ID: id, Method: method, Reference: reference, RecordedBy: pgUUID(&adminID),
		})
	})
}

// Void cancels an owed charge (guarded to status='owed').
func (s *Service) Void(ctx context.Context, tid, id uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		return q.VoidCharge(ctx, id)
	})
}

// --- helpers ---

func pgUUID(p *uuid.UUID) pgtype.UUID {
	if p == nil {
		return pgtype.UUID{}
	}
	return pgtype.UUID{Bytes: *p, Valid: true}
}

func uuidPtr(u pgtype.UUID) *uuid.UUID {
	if !u.Valid {
		return nil
	}
	id := uuid.UUID(u.Bytes)
	return &id
}

func tsPtr(t pgtype.Timestamptz) *time.Time {
	if !t.Valid {
		return nil
	}
	v := t.Time
	return &v
}
