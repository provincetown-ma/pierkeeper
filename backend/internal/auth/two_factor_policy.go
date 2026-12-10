package auth

import "github.com/google/uuid"

// TwoFactorPolicy is the two-factor policy of one town (issue #634).
type TwoFactorPolicy struct {
	// Employees: a person with an admin grant in the town needs a strong factor.
	Employees bool
	// Customers: every other signed-in person in the town needs a factor (weak is enough).
	Customers bool
}

// NeedFor returns the strength that the principal id needs in the place of the request, under
// the policy of the town. The rules (design, "What each request needs"):
//   - A super user needs strong everywhere: in every town and at the root.
//   - An impersonation session needs strong, because a super user acts in it.
//   - In a town, a person with an admin grant needs strong when Employees is on.
//   - In a town, every other signed-in person needs weak when Customers is on.
//   - Anything else needs nothing.
func NeedFor(id *Identity, p TwoFactorPolicy) Strength {
	switch {
	case id == nil:
		return StrengthNone
	case id.IsPlatformAdmin || id.Impersonator != nil:
		return StrengthStrong
	case id.TenantID == uuid.Nil:
		return StrengthNone
	case id.Role == RoleAdmin:
		if p.Employees {
			return StrengthStrong
		}
		return StrengthNone
	case p.Customers:
		return StrengthWeak
	default:
		return StrengthNone
	}
}

// NeedsTownPolicy reports whether NeedFor depends on the policy of the town for id. When it
// is false, the caller does not need to read the policy.
func NeedsTownPolicy(id *Identity) bool {
	return id != nil && !id.IsPlatformAdmin && id.Impersonator == nil && id.TenantID != uuid.Nil
}
