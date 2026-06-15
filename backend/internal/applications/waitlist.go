package applications

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// raiseWaitlistFee creates the offline waitlist-fee charge (status 'owed') for an application
// joining a permit type's waitlist, if the type charges one (waitlist_fee_cents > 0). It runs
// inside the caller's tx (q is tx-scoped) so the charge is atomic with the waitlist flip. The
// charge references the application; permit_id is left null. No-op when the fee is 0.
func (s *Service) raiseWaitlistFee(ctx context.Context, q *gen.Queries, tid, appID, permitTypeID, holderID uuid.UUID) error {
	fee, e := q.GetPermitTypeWaitlistFee(ctx, permitTypeID)
	if e != nil {
		return e
	}
	if fee.WaitlistFeeCents <= 0 {
		return nil
	}
	_, e = q.CreateCharge(ctx, gen.CreateChargeParams{
		TenantID:      tid,
		HolderUserID:  holderID,
		Kind:          "waitlist_fee",
		ApplicationID: pgUUID(&appID),
		Description:   fee.Name + " waitlist fee",
		AmountCents:   fee.WaitlistFeeCents,
		GlCode:        fee.GlCode,
	})
	return e
}

// Waitlist (HM) moves a submitted/under_review application onto the permit type's waitlist
// and opens the type's waitlist flag (so subsequent NEW applications auto-waitlist — B1).
// waitlisted_at is (re)stamped now() so the app joins the back of the line. There is NO
// retroactive sweep of other submitted apps — only this one moves.
// host conforms to the adminAppTransition fn signature; Waitlist never grants, so it's
// unused (no granted permit link).
func (s *Service) Waitlist(ctx context.Context, tenantID, appID, admin uuid.UUID, host, note string) error {
	_ = host
	var toEmail, typeName string
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		app, e := q.GetApplicationForAdmin(ctx, appID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrBadRequest
		} else if e != nil {
			return e
		}
		if !CanTransition(app.Status, StatusWaitlisted) {
			return ErrIllegalTransition
		}
		toEmail = app.ApplicantEmail
		typeName = app.PermitTypeName
		if e := q.SetWaitlisted(ctx, appID); e != nil {
			return e
		}
		if e := q.OpenWaitlistForApplication(ctx, appID); e != nil {
			return e
		}
		// First entry onto the waitlist raises the type's waitlist fee (if any).
		if e := s.raiseWaitlistFee(ctx, q, tenantID, appID, app.PermitTypeID, app.UserID); e != nil {
			return e
		}
		from := app.Status
		return q.InsertApplicationEvent(ctx, gen.InsertApplicationEventParams{
			TenantID: tenantID, ApplicationID: appID, FromStatus: &from, ToStatus: StatusWaitlisted,
			ActorUserID: pgUUID(&admin), ActorKind: "admin", Note: note,
		})
	})
	if err != nil {
		return err
	}
	s.sendStatus(ctx, tenantID, toEmail, StatusWaitlisted, typeName, "", uuid.Nil)
	return nil
}

// Offer (HM) offers the open spot to a waitlisted application (waitlisted → offered) and
// emails the applicant to accept or decline.
func (s *Service) Offer(ctx context.Context, tenantID, appID, admin uuid.UUID) error {
	var toEmail, typeName string
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		em, tn, e := s.offerTx(ctx, q, tenantID, appID, &admin, "admin")
		toEmail, typeName = em, tn
		return e
	})
	if err != nil {
		return err
	}
	s.sendStatus(ctx, tenantID, toEmail, StatusOffered, typeName, "", uuid.Nil)
	return nil
}

// OfferNext (HM) offers the open spot to the top WAITLISTED application for a permit type.
// No-op (nil) when the waitlist is empty. Used both by the admin "offer next" action and by
// auto-advance after a decline.
func (s *Service) OfferNext(ctx context.Context, tenantID, permitTypeID, admin uuid.UUID) error {
	var toEmail, typeName string
	var offered bool
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		em, tn, ok, e := s.offerTopWaitlisted(ctx, q, tenantID, permitTypeID, &admin, "admin")
		if e != nil {
			return e
		}
		toEmail, typeName, offered = em, tn, ok
		return nil
	})
	if err != nil {
		return err
	}
	if offered {
		s.sendStatus(ctx, tenantID, toEmail, StatusOffered, typeName, "", uuid.Nil)
	}
	return nil
}

// offerTx flips one waitlisted application to offered inside an existing tx and records the
// event. actor is nil for a system-driven auto-offer (actor_user_id NULL, actorKind
// 'system'); otherwise the admin's id with actorKind 'admin'. Returns the applicant email +
// type name so the caller can email after commit.
func (s *Service) offerTx(ctx context.Context, q *gen.Queries, tenantID, appID uuid.UUID, actor *uuid.UUID, actorKind string) (toEmail, typeName string, err error) {
	app, e := q.GetApplicationForAdmin(ctx, appID)
	if errors.Is(e, pgx.ErrNoRows) {
		return "", "", ErrBadRequest
	} else if e != nil {
		return "", "", e
	}
	if !CanTransition(app.Status, StatusOffered) {
		return "", "", ErrIllegalTransition
	}
	if e := q.SetApplicationStatus(ctx, gen.SetApplicationStatusParams{ID: appID, Status: StatusOffered}); e != nil {
		return "", "", e
	}
	from := app.Status
	if e := q.InsertApplicationEvent(ctx, gen.InsertApplicationEventParams{
		TenantID: tenantID, ApplicationID: appID, FromStatus: &from, ToStatus: StatusOffered,
		ActorUserID: pgUUID(actor), ActorKind: actorKind,
	}); e != nil {
		return "", "", e
	}
	return app.ApplicantEmail, app.PermitTypeName, nil
}

// offerTopWaitlisted offers the next WAITLISTED applicant for typeID within the caller's tx.
// Returns offered=false (no error) when the waitlist is empty (the caller treats this as a
// no-op). On a successful offer it returns the applicant email + permit-type name so the
// caller can email after commit. actor is nil for a system-driven offer (auto-advance /
// revoke) and the admin's id for an HM-driven "offer next"; actorKind is paired accordingly.
func (s *Service) offerTopWaitlisted(ctx context.Context, q *gen.Queries, tenantID, typeID uuid.UUID, actor *uuid.UUID, actorKind string) (email, typeName string, offered bool, err error) {
	nextID, e := q.NextWaitlisted(ctx, typeID)
	if errors.Is(e, pgx.ErrNoRows) {
		return "", "", false, nil // empty waitlist → no-op
	} else if e != nil {
		return "", "", false, e
	}
	em, tn, e := s.offerTx(ctx, q, tenantID, nextID, actor, actorKind)
	if e != nil {
		return "", "", false, e
	}
	return em, tn, true, nil
}

// AcceptOffer (applicant) accepts the offered spot. For a mooring type the application goes
// to `approved` (the HM finalizes placement + permit number in the workspace); for any other
// spatial mode it goes straight to `granted` (which mints the permit). Position-holding ends.
func (s *Service) AcceptOffer(ctx context.Context, tenantID, appID, userID uuid.UUID, host string) error {
	if err := s.requireOwner(ctx, tenantID, appID, userID); err != nil {
		return err
	}
	// Resolve the target status from the type's spatial mode before transitioning.
	var to string
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		app, e := q.GetApplicationForAdmin(ctx, appID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrBadRequest
		} else if e != nil {
			return e
		}
		gi, e := q.GetPermitTypeGrantInfo(ctx, app.PermitTypeID)
		if e != nil {
			return e
		}
		if gi.SpatialMode == spatialMooring {
			to = StatusApproved
		} else {
			to = StatusGranted
		}
		return nil
	})
	if err != nil {
		return err
	}
	// transition handles the granted side-effects (grantPermit) + event + email atomically.
	return s.transition(ctx, tenantID, appID, to, userID, "", "applicant", host, nil)
}

// DeclineOffer (applicant) declines the offered spot. If stay is true the application returns
// to `waitlisted` WITHOUT touching waitlisted_at (so its FIFO position is preserved); else it
// is withdrawn. EITHER WAY the spot auto-advances to the next waitlisted applicant (offered +
// emailed) in the SAME transaction.
func (s *Service) DeclineOffer(ctx context.Context, tenantID, appID, userID uuid.UUID, stay bool) error {
	if err := s.requireOwner(ctx, tenantID, appID, userID); err != nil {
		return err
	}
	to := StatusWithdrawn
	if stay {
		to = StatusWaitlisted
	}
	var nextEmail, nextType string
	var nextOffered bool
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		app, e := q.GetApplicationForAdmin(ctx, appID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrBadRequest
		} else if e != nil {
			return e
		}
		if !CanTransition(app.Status, to) {
			return ErrIllegalTransition
		}
		permitTypeID := app.PermitTypeID

		// Auto-advance BEFORE flipping this app: offer the open spot to the next waitlisted
		// applicant (system actor). NextWaitlisted only selects status='waitlisted', and this
		// app is still 'offered' here — so even a decline-to-stay (which would make this app
		// waitlisted again) can't re-offer itself.
		em, tn, ok, e := s.offerTopWaitlisted(ctx, q, tenantID, permitTypeID, nil, "system")
		if e != nil {
			return e
		}
		nextEmail, nextType, nextOffered = em, tn, ok

		// Status-only update. For stay this is critical: SetApplicationStatus does NOT touch
		// waitlisted_at, so the original timestamp (and thus FIFO position) is preserved —
		// unlike SetWaitlisted which would restamp it to now().
		if e := q.SetApplicationStatus(ctx, gen.SetApplicationStatusParams{ID: appID, Status: to}); e != nil {
			return e
		}
		// Declining to leave (stay=false → withdrawn) voids any still-owed waitlist fee;
		// declining-to-stay keeps the application waitlisted, so its fee stays owed.
		if !stay {
			if e := q.VoidOwedWaitlistChargesForApplication(ctx, pgUUID(&appID)); e != nil {
				return e
			}
		}
		from := app.Status
		return q.InsertApplicationEvent(ctx, gen.InsertApplicationEventParams{
			TenantID: tenantID, ApplicationID: appID, FromStatus: &from, ToStatus: to,
			ActorUserID: pgUUID(&userID), ActorKind: "applicant",
		})
	})
	if err != nil {
		return err
	}
	if nextOffered {
		s.sendStatus(ctx, tenantID, nextEmail, StatusOffered, nextType, "", uuid.Nil)
	}
	return nil
}

// WaitlistEntry is one row of a permit type's ordered waitlist (admin view).
type WaitlistEntry struct {
	ID           uuid.UUID `json:"id"`
	Status       string    `json:"status"`
	Position     int       `json:"position"`
	Email        string    `json:"email"`
	DisplayName  *string   `json:"displayName"`
	WaitlistedAt string    `json:"waitlistedAt"` // RFC3339, or "" if unset
}

// ListWaitlist returns the FIFO-ordered waitlist for a permit type (admin view).
func (s *Service) ListWaitlist(ctx context.Context, tenantID, permitTypeID uuid.UUID) ([]WaitlistEntry, error) {
	var out []WaitlistEntry
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		rows, e := q.ListWaitlistForType(ctx, permitTypeID)
		if e != nil {
			return e
		}
		for _, r := range rows {
			at := ""
			if r.WaitlistedAt.Valid {
				at = r.WaitlistedAt.Time.UTC().Format("2006-01-02T15:04:05Z07:00")
			}
			out = append(out, WaitlistEntry{
				ID: r.ID, Status: r.Status, Position: int(r.Position),
				Email: r.Email, DisplayName: r.DisplayName, WaitlistedAt: at,
			})
		}
		return nil
	})
	return out, err
}

// waitlistInfo returns the FIFO position + size for an application, but only when its status
// places it on the waitlist (waitlisted/offered); otherwise both are nil. Callers populate
// the DTO's WaitlistPosition/WaitlistSize from this.
func waitlistInfo(ctx context.Context, q *gen.Queries, appID uuid.UUID, status string) (*int, *int) {
	if status != StatusWaitlisted && status != StatusOffered {
		return nil, nil
	}
	row, err := q.WaitlistPosition(ctx, appID)
	if err != nil {
		return nil, nil
	}
	pos := int(row.Pos)
	sz := int(row.Sz)
	return &pos, &sz
}
