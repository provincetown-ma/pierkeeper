package profile

import "testing"

func TestProfileComplete(t *testing.T) {
	schema := []ProfileField{
		{Key: "full_name", Type: "text", Requirement: "required_to_submit"},
		{Key: "mailing_address", Type: "address", Requirement: "required_to_submit"},
		{Key: "phone", Type: "text", Requirement: "optional"},
		{Key: "seasonal_address", Type: "address", Requirement: "optional"},
	}
	fullAddr := map[string]any{"street": "1 Main St", "city": "Provincetown", "state": "MA", "zip": "02657"}

	t.Run("all required present -> complete", func(t *testing.T) {
		if !ProfileComplete(schema, map[string]any{"full_name": "Cap Ahab", "mailing_address": fullAddr}) {
			t.Fatalf("expected complete")
		}
	})

	t.Run("missing required text -> incomplete", func(t *testing.T) {
		if ProfileComplete(schema, map[string]any{"mailing_address": fullAddr}) {
			t.Fatalf("expected incomplete (no full_name)")
		}
	})

	t.Run("blank required text -> incomplete", func(t *testing.T) {
		if ProfileComplete(schema, map[string]any{"full_name": "  ", "mailing_address": fullAddr}) {
			t.Fatalf("expected incomplete (blank full_name)")
		}
	})

	t.Run("required address missing a part -> incomplete", func(t *testing.T) {
		partial := map[string]any{"street": "1 Main St", "city": "Provincetown", "state": "MA"} // no zip
		if ProfileComplete(schema, map[string]any{"full_name": "Cap Ahab", "mailing_address": partial}) {
			t.Fatalf("expected incomplete (address missing zip)")
		}
	})

	t.Run("optional fields absent -> still complete", func(t *testing.T) {
		if !ProfileComplete(schema, map[string]any{"full_name": "Cap Ahab", "mailing_address": fullAddr}) {
			t.Fatalf("expected complete with optionals absent")
		}
	})

	t.Run("required document field checks single string and non-empty slice", func(t *testing.T) {
		docSchema := append(schema, ProfileField{Key: "docs", Type: "document", Requirement: "required_to_submit"})
		if ProfileComplete(docSchema, map[string]any{"full_name": "Cap Ahab", "mailing_address": fullAddr, "docs": []any{}}) {
			t.Fatalf("expected incomplete for empty slice []any{}")
		}
		if ProfileComplete(docSchema, map[string]any{"full_name": "Cap Ahab", "mailing_address": fullAddr, "docs": []any{"  "}}) {
			t.Fatalf("expected incomplete for blank-only slice")
		}
		if ProfileComplete(docSchema, map[string]any{"full_name": "Cap Ahab", "mailing_address": fullAddr, "docs": ""}) {
			t.Fatalf("expected incomplete for empty string")
		}
		if !ProfileComplete(docSchema, map[string]any{"full_name": "Cap Ahab", "mailing_address": fullAddr, "docs": []any{"doc-1"}}) {
			t.Fatalf("expected complete for []any{\"doc-1\"}")
		}
		if !ProfileComplete(docSchema, map[string]any{"full_name": "Cap Ahab", "mailing_address": fullAddr, "docs": "doc-1"}) {
			t.Fatalf("expected complete for single document string")
		}
	})
}

func TestValueBlankSlices(t *testing.T) {
	if !valueBlank([]any{}) || !valueBlank([]any{"  "}) || !valueBlank([]string{}) || !valueBlank([]string{" "}) {
		t.Fatalf("expected empty/whitespace slices to be blank")
	}
	if valueBlank([]any{"doc-1"}) || valueBlank([]string{"doc-1"}) {
		t.Fatalf("expected non-empty slices not to be blank")
	}
}

func TestPrepareFieldsBuiltInIntegrity(t *testing.T) {
	t.Run("built-in label/type derived, requirement editable", func(t *testing.T) {
		out, err := prepareFields([]ProfileField{
			{Key: "phone", Label: "Hacked label", Type: "number", Requirement: "required_to_submit"}, // override attempt
		})
		if err != nil {
			t.Fatalf("prepare: %v", err)
		}
		var phone *ProfileField
		for i := range out {
			if out[i].Key == "phone" {
				phone = &out[i]
			}
		}
		if phone == nil {
			t.Fatalf("phone built-in missing")
		}
		if phone.Label != "Phone" || phone.Type != "text" {
			t.Fatalf("built-in label/type should be catalog-derived: %+v", phone)
		}
		if phone.Requirement != "required_to_submit" {
			t.Fatalf("requirement should be editable, got %q", phone.Requirement)
		}
		if !phone.BuiltIn {
			t.Fatalf("phone should be built-in")
		}
	})

	t.Run("dropped built-ins are re-added", func(t *testing.T) {
		out, err := prepareFields(nil) // client dropped everything
		if err != nil {
			t.Fatalf("prepare: %v", err)
		}
		if len(out) != len(builtins) {
			t.Fatalf("want %d built-ins re-added, got %d", len(builtins), len(out))
		}
	})

	t.Run("custom select with no options -> error", func(t *testing.T) {
		_, err := prepareFields([]ProfileField{{Label: "Pick one", Type: "select", Requirement: "optional"}})
		if err == nil {
			t.Fatalf("expected error for select with no options")
		}
	})

	t.Run("duplicate custom key -> error", func(t *testing.T) {
		_, err := prepareFields([]ProfileField{
			{Key: "boat-color", Label: "Color", Type: "text", Requirement: "optional"},
			{Key: "boat-color", Label: "Color again", Type: "text", Requirement: "optional"},
		})
		if err == nil {
			t.Fatalf("expected error for duplicate custom key")
		}
	})

	t.Run("bad requirement enum -> error", func(t *testing.T) {
		_, err := prepareFields([]ProfileField{{Key: "phone", Requirement: "sometimes"}})
		if err == nil {
			t.Fatalf("expected error for bad requirement")
		}
	})
}
