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
	sessIdentity           = "identity_id"
	sessCSRF               = "csrf"
	sessImpersonator       = "impersonator_id"
	sessImpersonationUntil = "impersonation_until"
	sessMFAPendingIdentity = "mfa_pending_identity_id"
	sessMFAPendingMethod   = "mfa_pending_method"
	sessMFAPendingUntil    = "mfa_pending_until"
	sessMFASetupSecret     = "mfa_setup_secret"
	sessMFASetupMethod     = "mfa_setup_method"
)

// ImpersonationTTL limits how long a Superuser may stay signed in as another person.
const ImpersonationTTL = time.Hour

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

// ClearImpersonation removes impersonation metadata from the session.
func ClearImpersonation(ctx context.Context, m *scs.SessionManager) {
	m.Remove(ctx, sessImpersonator)
	m.Remove(ctx, sessImpersonationUntil)
}

// PutMFAPending stores a short-lived pending MFA login state in the session (before full login).
func PutMFAPending(ctx context.Context, m *scs.SessionManager, identityID uuid.UUID, method string, until time.Time) {
	m.Put(ctx, sessMFAPendingIdentity, identityID.String())
	m.Put(ctx, sessMFAPendingMethod, method)
	m.Put(ctx, sessMFAPendingUntil, until.Unix())
}

// GetMFAPending returns the pending MFA login state if present and unexpired.
func GetMFAPending(ctx context.Context, m *scs.SessionManager, now time.Time) (uuid.UUID, string, bool) {
	rawID := m.GetString(ctx, sessMFAPendingIdentity)
	method := m.GetString(ctx, sessMFAPendingMethod)
	until := m.GetInt64(ctx, sessMFAPendingUntil)
	if rawID == "" || method == "" || until == 0 || now.Unix() > until {
		return uuid.Nil, "", false
	}
	id, err := uuid.Parse(rawID)
	if err != nil {
		return uuid.Nil, "", false
	}
	return id, method, true
}

// ClearMFAPending removes pending MFA login state from the session.
func ClearMFAPending(ctx context.Context, m *scs.SessionManager) {
	m.Remove(ctx, sessMFAPendingIdentity)
	m.Remove(ctx, sessMFAPendingMethod)
	m.Remove(ctx, sessMFAPendingUntil)
}

// PutMFASetup stores a pending MFA enrollment secret or method in the session until confirmed.
func PutMFASetup(ctx context.Context, m *scs.SessionManager, method, secret string) {
	m.Put(ctx, sessMFASetupMethod, method)
	m.Put(ctx, sessMFASetupSecret, secret)
}

// GetMFASetup returns the pending MFA enrollment method and secret.
func GetMFASetup(ctx context.Context, m *scs.SessionManager) (method, secret string) {
	return m.GetString(ctx, sessMFASetupMethod), m.GetString(ctx, sessMFASetupSecret)
}

// ClearMFASetup removes pending MFA enrollment state from the session.
func ClearMFASetup(ctx context.Context, m *scs.SessionManager) {
	m.Remove(ctx, sessMFASetupMethod)
	m.Remove(ctx, sessMFASetupSecret)
}

// StartImpersonation rotates the session token, records targetID as the active identity,
// preserves impersonatorID inside the session, and caps the session lifetime at until.
func StartImpersonation(ctx context.Context, m *scs.SessionManager, impersonatorID, targetID uuid.UUID, until time.Time) error {
	if err := m.RenewToken(ctx); err != nil {
		return err
	}
	m.Put(ctx, sessIdentity, targetID.String())
	m.Put(ctx, sessImpersonator, impersonatorID.String())
	m.Put(ctx, sessImpersonationUntil, until.Unix())
	m.SetDeadline(ctx, until)
	EnsureCSRF(ctx, m)
	return nil
}

// EndImpersonation rotates the session token, restores impersonatorID as the active identity,
// removes impersonation metadata, and resets the session lifetime to normal.
func EndImpersonation(ctx context.Context, m *scs.SessionManager, impersonatorID uuid.UUID) error {
	if err := m.RenewToken(ctx); err != nil {
		return err
	}
	m.Put(ctx, sessIdentity, impersonatorID.String())
	ClearImpersonation(ctx, m)
	EnsureCSRF(ctx, m)
	return nil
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

func sessionMatchesIdentity(ctx context.Context, m *scs.SessionManager, identityID string) bool {
	return m.GetString(ctx, sessIdentity) == identityID || m.GetString(ctx, sessImpersonator) == identityID
}

// InvalidateSessions destroys every stored session belonging to identityID (called
// after a password is set/reset), including impersonation sessions for or by identityID.
func InvalidateSessions(ctx context.Context, m *scs.SessionManager, identityID string) error {
	return m.Iterate(ctx, func(ctx context.Context) error {
		if sessionMatchesIdentity(ctx, m, identityID) {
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
		if sessionMatchesIdentity(ctx, m, identityID) && (keep == "" || m.Token(ctx) != keep) {
			return m.Destroy(ctx)
		}
		return nil
	})
}
