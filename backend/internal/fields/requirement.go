package fields

import "strings"

// The unified custom-field requirement model (shared across permit types, vessel types, and the
// applicant profile). One enum everywhere, replacing the old per-table `required` boolean /
// `requirement` enums. A field is gated at one of two moments — when the form is SUBMITTED, or
// when the permit is APPROVED (granted) — or not at all.
const (
	RequirementOptional = "optional"
	RequirementSubmit   = "required_to_submit"
	RequirementApprove  = "required_to_approve"
)

// RequiredAtSubmit reports whether a field with this requirement must be present to submit/save
// the form (the boater-facing gate).
func RequiredAtSubmit(req string) bool { return req == RequirementSubmit }

// RequiredAtApprove reports whether a field with this requirement must be present for the HM to
// approve/grant (the harbormaster-facing gate; overridable → conditional permit).
func RequiredAtApprove(req string) bool { return req == RequirementApprove }

// IsRequired reports whether the field is required at all (either gate) — used where the moment
// doesn't matter (e.g. HM-assigned fields, filled at grant).
func IsRequired(req string) bool { return req == RequirementSubmit || req == RequirementApprove }

// ValidRequirement reports whether s is one of the three requirement levels.
func ValidRequirement(s string) bool {
	return s == RequirementOptional || s == RequirementSubmit || s == RequirementApprove
}

// DocumentIDs extracts the document-id references from a `document` field's value — a single id
// string, or an array of id strings (when the field allows multiple). Blank entries are dropped.
// Shared by validation and by finalize-on-grant (collecting the docs a granted application relied
// on).
func DocumentIDs(v any) []string {
	add := func(out []string, s string) []string {
		if strings.TrimSpace(s) != "" {
			out = append(out, s)
		}
		return out
	}
	switch t := v.(type) {
	case string:
		return add(nil, t)
	case []string:
		out := []string{}
		for _, s := range t {
			out = add(out, s)
		}
		return out
	case []any:
		out := []string{}
		for _, e := range t {
			if s, ok := e.(string); ok {
				out = add(out, s)
			}
		}
		return out
	}
	return nil
}
