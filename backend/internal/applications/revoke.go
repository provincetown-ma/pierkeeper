package applications

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// RevokePermit (HM) revokes an active permit, freeing its slot/spot for reuse. When the
// permit's type has waitlist_auto_offer set, the freed spot is immediately offered to the
// top waitlisted applicant (system-driven, in the SAME tx); otherwise nothing further
// happens (the HM offers manually via "Offer to next"). Revoking an unknown permit →
// ErrNotFound (404); a non-active permit → ErrIllegalTransition (409).
func (s *Service) RevokePermit(ctx context.Context, tenantID, permitID, admin uuid.UUID) error {
	var nextEmail, nextType string
	var nextOffered bool
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		p, e := q.GetPermitForRevoke(ctx, permitID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrNotFound
		} else if e != nil {
			return e
		}
		if p.Status != "active" {
			return ErrIllegalTransition
		}
		if e := q.RevokePermit(ctx, permitID); e != nil {
			return e
		}

		// Auto-offer the freed slot to the next waitlisted applicant, if the type opts in.
		auto, e := q.GetPermitTypeWaitlistAutoOffer(ctx, p.PermitTypeID)
		if e != nil {
			return e
		}
		if !auto {
			return nil
		}
		nextID, e := q.NextWaitlisted(ctx, p.PermitTypeID)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil // empty waitlist → no-op
		} else if e != nil {
			return e
		}
		// System-driven offer (actor nil, kind 'system'), atomic with the revoke.
		em, tn, e := s.offerTx(ctx, q, tenantID, nextID, nil, "system")
		if e != nil {
			return e
		}
		nextEmail, nextType, nextOffered = em, tn, true
		return nil
	})
	if err != nil {
		return err
	}
	if nextOffered {
		s.sendStatus(ctx, tenantID, nextEmail, StatusOffered, nextType)
	}
	return nil
}
