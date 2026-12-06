package auth

import (
	"context"
	"database/sql"
	"net/http"
	"time"

	"github.com/alexedwards/scs/postgresstore"
	"github.com/alexedwards/scs/v2"
	"github.com/google/uuid"
)

// Session keys. The session carries only the global identity id (+ csrf); the per-host
// membership is re-resolved each request against the resolved tenant (see resolvePrincipal).
const (
	sessIdentity = "identity_id"
	sessCSRF     = "csrf"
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
	// No Cookie.Domain and Path "/": one cookie for the one host, the root and every town.
	// The session carries only the identity. The membership check for each town
	// (resolvePrincipal) keeps the towns apart, not the cookie.
	return m
}

// PutSession records the authenticated global identity in the session.
func PutSession(ctx context.Context, m *scs.SessionManager, identityID uuid.UUID) {
	m.Put(ctx, sessIdentity, identityID.String())
}

// EnsureCSRF returns the session's CSRF token, generating one if absent.
func EnsureCSRF(ctx context.Context, m *scs.SessionManager) string {
	tok := m.GetString(ctx, sessCSRF)
	if tok == "" {
		tok, _ = NewToken()
		m.Put(ctx, sessCSRF, tok)
	}
	return tok
}

// SessionCSRF returns the stored CSRF token (empty if none).
func SessionCSRF(ctx context.Context, m *scs.SessionManager) string {
	return m.GetString(ctx, sessCSRF)
}

// InvalidateSessions destroys every stored session belonging to identityID (called
// after a password is set/reset). Uses scs Iterate, the supported mechanism.
func InvalidateSessions(ctx context.Context, m *scs.SessionManager, identityID string) error {
	return m.Iterate(ctx, func(ctx context.Context) error {
		if m.GetString(ctx, sessIdentity) == identityID {
			return m.Destroy(ctx)
		}
		return nil
	})
}

// InvalidateOtherSessions destroys every stored session of identityID except the session with
// the token keep. An empty keep destroys every session, as InvalidateSessions does. A super user
// who sets their own password or signs out everywhere keeps the session of the request (#315).
func InvalidateOtherSessions(ctx context.Context, m *scs.SessionManager, identityID, keep string) error {
	return m.Iterate(ctx, func(ctx context.Context) error {
		if m.GetString(ctx, sessIdentity) == identityID && (keep == "" || m.Token(ctx) != keep) {
			return m.Destroy(ctx)
		}
		return nil
	})
}
