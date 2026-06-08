package vessels

import (
	"errors"
	"fmt"

	"github.com/arelenglish/harbor_master/backend/internal/fields"
)

var (
	ErrBadRequest        = errors.New("invalid vessel")
	ErrInsuranceRequired = errors.New("insurance policy required")
)

// SchemaField is a type's field as the validator/renderer sees it.
type SchemaField struct {
	Key, Type, Show, Requirement string
	Options                      []string
}

// VesselInput is the data to validate (core + field_values + the chosen type's insurance settings).
type VesselInput struct {
	LengthFt          float64
	Commercial        bool
	InsurancePolicyID *string
	FieldValues       map[string]any
	InsuranceShow     string // from the vessel type
	InsuranceRequired string // from the vessel type
}

func effectiveRequired(req string, commercial bool) bool {
	return req == "required" || (req == "required_if_commercial" && commercial)
}
func effectiveVisible(show string, commercial bool) bool {
	return show == "always" || (show == "commercial" && commercial)
}

// ValidateVessel checks core fields + the conditional schema + the type-level insurance
// rule. Pure (the policy-ownership check is done by the service, not here).
func ValidateVessel(schema []SchemaField, in VesselInput) error {
	if in.LengthFt <= 0 {
		return fmt.Errorf("%w: length must be greater than 0", ErrBadRequest)
	}
	// Build the effective FieldDef set (only visible fields), then reuse fields.ValidateFieldValues.
	defs := make([]fields.FieldDef, 0, len(schema))
	allowed := map[string]bool{}
	for _, f := range schema {
		if !effectiveVisible(f.Show, in.Commercial) {
			continue
		}
		allowed[f.Key] = true
		defs = append(defs, fields.FieldDef{
			ID: f.Key, Type: f.Type, Required: effectiveRequired(f.Requirement, in.Commercial), Options: f.Options,
		})
	}
	// Reject unknown keys (not in the visible schema).
	for k := range in.FieldValues {
		if !allowed[k] {
			return fmt.Errorf("%w: unknown field %q", ErrBadRequest, k)
		}
	}
	if err := fields.ValidateFieldValues(defs, in.FieldValues); err != nil {
		return fmt.Errorf("%w: %v", ErrBadRequest, err)
	}
	// Type-level insurance: when effectively required, a policy must be linked.
	if effectiveVisible(in.InsuranceShow, in.Commercial) && effectiveRequired(in.InsuranceRequired, in.Commercial) {
		if in.InsurancePolicyID == nil || *in.InsurancePolicyID == "" {
			return ErrInsuranceRequired
		}
	}
	return nil
}
