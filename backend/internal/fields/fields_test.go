package fields

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestValidateFieldValues(t *testing.T) {
	defs := []FieldDef{
		{ID: "color", Type: "text", Required: true},
		{ID: "size", Type: "select", Required: false, Options: []string{"S", "M", "L"}},
		{ID: "length", Type: "number", Required: false},
		{ID: "claimed", Type: "boolean", Required: false},
		{ID: "issued", Type: "date", Required: false},
		{ID: "notes", Type: "text", Required: false},
	}

	t.Run("valid input passes", func(t *testing.T) {
		err := ValidateFieldValues(defs, map[string]any{
			"color":   "blue",
			"size":    "M",
			"length":  "28",
			"claimed": true,
			"issued":  "2026-06-01",
			"unknown": "ignored", // unknown keys are ignored
		})
		if err != nil {
			t.Fatalf("expected valid, got %v", err)
		}
	})

	t.Run("valid with numeric json number", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "length": 30.5}); err != nil {
			t.Fatalf("expected valid, got %v", err)
		}
	})

	t.Run("valid RFC3339 date", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "issued": "2026-06-01T12:00:00Z"}); err != nil {
			t.Fatalf("expected valid, got %v", err)
		}
	})

	t.Run("missing required -> error", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"size": "M"}); err == nil {
			t.Fatalf("expected error for missing required 'color'")
		}
	})

	t.Run("empty required value -> error", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": ""}); err == nil {
			t.Fatalf("expected error for empty required 'color'")
		}
	})

	t.Run("non-required empty value skipped", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "size": ""}); err != nil {
			t.Fatalf("expected non-required empty to be skipped, got %v", err)
		}
	})

	t.Run("unknown keys ignored", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "totally-unknown": 123}); err != nil {
			t.Fatalf("expected unknown keys ignored, got %v", err)
		}
	})

	t.Run("select not in options -> error", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "size": "XL"}); err == nil {
			t.Fatalf("expected error for select value not in options")
		}
	})

	t.Run("select in options passes", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "size": "L"}); err != nil {
			t.Fatalf("expected select in options to pass, got %v", err)
		}
	})

	t.Run("non-numeric number -> error", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "length": "abc"}); err == nil {
			t.Fatalf("expected error for non-numeric number")
		}
	})

	t.Run("non-bool boolean -> error", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "claimed": "yes"}); err == nil {
			t.Fatalf("expected error for non-bool boolean")
		}
	})

	t.Run("boolean accepts bool", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "claimed": false}); err != nil {
			t.Fatalf("expected bool accepted, got %v", err)
		}
	})

	t.Run("text accepts string", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "notes": "some text"}); err != nil {
			t.Fatalf("expected text accepted, got %v", err)
		}
	})

	t.Run("unparseable date -> error", func(t *testing.T) {
		if err := ValidateFieldValues(defs, map[string]any{"color": "blue", "issued": "not-a-date"}); err == nil {
			t.Fatalf("expected error for bad date")
		}
	})

	t.Run("no fields, empty values passes", func(t *testing.T) {
		if err := ValidateFieldValues(nil, map[string]any{}); err != nil {
			t.Fatalf("expected valid, got %v", err)
		}
	})
}

// TestValidateAddressField covers the structured address field type. isEmpty returns
// false for non-string values, so the address case MUST do its own required-parts check.
func TestValidateAddressField(t *testing.T) {
	req := []FieldDef{{ID: "addr", Type: "address", Required: true}}
	opt := []FieldDef{{ID: "addr", Type: "address", Required: false}}

	full := map[string]any{"street": "1 Main St", "city": "Provincetown", "state": "MA", "zip": "02657"}

	t.Run("required complete -> ok", func(t *testing.T) {
		if err := ValidateFieldValues(req, map[string]any{"addr": full}); err != nil {
			t.Fatalf("expected valid, got %v", err)
		}
	})

	t.Run("required street2 omitted -> ok", func(t *testing.T) {
		// street2 is optional; the four required parts are present.
		if err := ValidateFieldValues(req, map[string]any{"addr": full}); err != nil {
			t.Fatalf("expected valid (street2 optional), got %v", err)
		}
	})

	t.Run("required missing a part -> error", func(t *testing.T) {
		missing := map[string]any{"street": "1 Main St", "city": "Provincetown", "state": "MA"} // no zip
		if err := ValidateFieldValues(req, map[string]any{"addr": missing}); err == nil {
			t.Fatalf("expected error for required address missing zip")
		}
	})

	t.Run("required empty-string part -> error", func(t *testing.T) {
		blank := map[string]any{"street": "1 Main St", "city": "", "state": "MA", "zip": "02657"}
		if err := ValidateFieldValues(req, map[string]any{"addr": blank}); err == nil {
			t.Fatalf("expected error for required address with blank city")
		}
	})

	t.Run("required empty object {} -> error", func(t *testing.T) {
		// The crux: isEmpty({}) is false, so the generic gate would pass; the case must reject it.
		if err := ValidateFieldValues(req, map[string]any{"addr": map[string]any{}}); err == nil {
			t.Fatalf("expected error for required address with empty object")
		}
	})

	t.Run("required absent -> error", func(t *testing.T) {
		if err := ValidateFieldValues(req, map[string]any{}); err == nil {
			t.Fatalf("expected error for required address absent")
		}
	})

	t.Run("optional empty -> ok", func(t *testing.T) {
		if err := ValidateFieldValues(opt, map[string]any{}); err != nil {
			t.Fatalf("expected optional absent to pass, got %v", err)
		}
		if err := ValidateFieldValues(opt, map[string]any{"addr": map[string]any{}}); err != nil {
			t.Fatalf("expected optional empty object to pass, got %v", err)
		}
	})

	t.Run("optional present must be a well-formed object", func(t *testing.T) {
		if err := ValidateFieldValues(opt, map[string]any{"addr": full}); err != nil {
			t.Fatalf("expected optional complete to pass, got %v", err)
		}
	})

	t.Run("non-object -> error", func(t *testing.T) {
		if err := ValidateFieldValues(req, map[string]any{"addr": "123 Main St"}); err == nil {
			t.Fatalf("expected error for non-object address value (required)")
		}
		if err := ValidateFieldValues(opt, map[string]any{"addr": "123 Main St"}); err == nil {
			t.Fatalf("expected error for non-object address value (optional present)")
		}
	})
}

func TestDocumentField(t *testing.T) {
	defs := []FieldDef{{ID: "license", Type: "document", Required: true}}
	// missing → error
	if err := ValidateFieldValues(defs, map[string]any{}); err == nil {
		t.Fatal("required document missing: want error")
	}
	// a single id string → ok
	if err := ValidateFieldValues(defs, map[string]any{"license": "doc-123"}); err != nil {
		t.Fatalf("single id: %v", err)
	}
	// an array of ids → ok
	if err := ValidateFieldValues(defs, map[string]any{"license": []any{"a", "b"}}); err != nil {
		t.Fatalf("array ids: %v", err)
	}
	// empty array → required error
	if err := ValidateFieldValues(defs, map[string]any{"license": []any{}}); err == nil {
		t.Fatal("required document empty array: want error")
	}
	// optional document missing → ok
	opt := []FieldDef{{ID: "x", Type: "document"}}
	if err := ValidateFieldValues(opt, map[string]any{}); err != nil {
		t.Fatalf("optional doc missing: %v", err)
	}
}

func TestValidateMooringFieldValues(t *testing.T) {
	if err := ValidateMooringFieldValues(nil, map[string]any{
		"bottom":        "sand",
		"chain_size_in": 0.75,
		"winter_stick":  true,
		"docs":          []any{"doc-1"},
	}); err != nil {
		t.Fatalf("valid mooring field_values rejected: %v", err)
	}
	if err := ValidateMooringFieldValues(nil, map[string]any{"  ": "sand"}); err == nil {
		t.Fatal("expected blank key to fail")
	}
	if err := ValidateMooringFieldValues(nil, map[string]any{"nested": map[string]any{"deep": map[string]any{"x": 1}}}); err == nil {
		t.Fatal("expected deeply nested value to fail")
	}
	defs := []FieldDef{{ID: "bottom", Type: "select", Required: true, Options: []string{"sand", "mud", "rock"}}}
	if err := ValidateMooringFieldValues(defs, map[string]any{"bottom": "sand"}); err != nil {
		t.Fatalf("valid schema value rejected: %v", err)
	}
	if err := ValidateMooringFieldValues(defs, map[string]any{"bottom": "coral"}); err == nil {
		t.Fatal("expected invalid select option to fail")
	}

	// False and zero values must remain valid and distinct from nil or missing when required.
	strictDefs := []FieldDef{
		{ID: "bottom", Type: "select", Required: true, Options: []string{"sand", "mud", "rock"}},
		{ID: "transient", Type: "boolean", Required: true},
		{ID: "rated_ft", Type: "number", Required: true},
		{ID: "notes", Type: "textarea", Required: false},
		{ID: "inspected", Type: "date", Required: false},
	}
	if err := ValidateMooringFieldValues(strictDefs, map[string]any{
		"bottom":    "sand",
		"transient": false,
		"rated_ft":  0,
		"notes":     "Shallow near edge",
		"inspected": "2026-06-01",
	}); err != nil {
		t.Fatalf("expected false and 0 required values to pass: %v", err)
	}
	if err := ValidateMooringFieldValues(strictDefs, map[string]any{
		"bottom":    "sand",
		"transient": false,
		"rated_ft":  json.Number("0"),
	}); err != nil {
		t.Fatalf("expected json.Number(0) required value to pass: %v", err)
	}
	for name, bad := range map[string]map[string]any{
		"nil boolean":       {"bottom": "sand", "transient": nil, "rated_ft": 0},
		"missing boolean":   {"bottom": "sand", "rated_ft": 0},
		"nil number":        {"bottom": "sand", "transient": false, "rated_ft": nil},
		"empty number":      {"bottom": "sand", "transient": false, "rated_ft": ""},
		"missing number":    {"bottom": "sand", "transient": false},
		"non-string area":   {"bottom": "sand", "transient": false, "rated_ft": 0, "notes": 123},
		"bad date":          {"bottom": "sand", "transient": false, "rated_ft": 0, "inspected": "not-a-date"},
		"nan json.Number":   {"bottom": "sand", "transient": false, "rated_ft": json.Number("NaN")},
	} {
		if err := ValidateMooringFieldValues(strictDefs, bad); err == nil {
			t.Fatalf("%s: expected validation error, got nil", name)
		}
	}
	if err := ValidateMooringFieldValues([]FieldDef{{ID: "x", Type: "bogus"}}, map[string]any{"x": "1"}); err == nil {
		t.Fatal("expected unsupported field type to fail")
	}
}

func TestValidateFieldValuesStructuredErrors(t *testing.T) {
	defs := []FieldDef{
		{ID: "f-text", Label: "Rack side", Type: "text", Required: true},
		{ID: "f-sel", Label: "Size", Type: "select", Required: true, Options: []string{"S", "M"}},
		{ID: "f-num", Label: "Weight", Type: "number", Required: false},
		{ID: "f-date", Label: "Launch date", Type: "date", Required: false},
		{ID: "f-bool", Label: "Agree", Type: "boolean", Required: true},
		{ID: "f-doc", Label: "Insurance", Type: "document", Required: true},
		{ID: "f-addr", Label: "Address", Type: "address", Required: true},
	}

	check := func(name string, vals map[string]any, wantField, wantSubstr string) {
		t.Helper()
		err := ValidateFieldValues(defs, vals)
		if err == nil {
			t.Fatalf("%s: expected error, got nil", name)
		}
		var verr *ValidationError
		if !errors.As(err, &verr) {
			t.Fatalf("%s: expected *ValidationError, got %T (%v)", name, err, err)
		}
		if verr.FieldID != wantField {
			t.Fatalf("%s: FieldID = %q, want %q", name, verr.FieldID, wantField)
		}
		if !strings.Contains(verr.Message, wantSubstr) {
			t.Fatalf("%s: Message = %q, want substring %q", name, verr.Message, wantSubstr)
		}
	}

	base := map[string]any{
		"f-text": "Left",
		"f-sel":  "S",
		"f-bool": true,
		"f-doc":  "doc-1",
		"f-addr": map[string]any{"street": "1 Main", "city": "Ptown", "state": "MA", "zip": "02657"},
	}
	clone := func(k string, v any) map[string]any {
		m := map[string]any{}
		for bk, bv := range base {
			m[bk] = bv
		}
		if v == nil {
			delete(m, k)
		} else {
			m[k] = v
		}
		return m
	}

	check("whitespace text", clone("f-text", "   "), "f-text", "Rack side")
	check("missing select", clone("f-sel", nil), "f-sel", "Size")
	check("bad select", clone("f-sel", "XL"), "f-sel", "Size")
	check("NaN number", clone("f-num", "NaN"), "f-num", "Weight")
	check("bad date", clone("f-date", "2026-99-99"), "f-date", "Launch date")
	check("missing bool", clone("f-bool", nil), "f-bool", "Agree")
	check("non-bool", clone("f-bool", "yes"), "f-bool", "Agree")
	check("missing doc", clone("f-doc", nil), "f-doc", "Insurance")
	check("missing addr", clone("f-addr", nil), "f-addr", "Address")
	check("bad addr type", clone("f-addr", "1 Main"), "f-addr", "Address")
	check("incomplete addr", clone("f-addr", map[string]any{"street": "1 Main"}), "f-addr", "Address")
}
