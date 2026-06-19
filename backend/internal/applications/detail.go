package applications

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/profile"
)

// ---------- detail DTOs (the rich admin application read) ----------

// AdminApplicationDetail is the consolidated HM application view: the application + the
// applicant account + the FULL linked vessel (incl. insurance) + the event/audit history +
// the HM↔applicant message thread.
type AdminApplicationDetail struct {
	Application
	PermitNumber   string
	CreatedAt      time.Time
	Applicant      ApplicantSummary
	Vessel         *VesselDetail // nil when the application has no linked vessel_id
	VesselSnapshot VesselSnapshot
	Events         []ApplicationEventDTO
	Messages       []ApplicationMessageDTO
}

type ApplicantSummary struct {
	UserID          uuid.UUID
	DisplayName     *string
	Email           string
	Phone           string
	AccountStatus   string
	EmailVerified   bool
	CreatedAt       time.Time
	ProfileValues   map[string]any
	ProfileComplete bool
}

// VesselDetail is the applicant's chosen vessel, resolved from vessel_id (NOT the frozen
// application snapshot — that's VesselSnapshot).
type VesselDetail struct {
	ID          uuid.UUID
	Name        string
	TypeName    string
	LengthFt    float64
	Commercial  bool
	FieldValues map[string]any
	Insurance   *InsuranceDetail // nil when the vessel links no policy
}

type InsuranceDetail struct {
	ID            uuid.UUID
	InsuredName   string
	Provider      string
	PolicyNumber  string
	EffectiveDate *string // YYYY-MM-DD or nil
	ExpiryDate    *string
}

// VesselSnapshot is the frozen vessel info captured on the application at submit (what was
// submitted), independent of whether a first-class vessel was linked.
type VesselSnapshot struct {
	Name    string
	Type    string
	LoaFt   *float64
	DraftFt *float64
}

type ApplicationEventDTO struct {
	FromStatus *string
	ToStatus   string
	ActorKind  string
	ActorName  string // display name, email, or "system"
	Note       string
	CreatedAt  time.Time
}

type ApplicationMessageDTO struct {
	ID         *uuid.UUID
	AuthorRole string
	AuthorName string
	Body       string
	CreatedAt  time.Time
}

// GetDetail returns the rich AdminApplicationDetail for the approval workspace, or
// pgx.ErrNoRows when the application is absent (the handler maps that to 404). All reads
// run in one WithTenantTx (RLS scopes them to the tenant).
func (s *Service) GetDetail(ctx context.Context, tenantID, appID uuid.UUID) (AdminApplicationDetail, error) {
	var out AdminApplicationDetail
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		r, e := q.GetApplicationForAdmin(ctx, appID)
		if e != nil {
			return e // pgx.ErrNoRows bubbles up as the not-found signal
		}

		app := Application{
			ID: r.ID, Kind: derefStr(r.Kind), Status: r.Status,
			Reference: applicationReference(r.CreatedAt.Time, r.ApplicationNumber), Note: r.Note,
			PointJSON: r.PointJson, ProposedPoint: r.ProposedPointJson,
			MooringID: pgUUIDToStr(r.MooringID), PermitTypeName: r.PermitTypeName,
			FieldValues: decodeFieldValues(r.FieldValues),
		}
		app.WaitlistPosition, app.WaitlistSize = waitlistInfo(ctx, q, r.ID, r.Status)

		out = AdminApplicationDetail{
			Application:  app,
			PermitNumber: r.ProposedPermitNumber,
			CreatedAt:    r.CreatedAt.Time,
			Applicant: ApplicantSummary{
				UserID: r.UserID, DisplayName: r.ApplicantName, Email: r.ApplicantEmail,
				Phone: r.ApplicantPhone, AccountStatus: r.ApplicantAccountStatus,
				EmailVerified: r.ApplicantEmailVerifiedAt.Valid, CreatedAt: r.ApplicantCreatedAt.Time,
			},
			VesselSnapshot: VesselSnapshot{
				Name: r.VesselName, Type: r.VesselType,
				LoaFt: r.VesselLoaFt, DraftFt: r.VesselDraftFt,
			},
			Messages: []ApplicationMessageDTO{},
		}

		// Applicant profile values + completeness (against the tenant's required schema), for
		// the HM to see what's captured and whether a grant would be conditional. Read via the
		// shared tx-scoped queries.
		pschema, e := loadProfileSchema(ctx, q)
		if e != nil {
			return e
		}
		holderIdentity, e := holderIdentityID(ctx, q, r.UserID)
		if e != nil {
			return e
		}
		pvalues, e := loadProfileValues(ctx, q, holderIdentity)
		if e != nil {
			return e
		}
		out.Applicant.ProfileValues = pvalues
		out.Applicant.ProfileComplete = profile.ProfileComplete(pschema, pvalues)

		// Full linked vessel (when the application carries a vessel_id).
		if r.VesselID.Valid {
			vid := uuid.UUID(r.VesselID.Bytes)
			v, e := q.GetVesselForAdmin(ctx, vid)
			if e != nil && !errors.Is(e, pgx.ErrNoRows) {
				return e
			}
			if e == nil {
				vd := &VesselDetail{
					ID: v.ID, Name: v.Name, TypeName: v.TypeName, LengthFt: v.LengthFt,
					Commercial: v.Commercial, FieldValues: decodeFieldValues(v.FieldValues),
				}
				if v.InsurancePolicyID.Valid {
					pid := uuid.UUID(v.InsurancePolicyID.Bytes)
					p, e := q.GetInsurancePolicy(ctx, pid)
					if e != nil && !errors.Is(e, pgx.ErrNoRows) {
						return e
					}
					if e == nil {
						vd.Insurance = &InsuranceDetail{
							ID: p.ID, InsuredName: p.InsuredName, Provider: p.Provider,
							PolicyNumber:  p.PolicyNumber,
							EffectiveDate: dateStrPtr(p.EffectiveDate), ExpiryDate: dateStrPtr(p.ExpiryDate),
						}
					}
				}
				out.Vessel = vd
			}
		}

		// Event/audit history.
		evs, e := q.ListApplicationEvents(ctx, appID)
		if e != nil {
			return e
		}
		out.Events = make([]ApplicationEventDTO, 0, len(evs))
		for _, ev := range evs {
			out.Events = append(out.Events, ApplicationEventDTO{
				FromStatus: ev.FromStatus, ToStatus: ev.ToStatus, ActorKind: ev.ActorKind,
				ActorName: actorName(ev.ActorName, ev.ActorEmail), Note: ev.Note,
				CreatedAt: ev.CreatedAt.Time,
			})
		}

		// HM↔applicant message thread.
		msgs, e := loadMessages(ctx, q, appID)
		if e != nil {
			return e
		}
		out.Messages = msgs
		return nil
	})
	return out, err
}

// actorName prefers the display name, falls back to the email, else "system" (system events
// carry a NULL actor_user_id, so both are nil).
func actorName(name, email *string) string {
	if name != nil && *name != "" {
		return *name
	}
	if email != nil && *email != "" {
		return *email
	}
	return "system"
}

// dateStrPtr formats a nullable date column as YYYY-MM-DD, or nil when NULL.
func dateStrPtr(d pgtype.Date) *string {
	if !d.Valid {
		return nil
	}
	s := d.Time.Format("2006-01-02")
	return &s
}
