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

// Impersonator holds the preserved Superuser identity during an active impersonation session.
// It never grants Superuser privileges to general routes; it exists only for session
// restoration, banner metadata, and audit and feed attribution.
type Impersonator struct {
	IdentityID  uuid.UUID
	Email       string
	DisplayName string
	Phone       string
	ExpiresAt   time.Time
}

// Identity is the authenticated principal for a request (nil/absent if anonymous). The
// credential is global (the identities table); the membership fields carry the principal's
// context AT THE CURRENT HOST (zero if the apex or a role-less visitor).
type Identity struct {
	IdentityID           uuid.UUID // identities.id — always present for an authenticated principal
	Email                string
	Phone                string
	DisplayName          string
	EmailVerified        bool
	IsPlatformAdmin      bool          // folds the former super-admin realm
	AdminNavigationOrder []string      // personal menu preferences on the global identity
	PhotoUpdatedAt       *time.Time    // when the profile photo was last set; nil = none
	MFAMethod            string        // "totp" | "email_otp" | "sms_otp" | "" (disabled)
	MFAResetScheduledAt  *time.Time    // non-nil while a 24-hour self-service MFA reset is pending
	Impersonator         *Impersonator // set only while a Superuser is signed in as this account

	// Per-host membership context (zero if apex or a role-less visitor):
	TenantID     uuid.UUID // the resolved host's tenant
	MembershipID uuid.UUID // users.id at this tenant (zero if no membership here)
	Role         string    // "admin" | "user" | "" (role-less at this host)
	Permissions  []string  // granted to the admin membership here (see permissions.go)
}

// IsImpersonating reports whether a Superuser is signed in as this account.
func (i *Identity) IsImpersonating() bool { return i != nil && i.Impersonator != nil }

// RealIdentityID returns the Superuser's identity id during impersonation, else IdentityID.
func (i *Identity) RealIdentityID() uuid.UUID {
	if i != nil && i.Impersonator != nil {
		return i.Impersonator.IdentityID
	}
	return i.IdentityID
}

// RealUserID returns the acting membership id, or uuid.Nil during impersonation so audit and
// feed rows do not attribute the action to the target person's town record.
func (i *Identity) RealUserID() uuid.UUID {
	if i != nil && i.Impersonator != nil {
		return uuid.Nil
	}
	return i.MembershipID
}

// RealEmail returns the Superuser's email during impersonation, else Email.
func (i *Identity) RealEmail() string {
	if i != nil && i.Impersonator != nil {
		return i.Impersonator.Email
	}
	return i.Email
}

// RealDisplayName returns the Superuser's display name during impersonation, else DisplayName.
func (i *Identity) RealDisplayName() string {
	if i != nil && i.Impersonator != nil {
		return i.Impersonator.DisplayName
	}
	return i.DisplayName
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
