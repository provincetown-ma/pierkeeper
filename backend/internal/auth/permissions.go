package auth

import (
	"net/http"
	"slices"

	"github.com/google/uuid"
)

// A permission is a named capability an ADMIN membership holds on top of the role. The role
// says "this person works for the municipality"; a permission says which sensitive things they
// may do. A platform super-admin holds every permission. Add a new one to Permissions; the
// admin user page lists them and the web reads them from /auth/me.

// PermissionSendMessages lets an admin send a message to customers (email, in-app, text).
const PermissionSendMessages = "messages.send"

// PermissionRecordSales lets an admin record counter sales (products sold at the counter).
const PermissionRecordSales = "sales.record"

// Permission describes one permission for the admin who grants it.
type Permission struct {
	Key         string
	Label       string
	Description string
}

// Permissions is the catalog, in display order.
var Permissions = []Permission{
	{
		Key:         PermissionSendMessages,
		Label:       "Send messages to customers",
		Description: "Email, notify in the app, or text any group of customers, such as every mooring holder before a storm.",
	},
	{
		Key:         PermissionRecordSales,
		Label:       "Record counter sales",
		Description: "Sell products at the counter (ice, bait, a pump-out) and take payment or put the sale on the customer's account.",
	},
}

// KnownPermission reports whether key is in the catalog.
func KnownPermission(key string) bool {
	return slices.ContainsFunc(Permissions, func(p Permission) bool { return p.Key == key })
}

// Can reports whether the principal holds a permission in the current town: a Superuser inside
// a town holds every permission, and an admin holds the permissions granted to them.
func (i *Identity) Can(perm string) bool {
	return (i.IsPlatformAdmin && i.TenantID != uuid.Nil) || (i.Role == RoleAdmin && slices.Contains(i.Permissions, perm))
}

// EffectivePermissions lists every permission the principal holds here, in catalog order.
func (i *Identity) EffectivePermissions() []string {
	out := []string{}
	for _, p := range Permissions {
		if i.Can(p.Key) {
			out = append(out, p.Key)
		}
	}
	return out
}

// RequirePermission allows only a principal holding perm at this host (401 anonymous, 403 else).
func RequirePermission(perm string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			id, ok := IdentityFrom(r.Context())
			if !ok {
				http.Error(w, "authentication required", http.StatusUnauthorized)
				return
			}
			if !id.Can(perm) {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
