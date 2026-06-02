package auth

import (
	"context"
	"database/sql"
	"net/http"
	"time"

	"github.com/alexedwards/scs/postgresstore"
	"github.com/alexedwards/scs/v2"
)

// Session keys.
const (
	sessRealm   = "realm"
	sessSubject = "subject_id"
	sessTenant  = "tenant_id"
	sessCSRF    = "csrf"
)

// NewSessionManager builds an scs manager backed by Postgres. It uses a database/sql
// handle via the already-registered pgx stdlib driver.
func NewSessionManager(sqlDB *sql.DB, production bool) *scs.SessionManager {
	m := scs.New()
	m.Store = postgresstore.New(sqlDB)
	m.Lifetime = 7 * 24 * time.Hour
	m.IdleTimeout = 48 * time.Hour
	m.Cookie.Name = "harbor_session"
	m.Cookie.HttpOnly = true
	m.Cookie.SameSite = http.SameSiteLaxMode
	m.Cookie.Secure = production
	// No Cookie.Domain -> host-scoped: a tenant's cookie is never sent to another
	// host. Core to cross-tenant session isolation.
	return m
}

// PutSession records the authenticated principal in the session.
func PutSession(ctx context.Context, m *scs.SessionManager, id Identity) {
	m.Put(ctx, sessRealm, string(id.Realm))
	m.Put(ctx, sessSubject, id.SubjectID.String())
	m.Put(ctx, sessTenant, id.TenantID.String())
}
