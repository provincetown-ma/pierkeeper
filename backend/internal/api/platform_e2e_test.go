package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// patch/del extend the shared test client (package api_test) with the verbs the
// platform console needs. They mirror post(): JSON body, attach CSRF on unsafe methods.
func (c *client) patch(path string, body any) *http.Response {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req, _ := http.NewRequest(http.MethodPatch, c.base+path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("PATCH %s: %v", path, err)
	}
	return resp
}

func (c *client) put(path string, body any) *http.Response {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req, _ := http.NewRequest(http.MethodPut, c.base+path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	c.extra(req)
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("PUT %s: %v", path, err)
	}
	return resp
}

func (c *client) del(path string) *http.Response {
	req, _ := http.NewRequest(http.MethodDelete, c.base+path, nil)
	if c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("DELETE %s: %v", path, err)
	}
	return resp
}

// superAdmin claims the seeded super-admin's password at the apex and logs in,
// returning an authenticated apex client.
func (e *env) superAdmin(t *testing.T) *client {
	t.Helper()
	c := e.client(t, "")
	c.ensureCSRF()
	c.post("/api/v1/auth/request-password-reset", obj("email", "ops@harbor.app"))
	if r := c.post("/api/v1/auth/set-password", obj("token", e.mailer.token(), "password", "superadminpw12")); r.StatusCode != 204 {
		t.Fatalf("super-admin set-password: %d", r.StatusCode)
	}
	if r := c.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("super-admin login: %d", r.StatusCode)
	}
	return c
}

type municipalityDetail struct {
	Id     string `json:"id"`
	Slug   string `json:"slug"`
	Name   string `json:"name"`
	Admins []struct {
		Email string `json:"email"`
	} `json:"admins"`
}

func TestPlatformConsole(t *testing.T) {
	e := setupAPI(t)
	sa := e.superAdmin(t)

	var newport municipalityDetail
	t.Run("create", func(t *testing.T) {
		r := sa.post("/api/v1/admin/tenants", obj(
			"name", "Newport", "slug", "newport", "primaryColor", "#112233",
		))
		if r.StatusCode != 200 {
			t.Fatalf("create: %d", r.StatusCode)
		}
		decode(t, r, &newport)
		if newport.Slug != "newport" || newport.Name != "Newport" {
			t.Fatalf("unexpected detail: %+v", newport)
		}
	})

	t.Run("list_includes_new", func(t *testing.T) {
		r := sa.get("/api/v1/admin/tenants")
		if r.StatusCode != 200 {
			t.Fatalf("list: %d", r.StatusCode)
		}
		var list []struct {
			Slug string `json:"slug"`
		}
		decode(t, r, &list)
		found := false
		for _, m := range list {
			if m.Slug == "newport" {
				found = true
			}
		}
		if !found {
			t.Fatal("newport missing from list")
		}
	})

	t.Run("duplicate_slug_409", func(t *testing.T) {
		if r := sa.post("/api/v1/admin/tenants", obj("name", "Dup", "slug", "newport")); r.StatusCode != 409 {
			t.Fatalf("dup slug: %d", r.StatusCode)
		}
	})

	t.Run("invalid_slug_400", func(t *testing.T) {
		if r := sa.post("/api/v1/admin/tenants", obj("name", "Bad", "slug", "Not A Slug")); r.StatusCode != 400 {
			t.Fatalf("invalid slug: %d", r.StatusCode)
		}
	})

	t.Run("reserved_slug_400_names_the_field", func(t *testing.T) {
		// "login" is a path of the platform host, so it cannot be the address of a town.
		r := sa.post("/api/v1/admin/tenants", obj("name", "Login", "slug", "login"))
		if r.StatusCode != 400 {
			t.Fatalf("reserved slug: %d", r.StatusCode)
		}
		var er struct {
			Message string  `json:"message"`
			Field   *string `json:"field"`
		}
		decode(t, r, &er)
		// The message names the same thing as the field: the slug.
		if er.Field == nil || *er.Field != "slug" || !strings.Contains(er.Message, "This slug is reserved or invalid.") {
			t.Fatalf("reserved slug body: %+v", er)
		}
	})

	t.Run("update_branding", func(t *testing.T) {
		r := sa.patch("/api/v1/admin/tenants/"+newport.Id, obj("name", "Newport Harbor"))
		if r.StatusCode != 200 {
			t.Fatalf("patch: %d", r.StatusCode)
		}
		var d municipalityDetail
		decode(t, r, &d)
		if d.Name != "Newport Harbor" {
			t.Fatalf("name not updated: %q", d.Name)
		}
	})

	t.Run("invite_first_admin", func(t *testing.T) {
		r := sa.post("/api/v1/admin/users", obj("email", "mayor@newport.test", "tenantSlug", "newport"))
		if r.StatusCode != 200 {
			t.Fatalf("invite admin: %d", r.StatusCode)
		}
		// The invite links to the town's path under the platform host.
		invites := e.mailer.to("mayor@newport.test")
		if len(invites) == 0 || !strings.Contains(invites[len(invites)-1].TextBody, "/newport/set-password?token=") {
			t.Fatalf("invite link must go to /newport/set-password: %+v", invites)
		}
		// detail now lists the admin
		dr := sa.get("/api/v1/admin/tenants/" + newport.Id)
		var d municipalityDetail
		decode(t, dr, &d)
		if len(d.Admins) != 1 || d.Admins[0].Email != "mayor@newport.test" {
			t.Fatalf("admins: %+v", d.Admins)
		}
	})

	t.Run("not_found_404", func(t *testing.T) {
		if r := sa.get("/api/v1/admin/tenants/00000000-0000-0000-0000-000000000000"); r.StatusCode != 404 {
			t.Fatalf("missing tenant: %d", r.StatusCode)
		}
	})

	t.Run("set_location", func(t *testing.T) {
		if r := sa.put("/api/v1/admin/tenants/"+newport.Id+"/location",
			obj("centerLat", 41.49, "centerLng", -71.31, "zoom", 14)); r.StatusCode != 204 {
			t.Fatalf("set location: %d", r.StatusCode)
		}
		// detail now reflects the location
		dr := sa.get("/api/v1/admin/tenants/" + newport.Id)
		var d struct {
			Location *struct {
				CenterLat float64 `json:"centerLat"`
				CenterLng float64 `json:"centerLng"`
				Zoom      float64 `json:"zoom"`
			} `json:"location"`
		}
		decode(t, dr, &d)
		if d.Location == nil || d.Location.Zoom != 14 || d.Location.CenterLat != 41.49 {
			t.Fatalf("location not persisted: %+v", d.Location)
		}
		// unknown tenant -> 404
		if r := sa.put("/api/v1/admin/tenants/00000000-0000-0000-0000-000000000000/location",
			obj("centerLat", 1.0, "centerLng", 2.0, "zoom", 10)); r.StatusCode != 404 {
			t.Fatalf("location on missing tenant should 404, got %d", r.StatusCode)
		}
	})

	t.Run("get_by_slug", func(t *testing.T) {
		r := sa.get("/api/v1/admin/tenants/by-slug/newport")
		if r.StatusCode != 200 {
			t.Fatalf("by-slug: %d", r.StatusCode)
		}
		var d municipalityDetail
		decode(t, r, &d)
		if d.Id != newport.Id || d.Slug != "newport" {
			t.Fatalf("by-slug returned wrong tenant: %+v", d)
		}
		if r := sa.get("/api/v1/admin/tenants/by-slug/does-not-exist"); r.StatusCode != 404 {
			t.Fatalf("unknown slug should 404, got %d", r.StatusCode)
		}
	})

	t.Run("unauthenticated_401", func(t *testing.T) {
		if r := e.client(t, "").get("/api/v1/admin/tenants"); r.StatusCode != 401 {
			t.Fatalf("anon: %d", r.StatusCode)
		}
	})

	t.Run("tenant_admin_forbidden_403", func(t *testing.T) {
		// A tenant admin (claimed) must not reach the platform console.
		if r := sa.post("/api/v1/admin/users", obj("email", "admin@ptown.test", "tenantSlug", "ptown")); r.StatusCode != 200 {
			t.Fatalf("seed tenant admin: %d", r.StatusCode)
		}
		// The super-admin calls from the root, but the invite link opens the town.
		if mails := e.mailer.to("admin@ptown.test"); len(mails) == 0 || !strings.Contains(mails[len(mails)-1].TextBody, "http://harbor.app/ptown/set-password?token=") {
			t.Fatalf("the invite link is not under the town base: %+v", mails)
		}
		ct := e.client(t, "ptown")
		ct.ensureCSRF()
		ct.post("/api/v1/auth/request-password-reset", obj("email", "admin@ptown.test"))
		ct.post("/api/v1/auth/set-password", obj("token", e.mailer.token(), "password", "tenantadminpw12"))
		ct.post("/api/v1/auth/login", obj("email", "admin@ptown.test", "password", "tenantadminpw12"))
		if r := ct.get("/api/v1/admin/tenants"); r.StatusCode != 403 {
			t.Fatalf("tenant admin at platform console should 403, got %d", r.StatusCode)
		}
	})

	t.Run("audit_recorded", func(t *testing.T) {
		var n int
		if err := e.store.Pool().QueryRow(context.Background(),
			`SELECT count(*) FROM platform_audit_log WHERE action = 'tenant.create'`).Scan(&n); err != nil {
			t.Fatalf("audit query: %v", err)
		}
		if n < 1 {
			t.Fatalf("expected >=1 tenant.create audit rows, got %d", n)
		}
	})
}

// TestSuperUserGrantsHimselfAndAnotherPerson: a super user makes himself, and then a person
// who already has a customer record, an admin of a town. Each grant is audited. The console
// list of a town returns the admins only.
func TestSuperUserGrantsHimselfAndAnotherPerson(t *testing.T) {
	e := setupAPI(t)
	sa := e.superAdmin(t)
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	// A customer who already has a record in the town.
	var identityID, recordID string
	if err := pool.QueryRow(ctx, `WITH i AS (INSERT INTO identities (status) VALUES ('active') RETURNING id), e AS (INSERT INTO identity_emails (identity_id,email,is_primary) SELECT id,'boater@x.test',true FROM i) SELECT id::text FROM i`).Scan(&identityID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO users (tenant_id, identity_id, email, role, status) VALUES ($1,$2,'boater@x.test','user','active') RETURNING id::text`,
		e.tenantA, identityID).Scan(&recordID); err != nil {
		t.Fatal(err)
	}

	// Before any grant the console list is empty.
	var list []struct {
		Id    string `json:"id"`
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	decode(t, sa.get("/api/v1/admin/users?tenantSlug=ptown&role=all"), &list)
	if len(list) != 0 {
		t.Fatalf("no admin yet, the console must see no customer: %+v", list)
	}

	// The super user grants himself (he has no record: one is created).
	if r := sa.post("/api/v1/admin/users", obj("email", "ops@harbor.app", "tenantSlug", "ptown")); r.StatusCode != 200 {
		t.Fatalf("self grant: %d", r.StatusCode)
	}
	// And promotes the customer (the record is reused).
	var promoted struct{ Id, Role string }
	r := sa.post("/api/v1/admin/users", obj("email", "boater@x.test", "tenantSlug", "ptown"))
	if r.StatusCode != 200 {
		t.Fatalf("promote: %d", r.StatusCode)
	}
	decode(t, r, &promoted)
	if promoted.Id != recordID || promoted.Role != "admin" {
		t.Fatalf("promotion must keep the record: %+v want %s", promoted, recordID)
	}
	// A second grant of an active admin answers 409.
	if c := sa.post("/api/v1/admin/users", obj("email", "boater@x.test", "tenantSlug", "ptown")).StatusCode; c != 409 {
		t.Fatalf("repeat: want 409, got %d", c)
	}

	// The town detail lists both. The admin list ignores role=all and returns admins only.
	var detail municipalityDetail
	decode(t, sa.get("/api/v1/admin/tenants/by-slug/ptown"), &detail)
	if len(detail.Admins) != 2 {
		t.Fatalf("admins: %+v", detail.Admins)
	}
	// Add a customer too: the console list must not show him.
	if _, err := pool.Exec(ctx, `WITH i AS (INSERT INTO identities (status) VALUES ('active') RETURNING id) INSERT INTO identity_emails (identity_id,email,is_primary) SELECT id,'other@x.test',true FROM i`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO users (tenant_id, identity_id, email, role, status)
		SELECT $1, identity_id, email, 'user', 'active' FROM identity_emails WHERE email='other@x.test'`, e.tenantA); err != nil {
		t.Fatal(err)
	}
	decode(t, sa.get("/api/v1/admin/users?tenantSlug=ptown&role=all"), &list)
	if len(list) != 2 {
		t.Fatalf("console list: %+v", list)
	}
	for _, u := range list {
		if u.Role != "admin" {
			t.Fatalf("the console list must return admins only: %+v", list)
		}
	}

	// Two audit rows, one for each grant, with the town, the actor and the target.
	var self, other int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log WHERE action='platform.town_admin.grant'
		AND tenant_id=$1 AND actor_email='ops@harbor.app' AND detail->>'email'='ops@harbor.app' AND detail->>'self'='true'`, e.tenantA).Scan(&self); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log WHERE action='platform.town_admin.grant'
		AND tenant_id=$1 AND detail->>'email'='boater@x.test' AND detail->>'self'='false'`, e.tenantA).Scan(&other); err != nil {
		t.Fatal(err)
	}
	if self != 1 || other != 1 {
		t.Fatalf("audit rows: self %d other %d", self, other)
	}
	// The feed carries the grant too.
	var feedRows int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE tenant_id=$1 AND kind IN ('member.created','member.role')`, e.tenantA).Scan(&feedRows); err != nil {
		t.Fatal(err)
	}
	if feedRows != 2 {
		t.Fatalf("feed rows: %d", feedRows)
	}
	// The super user, now an admin of the town, holds every permission there.
	var perms int
	if err := pool.QueryRow(ctx, `SELECT coalesce(array_length(permissions,1),0) FROM users u JOIN identity_emails ie ON ie.identity_id=u.identity_id WHERE ie.email='ops@harbor.app' AND u.tenant_id=$1`, e.tenantA).Scan(&perms); err != nil {
		t.Fatal(err)
	}
	if perms == 0 {
		t.Fatal("the self-granted admin holds no permission")
	}
}

// TestSlugAliasRedirectAndCollisionE2E checks 308 permanent redirects on a slug alias,
// canonical follow-through, by-slug lookup, and slug collision refusals on create.
func TestSlugAliasRedirectAndCollisionE2E(t *testing.T) {
	e := setupAPI(t)
	sa := e.superAdmin(t)
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	if _, err := pool.Exec(ctx, `INSERT INTO tenant_slug_aliases (slug, tenant_id) VALUES ('ptown-old', $1)`, e.tenantA); err != nil {
		t.Fatal(err)
	}

	// Create refuses a slug in tenant_slug_aliases with 409 on field "slug".
	for _, slug := range []string{"ptown-old", "ptown"} {
		r := sa.post("/api/v1/admin/tenants", obj("name", "Collision", "slug", slug))
		if r.StatusCode != 409 {
			t.Fatalf("create %q: status = %d, want 409", slug, r.StatusCode)
		}
		var body struct {
			Field *string `json:"field"`
		}
		decode(t, r, &body)
		if body.Field == nil || *body.Field != "slug" {
			t.Fatalf("create %q: field = %v, want slug", slug, body.Field)
		}
	}

	// Non-redirecting client observes 308 Permanent Redirect with preserved path and query.
	noRedir := e.client(t, "")
	noRedir.http.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	for _, tc := range []struct {
		method, path, wantLoc string
	}{
		{http.MethodGet, "/ptown-old", "/ptown"},
		{http.MethodGet, "/ptown-old/", "/ptown/"},
		{http.MethodGet, "/ptown-old/api/v1/tenant?x=1", "/ptown/api/v1/tenant?x=1"},
		{http.MethodPost, "/ptown-old/api/v1/auth/login?x=1", "/ptown/api/v1/auth/login?x=1"},
	} {
		req, _ := http.NewRequest(tc.method, "http://harbor.app"+tc.path, nil)
		resp, err := noRedir.http.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", tc.method, tc.path, err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusPermanentRedirect {
			t.Fatalf("%s %s: status = %d, want 308", tc.method, tc.path, resp.StatusCode)
		}
		if loc := resp.Header.Get("Location"); loc != tc.wantLoc {
			t.Fatalf("%s %s: Location = %q, want %q", tc.method, tc.path, loc, tc.wantLoc)
		}
	}

	// Following the redirect returns the canonical tenant payload.
	resp := e.client(t, "ptown-old").get("/api/v1/tenant?x=1")
	if resp.StatusCode != 200 {
		t.Fatalf("followed GET /tenant: status = %d", resp.StatusCode)
	}
	var tenant struct {
		Slug string `json:"slug"`
	}
	decode(t, resp, &tenant)
	if tenant.Slug != "ptown" {
		t.Fatalf("followed GET /tenant slug = %q, want ptown", tenant.Slug)
	}

	// Console by-slug lookup resolves the alias to the canonical municipality.
	var detail municipalityDetail
	decodeStatus(t, sa.get("/api/v1/admin/tenants/by-slug/ptown-old"), 200, &detail)
	if detail.Id != e.tenantA.String() || detail.Slug != "ptown" {
		t.Fatalf("by-slug on alias: %+v", detail)
	}
}
