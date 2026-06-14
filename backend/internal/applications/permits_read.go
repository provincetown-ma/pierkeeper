package applications

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// Permit is the read DTO for a granted permit instance (the outcome of a granted
// application). Dates render as ISO YYYY-MM-DD strings or empty; field_values jsonb
// becomes a JSON object.
type Permit struct {
	ID             uuid.UUID      `json:"id"`
	PermitTypeID   uuid.UUID      `json:"permitTypeId"`
	PermitTypeName string         `json:"permitTypeName"`
	PermitNumber   string         `json:"permitNumber"`
	Status         string         `json:"status"`
	PeriodStart    string         `json:"periodStart"`
	PeriodEnd      string         `json:"periodEnd"`
	FieldValues    map[string]any `json:"fieldValues"`
	SpotLabel      *string        `json:"spotLabel"`
	MooringID      *string        `json:"mooringId"`
	Conditional    bool           `json:"conditional"`
	// Holder/application identity is populated only by the admin tenant read
	// (ListTenantPermits); the holder-scoped read (ListMyPermits) leaves them zero.
	HolderUserID  uuid.UUID  `json:"holderUserId"`
	HolderEmail   string     `json:"holderEmail"`
	HolderName    *string    `json:"holderName"`
	ApplicationID *uuid.UUID `json:"applicationId"`
}

// ListMyPermits returns the granted permits held by userID (RLS scopes to the tenant;
// the holder filter further scopes to this user).
func (s *Service) ListMyPermits(ctx context.Context, tenantID, userID uuid.UUID) ([]Permit, error) {
	var out []Permit
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		rows, e := q.ListPermitsByHolder(ctx, userID)
		for _, r := range rows {
			out = append(out, Permit{
				ID: r.ID, PermitTypeID: r.PermitTypeID, PermitTypeName: r.PermitTypeName,
				PermitNumber: r.PermitNumber, Status: r.Status,
				PeriodStart: dateStr(r.PeriodStart), PeriodEnd: dateStr(r.PeriodEnd),
				FieldValues: decodeFieldValues(r.FieldValues),
				SpotLabel:   spotLabelPtr(r.PermitSpotLabel), MooringID: pgUUIDToStr(r.MooringID),
				Conditional: r.Conditional,
			})
		}
		return e
	})
	return out, err
}

// ListTenantPermits returns all granted permits for the tenant (admin view; RLS scopes
// to the tenant).
func (s *Service) ListTenantPermits(ctx context.Context, tenantID uuid.UUID) ([]Permit, error) {
	var out []Permit
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		rows, e := q.ListPermitsForTenant(ctx)
		for _, r := range rows {
			email := ""
			if r.HolderEmail != nil {
				email = *r.HolderEmail
			}
			out = append(out, Permit{
				ID: r.ID, PermitTypeID: r.PermitTypeID, PermitTypeName: r.PermitTypeName,
				PermitNumber: r.PermitNumber, Status: r.Status,
				PeriodStart: dateStr(r.PeriodStart), PeriodEnd: dateStr(r.PeriodEnd),
				FieldValues: decodeFieldValues(r.FieldValues),
				SpotLabel:   spotLabelPtr(r.PermitSpotLabel), MooringID: pgUUIDToStr(r.MooringID),
				Conditional:  r.Conditional,
				HolderUserID: r.HolderUserID, HolderEmail: email, HolderName: r.HolderName,
				ApplicationID: pgUUIDPtr(r.ApplicationID),
			})
		}
		return e
	})
	return out, err
}

// decodeFieldValues unmarshals a jsonb field_values payload to a map. Absent/invalid
// payloads become an empty (non-nil) map so the API always returns a JSON object.
func decodeFieldValues(b []byte) map[string]any {
	out := map[string]any{}
	if len(b) > 0 {
		_ = json.Unmarshal(b, &out)
	}
	return out
}

// dateStr formats a nullable date column as YYYY-MM-DD, or "" when NULL.
func dateStr(d pgtype.Date) string {
	if !d.Valid {
		return ""
	}
	return d.Time.Format("2006-01-02")
}

// pgUUIDPtr maps a nullable pgtype.UUID to a *uuid.UUID (nil when NULL).
func pgUUIDPtr(u pgtype.UUID) *uuid.UUID {
	if !u.Valid {
		return nil
	}
	id := uuid.UUID(u.Bytes)
	return &id
}

// spotLabelPtr maps the COALESCE'd spot label ("" when no spot) to a nullable pointer.
func spotLabelPtr(label string) *string {
	if label == "" {
		return nil
	}
	return &label
}
