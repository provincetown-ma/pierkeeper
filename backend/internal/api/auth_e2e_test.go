package api_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/applications"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/permits"
	"github.com/arelenglish/harbor_master/backend/internal/platform"
	"github.com/arelenglish/harbor_master/backend/internal/profile"
	"github.com/arelenglish/harbor_master/backend/internal/spatial"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
)

// captureMailer records the most recent email (for token links) plus the full history (so
// tests can assert transactional mail to a given recipient).
type captureMailer struct {
	mu   sync.Mutex
	last auth.Email
	sent []auth.Email
}

func (m *captureMailer) Send(_ context.Context, e auth.Email) error {
	m.mu.Lock()
	m.last = e
	m.sent = append(m.sent, e)
	m.mu.Unlock()
	return nil
}

// to returns every captured email addressed to a recipient (in send order).
func (m *captureMailer) to(addr string) []auth.Email {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []auth.Email
	for _, e := range m.sent {
		if e.To == addr {
			out = append(out, e)
		}
	}
	return out
}
func (m *captureMailer) token() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	body := m.last.TextBody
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

type env struct {
	addr    string
	mailer  *captureMailer
	authsvc *auth.Service
	store   *db.Store
	tenantA uuid.UUID // provincetown.localhost
}

func setupAPI(t *testing.T) *env {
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

	var tenantA uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('ptown','Provincetown') RETURNING id`).Scan(&tenantA); err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		`INSERT INTO tenant_domains (tenant_id,hostname,is_primary) VALUES ('` + tenantA.String() + `','provincetown.localhost',true)`,
		`INSERT INTO tenants (slug,name) VALUES ('glou','Gloucester')`,
		`INSERT INTO tenant_domains (tenant_id,hostname,is_primary) SELECT id,'gloucester.localhost',true FROM tenants WHERE slug='glou'`,
		`INSERT INTO platform_admins (email,status) VALUES ('ops@harbor.app','active')`,
		// Built-in Mooring permit type for these post-migration test tenants (the migration
		// seeds it only for tenants present at migrate time; mirrors platform.Create).
		`INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code, active, billing_period, spatial_mode)
		 SELECT id, 'Mooring permit', 'mooring-permit', '', 0, '4000-MOORING', true, 'seasonal', 'mooring' FROM tenants`,
	} {
		if _, err := superPool.Exec(ctx, stmt); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(appPool.Close)
	sqlDB, err := sql.Open("pgx", testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	store := db.NewStore(appPool)
	mailer := &captureMailer{}
	link := func(host, path, raw string) string { return "http://" + host + path + "?token=" + raw }
	sessions := auth.NewSessionManager(sqlDB, false)
	authsvc := auth.NewService(store, mailer, link)
	authsvc.SetSessionInvalidator(func(id uuid.UUID) error {
		return auth.InvalidateSessions(context.Background(), sessions, id.String())
	})
	server := api.NewServer(store, authsvc, sessions, spatial.NewService(store), applications.NewService(store, auth.LogMailer{}, func(host string) string { return "http://" + host + "/reset" }), platform.NewService(store, permits.NewService(store), vessels.NewService(store), profile.NewService(store)), permits.NewService(store), billing.NewService(store), vessels.NewService(store), profile.NewService(store))
	resolver := tenancy.NewHostResolver(api.NewLookup(store), "harbor.app")
	handler := api.NewRouter(server, resolver, sessions, store, nil)

	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)
	return &env{addr: ts.Listener.Addr().String(), mailer: mailer, authsvc: authsvc, store: store, tenantA: tenantA}
}

// client routes all requests to the test server while preserving the URL's Host,
// giving real per-host cookie isolation.
type client struct {
	t    *testing.T
	base string
	http *http.Client
	csrf string
}

func (e *env) client(t *testing.T, host string) *client {
	jar, _ := cookiejar.New(nil)
	addr := e.addr
	hc := &http.Client{
		Jar: jar,
		Transport: &http.Transport{DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "tcp", addr)
		}},
	}
	return &client{t: t, base: "http://" + host, http: hc}
}

func (c *client) get(path string) *http.Response {
	req, _ := http.NewRequest(http.MethodGet, c.base+path, nil)
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("GET %s: %v", path, err)
	}
	return resp
}

func (c *client) post(path string, body any) *http.Response {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req, _ := http.NewRequest(http.MethodPost, c.base+path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("POST %s: %v", path, err)
	}
	return resp
}

func (c *client) ensureCSRF() {
	resp := c.get("/api/v1/auth/csrf")
	defer resp.Body.Close()
	var b struct {
		Token string `json:"token"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&b)
	c.csrf = b.Token
}

func obj(kv ...any) map[string]any {
	m := map[string]any{}
	for i := 0; i+1 < len(kv); i += 2 {
		m[kv[i].(string)] = kv[i+1]
	}
	return m
}

func TestAuthMatrix(t *testing.T) {
	e := setupAPI(t)
	const ptown = "provincetown.localhost"
	const glou = "gloucester.localhost"
	const apex = "harbor.app"

	t.Run("register_verify_login_me_logout", func(t *testing.T) {
		c := e.client(t, ptown)
		c.ensureCSRF()
		if r := c.post("/api/v1/auth/register", obj("email", "a@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
			t.Fatalf("register: %d", r.StatusCode)
		}
		// verify email using the emailed token
		if r := c.post("/api/v1/auth/verify-email", obj("token", e.mailer.token())); r.StatusCode != 204 {
			t.Fatalf("verify: %d", r.StatusCode)
		}
		if r := c.get("/api/v1/auth/me"); r.StatusCode != 200 {
			t.Fatalf("me after register: %d", r.StatusCode)
		}
		if r := c.post("/api/v1/auth/logout", nil); r.StatusCode != 204 {
			t.Fatalf("logout: %d", r.StatusCode)
		}
		// fresh client (no session) -> 401
		if r := e.client(t, ptown).get("/api/v1/auth/me"); r.StatusCode != 401 {
			t.Fatalf("me after logout should be 401, got %d", r.StatusCode)
		}
	})

	t.Run("duplicate_same_tenant_409", func(t *testing.T) {
		c := e.client(t, ptown)
		c.ensureCSRF()
		c.post("/api/v1/auth/register", obj("email", "dup@ptown.test", "password", "supersecret12"))
		if r := c.post("/api/v1/auth/register", obj("email", "dup@ptown.test", "password", "supersecret12")); r.StatusCode != 409 {
			t.Fatalf("expected 409, got %d", r.StatusCode)
		}
	})

	t.Run("claim_unclaimed_then_login", func(t *testing.T) {
		// An action mints an unclaimed account.
		if _, err := e.authsvc.GetOrCreateUser(context.Background(), e.tenantA, "claim@ptown.test", "Claimy"); err != nil {
			t.Fatal(err)
		}
		c := e.client(t, ptown)
		c.ensureCSRF()
		// request a set-password link, set it, then log in
		c.post("/api/v1/auth/request-password-reset", obj("email", "claim@ptown.test"))
		if r := c.post("/api/v1/auth/set-password", obj("token", e.mailer.token(), "password", "claimedpass123")); r.StatusCode != 204 {
			t.Fatalf("set-password: %d", r.StatusCode)
		}
		if r := c.post("/api/v1/auth/login", obj("email", "claim@ptown.test", "password", "claimedpass123")); r.StatusCode != 200 {
			t.Fatalf("login after claim: %d", r.StatusCode)
		}
	})

	t.Run("cross_tenant_session_rejected", func(t *testing.T) {
		c := e.client(t, ptown)
		c.ensureCSRF()
		c.post("/api/v1/auth/register", obj("email", "x@ptown.test", "password", "supersecret12"))
		// Steal the session cookie and replay it against Gloucester's host.
		var sessionCookie *http.Cookie
		ptownURL, _ := url.Parse("http://" + ptown)
		for _, ck := range c.http.Jar.Cookies(ptownURL) {
			if ck.Name == "harbor_session" {
				sessionCookie = ck
			}
		}
		if sessionCookie == nil {
			t.Fatal("no session cookie issued")
		}
		req, _ := http.NewRequest(http.MethodGet, "http://"+glou+"/api/v1/auth/me", nil)
		req.AddCookie(sessionCookie)
		resp, err := c.http.Do(req) // same transport, different host
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != 401 {
			t.Fatalf("cross-tenant replay should be 401, got %d", resp.StatusCode)
		}
	})

	t.Run("realm_separation_and_platform_claim", func(t *testing.T) {
		// Tenant user cannot authenticate at the apex.
		ca := e.client(t, apex)
		ca.ensureCSRF()
		if r := ca.post("/api/v1/auth/login", obj("email", "a@ptown.test", "password", "supersecret12")); r.StatusCode != 401 {
			t.Fatalf("tenant user at apex should 401, got %d", r.StatusCode)
		}
		// Super-admin claims password at apex, then logs in only at apex.
		ca.post("/api/v1/auth/request-password-reset", obj("email", "ops@harbor.app"))
		if r := ca.post("/api/v1/auth/set-password", obj("token", e.mailer.token(), "password", "superadminpw12")); r.StatusCode != 204 {
			t.Fatalf("platform set-password: %d", r.StatusCode)
		}
		if r := ca.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
			t.Fatalf("platform login: %d", r.StatusCode)
		}
		if r := ca.get("/api/v1/auth/me"); r.StatusCode != 200 {
			t.Fatalf("platform me: %d", r.StatusCode)
		}
		// Super-admin credentials do NOT work at a tenant host.
		ct := e.client(t, ptown)
		ct.ensureCSRF()
		if r := ct.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 401 {
			t.Fatalf("super-admin at tenant host should 401, got %d", r.StatusCode)
		}
	})

	t.Run("role_enforcement_user_blocked_from_admin", func(t *testing.T) {
		c := e.client(t, ptown)
		c.ensureCSRF()
		c.post("/api/v1/auth/register", obj("email", "plainuser@ptown.test", "password", "supersecret12"))
		if r := c.get("/api/v1/admin/users"); r.StatusCode != 403 {
			t.Fatalf("user hitting /admin/users should 403, got %d", r.StatusCode)
		}
	})

	t.Run("csrf_required_on_unsafe", func(t *testing.T) {
		c := e.client(t, ptown)
		c.ensureCSRF()
		c.csrf = "" // drop the token
		if r := c.post("/api/v1/auth/login", obj("email", "a@ptown.test", "password", "supersecret12")); r.StatusCode != 403 {
			t.Fatalf("missing CSRF should be 403, got %d", r.StatusCode)
		}
	})

	t.Run("cross_realm_token_rejected", func(t *testing.T) {
		// A platform set-password token must not be consumable at a tenant host.
		ca := e.client(t, apex)
		ca.ensureCSRF()
		ca.post("/api/v1/auth/request-password-reset", obj("email", "ops@harbor.app"))
		platformToken := e.mailer.token()
		ct := e.client(t, ptown)
		ct.ensureCSRF()
		if r := ct.post("/api/v1/auth/set-password", obj("token", platformToken, "password", "whatever123456")); r.StatusCode != 400 {
			t.Fatalf("platform token at tenant host should 400, got %d", r.StatusCode)
		}
	})
}
