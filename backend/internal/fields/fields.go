// Package fields holds the neutral, pure field-validation logic shared by the
// applications and vessels domains: a permit/vessel type's typed custom-field
// schema and the validator for submitted values. It imports only the standard
// library so it can be a leaf dependency of any domain package.
package fields

import (
	"encoding/json"
	"fmt"
	"strconv"
	"time"
)

// FieldDef is the subset of a permit type's field schema needed to validate a
// submitted field value: the field's id (the key in the values map), its type,
// whether it is required, and (for select) its allowed options.
type FieldDef struct {
	ID       string
	Type     string
	Required bool
	Options  []string
}

// ValidateFieldValues checks submitted field values against a permit type's field
// schema. It is pure (no I/O) so it can be unit-tested in isolation. Rules:
//   - every Required field must have a non-empty value present (keyed by field ID);
//   - a select value must be one of the field's Options;
//   - a number value must be numeric (JSON number or numeric string);
//   - a date value must parse as RFC3339 or 2006-01-02;
//   - a boolean value must be a bool;
//   - a text value may be any string.
//
// Unknown keys in values are ignored (not an error).
func ValidateFieldValues(defs []FieldDef, values map[string]any) error {
	for _, d := range defs {
		v, present := values[d.ID]
		if !present || isEmpty(v) {
			if d.Required {
				return fmt.Errorf("field %q is required", d.ID)
			}
			continue
		}
		switch d.Type {
		case "select":
			s, ok := v.(string)
			if !ok || !contains(d.Options, s) {
				return fmt.Errorf("field %q must be one of %v", d.ID, d.Options)
			}
		case "number":
			if !isNumeric(v) {
				return fmt.Errorf("field %q must be a number", d.ID)
			}
		case "date":
			s, ok := v.(string)
			if !ok || !isDate(s) {
				return fmt.Errorf("field %q must be a date", d.ID)
			}
		case "boolean":
			if _, ok := v.(bool); !ok {
				return fmt.Errorf("field %q must be a boolean", d.ID)
			}
		case "text", "":
			if _, ok := v.(string); !ok {
				return fmt.Errorf("field %q must be text", d.ID)
			}
		}
	}
	return nil
}

func isEmpty(v any) bool {
	if v == nil {
		return true
	}
	if s, ok := v.(string); ok {
		return s == ""
	}
	return false
}

func isNumeric(v any) bool {
	switch n := v.(type) {
	case float64, float32, int, int32, int64:
		return true
	case string:
		_, err := strconv.ParseFloat(n, 64)
		return err == nil
	default:
		return false
	}
}

func isDate(s string) bool {
	if _, err := time.Parse(time.RFC3339, s); err == nil {
		return true
	}
	_, err := time.Parse("2006-01-02", s)
	return err == nil
}

func contains(opts []string, s string) bool {
	for _, o := range opts {
		if o == s {
			return true
		}
	}
	return false
}

// MarshalFieldValues serializes submitted field values to a jsonb payload for storage.
// nil/empty maps become "{}".
func MarshalFieldValues(values map[string]any) ([]byte, error) {
	if len(values) == 0 {
		return []byte("{}"), nil
	}
	return json.Marshal(values)
}

// DecodeOptions unmarshals a jsonb options array into a []string.
func DecodeOptions(b []byte) []string {
	out := []string{}
	if len(b) > 0 {
		_ = json.Unmarshal(b, &out)
	}
	return out
}
