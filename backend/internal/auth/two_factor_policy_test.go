package auth

import (
	"testing"

	"github.com/google/uuid"
)

// TestNeedFor checks the table "What each request needs" of the design (issue #634).
func TestNeedFor(t *testing.T) {
	town := uuid.New()
	both := TwoFactorPolicy{Employees: true, Customers: true}
	none := TwoFactorPolicy{}
	cases := []struct {
		name   string
		id     *Identity
		policy TwoFactorPolicy
		want   Strength
	}{
		{"visitor", nil, both, StrengthNone},
		{"super user at the root", &Identity{IsPlatformAdmin: true}, none, StrengthStrong},
		{"super user in a town with no policy", &Identity{IsPlatformAdmin: true, TenantID: town}, none, StrengthStrong},
		{"impersonation", &Identity{TenantID: town, Impersonator: &Impersonator{}}, none, StrengthStrong},
		{"person at the root", &Identity{}, both, StrengthNone},
		{"admin, employees on", &Identity{TenantID: town, Role: RoleAdmin}, TwoFactorPolicy{Employees: true}, StrengthStrong},
		{"admin, customers only", &Identity{TenantID: town, Role: RoleAdmin}, TwoFactorPolicy{Customers: true}, StrengthNone},
		{"customer with a record, customers on", &Identity{TenantID: town, Role: "user"}, TwoFactorPolicy{Customers: true}, StrengthWeak},
		{"customer without a record, customers on", &Identity{TenantID: town}, TwoFactorPolicy{Customers: true}, StrengthWeak},
		{"customer, employees only", &Identity{TenantID: town, Role: "user"}, TwoFactorPolicy{Employees: true}, StrengthNone},
		{"customer, no policy", &Identity{TenantID: town}, none, StrengthNone},
	}
	for _, c := range cases {
		if got := NeedFor(c.id, c.policy); got != c.want {
			t.Errorf("%s: need %v, want %v", c.name, got, c.want)
		}
	}
	if NeedsTownPolicy(&Identity{IsPlatformAdmin: true, TenantID: town}) || NeedsTownPolicy(&Identity{}) {
		t.Error("the policy of a town was read where it cannot change the need")
	}
	if !NeedsTownPolicy(&Identity{TenantID: town}) {
		t.Error("the policy of a town was not read for a person in the town")
	}
}

// TestWithoutFactor checks the state that the removal refusal uses.
func TestWithoutFactor(t *testing.T) {
	app, mail := uuid.New(), uuid.New()
	st := TwoFactorState{Factors: []Factor{{ID: app, Kind: FactorTOTP}, {ID: mail, Kind: FactorEmail}}, RecoveryCodesLeft: 10}
	if got := st.WithoutFactor(app).Strongest(); got != StrengthWeak {
		t.Fatalf("without the app: %v, want weak", got)
	}
	if got := st.WithoutFactor(mail).Strongest(); got != StrengthStrong {
		t.Fatalf("without email codes: %v, want strong", got)
	}
	if len(st.Factors) != 2 {
		t.Fatal("WithoutFactor changed the original state")
	}
}
