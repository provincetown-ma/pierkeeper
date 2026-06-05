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
// mooringID is non-nil for spatial_mode='mooring'; the application's permit_spot_id is
// used for spatial_mode='spots'.
func (s *Service) grantPermit(ctx context.Context, q *gen.Queries, tid uuid.UUID, app gen.GetApplicationForAdminRow, billingPeriod, permitNumber string, mooringID *uuid.UUID) (uuid.UUID, error) {
	today := time.Now().UTC()
	start := pgDate(today)
	end := pgtype.Date{} // NULL unless the period has a defined length
	if e, ok := addPeriod(today, billingPeriod); ok {
		end = pgDate(e)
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
		FieldValues:   app.FieldValues,
		MooringID:     pgUUID(mooringID),
		PermitSpotID:  app.PermitSpotID,
	})
}
