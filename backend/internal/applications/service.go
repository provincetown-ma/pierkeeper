package applications

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/spatial"
)

// Sentinel errors (handlers map these to status codes).
var (
	ErrBadRequest         = errors.New("bad request")
	ErrMooringUnavailable = errors.New("mooring is not available")
	ErrNotOwner           = errors.New("not the applicant")
	ErrIllegalTransition  = errors.New("illegal status transition")
)

// ErrInvalidPlacement carries the placement reason codes (→ 422).
type ErrInvalidPlacement struct{ Reasons []string }

func (e ErrInvalidPlacement) Error() string { return fmt.Sprintf("invalid placement: %v", e.Reasons) }

// Service owns the application lifecycle. Email is best-effort; ResetLink builds the
// claim URL for new unclaimed applicants.
type Service struct {
	store     *db.Store
	mailer    auth.Mailer
	resetLink func(host string) string
}

func NewService(store *db.Store, mailer auth.Mailer, resetLink func(host string) string) *Service {
	return &Service{store: store, mailer: mailer, resetLink: resetLink}
}

type SubmitInput struct {
	Kind           string
	Point          *string // GeoJSON Point text (point/claim_box)
	ClaimBoxID     *uuid.UUID
	MooringID      *uuid.UUID
	Note           string
	ApplicantEmail string
	ApplicantName  string
	AuthedUserID   *uuid.UUID // set when the request is authenticated
	Host           string     // for the email link
}

// Submit creates an application atomically: resolve/create the applicant, validate
// placement, flip a claim_existing target, and write the application + event — all in
// ONE transaction. Returns the new application id and whether a new account was made.
func (s *Service) Submit(ctx context.Context, tenantID uuid.UUID, in SubmitInput) (uuid.UUID, bool, error) {
	var appID uuid.UUID
	var created bool
	var toEmail string

	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		// 1. resolve applicant
		var userID uuid.UUID
		if in.AuthedUserID != nil {
			userID = *in.AuthedUserID
		} else {
			if in.ApplicantEmail == "" {
				return ErrBadRequest
			}
			toEmail = in.ApplicantEmail
			u, e := q.GetUserByEmail(ctx, in.ApplicantEmail)
			if e == nil {
				userID = u.ID
			} else if errors.Is(e, pgx.ErrNoRows) {
				cu, ce := q.CreateUserAccount(ctx, gen.CreateUserAccountParams{
					TenantID: tenantID, Email: in.ApplicantEmail, Role: "user",
					PasswordHash: nil, DisplayName: ptrOrNil(in.ApplicantName),
				})
				if ce != nil {
					return ce
				}
				userID, created = cu.ID, true
			} else {
				return e
			}
		}

		// 2. validate by kind
		params := gen.CreateApplicationParams{TenantID: tenantID, UserID: userID, Kind: in.Kind, Note: in.Note}
		switch in.Kind {
		case KindPoint, KindClaimBox:
			if in.Point == nil {
				return ErrBadRequest
			}
			row, e := q.ValidateMooringPoint(ctx, *in.Point)
			if e != nil {
				return e
			}
			if reasons := spatial.ReasonsFor(row.InsideBoundary, row.InRestricted, row.TooClose); len(reasons) > 0 {
				return ErrInvalidPlacement{Reasons: reasons}
			}
			params.Point = in.Point
			if in.Kind == KindClaimBox {
				if in.ClaimBoxID == nil {
					return ErrBadRequest
				}
				inBox, e := q.PointInClaimBox(ctx, gen.PointInClaimBoxParams{ID: *in.ClaimBoxID, Point: *in.Point})
				if e != nil {
					return e
				}
				if !inBox {
					return ErrInvalidPlacement{Reasons: []string{"point_not_in_claim_box"}}
				}
				params.ClaimBoxID = pgUUID(in.ClaimBoxID)
			}
		case KindClaimExisting:
			if in.MooringID == nil {
				return ErrBadRequest
			}
			if _, e := q.ClaimMooringIfAvailable(ctx, *in.MooringID); errors.Is(e, pgx.ErrNoRows) {
				return ErrMooringUnavailable
			} else if e != nil {
				return e
			}
			params.MooringID = pgUUID(in.MooringID)
		default:
			return ErrBadRequest
		}

		// 3. create application + event
		app, e := q.CreateApplication(ctx, params)
		if e != nil {
			return e
		}
		appID = app.ID
		return q.InsertApplicationEvent(ctx, gen.InsertApplicationEventParams{
			TenantID: tenantID, ApplicationID: appID, FromStatus: nil, ToStatus: StatusSubmitted,
			ActorUserID: pgUUID(&userID), ActorKind: "applicant", Note: "",
		})
	})
	if err != nil {
		return uuid.Nil, false, err
	}

	// best-effort confirmation email (after commit)
	if toEmail != "" {
		s.sendSubmitted(ctx, in.Host, toEmail, created)
	}
	return appID, created, nil
}

func ptrOrNil(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func pgUUID(p *uuid.UUID) pgtype.UUID {
	if p == nil {
		return pgtype.UUID{}
	}
	return pgtype.UUID{Bytes: *p, Valid: true}
}
