package auth

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/email"
)

// Sentinel errors. Handlers collapse login-related errors to a single generic 401
// to avoid account enumeration; the service stays precise so it is testable.
var (
	ErrEmailTaken         = errors.New("email already registered for this tenant")
	ErrInvalidCredentials = errors.New("invalid credentials")
	ErrInvalidToken       = errors.New("invalid or expired token")
	ErrDeactivated        = errors.New("account deactivated")
)

const tokenTTL = 24 * time.Hour

const (
	kindVerify      = "email_verification"
	kindSetPassword = "set_password"
)

// LinkBuilder builds an absolute URL for an email link, e.g.
// https://provincetown.localhost/set-password?token=RAW
type LinkBuilder func(host, path, rawToken string) string

// Service holds the auth flows for both realms (tenant users + platform admins).
type Service struct {
	store      *db.Store
	mailer     Mailer
	link       LinkBuilder
	invalidate func(subjectID uuid.UUID) error
	now        func() time.Time
}

func NewService(store *db.Store, mailer Mailer, link LinkBuilder) *Service {
	return &Service{
		store:      store,
		mailer:     mailer,
		link:       link,
		invalidate: func(uuid.UUID) error { return nil },
		now:        time.Now,
	}
}

// SetSessionInvalidator wires the function that kills a principal's other sessions
// (called after a password is set/reset). Defaults to a no-op.
func (s *Service) SetSessionInvalidator(fn func(uuid.UUID) error) { s.invalidate = fn }

// ---------- tenant realm ----------

// Register creates a tenant `user` with a password, emails a verification link, and
// returns the identity. Errors ErrEmailTaken on a same-tenant duplicate.
func (s *Service) Register(ctx context.Context, tenantID uuid.UUID, host, email, password, displayName string) (*Identity, error) {
	hash, err := Hash(password)
	if err != nil {
		return nil, err
	}
	var ident *Identity
	var rawToken string
	err = s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if _, e := q.GetUserByEmail(ctx, email); e == nil {
			return ErrEmailTaken
		} else if !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		u, e := q.CreateUserAccount(ctx, gen.CreateUserAccountParams{
			TenantID: tenantID, Email: email, Role: RoleUser,
			PasswordHash: &hash, DisplayName: ptrOrNil(displayName),
		})
		if e != nil {
			return e
		}
		raw, e := s.issueToken(ctx, q, tenantID, u.ID, kindVerify)
		if e != nil {
			return e
		}
		rawToken = raw
		ident = &Identity{
			Realm: RealmTenant, SubjectID: u.ID, TenantID: tenantID,
			Email: email, Role: RoleUser, DisplayName: displayName, EmailVerified: false,
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.email(ctx, host, email, kindVerify, rawToken)
	return ident, nil
}

// GetOrCreateUser returns an existing tenant user or mints an unclaimed one (no
// password). Future features (e.g. mooring rental) call this.
func (s *Service) GetOrCreateUser(ctx context.Context, tenantID uuid.UUID, email, displayName string) (uuid.UUID, error) {
	var id uuid.UUID
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		u, e := q.GetUserByEmail(ctx, email)
		if e == nil {
			id = u.ID
			return nil
		}
		if !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		created, e := q.CreateUserAccount(ctx, gen.CreateUserAccountParams{
			TenantID: tenantID, Email: email, Role: RoleUser,
			PasswordHash: nil, DisplayName: ptrOrNil(displayName),
		})
		if e != nil {
			return e
		}
		id = created.ID
		return nil
	})
	return id, err
}

// Login authenticates a tenant user. Distinct errors (collapsed to 401 by handlers).
func (s *Service) Login(ctx context.Context, tenantID uuid.UUID, email, password string) (*Identity, error) {
	var ident *Identity
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		u, e := q.GetUserByEmail(ctx, email)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrInvalidCredentials
		} else if e != nil {
			return e
		}
		if u.Status != "active" {
			return ErrDeactivated
		}
		ok, e := Verify(password, deref(u.PasswordHash))
		if e != nil {
			return e
		}
		if !ok {
			return ErrInvalidCredentials
		}
		ident = &Identity{
			Realm: RealmTenant, SubjectID: u.ID, TenantID: tenantID, Email: u.Email,
			Role: u.Role, DisplayName: deref(u.DisplayName), EmailVerified: u.EmailVerifiedAt.Valid,
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return ident, nil
}

// RequestSetPassword emails a set-password link (claim or reset). Enumeration-safe:
// returns nil whether or not the account exists; no token for deactivated accounts.
func (s *Service) RequestSetPassword(ctx context.Context, tenantID uuid.UUID, host, email string) error {
	var rawToken, to string
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		u, e := q.GetUserByEmail(ctx, email)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil // no-op, no enumeration
		} else if e != nil {
			return e
		}
		if u.Status != "active" {
			return nil // never issue a token for a deactivated account
		}
		raw, e := s.issueToken(ctx, q, tenantID, u.ID, kindSetPassword)
		if e != nil {
			return e
		}
		rawToken, to = raw, u.Email
		return nil
	})
	if err != nil {
		return err
	}
	if rawToken != "" {
		s.email(ctx, host, to, kindSetPassword, rawToken)
	}
	return nil
}

// ResendVerification re-issues a verification email (enumeration-safe).
func (s *Service) ResendVerification(ctx context.Context, tenantID uuid.UUID, host, email string) error {
	var rawToken, to string
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		u, e := q.GetUserByEmail(ctx, email)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil
		} else if e != nil {
			return e
		}
		if u.Status != "active" || u.EmailVerifiedAt.Valid {
			return nil
		}
		raw, e := s.issueToken(ctx, q, tenantID, u.ID, kindVerify)
		if e != nil {
			return e
		}
		rawToken, to = raw, u.Email
		return nil
	})
	if err != nil {
		return err
	}
	if rawToken != "" {
		s.email(ctx, host, to, kindVerify, rawToken)
	}
	return nil
}

// SetPassword consumes a set-password token, sets the new hash + verifies email, and
// invalidates the user's other sessions. Serves both claim and reset.
func (s *Service) SetPassword(ctx context.Context, tenantID uuid.UUID, rawToken, newPassword string) error {
	hash, err := Hash(newPassword)
	if err != nil {
		return err
	}
	var subject uuid.UUID
	err = s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		row, e := q.ConsumeAuthToken(ctx, gen.ConsumeAuthTokenParams{TokenHash: HashToken(rawToken), Kind: kindSetPassword})
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrInvalidToken
		} else if e != nil {
			return e
		}
		u, e := q.GetUserByID(ctx, row.UserID)
		if e != nil {
			return e
		}
		if u.Status != "active" {
			return ErrInvalidToken // reject reactivation via token
		}
		if e := q.SetUserPassword(ctx, gen.SetUserPasswordParams{ID: u.ID, PasswordHash: &hash}); e != nil {
			return e
		}
		subject = u.ID
		return nil
	})
	if err != nil {
		return err
	}
	return s.invalidate(subject)
}

// VerifyEmail consumes an email_verification token and marks the user verified.
func (s *Service) VerifyEmail(ctx context.Context, tenantID uuid.UUID, rawToken string) error {
	return s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		row, e := q.ConsumeAuthToken(ctx, gen.ConsumeAuthTokenParams{TokenHash: HashToken(rawToken), Kind: kindVerify})
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrInvalidToken
		} else if e != nil {
			return e
		}
		return q.SetUserVerified(ctx, row.UserID)
	})
}

// issueToken stores HashToken(raw) and returns the raw token for the email link.
func (s *Service) issueToken(ctx context.Context, q *gen.Queries, tenantID, userID uuid.UUID, kind string) (string, error) {
	raw, err := NewToken()
	if err != nil {
		return "", err
	}
	err = q.InsertAuthToken(ctx, gen.InsertAuthTokenParams{
		TenantID: tenantID, UserID: userID, Kind: kind,
		TokenHash: HashToken(raw), ExpiresAt: s.expiry(),
	})
	if err != nil {
		return "", err
	}
	return raw, nil
}

// ---------- admin management (tenant realm) ----------

// CreateTenantAdmin creates an unclaimed `admin` user in the given tenant and emails
// a set-password (claim) link. ErrEmailTaken on a same-tenant duplicate.
func (s *Service) CreateTenantAdmin(ctx context.Context, tenantID uuid.UUID, host, email, displayName string) (gen.CreateUserAccountRow, error) {
	var out gen.CreateUserAccountRow
	var rawToken string
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if _, e := q.GetUserByEmail(ctx, email); e == nil {
			return ErrEmailTaken
		} else if !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		u, e := q.CreateUserAccount(ctx, gen.CreateUserAccountParams{
			TenantID: tenantID, Email: email, Role: RoleAdmin,
			PasswordHash: nil, DisplayName: ptrOrNil(displayName),
		})
		if e != nil {
			return e
		}
		raw, e := s.issueToken(ctx, q, tenantID, u.ID, kindSetPassword)
		if e != nil {
			return e
		}
		out, rawToken = u, raw
		return nil
	})
	if err != nil {
		return gen.CreateUserAccountRow{}, err
	}
	s.email(ctx, host, email, kindSetPassword, rawToken)
	return out, nil
}

// ListAdmins lists the admins of a tenant.
func (s *Service) ListAdmins(ctx context.Context, tenantID uuid.UUID) ([]gen.ListTenantAdminsRow, error) {
	var rows []gen.ListTenantAdminsRow
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		r, e := q.ListTenantAdmins(ctx)
		rows = r
		return e
	})
	return rows, err
}

// ListTenantUsers lists a tenant's users (optionally filtered by role) with a vessel
// count, for the broadened admin users directory. RLS-scoped. role ∈ {all, admin, user}.
func (s *Service) ListTenantUsers(ctx context.Context, tenantID uuid.UUID, role string) ([]gen.ListTenantUsersRow, error) {
	var rows []gen.ListTenantUsersRow
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		r, e := q.ListTenantUsers(ctx, role)
		rows = r
		return e
	})
	return rows, err
}

// DeactivateUser deactivates a user within a tenant (RLS confines it to that tenant).
func (s *Service) DeactivateUser(ctx context.Context, tenantID, userID uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		return q.DeactivateUser(ctx, userID)
	})
}

// ReactivateUser reactivates a deactivated user within a tenant (RLS confines it to that tenant).
func (s *Service) ReactivateUser(ctx context.Context, tenantID, userID uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		return q.ReactivateUser(ctx, userID)
	})
}

// GetAdminUser fetches a single user by ID within a tenant (RLS confines it to that tenant).
// Returns pgx.ErrNoRows if not found.
func (s *Service) GetAdminUser(ctx context.Context, tenantID, userID uuid.UUID) (gen.GetUserByIDRow, error) {
	var row gen.GetUserByIDRow
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		r, e := q.GetUserByID(ctx, userID)
		row = r
		return e
	})
	return row, err
}

// TenantIDBySlug resolves a tenant slug to its id (non-RLS; for super-admin targeting).
func (s *Service) TenantIDBySlug(ctx context.Context, slug string) (uuid.UUID, error) {
	t, err := s.store.Queries().GetTenantBySlug(ctx, slug)
	if err != nil {
		return uuid.Nil, err
	}
	return t.ID, nil
}

// TenantHost returns a tenant's primary hostname (for building claim links that must
// land at the tenant's host, e.g. when a super-admin creates an admin from the apex).
func (s *Service) TenantHost(ctx context.Context, tenantID uuid.UUID) (string, error) {
	return s.store.Queries().GetTenantPrimaryHost(ctx, tenantID)
}

// ---------- platform realm (super-admins; no tenant, no RLS) ----------

func (s *Service) LoginPlatform(ctx context.Context, email, password string) (*Identity, error) {
	a, err := s.store.Queries().GetPlatformAdminByEmail(ctx, email)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrInvalidCredentials
	} else if err != nil {
		return nil, err
	}
	if a.Status != "active" {
		return nil, ErrDeactivated
	}
	ok, err := Verify(password, deref(a.PasswordHash))
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrInvalidCredentials
	}
	return &Identity{
		Realm: RealmPlatform, SubjectID: a.ID, Email: a.Email, Role: RoleSuperAdmin,
		DisplayName: deref(a.DisplayName), EmailVerified: a.EmailVerifiedAt.Valid,
	}, nil
}

func (s *Service) RequestSetPasswordPlatform(ctx context.Context, host, email string) error {
	a, err := s.store.Queries().GetPlatformAdminByEmail(ctx, email)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	if a.Status != "active" {
		return nil
	}
	raw, err := NewToken()
	if err != nil {
		return err
	}
	if err := s.store.Queries().InsertPlatformAuthToken(ctx, gen.InsertPlatformAuthTokenParams{
		PlatformAdminID: a.ID, Kind: kindSetPassword, TokenHash: HashToken(raw), ExpiresAt: s.expiry(),
	}); err != nil {
		return err
	}
	s.email(ctx, host, a.Email, kindSetPassword, raw)
	return nil
}

func (s *Service) SetPasswordPlatform(ctx context.Context, rawToken, newPassword string) error {
	hash, err := Hash(newPassword)
	if err != nil {
		return err
	}
	adminID, err := s.store.Queries().ConsumePlatformAuthToken(ctx, gen.ConsumePlatformAuthTokenParams{
		TokenHash: HashToken(rawToken), Kind: kindSetPassword,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrInvalidToken
	} else if err != nil {
		return err
	}
	a, err := s.store.Queries().GetPlatformAdminByID(ctx, adminID)
	if err != nil {
		return err
	}
	if a.Status != "active" {
		return ErrInvalidToken
	}
	if err := s.store.Queries().SetPlatformAdminPassword(ctx, gen.SetPlatformAdminPasswordParams{ID: adminID, PasswordHash: &hash}); err != nil {
		return err
	}
	return s.invalidate(adminID)
}

// ---------- helpers ----------

func (s *Service) expiry() pgtype.Timestamptz {
	return pgtype.Timestamptz{Time: s.now().Add(tokenTTL), Valid: true}
}

func (s *Service) email(ctx context.Context, host, to, kind, rawToken string) {
	var subject, path, heading, intro, button string
	switch kind {
	case kindVerify:
		subject, path = "Verify your email", "/verify-email"
		heading, intro, button = "Verify your email", "Confirm your email address to activate your account.", "Verify email"
	default: // kindSetPassword
		subject, path = "Set your password", "/set-password"
		heading, intro, button = "Set your password", "Use the button below to set or reset your account password.", "Set password"
	}
	link := s.link(host, path, rawToken)
	htmlBody, textBody := email.Render(email.Message{
		Brand:     s.brandForHost(ctx, host),
		Preheader: intro,
		Heading:   heading,
		Body:      []string{intro},
		Button:    &email.Button{Text: button, URL: link},
	})
	msg := Email{To: to, Subject: subject, HTMLBody: htmlBody, TextBody: textBody}
	if err := s.mailer.Send(ctx, msg); err != nil {
		// Best-effort: the user can re-request. Do not fail the calling action.
		_ = err
	}
}

// brandForHost resolves the email brand from the request host: a known tenant host
// gets that municipality's name + color; anything else (the apex / platform) gets the
// default HarborMaster brand.
func (s *Service) brandForHost(ctx context.Context, host string) email.Brand {
	if row, err := s.store.Queries().GetTenantByHostname(ctx, host); err == nil {
		return email.Brand{Name: row.Name, Color: row.PrimaryColor}
	}
	return email.DefaultBrand
}

func ptrOrNil(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
