package applications

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// PermitLocation is where a permit record sits on the map: a mooring or spot (with a label and
// a GeoJSON point) or none.
type PermitLocation struct {
	Kind  string `json:"kind"` // mooring | spot | none
	Label string `json:"label"`
	Point string `json:"point"` // GeoJSON text or ""
}

// PermitRecord is the read-only permit-show-page record spanning the application→permit
// lifecycle. Phase is "application" (not yet granted) or "granted" (immutable). Charges +
// balance are composed by the handler from the billing read, keyed on PermitID/ApplicationID.
type PermitRecord struct {
	Phase          string
	PermitID       *uuid.UUID
	ApplicationID  *uuid.UUID
	Reference      string // human-readable application reference (application phase)
	PermitTypeName string
	PermitNumber   string
	Status         string
	Conditional    bool
	PeriodStart    string
	PeriodEnd      string
	Location       *PermitLocation
	VesselName     *string
	VesselType     *string
	VesselLoaFt    *float64
	HolderName     *string
	HolderEmail    *string
	ApprovedByName *string
	FieldValues    map[string]any
	// Renewal state (granted phase): whether the type is renewable, whether the holder may renew
	// right now (window open), and the grace window length. Zero in the application phase.
	Renewable        bool
	RenewableNow     bool
	RenewalGraceDays int
}

// GetPermitRecord resolves a permit show-page record by key — a permit number, or a permit /
// application UUID — and authorizes the viewer: a tenant admin sees any record in the tenant;
// otherwise the viewer must be the holder/applicant. An unknown key OR an unauthorized viewer
// both return ErrNotFound (don't leak existence). Resolution order: by number → by permit id →
// by the granted permit of an application id → the in-progress application itself.
func (s *Service) GetPermitRecord(ctx context.Context, tenantID, viewerUserID uuid.UUID, isAdmin bool, key string) (PermitRecord, error) {
	key = strings.TrimSpace(key)
	var out PermitRecord
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		// 1. A non-blank permit number.
		if key != "" {
			if r, e := q.GetPermitViewByNumber(ctx, key); e == nil {
				return s.fillGranted(ctx, q, grantedFromByNumber(r), viewerUserID, isAdmin, &out)
			} else if !errors.Is(e, pgx.ErrNoRows) {
				return e
			}
		}
		// 2. A UUID: a permit id, a granted permit's application id, or an in-progress application.
		if id, e := uuid.Parse(key); e == nil {
			if r, e := q.GetPermitViewByID(ctx, id); e == nil {
				return s.fillGranted(ctx, q, grantedFromByID(r), viewerUserID, isAdmin, &out)
			} else if !errors.Is(e, pgx.ErrNoRows) {
				return e
			}
			if r, e := q.GetPermitViewByApplicationID(ctx, pgUUID(&id)); e == nil {
				return s.fillGranted(ctx, q, grantedFromByApplication(r), viewerUserID, isAdmin, &out)
			} else if !errors.Is(e, pgx.ErrNoRows) {
				return e
			}
			if a, e := q.GetApplicationForAdmin(ctx, id); e == nil {
				return fillApplication(a, viewerUserID, isAdmin, &out)
			} else if !errors.Is(e, pgx.ErrNoRows) {
				return e
			}
		}
		return ErrNotFound
	})
	return out, err
}

// grantedRow is the field-identical projection shared by the three GetPermitViewBy* rows, so
// the fill logic lives once.
type grantedRow struct {
	ID               uuid.UUID
	ApplicationID    pgtype.UUID
	HolderUserID     uuid.UUID
	PermitNumber     string
	Status           string
	PeriodStart      pgtype.Date
	PeriodEnd        pgtype.Date
	FieldValues      []byte
	MooringID        pgtype.UUID
	PermitSpotID     pgtype.UUID
	Conditional      bool
	CreatedAt        pgtype.Timestamptz
	PermitTypeName   string
	Renewable        bool
	RenewalGraceDays int32
	HolderEmail      *string
	HolderName       *string
	PermitSpotLabel  string
	MooringLabel     string
	MooringPointJson string
	VesselName       *string
	VesselType       *string
	VesselLoaFt      *float64
}

func grantedFromByID(r gen.GetPermitViewByIDRow) grantedRow {
	return grantedRow(r)
}
func grantedFromByNumber(r gen.GetPermitViewByNumberRow) grantedRow {
	return grantedRow(r)
}
func grantedFromByApplication(r gen.GetPermitViewByApplicationIDRow) grantedRow {
	return grantedRow(r)
}

// fillGranted authorizes the viewer against a granted permit and populates the record.
func (s *Service) fillGranted(ctx context.Context, q *gen.Queries, r grantedRow, viewerUserID uuid.UUID, isAdmin bool, out *PermitRecord) error {
	if !isAdmin && r.HolderUserID != viewerUserID {
		return ErrNotFound
	}
	permitID := r.ID
	rec := PermitRecord{
		Phase:            "granted",
		PermitID:         &permitID,
		ApplicationID:    pgUUIDPtr(r.ApplicationID),
		PermitTypeName:   r.PermitTypeName,
		PermitNumber:     r.PermitNumber,
		Status:           r.Status,
		Conditional:      r.Conditional,
		PeriodStart:      dateStr(r.PeriodStart),
		PeriodEnd:        dateStr(r.PeriodEnd),
		Location:         grantedLocation(r),
		VesselName:       emptyToNil(r.VesselName),
		VesselType:       emptyToNil(r.VesselType),
		VesselLoaFt:      r.VesselLoaFt,
		HolderName:       r.HolderName,
		HolderEmail:      r.HolderEmail,
		FieldValues:      decodeFieldValues(r.FieldValues),
		Renewable:        r.Renewable,
		RenewalGraceDays: int(r.RenewalGraceDays),
		RenewableNow:     renewableNow(r.Renewable, dateToPtr(r.PeriodEnd), int(r.RenewalGraceDays), time.Now().UTC()),
	}
	// Best-effort "approved by": the admin actor on the grant event.
	if rec.ApplicationID != nil {
		if name, e := q.GetGrantApprover(ctx, *rec.ApplicationID); e == nil {
			rec.ApprovedByName = name
		} else if !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
	}
	*out = rec
	return nil
}

// grantedLocation resolves a granted permit's location: its mooring, else its spot, else none.
func grantedLocation(r grantedRow) *PermitLocation {
	if r.MooringID.Valid {
		return &PermitLocation{Kind: "mooring", Label: r.MooringLabel, Point: r.MooringPointJson}
	}
	if r.PermitSpotID.Valid {
		return &PermitLocation{Kind: "spot", Label: r.PermitSpotLabel}
	}
	return &PermitLocation{Kind: "none"}
}

// fillApplication authorizes the viewer against an in-progress application and populates the
// record (application phase). The applicant is users.id = a.UserID.
func fillApplication(a gen.GetApplicationForAdminRow, viewerUserID uuid.UUID, isAdmin bool, out *PermitRecord) error {
	if !isAdmin && a.UserID != viewerUserID {
		return ErrNotFound
	}
	appID := a.ID
	point := a.ProposedPointJson
	if point == "" {
		point = a.PointJson
	}
	var loc *PermitLocation
	if point != "" {
		loc = &PermitLocation{Kind: "mooring", Point: point}
	} else if a.PermitSpotID.Valid {
		loc = &PermitLocation{Kind: "spot"}
	} else {
		loc = &PermitLocation{Kind: "none"}
	}
	*out = PermitRecord{
		Phase:          "application",
		ApplicationID:  &appID,
		Reference:      applicationReference(a.CreatedAt.Time, a.ApplicationNumber),
		PermitTypeName: a.PermitTypeName,
		Status:         a.Status,
		Location:       loc,
		VesselName:     emptyToNil(&a.VesselName),
		VesselType:     emptyToNil(&a.VesselType),
		VesselLoaFt:    a.VesselLoaFt,
		HolderName:     a.ApplicantName,
		HolderEmail:    emptyToNil(&a.ApplicantEmail),
		FieldValues:    decodeFieldValues(a.FieldValues),
	}
	return nil
}
