// Package profile holds the per-tenant applicant profile-field schema (mirroring the
// vessel-type field schema), the per-user profile values, and the completeness helper.
// Phase 1: schema CRUD + seed + reads + ProfileComplete. Apply enforcement + conditional
// grant land in Phase 2.
package profile

// builtinField maps a built-in profile field_key to its label + field_type + default
// requirement. The configurator may edit the requirement, but never the key/label/type.
type builtinField struct {
	Key, Label, Type, Requirement string
}

// builtins is the default applicant-profile schema seeded per tenant (mirrors migration
// 0038's backfill). Order is the seeded position.
var builtins = []builtinField{
	{Key: "full_name", Label: "Full name", Type: "text", Requirement: "required_to_submit"},
	{Key: "mailing_address", Label: "Mailing address", Type: "address", Requirement: "required_to_submit"},
	{Key: "phone", Label: "Phone", Type: "text", Requirement: "optional"},
	{Key: "seasonal_address", Label: "Seasonal address", Type: "address", Requirement: "optional"},
}

// catalogLookup resolves a built-in field_key from the catalog.
func catalogLookup(key string) (builtinField, bool) {
	for _, f := range builtins {
		if f.Key == key {
			return f, true
		}
	}
	return builtinField{}, false
}

// nameFieldKey is the built-in profile field whose value syncs to users.display_name.
const nameFieldKey = "full_name"
