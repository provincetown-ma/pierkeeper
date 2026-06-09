package vessels

import (
	"errors"
	"testing"
)

func TestPrepareFields_BuiltInOverriddenFromCatalog(t *testing.T) {
	// A built-in field whose client-sent label/type are WRONG must be overridden from
	// the catalog (server integrity).
	out, err := prepareFields([]TypeFieldInput{
		{Key: "color", Label: "WRONG LABEL", Type: "number", Show: "always", Requirement: "optional", BuiltIn: true},
	})
	if err != nil {
		t.Fatalf("prepareFields: %v", err)
	}
	if len(out) != 1 {
		t.Fatalf("want 1 field, got %d", len(out))
	}
	if out[0].Label != "Color" || out[0].Type != "text" {
		t.Fatalf("built-in field not overridden from catalog: got label=%q type=%q", out[0].Label, out[0].Type)
	}
	if !out[0].BuiltIn {
		t.Fatalf("built-in flag lost")
	}
}

func TestPrepareFields_DuplicateKeys(t *testing.T) {
	_, err := prepareFields([]TypeFieldInput{
		{Key: "color", Show: "always", Requirement: "optional", BuiltIn: true},
		{Key: "color", Show: "always", Requirement: "optional", BuiltIn: true},
	})
	if !errors.Is(err, ErrBadRequest) {
		t.Fatalf("duplicate keys: want ErrBadRequest, got %v", err)
	}
}

func TestPrepareFields_SelectWithoutOptions(t *testing.T) {
	_, err := prepareFields([]TypeFieldInput{
		{Label: "Pick one", Type: "select", Show: "always", Requirement: "optional", BuiltIn: false},
	})
	if !errors.Is(err, ErrBadRequest) {
		t.Fatalf("select without options: want ErrBadRequest, got %v", err)
	}
}

func TestPrepareFields_InvalidShow(t *testing.T) {
	_, err := prepareFields([]TypeFieldInput{
		{Label: "X", Type: "text", Show: "sometimes", Requirement: "optional", BuiltIn: false},
	})
	if !errors.Is(err, ErrBadRequest) {
		t.Fatalf("invalid show: want ErrBadRequest, got %v", err)
	}
}

func TestPrepareFields_InvalidRequirement(t *testing.T) {
	_, err := prepareFields([]TypeFieldInput{
		{Label: "X", Type: "text", Show: "always", Requirement: "maybe", BuiltIn: false},
	})
	if !errors.Is(err, ErrBadRequest) {
		t.Fatalf("invalid requirement: want ErrBadRequest, got %v", err)
	}
}

func TestPrepareFields_InvalidType(t *testing.T) {
	_, err := prepareFields([]TypeFieldInput{
		{Label: "X", Type: "blob", Show: "always", Requirement: "optional", BuiltIn: false},
	})
	if !errors.Is(err, ErrBadRequest) {
		t.Fatalf("invalid type: want ErrBadRequest, got %v", err)
	}
}

func TestPrepareFields_EmptyKeyDerivedFromLabel(t *testing.T) {
	out, err := prepareFields([]TypeFieldInput{
		{Key: "", Label: "Rig Type!", Type: "text", Show: "always", Requirement: "optional", BuiltIn: false},
	})
	if err != nil {
		t.Fatalf("prepareFields: %v", err)
	}
	if out[0].Key != "rig-type" {
		t.Fatalf("custom key not derived from label: got %q", out[0].Key)
	}
}
