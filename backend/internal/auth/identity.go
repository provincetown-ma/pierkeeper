package auth

import (
	"context"

	"github.com/google/uuid"
)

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

// Identity is the authenticated principal for a request (nil/absent if anonymous).
type Identity struct {
	Realm         Realm
	SubjectID     uuid.UUID // users.id or platform_admins.id
	TenantID      uuid.UUID // tenant realm only
	Email         string
	Role          string // "admin" | "user" (tenant) ; "super_admin" (platform)
	DisplayName   string
	EmailVerified bool
}

type idCtxKey struct{}

func WithIdentity(ctx context.Context, id *Identity) context.Context {
	return context.WithValue(ctx, idCtxKey{}, id)
}

// IdentityFrom returns the authenticated principal, or (nil,false) if anonymous.
func IdentityFrom(ctx context.Context) (*Identity, bool) {
	id, ok := ctx.Value(idCtxKey{}).(*Identity)
	return id, ok && id != nil
}
