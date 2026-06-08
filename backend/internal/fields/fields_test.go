package fields

import "testing"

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
