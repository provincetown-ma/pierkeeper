package auth_test

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// fakeMailer captures the last email sent.
type fakeMailer struct {
	mu   sync.Mutex
	last auth.Email
	sent int
}

func (f *fakeMailer) Send(_ context.Context, m auth.Email) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.last = m
	f.sent++
	return nil
}
func (f *fakeMailer) Last() auth.Email { f.mu.Lock(); defer f.mu.Unlock(); return f.last }
func (f *fakeMailer) Count() int       { f.mu.Lock(); defer f.mu.Unlock(); return f.sent }

// tokenFromLink extracts ?token=… from the most recent email's text body.
func tokenFromLink(body string) string {
	i := strings.Index(body, "token=")
	if i < 0 {
		return ""
	}
	rest := body[i+len("token="):]
	if j := strings.IndexAny(rest, " \n\t"); j >= 0 {
		rest = rest[:j]
	}
	return rest
}

type fixture struct {
	store   *db.Store
	svc     *auth.Service
	mailer  *fakeMailer
	tenantA uuid.UUID
	tenantB uuid.UUID
	adminID uuid.UUID // a platform_admin
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer superPool.Close()

	var a, b, admin uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('ptown','Provincetown') RETURNING id`).Scan(&a); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('glou','Gloucester') RETURNING id`).Scan(&b); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx, `INSERT INTO platform_admins (email,status) VALUES ('ops@harbor.app','active') RETURNING id`).Scan(&admin); err != nil {
		t.Fatal(err)
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(appPool.Close)

	store := db.NewStore(appPool)
	mailer := &fakeMailer{}
	link := func(host, path, raw string) string { return "https://" + host + path + "?token=" + raw }
	svc := auth.NewService(store, mailer, link)
	return &fixture{store: store, svc: svc, mailer: mailer, tenantA: a, tenantB: b, adminID: admin}
}

func TestRegisterCreatesUserAndSendsVerification(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	id, err := f.svc.Register(ctx, f.tenantA, "provincetown.localhost", "boater@x.test", "hunter2hunter2", "Bo Ater")
	if err != nil {
		t.Fatal(err)
	}
	if id.Role != auth.RoleUser || id.Realm != auth.RealmTenant {
		t.Fatalf("unexpected identity: %+v", id)
	}
	if f.mailer.Count() != 1 || tokenFromLink(f.mailer.Last().TextBody) == "" {
		t.Fatalf("expected a verification email with a token link, got %+v", f.mailer.Last())
	}
}

func TestRegisterDuplicateSameTenantRejected(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	if _, err := f.svc.Register(ctx, f.tenantA, "h", "dup@x.test", "passwordpassword", ""); err != nil {
		t.Fatal(err)
	}
	_, err := f.svc.Register(ctx, f.tenantA, "h", "dup@x.test", "passwordpassword", "")
	if !errors.Is(err, auth.ErrEmailTaken) {
		t.Fatalf("expected ErrEmailTaken, got %v", err)
	}
	// Same email at a DIFFERENT tenant is allowed.
	if _, err := f.svc.Register(ctx, f.tenantB, "h", "dup@x.test", "passwordpassword", ""); err != nil {
		t.Fatalf("same email at another tenant should work: %v", err)
	}
}

func TestLoginFlows(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	if _, err := f.svc.Register(ctx, f.tenantA, "h", "li@x.test", "correctpassword1", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Login(ctx, f.tenantA, "li@x.test", "correctpassword1"); err != nil {
		t.Fatalf("valid login failed: %v", err)
	}
	if _, err := f.svc.Login(ctx, f.tenantA, "li@x.test", "wrong"); !errors.Is(err, auth.ErrInvalidCredentials) {
		t.Fatalf("expected ErrInvalidCredentials, got %v", err)
	}
	// A user at tenant A cannot be found at tenant B's scope.
	if _, err := f.svc.Login(ctx, f.tenantB, "li@x.test", "correctpassword1"); !errors.Is(err, auth.ErrInvalidCredentials) {
		t.Fatalf("cross-tenant login must fail: %v", err)
	}
}

func TestClaimUnclaimedAccountThenLogin(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	// Simulate an action minting an unclaimed account.
	uid, err := f.svc.GetOrCreateUser(ctx, f.tenantA, "claim@x.test", "Claimy")
	if err != nil {
		t.Fatal(err)
	}
	if uid == uuid.Nil {
		t.Fatal("no user id")
	}
	// Unclaimed login fails.
	if _, err := f.svc.Login(ctx, f.tenantA, "claim@x.test", "whatever"); err == nil {
		t.Fatal("unclaimed account must not log in")
	}
	// Request a set-password link, then set it.
	if err := f.svc.RequestSetPassword(ctx, f.tenantA, "h", "claim@x.test"); err != nil {
		t.Fatal(err)
	}
	raw := tokenFromLink(f.mailer.Last().TextBody)
	if raw == "" {
		t.Fatal("no set-password token emailed")
	}
	if err := f.svc.SetPassword(ctx, f.tenantA, raw, "freshpassword12"); err != nil {
		t.Fatalf("set password: %v", err)
	}
	if _, err := f.svc.Login(ctx, f.tenantA, "claim@x.test", "freshpassword12"); err != nil {
		t.Fatalf("login after claim failed: %v", err)
	}
	// Token is single-use.
	if err := f.svc.SetPassword(ctx, f.tenantA, raw, "another1234567"); !errors.Is(err, auth.ErrInvalidToken) {
		t.Fatalf("expected single-use token, got %v", err)
	}
}

func TestVerifyEmail(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	if _, err := f.svc.Register(ctx, f.tenantA, "h", "ve@x.test", "passwordpassword", ""); err != nil {
		t.Fatal(err)
	}
	raw := tokenFromLink(f.mailer.Last().TextBody)
	if err := f.svc.VerifyEmail(ctx, f.tenantA, raw); err != nil {
		t.Fatalf("verify: %v", err)
	}
	id, _ := f.svc.Login(ctx, f.tenantA, "ve@x.test", "passwordpassword")
	if !id.EmailVerified {
		t.Fatal("email should be verified after VerifyEmail")
	}
}

func TestDeactivatedAccountTokensRejected(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	id, err := f.svc.Register(ctx, f.tenantA, "h", "dead@x.test", "passwordpassword", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := f.store.WithTenantTx(ctx, f.tenantA, func(q *gen.Queries) error {
		return q.DeactivateUser(ctx, id.SubjectID)
	}); err != nil {
		t.Fatal(err)
	}
	// Login is rejected for a deactivated account.
	if _, err := f.svc.Login(ctx, f.tenantA, "dead@x.test", "passwordpassword"); !errors.Is(err, auth.ErrDeactivated) {
		t.Fatalf("expected ErrDeactivated, got %v", err)
	}
	// No set-password token is issued for a deactivated account.
	before := f.mailer.Count()
	if err := f.svc.RequestSetPassword(ctx, f.tenantA, "h", "dead@x.test"); err != nil {
		t.Fatal(err)
	}
	if f.mailer.Count() != before {
		t.Fatal("no token should be issued for a deactivated account")
	}
}

func TestPlatformLoginAndClaim(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	// Bootstrapped super-admin has no password yet -> claim via apex.
	if err := f.svc.RequestSetPasswordPlatform(ctx, "harbor.app", "ops@harbor.app"); err != nil {
		t.Fatal(err)
	}
	raw := tokenFromLink(f.mailer.Last().TextBody)
	if raw == "" {
		t.Fatal("no platform set-password token")
	}
	if err := f.svc.SetPasswordPlatform(ctx, raw, "superadminpass1"); err != nil {
		t.Fatalf("platform set password: %v", err)
	}
	id, err := f.svc.LoginPlatform(ctx, "ops@harbor.app", "superadminpass1")
	if err != nil {
		t.Fatalf("platform login: %v", err)
	}
	if id.Realm != auth.RealmPlatform || id.Role != auth.RoleSuperAdmin {
		t.Fatalf("unexpected platform identity: %+v", id)
	}
}
