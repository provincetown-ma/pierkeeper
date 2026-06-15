package applications

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// Billing periods a permit type can declare (mirrors permit_types.billing_period).
const (
	periodOneTime  = "one_time"
	periodDaily    = "daily"
	periodWeekly   = "weekly"
	periodMonthly  = "monthly"
	periodSeasonal = "seasonal"
	periodAnnual   = "annual"
)

// addPeriod returns the validity end for a permit issued on `today` for the given
// billing period. one_time has no end (the bool is false → NULL period_end).
// Calendar-correct month/year math via AddDate; seasonal ≈ +6 months (kept simple).
func addPeriod(today time.Time, billingPeriod string) (time.Time, bool) {
	switch billingPeriod {
	case periodDaily:
		return today.AddDate(0, 0, 1), true
	case periodWeekly:
		return today.AddDate(0, 0, 7), true
	case periodMonthly:
		return today.AddDate(0, 1, 0), true
	case periodSeasonal:
		return today.AddDate(0, 6, 0), true
	case periodAnnual:
		return today.AddDate(1, 0, 0), true
	case periodOneTime:
		fallthrough
	default:
		return time.Time{}, false
	}
}

// pgDate wraps a time.Time as a valid pgtype.Date (date-only).
func pgDate(t time.Time) pgtype.Date {
	return pgtype.Date{Time: t, Valid: true}
}

// grantPermit inserts the granted permit instance for an application being granted.
// It runs inside the grant transaction (q is the tx-scoped Queries) so the insert is
// atomic with the status flip + mooring/spot side-effects. permitNumber comes from the
// HM's grant decision (opts) and is the same number snapshotted onto the mooring (if any).
// mooringID is non-nil for spatial_mode='mooring'. spotID is the permit_spot to occupy for
// spatial_mode='spots'; nil → fall back to the application's own permit_spot_id (the spot it
// picked at submit). A waitlisted spots-application with no chosen spot is auto-assigned an
// available spot at grant, passed here as spotID. conditional marks the permit as granted
// while the holder's required applicant profile was incomplete (it auto-clears on completion).
// fieldValues holds the merged jsonb (applicant values + the HM-assigned values filled at
// grant) to stamp onto the granted permit's field_values.
func (s *Service) grantPermit(ctx context.Context, q *gen.Queries, tid uuid.UUID, app gen.GetApplicationForAdminRow, billingPeriod, permitNumber string, mooringID, spotID *uuid.UUID, conditional bool, fieldValues []byte) (uuid.UUID, error) {
	today := time.Now().UTC()
	start := pgDate(today)
	end := pgtype.Date{} // NULL unless the period has a defined length
	if e, ok := addPeriod(today, billingPeriod); ok {
		end = pgDate(e)
	}

	// Default the occupied spot to the application's own choice; an auto-assigned spot
	// (spotID) overrides it on the waitlist-grant path.
	permitSpot := app.PermitSpotID
	if spotID != nil {
		permitSpot = pgUUID(spotID)
	}

	return q.CreatePermit(ctx, gen.CreatePermitParams{
		TenantID:      tid,
		PermitTypeID:  app.PermitTypeID,
		ApplicationID: pgtype.UUID{Bytes: app.ID, Valid: true},
		HolderUserID:  app.UserID,
		PermitNumber:  permitNumber,
		Status:        "active",
		PeriodStart:   start,
		PeriodEnd:     end,
		FieldValues:   fieldValues,
		MooringID:     pgUUID(mooringID),
		PermitSpotID:  permitSpot,
		Conditional:   conditional,
	})
}
