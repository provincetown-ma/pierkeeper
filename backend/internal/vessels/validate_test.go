package vessels

import (
	"errors"
	"testing"
)

//go:fix inline
func strptr(s string) *string { return new(s) }

func TestValidateVessel(t *testing.T) {
	// A representative schema: one always-required field, one commercial-only
	// required-if-commercial field, and one select field.
	schema := []SchemaField{
		{Key: "hull_id", Type: "text", Show: "always", Requirement: "required_to_submit"},
		{Key: "captain", Type: "text", Show: "commercial", Requirement: "required_to_submit"},
		{Key: "color", Type: "select", Show: "always", Requirement: "optional", Options: []string{"red", "blue"}},
	}

	tests := []struct {
		name    string
		schema  []SchemaField
		in      VesselInput
		wantErr error // nil = no error; otherwise the sentinel to errors.Is against
	}{
		{
			name:   "kayak minimal length only passes",
			schema: nil,
			in:     VesselInput{LengthFt: 12},
		},
		{
			name:    "length zero is bad request",
			schema:  nil,
			in:      VesselInput{LengthFt: 0},
			wantErr: ErrBadRequest,
		},
		{
			name:    "negative length is bad request",
			schema:  nil,
			in:      VesselInput{LengthFt: -5},
			wantErr: ErrBadRequest,
		},
		{
			name:    "required field missing -> error",
			schema:  schema,
			in:      VesselInput{LengthFt: 12, FieldValues: map[string]any{}},
			wantErr: ErrBadRequest,
		},
		{
			name:   "required field present passes",
			schema: schema,
			in:     VesselInput{LengthFt: 12, FieldValues: map[string]any{"hull_id": "ABC123"}},
		},
		{
			name:    "required_if_commercial missing when commercial -> error",
			schema:  schema,
			in:      VesselInput{LengthFt: 12, Commercial: true, FieldValues: map[string]any{"hull_id": "ABC123"}},
			wantErr: ErrBadRequest,
		},
		{
			name:   "required_if_commercial present when commercial passes",
			schema: schema,
			in:     VesselInput{LengthFt: 12, Commercial: true, FieldValues: map[string]any{"hull_id": "ABC123", "captain": "Ahab"}},
		},
		{
			name:   "required_if_commercial allowed missing when not commercial",
			schema: schema,
			in:     VesselInput{LengthFt: 12, Commercial: false, FieldValues: map[string]any{"hull_id": "ABC123"}},
		},
		{
			name:    "commercial-only field sent when not commercial is unknown -> error",
			schema:  schema,
			in:      VesselInput{LengthFt: 12, Commercial: false, FieldValues: map[string]any{"hull_id": "ABC123", "captain": "Ahab"}},
			wantErr: ErrBadRequest,
		},
		{
			name:   "commercial-only field ignored when not commercial (omitted)",
			schema: schema,
			in:     VesselInput{LengthFt: 12, Commercial: false, FieldValues: map[string]any{"hull_id": "ABC123"}},
		},
		{
			name:    "unknown field key -> error",
			schema:  schema,
			in:      VesselInput{LengthFt: 12, FieldValues: map[string]any{"hull_id": "ABC123", "bogus": "x"}},
			wantErr: ErrBadRequest,
		},
		{
			name:    "select value not in options -> error",
			schema:  schema,
			in:      VesselInput{LengthFt: 12, FieldValues: map[string]any{"hull_id": "ABC123", "color": "green"}},
			wantErr: ErrBadRequest,
		},
		{
			name:   "select value in options passes",
			schema: schema,
			in:     VesselInput{LengthFt: 12, FieldValues: map[string]any{"hull_id": "ABC123", "color": "blue"}},
		},
		{
			name:   "insurance required_if_commercial + commercial + no policy -> insurance required",
			schema: nil,
			in: VesselInput{
				LengthFt:          12,
				Commercial:        true,
				InsuranceShow:     "commercial",
				InsuranceRequired: "required_if_commercial",
			},
			wantErr: ErrInsuranceRequired,
		},
		{
			name:   "insurance required_if_commercial + commercial + policy present passes",
			schema: nil,
			in: VesselInput{
				LengthFt:          12,
				Commercial:        true,
				InsuranceShow:     "commercial",
				InsuranceRequired: "required_if_commercial",
				InsurancePolicyID: new("policy-1"),
			},
		},
		{
			name:   "insurance required_if_commercial allowed missing when not commercial",
			schema: nil,
			in: VesselInput{
				LengthFt:          12,
				Commercial:        false,
				InsuranceShow:     "commercial",
				InsuranceRequired: "required_if_commercial",
			},
		},
		{
			name:   "insurance show never never requires a policy",
			schema: nil,
			in: VesselInput{
				LengthFt:          12,
				Commercial:        true,
				InsuranceShow:     "never",
				InsuranceRequired: "required",
			},
		},
		{
			name:   "insurance always required + no policy -> insurance required",
			schema: nil,
			in: VesselInput{
				LengthFt:          12,
				InsuranceShow:     "always",
				InsuranceRequired: "required",
			},
			wantErr: ErrInsuranceRequired,
		},
		{
			name:   "insurance required but empty-string policy -> insurance required",
			schema: nil,
			in: VesselInput{
				LengthFt:          12,
				InsuranceShow:     "always",
				InsuranceRequired: "required",
				InsurancePolicyID: new(""),
			},
			wantErr: ErrInsuranceRequired,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidateVessel(tt.schema, tt.in)
			if tt.wantErr == nil {
				if err != nil {
					t.Fatalf("expected no error, got %v", err)
				}
				return
			}
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("expected error %v, got %v", tt.wantErr, err)
			}
		})
	}
}
