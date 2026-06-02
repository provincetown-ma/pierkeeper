package auth

import (
	"context"
	"net/http"

	"github.com/alexedwards/scs/v2"
	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// LoadIdentity resolves the session principal, binds it to the resolved host, and
// stores the Identity in context. MUST run after scs.LoadAndSave and
// tenancy.Middleware. Any inconsistency fails closed to anonymous (no identity).
func LoadIdentity(store *db.Store, sessions *scs.SessionManager) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			if id := resolvePrincipal(ctx, store, sessions); id != nil {
				ctx = WithIdentity(ctx, id)
			}
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func resolvePrincipal(ctx context.Context, store *db.Store, sessions *scs.SessionManager) *Identity {
	realm := Realm(sessions.GetString(ctx, sessRealm))
	subjectID, err := uuid.Parse(sessions.GetString(ctx, sessSubject))
	if err != nil {
		return nil
	}
	tenant, hasTenant := tenancy.FromContext(ctx)

	switch realm {
	case RealmTenant:
		// A tenant session is valid only on its own tenant's host.
		if !hasTenant || sessions.GetString(ctx, sessTenant) != tenant.ID.String() {
			return nil
		}
		var id *Identity
		_ = store.WithTenantTx(ctx, tenant.ID, func(q *gen.Queries) error {
			u, e := q.GetUserByID(ctx, subjectID)
			if e != nil || u.Status != "active" {
				return e
			}
			id = &Identity{
				Realm: RealmTenant, SubjectID: u.ID, TenantID: tenant.ID, Email: u.Email,
				Role: u.Role, DisplayName: deref(u.DisplayName), EmailVerified: u.EmailVerifiedAt.Valid,
			}
			return nil
		})
		return id

	case RealmPlatform:
		// A platform session is valid only at the apex (no resolved tenant).
		if hasTenant {
			return nil
		}
		a, e := store.Queries().GetPlatformAdminByID(ctx, subjectID)
		if e != nil || a.Status != "active" {
			return nil
		}
		return &Identity{
			Realm: RealmPlatform, SubjectID: a.ID, Email: a.Email, Role: RoleSuperAdmin,
			DisplayName: deref(a.DisplayName), EmailVerified: a.EmailVerifiedAt.Valid,
		}
	}
	return nil
}

// RequireAuth rejects anonymous requests with 401.
func RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := IdentityFrom(r.Context()); !ok {
			http.Error(w, "authentication required", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// RequireAdmin allows a tenant admin or a super-admin; others get 401/403.
func RequireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, ok := IdentityFrom(r.Context())
		if !ok {
			http.Error(w, "authentication required", http.StatusUnauthorized)
			return
		}
		if id.Role != RoleAdmin && id.Role != RoleSuperAdmin {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// RequireSuperAdmin allows only the platform realm.
func RequireSuperAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, ok := IdentityFrom(r.Context())
		if !ok {
			http.Error(w, "authentication required", http.StatusUnauthorized)
			return
		}
		if id.Realm != RealmPlatform {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// CSRF requires a matching X-CSRF-Token header (== the session token) on unsafe
// methods. Safe methods pass through. The SPA obtains the token from GET /auth/csrf.
func CSRF(sessions *scs.SessionManager) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions:
				next.ServeHTTP(w, r)
				return
			}
			want := SessionCSRF(r.Context(), sessions)
			if want == "" || r.Header.Get("X-CSRF-Token") != want {
				http.Error(w, "csrf token invalid", http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
