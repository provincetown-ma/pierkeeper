package profile

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/fields"
	"github.com/arelenglish/harbor_master/backend/internal/slug"
)

var (
	// ErrBadRequest is a client-side schema/values error (→ 400).
	ErrBadRequest = errors.New("invalid profile request")
)

type Service struct{ store *db.Store }

func NewService(store *db.Store) *Service { return &Service{store: store} }

// ProfileField is the API/service view of one profile-field schema row.
type ProfileField struct {
	Key, Label, Type, Requirement string
	Options                       []string
	BuiltIn                       bool
	Position                      int
}

// GetSchema returns the tenant's profile-field schema (positioned) and the built-in catalog
// menu the configurator may offer.
func (s *Service) GetSchema(ctx context.Context, tid uuid.UUID) (flds []ProfileField, builtIns []ProfileField, err error) {
	err = s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListProfileFields(ctx)
		if e != nil {
			return e
		}
		flds = make([]ProfileField, 0, len(rows))
		for _, r := range rows {
			flds = append(flds, ProfileField{
				Key: r.FieldKey, Label: r.Label, Type: r.FieldType, Requirement: r.Requirement,
				Options: fields.DecodeOptions(r.Options), BuiltIn: r.BuiltIn, Position: int(r.Position),
			})
		}
		return nil
	})
	builtIns = builtInCatalog()
	return flds, builtIns, err
}

func builtInCatalog() []ProfileField {
	out := make([]ProfileField, 0, len(builtins))
	for i, f := range builtins {
		out = append(out, ProfileField{Key: f.Key, Label: f.Label, Type: f.Type, Requirement: f.Requirement, BuiltIn: true, Position: i})
	}
	return out
}

// SaveSchema atomically replaces the tenant's profile-field schema. Built-in integrity: a
// field whose key is in the catalog derives its label/type from the catalog (client
// label/type dropped) and is forced built_in=true; every catalog built-in is guaranteed
// present (re-added if the client dropped it, preserving the client's requirement when given,
// else the default) — built-ins can't be deleted but their requirement is editable. Custom
// fields are fully editable. Validates: requirement enum, field_type enum, select needs ≥1
// option, no duplicate keys.
func (s *Service) SaveSchema(ctx context.Context, tid uuid.UUID, in []ProfileField) ([]ProfileField, error) {
	prepared, err := prepareFields(in)
	if err != nil {
		return nil, err
	}
	err = s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		if e := q.DeleteProfileFields(ctx, tid); e != nil {
			return e
		}
		for i, f := range prepared {
			if e := q.InsertProfileField(ctx, gen.InsertProfileFieldParams{
				TenantID: tid, FieldKey: f.Key, Label: f.Label, FieldType: f.Type,
				Requirement: f.Requirement, Options: encodeOptions(f.Options),
				Position: int32(i), BuiltIn: f.BuiltIn,
			}); e != nil {
				return e
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	flds, _, err := s.GetSchema(ctx, tid)
	return flds, err
}

// prepareFields validates + normalizes the incoming schema and guarantees the built-in set is
// present, in a stable order (built-ins first in catalog order, then custom fields in input
// order).
func prepareFields(in []ProfileField) ([]ProfileField, error) {
	seen := map[string]bool{}
	// Capture the client's requirement override for any built-in it sent.
	reqOverride := map[string]string{}
	var custom []ProfileField
	for _, f := range in {
		if cf, ok := catalogLookup(f.Key); ok {
			if f.Requirement != "" {
				if !validRequirement(f.Requirement) {
					return nil, ErrBadRequest
				}
				reqOverride[cf.Key] = f.Requirement
			}
			continue // built-ins are emitted from the catalog below
		}
		// Custom field.
		label := strings.TrimSpace(f.Label)
		if label == "" {
			return nil, ErrBadRequest
		}
		if !validFieldType(f.Type) {
			return nil, ErrBadRequest
		}
		if !validRequirement(f.Requirement) {
			return nil, ErrBadRequest
		}
		key := strings.ToLower(strings.TrimSpace(f.Key))
		if key == "" || !slug.Valid(key) {
			key = slug.Slugify(label)
		}
		if catalogLookupOK(key) {
			// A custom field can't reuse a built-in key.
			return nil, ErrBadRequest
		}
		opts := f.Options
		if f.Type == "select" {
			if len(opts) == 0 {
				return nil, ErrBadRequest
			}
		} else {
			opts = nil
		}
		if seen[key] {
			return nil, ErrBadRequest
		}
		seen[key] = true
		custom = append(custom, ProfileField{Key: key, Label: label, Type: f.Type, Requirement: f.Requirement, Options: opts, BuiltIn: false})
	}

	out := make([]ProfileField, 0, len(builtins)+len(custom))
	for _, b := range builtins {
		req := b.Requirement
		if r, ok := reqOverride[b.Key]; ok {
			req = r
		}
		out = append(out, ProfileField{Key: b.Key, Label: b.Label, Type: b.Type, Requirement: req, BuiltIn: true})
		seen[b.Key] = true
	}
	out = append(out, custom...)
	return out, nil
}

// SeedDefaults inserts the 4 built-in profile fields for a tenant. Idempotent: no-op if the
// tenant already has any profile_fields. RLS-scoped. (The 0038 migration backfill does this
// for existing tenants; SeedDefaults covers NEW tenants — mirrors vessels.SeedDefaults.)
func (s *Service) SeedDefaults(ctx context.Context, tid uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		n, err := q.CountProfileFields(ctx)
		if err != nil {
			return err
		}
		if n > 0 {
			return nil
		}
		for i, f := range builtins {
			if err := q.InsertProfileField(ctx, gen.InsertProfileFieldParams{
				TenantID: tid, FieldKey: f.Key, Label: f.Label, FieldType: f.Type,
				Requirement: f.Requirement, Options: []byte("[]"), Position: int32(i), BuiltIn: true,
			}); err != nil {
				return err
			}
		}
		return nil
	})
}

// GetProfileForUser returns the tenant's profile-field schema plus one user's stored
// profile_values — the admin view of any user in the tenant (RLS scopes to the tenant, like
// vessels.ListPoliciesForUser). Computes both inside one WithTenantTx.
func (s *Service) GetProfileForUser(ctx context.Context, tid, userID uuid.UUID) (flds []ProfileField, values map[string]any, err error) {
	err = s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListProfileFields(ctx)
		if e != nil {
			return e
		}
		flds = rowsToSchema(rows)
		raw, e := q.GetUserProfileValues(ctx, userID)
		if e != nil {
			return e
		}
		values = decodeValues(raw)
		return nil
	})
	return flds, values, err
}

// GetProfile returns the user's stored profile_values (jsonb → map).
func (s *Service) GetProfile(ctx context.Context, tid, userID uuid.UUID) (map[string]any, error) {
	var out map[string]any
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		raw, e := q.GetUserProfileValues(ctx, userID)
		if e != nil {
			return e
		}
		out = decodeValues(raw)
		return nil
	})
	return out, err
}

// SaveProfile validates the incoming values against the schema (required enforced),
// merge-not-blanks them into the user's existing profile_values (a key is only overwritten
// when the incoming value is non-empty), stores the merge, syncs full_name → display_name,
// and — if the merged profile is complete — clears the conditional flag on the holder's
// permits. All in one WithTenantTx (RLS-scoped to the tenant).
func (s *Service) SaveProfile(ctx context.Context, tid, userID uuid.UUID, incoming map[string]any) (map[string]any, error) {
	var merged map[string]any
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListProfileFields(ctx)
		if e != nil {
			return e
		}
		schema := rowsToSchema(rows)

		cur, e := q.GetUserProfileValues(ctx, userID)
		if e != nil {
			return e
		}
		merged = mergeNotBlank(decodeValues(cur), incoming)

		if e := fields.ValidateFieldValues(toFieldDefs(schema), merged); e != nil {
			return ErrBadRequest
		}

		var displayName *string
		if v, ok := merged[nameFieldKey].(string); ok && strings.TrimSpace(v) != "" {
			name := strings.TrimSpace(v)
			displayName = &name
		}
		raw, e := json.Marshal(merged)
		if e != nil {
			return e
		}
		if len(merged) == 0 {
			raw = []byte("{}")
		}
		if e := q.UpdateUserProfile(ctx, gen.UpdateUserProfileParams{
			ProfileValues: raw, DisplayName: displayName, ID: userID,
		}); e != nil {
			return e
		}
		if ProfileComplete(schema, merged) {
			if e := q.ClearConditionalForHolder(ctx, userID); e != nil {
				return e
			}
		}
		return nil
	})
	return merged, err
}

// ProfileComplete reports whether every required field has a non-empty value present
// (addresses require non-empty street/city/state/zip). Pure — used by Phase 2's conditional
// grant. Exported.
func ProfileComplete(schema []ProfileField, values map[string]any) bool {
	for _, f := range schema {
		if f.Requirement != "required" {
			continue
		}
		v, present := values[f.Key]
		if !present {
			return false
		}
		if f.Type == "address" {
			if !fields.AddressComplete(v) {
				return false
			}
			continue
		}
		s, ok := v.(string)
		if ok {
			if strings.TrimSpace(s) == "" {
				return false
			}
			continue
		}
		// Non-string required value (number/boolean/date as non-string) — present is enough,
		// except nil.
		if v == nil {
			return false
		}
	}
	return true
}

// --- helpers ---

func toFieldDefs(schema []ProfileField) []fields.FieldDef {
	out := make([]fields.FieldDef, 0, len(schema))
	for _, f := range schema {
		out = append(out, fields.FieldDef{
			ID: f.Key, Type: f.Type, Required: f.Requirement == "required", Options: f.Options,
		})
	}
	return out
}

func rowsToSchema(rows []gen.ListProfileFieldsRow) []ProfileField {
	out := make([]ProfileField, 0, len(rows))
	for _, r := range rows {
		out = append(out, ProfileField{
			Key: r.FieldKey, Label: r.Label, Type: r.FieldType, Requirement: r.Requirement,
			Options: fields.DecodeOptions(r.Options), BuiltIn: r.BuiltIn, Position: int(r.Position),
		})
	}
	return out
}

// mergeNotBlank overlays incoming onto cur, only overwriting a key when the incoming value is
// non-empty (so a partial save never blanks an existing field). Empty = nil, empty string, or
// an address object with no non-empty required part.
func mergeNotBlank(cur, incoming map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range cur {
		out[k] = v
	}
	for k, v := range incoming {
		if valueBlank(v) {
			continue
		}
		out[k] = v
	}
	return out
}

func valueBlank(v any) bool {
	switch t := v.(type) {
	case nil:
		return true
	case string:
		return strings.TrimSpace(t) == ""
	case map[string]any:
		// Treat an address-shaped object with no non-empty parts as blank.
		for _, val := range t {
			if s, ok := val.(string); ok && strings.TrimSpace(s) != "" {
				return false
			}
			if _, ok := val.(string); !ok && val != nil {
				return false
			}
		}
		return true
	default:
		return false
	}
}

func decodeValues(raw []byte) map[string]any {
	out := map[string]any{}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &out)
	}
	if out == nil {
		out = map[string]any{}
	}
	return out
}

func encodeOptions(opts []string) []byte {
	if opts == nil {
		opts = []string{}
	}
	b, _ := json.Marshal(opts)
	return b
}

func validFieldType(t string) bool {
	switch t {
	case "text", "number", "date", "select", "boolean", "address":
		return true
	}
	return false
}

func validRequirement(r string) bool { return r == "optional" || r == "required" }

func catalogLookupOK(key string) bool {
	_, ok := catalogLookup(key)
	return ok
}
