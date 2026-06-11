package vessels

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/fields"
)

type Service struct{ store *db.Store }

func NewService(store *db.Store) *Service { return &Service{store: store} }

var (
	ErrNotOwner          = errors.New("not the owner")
	ErrVesselTypeUnknown = errors.New("vessel type not found")
	ErrInvalidInsurance  = errors.New("insurance policy not found")
)

// --- DTOs (json tags become the API/handler mapping source) ---

type TypeField struct {
	Key, Label, Type, Show, Requirement string
	Options                             []string
	Position                            int
}

type VesselType struct {
	ID                uuid.UUID
	Name, Slug        string
	InsuranceShow     string
	InsuranceRequired string
	Fields            []TypeField
}

type Vessel struct {
	ID                uuid.UUID
	VesselTypeID      uuid.UUID
	TypeName          string
	Name              string
	LengthFt          float64
	Commercial        bool
	InsurancePolicyID *uuid.UUID
	FieldValues       map[string]any
}

type VesselWrite struct {
	VesselTypeID      uuid.UUID
	Name              string
	LengthFt          float64
	Commercial        bool
	InsurancePolicyID *uuid.UUID
	FieldValues       map[string]any
}

type Policy struct {
	ID                        uuid.UUID
	InsuredName, Provider     string
	PolicyNumber              string
	EffectiveDate, ExpiryDate *string // YYYY-MM-DD or nil
}

// --- pgtype helpers (the spatial pkg's pgUUID/pgUUIDToStr are package-private) ---

func toPgUUID(p *uuid.UUID) pgtype.UUID {
	if p == nil {
		return pgtype.UUID{}
	}
	return pgtype.UUID{Bytes: *p, Valid: true}
}

func fromPgUUID(u pgtype.UUID) *uuid.UUID {
	if !u.Valid {
		return nil
	}
	id := uuid.UUID(u.Bytes)
	return &id
}

func toPgDate(s *string) pgtype.Date {
	if s == nil || *s == "" {
		return pgtype.Date{}
	}
	t, err := time.Parse("2006-01-02", *s)
	if err != nil {
		return pgtype.Date{}
	}
	return pgtype.Date{Time: t, Valid: true}
}

func fromPgDate(d pgtype.Date) *string {
	if !d.Valid {
		return nil
	}
	s := d.Time.Format("2006-01-02")
	return &s
}

func decodeFieldValues(b []byte) map[string]any {
	out := map[string]any{}
	if len(b) > 0 {
		_ = json.Unmarshal(b, &out)
	}
	return out
}

// --- vessel type reads ---

// ListTypes returns the active vessel types with their field schemas assembled,
// mirroring permits.List. RLS-scoped to the tenant.
func (s *Service) ListTypes(ctx context.Context, tid uuid.UUID) ([]VesselType, error) {
	var out []VesselType
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListActiveVesselTypes(ctx)
		if e != nil {
			return e
		}
		fieldRows, e := q.ListVesselTypeFields(ctx)
		if e != nil {
			return e
		}
		byType := map[uuid.UUID][]TypeField{}
		for _, f := range fieldRows {
			byType[f.VesselTypeID] = append(byType[f.VesselTypeID], TypeField{
				Key: f.FieldKey, Label: f.Label, Type: f.FieldType,
				Show: f.Show, Requirement: f.Requirement,
				Options: fields.DecodeOptions(f.Options), Position: int(f.Position),
			})
		}
		for _, r := range rows {
			vt := VesselType{
				ID: r.ID, Name: r.Name, Slug: r.Slug,
				InsuranceShow: r.InsuranceShow, InsuranceRequired: r.InsuranceRequired,
				Fields: byType[r.ID],
			}
			if vt.Fields == nil {
				vt.Fields = []TypeField{}
			}
			out = append(out, vt)
		}
		return nil
	})
	return out, err
}

// typeSchemaForVessel loads ONE vessel type (including inactive — so a deactivated
// type can still be edited) plus its field schema, returning the []SchemaField for
// validation and the type's insurance settings. ErrVesselTypeUnknown if missing.
func (s *Service) typeSchemaForVessel(ctx context.Context, q *gen.Queries, vesselTypeID uuid.UUID) ([]SchemaField, VesselType, error) {
	t, err := q.GetVesselType(ctx, vesselTypeID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, VesselType{}, ErrVesselTypeUnknown
		}
		return nil, VesselType{}, err
	}
	fieldRows, err := q.ListFieldsForVesselType(ctx, vesselTypeID)
	if err != nil {
		return nil, VesselType{}, err
	}
	schema := make([]SchemaField, 0, len(fieldRows))
	for _, f := range fieldRows {
		schema = append(schema, SchemaField{
			Key: f.FieldKey, Type: f.FieldType, Show: f.Show,
			Requirement: f.Requirement, Options: fields.DecodeOptions(f.Options),
		})
	}
	vt := VesselType{
		ID: t.ID, Name: t.Name, Slug: t.Slug,
		InsuranceShow: t.InsuranceShow, InsuranceRequired: t.InsuranceRequired,
	}
	return schema, vt, nil
}

// --- vessel CRUD (holder-scoped) ---

// ListMine returns the current user's vessels. RLS-scoped to the tenant and
// holder-scoped to userID (the query's WHERE user_id = $1).
func (s *Service) ListMine(ctx context.Context, tid, userID uuid.UUID) ([]Vessel, error) {
	var out []Vessel
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListVesselsForUser(ctx, userID)
		if e != nil {
			return e
		}
		for _, r := range rows {
			out = append(out, Vessel{
				ID: r.ID, VesselTypeID: r.VesselTypeID, TypeName: r.TypeName,
				Name: r.Name, LengthFt: r.LengthFt, Commercial: r.Commercial,
				InsurancePolicyID: fromPgUUID(r.InsurancePolicyID),
				FieldValues:       decodeFieldValues(r.FieldValues),
			})
		}
		return nil
	})
	return out, err
}

// TenantVessel is a vessel with its owner, for the HM all-vessels table.
type TenantVessel struct {
	ID                uuid.UUID
	UserID            uuid.UUID
	OwnerEmail        string
	OwnerName         *string
	VesselTypeID      uuid.UUID
	TypeName          string
	Name              string
	LengthFt          float64
	Commercial        bool
	InsurancePolicyID *uuid.UUID
	FieldValues       map[string]any
}

// ListForTenant lists EVERY vessel in the tenant (HM view), with owner info. RLS-scoped.
func (s *Service) ListForTenant(ctx context.Context, tid uuid.UUID) ([]TenantVessel, error) {
	var out []TenantVessel
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListVesselsForTenant(ctx)
		if e != nil {
			return e
		}
		for _, r := range rows {
			out = append(out, TenantVessel{
				ID: r.ID, UserID: r.UserID, OwnerEmail: r.OwnerEmail, OwnerName: r.OwnerName,
				VesselTypeID: r.VesselTypeID, TypeName: r.TypeName, Name: r.Name,
				LengthFt: r.LengthFt, Commercial: r.Commercial,
				InsurancePolicyID: fromPgUUID(r.InsurancePolicyID),
				FieldValues:       decodeFieldValues(r.FieldValues),
			})
		}
		return nil
	})
	return out, err
}

// ListForUser lists one user's vessels for the HM (any user in the tenant; RLS-scoped).
// Same query as ListMine but named for the admin-view caller (the route guards admin).
func (s *Service) ListForUser(ctx context.Context, tid, userID uuid.UUID) ([]Vessel, error) {
	return s.ListMine(ctx, tid, userID)
}

// Get returns one vessel, asserting ownership (ErrNotOwner if it belongs to
// another user). RLS already scopes to the tenant.
func (s *Service) Get(ctx context.Context, tid, userID, id uuid.UUID) (Vessel, error) {
	var out Vessel
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		r, e := q.GetVessel(ctx, id)
		if e != nil {
			return e
		}
		if r.UserID != userID {
			return ErrNotOwner
		}
		out = Vessel{
			ID: r.ID, VesselTypeID: r.VesselTypeID,
			Name: r.Name, LengthFt: r.LengthFt, Commercial: r.Commercial,
			InsurancePolicyID: fromPgUUID(r.InsurancePolicyID),
			FieldValues:       decodeFieldValues(r.FieldValues),
		}
		return nil
	})
	return out, err
}

// validateWrite loads the type schema fresh, runs ValidateVessel, and (when a
// policy is linked) asserts the policy belongs to the user. Shared by Create/Update.
func validateWrite(ctx context.Context, q *gen.Queries, svc *Service, userID uuid.UUID, in VesselWrite) ([]byte, error) {
	schema, vt, err := svc.typeSchemaForVessel(ctx, q, in.VesselTypeID)
	if err != nil {
		return nil, err
	}
	var polStr *string
	if in.InsurancePolicyID != nil {
		s := in.InsurancePolicyID.String()
		polStr = &s
	}
	if err := ValidateVessel(schema, VesselInput{
		LengthFt: in.LengthFt, Commercial: in.Commercial, InsurancePolicyID: polStr,
		FieldValues: in.FieldValues, InsuranceShow: vt.InsuranceShow, InsuranceRequired: vt.InsuranceRequired,
	}); err != nil {
		return nil, err
	}
	if in.InsurancePolicyID != nil {
		pol, e := q.GetInsurancePolicy(ctx, *in.InsurancePolicyID)
		if e != nil {
			if errors.Is(e, pgx.ErrNoRows) {
				return nil, ErrInvalidInsurance
			}
			return nil, e
		}
		if pol.UserID != userID {
			return nil, ErrInvalidInsurance
		}
	}
	return fields.MarshalFieldValues(in.FieldValues)
}

// Create validates + inserts a vessel for the user (one WithTenantTx). Returns the new id.
func (s *Service) Create(ctx context.Context, tid, userID uuid.UUID, in VesselWrite) (uuid.UUID, error) {
	var id uuid.UUID
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		fv, e := validateWrite(ctx, q, s, userID, in)
		if e != nil {
			return e
		}
		newID, e := q.CreateVessel(ctx, gen.CreateVesselParams{
			TenantID: tid, UserID: userID, VesselTypeID: in.VesselTypeID,
			Name: in.Name, LengthFt: in.LengthFt, Commercial: in.Commercial,
			InsurancePolicyID: toPgUUID(in.InsurancePolicyID), FieldValues: fv,
		})
		if e != nil {
			return e
		}
		id = newID
		return nil
	})
	return id, err
}

// Update validates + updates the user's vessel (WHERE id AND user_id).
func (s *Service) Update(ctx context.Context, tid, userID, id uuid.UUID, in VesselWrite) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		fv, e := validateWrite(ctx, q, s, userID, in)
		if e != nil {
			return e
		}
		return q.UpdateVessel(ctx, gen.UpdateVesselParams{
			VesselTypeID: in.VesselTypeID, Name: in.Name, LengthFt: in.LengthFt,
			Commercial: in.Commercial, InsurancePolicyID: toPgUUID(in.InsurancePolicyID),
			FieldValues: fv, ID: id, UserID: userID,
		})
	})
}

// Delete removes the user's vessel (WHERE id AND user_id).
func (s *Service) Delete(ctx context.Context, tid, userID, id uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		return q.DeleteVessel(ctx, gen.DeleteVesselParams{ID: id, UserID: userID})
	})
}

// --- insurance policy CRUD (holder-scoped) ---

// ListPoliciesForUser lists one user's insurance policies for the HM (any user in the
// tenant; RLS-scoped). Same query as ListPolicies, named for the admin-view caller (the
// route guards admin).
func (s *Service) ListPoliciesForUser(ctx context.Context, tid, userID uuid.UUID) ([]Policy, error) {
	return s.ListPolicies(ctx, tid, userID)
}

func (s *Service) ListPolicies(ctx context.Context, tid, userID uuid.UUID) ([]Policy, error) {
	var out []Policy
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListInsuranceForUser(ctx, userID)
		if e != nil {
			return e
		}
		for _, r := range rows {
			out = append(out, Policy{
				ID: r.ID, InsuredName: r.InsuredName, Provider: r.Provider,
				PolicyNumber: r.PolicyNumber,
				EffectiveDate: fromPgDate(r.EffectiveDate), ExpiryDate: fromPgDate(r.ExpiryDate),
			})
		}
		return nil
	})
	return out, err
}

func (s *Service) CreatePolicy(ctx context.Context, tid, userID uuid.UUID, in Policy) (uuid.UUID, error) {
	var id uuid.UUID
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		newID, e := q.CreateInsurancePolicy(ctx, gen.CreateInsurancePolicyParams{
			TenantID: tid, UserID: userID, InsuredName: in.InsuredName,
			Provider: in.Provider, PolicyNumber: in.PolicyNumber,
			EffectiveDate: toPgDate(in.EffectiveDate), ExpiryDate: toPgDate(in.ExpiryDate),
		})
		if e != nil {
			return e
		}
		id = newID
		return nil
	})
	return id, err
}

func (s *Service) UpdatePolicy(ctx context.Context, tid, userID, id uuid.UUID, in Policy) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		return q.UpdateInsurancePolicy(ctx, gen.UpdateInsurancePolicyParams{
			InsuredName: in.InsuredName, Provider: in.Provider, PolicyNumber: in.PolicyNumber,
			EffectiveDate: toPgDate(in.EffectiveDate), ExpiryDate: toPgDate(in.ExpiryDate),
			ID: id, UserID: userID,
		})
	})
}

func (s *Service) DeletePolicy(ctx context.Context, tid, userID, id uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		return q.DeleteInsurancePolicy(ctx, gen.DeleteInsurancePolicyParams{ID: id, UserID: userID})
	})
}
