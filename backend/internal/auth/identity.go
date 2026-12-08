package auth

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// Realm is retained as a thin compatibility label. Under the unified-identity model there is
// ONE global credential; "realm" no longer gates authentication. It survives only where a few
// call sites still annotate intent (tenant-context vs apex/platform-context).
type Realm string

const (
	RealmTenant   Realm = "tenant"
	RealmPlatform Realm = "platform"
)

// Role strings.
const (
	RoleAdmin      = "admin"
	RoleUser       = "user"
	RoleSuperAdmin = "super_admin"
)

// Identity is the authenticated principal for a request (nil/absent if anonymous). The
// credential is global (the identities table); the membership fields carry the principal's
// context AT THE CURRENT HOST (zero if the apex or a role-less visitor).
type Identity struct {
	IdentityID           uuid.UUID // identities.id — always present for an authenticated principal
	Email                string
	DisplayName          string
	EmailVerified        bool
	IsPlatformAdmin      bool       // folds the former super-admin realm
	AdminNavigationOrder []string   // personal menu preferences on the global identity
	PhotoUpdatedAt       *time.Time // when the profile photo was last set; nil = none

	// Per-host membership context (zero if apex or a role-less visitor):
	TenantID     uuid.UUID // the resolved host's tenant
	MembershipID uuid.UUID // users.id at this tenant (zero if no membership here)
	Role         string    // "admin" | "user" | "" (role-less at this host)
	Permissions  []string  // granted to the admin membership here (see permissions.go)
}

// IsAdminHere reports whether the principal may administer the current town: an explicit
// admin grant, or a Superuser inside a town. At the apex (TenantID == uuid.Nil), a Superuser
// has no town-admin role.
func (i *Identity) IsAdminHere() bool {
	return i.Role == RoleAdmin || (i.IsPlatformAdmin && i.TenantID != uuid.Nil)
}

// HasTownRecord reports whether an active internal record exists for the person in the current
// town. Nothing may refuse a signed-in person only because the record is missing.
func (i *Identity) HasTownRecord() bool { return i.MembershipID != uuid.Nil }

type idCtxKey struct{}

func WithIdentity(ctx context.Context, id *Identity) context.Context {
	return context.WithValue(ctx, idCtxKey{}, id)
}

// IdentityFrom returns the authenticated principal, or (nil,false) if anonymous.
func IdentityFrom(ctx context.Context) (*Identity, bool) {
	id, ok := ctx.Value(idCtxKey{}).(*Identity)
	return id, ok && id != nil
}
