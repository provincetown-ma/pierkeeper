package auth_test

import (
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

// A platform super user has no admin power in a town. Only the admin role of the town record
// gives it (account model, issue #263).
func TestIsAdminHereReadsOnlyTheRole(t *testing.T) {
	for _, c := range []struct {
		role     string
		platform bool
		want     bool
	}{
		{"admin", false, true},
		{"", true, false},
		{"user", true, false},
		{"admin", true, true},
		{"", false, false},
	} {
		id := &auth.Identity{Role: c.role, IsPlatformAdmin: c.platform}
		if got := id.IsAdminHere(); got != c.want {
			t.Errorf("role %q platform %v: IsAdminHere = %v, want %v", c.role, c.platform, got, c.want)
		}
	}
}

func TestCanHasNoSuperUserShortcut(t *testing.T) {
	perm := auth.PermissionRecordSales
	for _, c := range []struct {
		name string
		id   auth.Identity
		want bool
	}{
		{"super user without a role", auth.Identity{IsPlatformAdmin: true}, false},
		{"super user with a permission but no role", auth.Identity{IsPlatformAdmin: true, Permissions: []string{perm}}, false},
		{"admin with the permission", auth.Identity{Role: auth.RoleAdmin, Permissions: []string{perm}}, true},
		{"admin without the permission", auth.Identity{Role: auth.RoleAdmin}, false},
		{"admin and super user without the permission", auth.Identity{Role: auth.RoleAdmin, IsPlatformAdmin: true}, false},
		{"admin and super user with the permission", auth.Identity{Role: auth.RoleAdmin, IsPlatformAdmin: true, Permissions: []string{perm}}, true},
	} {
		if got := c.id.Can(perm); got != c.want {
			t.Errorf("%s: Can = %v, want %v", c.name, got, c.want)
		}
	}
	if got := (&auth.Identity{IsPlatformAdmin: true}).EffectivePermissions(); len(got) != 0 {
		t.Errorf("a super user holds no permission in a town: %v", got)
	}
}
