// Package fields holds the neutral, pure field-validation logic shared by the
// applications and vessels domains: a permit/vessel type's typed custom-field
// schema and the validator for submitted values. It imports only the standard
// library so it can be a leaf dependency of any domain package.
package fields

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
)

// FieldDef is the subset of a permit type's field schema needed to validate a
// submitted field value: the field's id (the key in the values map), optional human
// label, its type, whether it is required, and (for select) its allowed options.
type FieldDef struct {
	ID       string
	Label    string
	Type     string
	Required bool
	Options  []string
}

// ValidationError identifies a field that failed validation with a user-facing message.
type ValidationError struct {
	FieldID string
	Message string
}

func (e *ValidationError) Error() string { return e.Message }

func fieldLabel(d FieldDef) string {
	if s := strings.TrimSpace(d.Label); s != "" {
		return s
	}
	return d.ID
}

// ValidateFieldValues checks submitted field values against a permit type's field
// schema. It is pure (no I/O) so it can be unit-tested in isolation. Rules:
//   - every Required field must have a non-empty value present (keyed by field ID);
//   - a select value must be one of the field's Options;
//   - a number value must be numeric (JSON number or numeric string);
//   - a date value must parse as RFC3339 or 2006-01-02;
//   - a boolean value must be a bool;
//   - a text value may be any string;
//   - an address value must be a JSON object; if the field is required it must carry
//     non-empty street/city/state/zip (street2 optional). A present optional address must
//     still be a well-formed object.
//
// Unknown keys in values are ignored (not an error).
func ValidateFieldValues(defs []FieldDef, values map[string]any) error {
	for _, d := range defs {
		name := fieldLabel(d)
		// Address has its own emptiness/required handling: isEmpty returns false for a
		// non-string (e.g. {}), so the generic required gate below would wrongly pass an
		// empty address object. Handle it entirely in validateAddress.
		if d.Type == "address" {
			if err := validateAddress(d, values[d.ID], values); err != nil {
				return err
			}
			continue
		}
		// Document: the value is a reference (a document-id string, or an array when the field
		// allows multiple). isEmpty doesn't understand arrays, so handle presence here. The
		// accepted-types/expiry/file checks happen at upload + the per-context gates, not here.
		if d.Type == "document" {
			if d.Required && len(DocumentIDs(values[d.ID])) == 0 {
				return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("Upload %s.", name)}
			}
			continue
		}
		v, present := values[d.ID]
		if !present || isEmpty(v) {
			if d.Required {
				msg := fmt.Sprintf("Fill in %s.", name)
				switch d.Type {
				case "select":
					msg = fmt.Sprintf("Choose %s.", name)
				case "boolean":
					msg = fmt.Sprintf("Confirm %s.", name)
				}
				return &ValidationError{FieldID: d.ID, Message: msg}
			}
			continue
		}
		switch d.Type {
		case "select":
			s, ok := v.(string)
			if !ok || !contains(d.Options, s) {
				return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("%s must be one of: %s.", name, strings.Join(d.Options, ", "))}
			}
		case "number":
			if !isNumeric(v) {
				return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("%s must be a number.", name)}
			}
		case "date":
			s, ok := v.(string)
			if !ok || !isDate(s) {
				return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("%s must be a valid date.", name)}
			}
		case "boolean":
			if _, ok := v.(bool); !ok {
				return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("%s must be yes or no.", name)}
			}
		case "text", "textarea", "":
			if _, ok := v.(string); !ok {
				return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("%s must be text.", name)}
			}
		default:
			return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("%s has an unsupported field type.", name)}
		}
	}
	return nil
}

// addressRequiredParts are the keys an address must carry (street2 is optional).
var addressRequiredParts = []string{"street", "city", "state", "zip"}

// validateAddress checks a (possibly absent) address value against its field def. A required
// address must be an object with non-empty street/city/state/zip; an optional address may be
// absent or empty, but a present non-empty value must be a well-formed object.
func validateAddress(d FieldDef, v any, values map[string]any) error {
	name := fieldLabel(d)
	_, present := values[d.ID]
	if !present || v == nil {
		if d.Required {
			return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("Enter %s.", name)}
		}
		return nil
	}
	obj, ok := v.(map[string]any)
	if !ok {
		return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("%s must be a complete address.", name)}
	}
	if !d.Required && addressEmpty(obj) {
		return nil // optional + blank is fine
	}
	if !AddressComplete(obj) {
		return &ValidationError{FieldID: d.ID, Message: fmt.Sprintf("Enter a complete %s (street, city, state, ZIP).", name)}
	}
	return nil
}

// addressEmpty reports whether none of the required address parts carry a non-empty string.
func addressEmpty(obj map[string]any) bool {
	for _, k := range addressRequiredParts {
		if s, ok := obj[k].(string); ok && s != "" {
			return false
		}
	}
	return true
}

// AddressComplete reports whether an address object has non-empty street/city/state/zip
// strings (street2 optional). Exported so domain code (e.g. profile completeness) can reuse it.
func AddressComplete(v any) bool {
	obj, ok := v.(map[string]any)
	if !ok {
		return false
	}
	for _, k := range addressRequiredParts {
		s, ok := obj[k].(string)
		if !ok || s == "" {
			return false
		}
	}
	return true
}

func isEmpty(v any) bool {
	if v == nil {
		return true
	}
	if s, ok := v.(string); ok {
		return strings.TrimSpace(s) == ""
	}
	return false
}

func isNumeric(v any) bool {
	switch n := v.(type) {
	case float64:
		return !math.IsNaN(n) && !math.IsInf(n, 0)
	case float32:
		return !math.IsNaN(float64(n)) && !math.IsInf(float64(n), 0)
	case int, int32, int64:
		return true
	case json.Number:
		f, err := n.Float64()
		return err == nil && !math.IsNaN(f) && !math.IsInf(f, 0)
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(n), 64)
		return err == nil && !math.IsNaN(f) && !math.IsInf(f, 0)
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
	return slices.Contains(opts, s)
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

// ValidateMooringFieldValues checks town-defined mooring field_values against optional
// field definitions and enforces safe key/value shapes.
func ValidateMooringFieldValues(defs []FieldDef, values map[string]any) error {
	for k, v := range values {
		trimmed := strings.TrimSpace(k)
		if trimmed == "" {
			return fmt.Errorf("field key must not be empty")
		}
		if len(trimmed) > 128 {
			return fmt.Errorf("field key %q is too long", trimmed)
		}
		if err := validateCustomFieldValue(trimmed, v); err != nil {
			return err
		}
	}
	if len(defs) > 0 {
		return ValidateFieldValues(defs, values)
	}
	return nil
}

func validateCustomFieldValue(key string, v any) error {
	switch val := v.(type) {
	case nil, string, bool, int, int32, int64:
		return nil
	case json.Number:
		f, err := val.Float64()
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return fmt.Errorf("field %q must be a finite number", key)
		}
		return nil
	case float64:
		if math.IsNaN(val) || math.IsInf(val, 0) {
			return fmt.Errorf("field %q must be a finite number", key)
		}
		return nil
	case float32:
		if math.IsNaN(float64(val)) || math.IsInf(float64(val), 0) {
			return fmt.Errorf("field %q must be a finite number", key)
		}
		return nil
	case []string:
		return nil
	case []any:
		for _, item := range val {
			if _, ok := item.(string); !ok {
				return fmt.Errorf("field %q list entries must be strings", key)
			}
		}
		return nil
	case map[string]any:
		for subKey, subVal := range val {
			if strings.TrimSpace(subKey) == "" {
				return fmt.Errorf("field %q contains an empty key", key)
			}
			switch sub := subVal.(type) {
			case nil, string, bool, int, int32, int64:
			case json.Number:
				f, err := sub.Float64()
				if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
					return fmt.Errorf("field %q must contain finite numbers", key)
				}
			case float64:
				if math.IsNaN(sub) || math.IsInf(sub, 0) {
					return fmt.Errorf("field %q must contain finite numbers", key)
				}
			default:
				return fmt.Errorf("field %q contains an unsupported nested value", key)
			}
		}
		return nil
	default:
		return fmt.Errorf("field %q has an unsupported value type", key)
	}
}
