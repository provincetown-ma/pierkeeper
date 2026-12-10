package api_test

import (
	"context"
	"net/http"
	"reflect"
	"runtime"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Standing Superuser access (issue #421): a superuser can administer any town without a users row.
// At the root apex, town-admin routes still return 403 because no town is resolved.

// superAdminAt logs the seeded super user in at a town. Call e.superAdmin first: it claims
// the password (a second claim would end the first session).
func (e *env) superAdminAt(t *testing.T, town string) *client {
	t.Helper()
	c := e.client(t, town)
	c.ensureCSRF()
	if r := c.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("super user login at %q: %d", town, r.StatusCode)
	}
	return c
}

// grantTownAdmin gives the super user an explicit town admin grant through the console.
func (e *env) grantTownAdmin(t *testing.T, root *client, slug string) {
	t.Helper()
	r := root.post("/api/v1/admin/users", obj("email", "ops@harbor.app", "tenantSlug", slug))
	r.Body.Close()
	if r.StatusCode != 200 {
		t.Fatalf("grant town admin at %s: %d", slug, r.StatusCode)
	}
}

func status(t *testing.T, r *http.Response) int {
	t.Helper()
	r.Body.Close()
	return r.StatusCode
}

func TestSuperUserHasStandingTownAccess(t *testing.T) {
	e := setupAPI(t)
	root := e.superAdmin(t)
	town := e.superAdminAt(t, "ptown")
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	t.Run("town admin routes allow him without a users row", func(t *testing.T) {
		for _, c := range []struct {
			name, method, path string
			body               any
		}{
			{"permits", "GET", "/api/v1/admin/permits", nil},
			{"users", "GET", "/api/v1/admin/users", nil},
			{"navigation", "PUT", "/api/v1/admin/navigation", obj("order", []string{})},
			{"harbor settings", "PUT", "/api/v1/admin/harbor/settings", obj("defaultReservedRadiusM", 15, "ownershipVisibility", "occupancy_only", "defaultZoom", 14)},
			{"inventory", "GET", "/api/v1/admin/inventory", nil},
			{"activity", "GET", "/api/v1/admin/activity", nil},
		} {
			var got int
			switch c.method {
			case "GET":
				got = status(t, town.get(c.path))
			default:
				got = status(t, town.put(c.path, c.body))
			}
			if got != 200 && got != 204 {
				t.Errorf("%s %s at /ptown: got %d, want 200/204", c.method, c.path, got)
			}
		}
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM users u JOIN identity_emails ie ON ie.identity_id = u.identity_id WHERE ie.email='ops@harbor.app'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Fatalf("standing access created %d users rows for superuser", n)
		}
	})

	t.Run("resident view and me answer with standing permissions", func(t *testing.T) {
		if got := status(t, town.get("/api/v1/me/action-items")); got != 200 {
			t.Errorf("action items: %d", got)
		}
		if got := status(t, town.get("/api/v1/map")); got != 200 {
			t.Errorf("map: %d", got)
		}
		var me struct {
			Role            string   `json:"role"`
			Permissions     []string `json:"permissions"`
			IsPlatformAdmin bool     `json:"isPlatformAdmin"`
			Realm           string   `json:"realm"`
		}
		decode(t, town.get("/api/v1/auth/me"), &me)
		if me.Role != "" || len(me.Permissions) == 0 || !me.IsPlatformAdmin || me.Realm != "tenant" {
			t.Errorf("me at a town: %+v", me)
		}
	})

	t.Run("the root stays his and refuses town routes", func(t *testing.T) {
		if got := status(t, root.get("/api/v1/admin/tenants")); got != 200 {
			t.Errorf("tenants: %d", got)
		}
		if got := status(t, root.get("/api/v1/admin/permits")); got != 403 {
			t.Errorf("permits at the root: %d", got)
		}
		if got := status(t, root.put("/api/v1/admin/navigation", obj("order", []string{}))); got != 200 {
			t.Errorf("navigation at the root: %d", got)
		}
		var me struct {
			Realm       string   `json:"realm"`
			Permissions []string `json:"permissions"`
		}
		decode(t, root.get("/api/v1/auth/me"), &me)
		if me.Realm != "platform" || len(me.Permissions) != 0 {
			t.Errorf("me at the root: %+v", me)
		}
	})

	t.Run("every town is open without a grant and cross-town POST /admin/users targets tenantSlug", func(t *testing.T) {
		glou := e.client(t, "glou")
		glou.ensureCSRF()
		if r := glou.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
			t.Fatalf("login at glou: %d", r.StatusCode)
		}
		if got := status(t, glou.get("/api/v1/admin/permits")); got != 200 {
			t.Errorf("glou permits without a grant: %d", got)
		}
		// Calling POST /ptown/api/v1/admin/users with tenantSlug="glou" must target glou, not ptown.
		if got := status(t, town.post("/api/v1/admin/users", obj("email", "cross-town@x.test", "tenantSlug", "glou"))); got != 200 {
			t.Fatalf("cross-town admin grant: %d", got)
		}
		var glouCount, ptownCount int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE t.slug='glou' AND u.email='cross-town@x.test'`).Scan(&glouCount); err != nil {
			t.Fatal(err)
		}
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE t.slug='ptown' AND u.email='cross-town@x.test'`).Scan(&ptownCount); err != nil {
			t.Fatal(err)
		}
		if glouCount != 1 || ptownCount != 0 {
			t.Fatalf("cross-town grant landed in glou=%d ptown=%d, want 1/0", glouCount, ptownCount)
		}
	})
}

func TestTownAdminIsNotSuperUser(t *testing.T) {
	e := setupAPI(t)
	root := e.superAdmin(t)
	e.grantTownAdmin(t, root, "ptown")
	town := e.superAdminAt(t, "ptown")
	// Remove the super flag: the person stays an admin of the town only.
	pool, err := pgxpool.New(context.Background(), e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := pool.Exec(context.Background(), `UPDATE identities SET is_platform_admin=false WHERE id=(SELECT identity_id FROM identity_emails WHERE email='ops@harbor.app')`); err != nil {
		t.Fatal(err)
	}
	if got := status(t, town.get("/api/v1/admin/permits")); got != 200 {
		t.Errorf("town admin permits: %d", got)
	}
	for _, p := range []string{"/api/v1/admin/tenants", "/api/v1/admin/platform/people"} {
		if got := status(t, town.get(p)); got != 403 {
			t.Errorf("town admin %s: %d, want 403", p, got)
		}
	}
}

func TestRootStaffRoutes(t *testing.T) {
	e := setupAPI(t)
	root := e.superAdmin(t)
	// A super user reads and grants through the slug branch.
	if got := status(t, root.get("/api/v1/admin/users?tenantSlug=ptown")); got != 200 {
		t.Errorf("super user list with a slug: %d", got)
	}
	if got := status(t, root.get("/api/v1/admin/roles")); got != 200 {
		t.Errorf("super user roles at the root: %d", got)
	}
	if got := status(t, root.get("/api/v1/admin/users")); got != 403 {
		t.Errorf("super user list without a slug: %d, want 403", got)
	}
	e.grantTownAdmin(t, root, "ptown")
	// A town admin without a slug lists his own town.
	town := e.superAdminAt(t, "ptown")
	if got := status(t, town.get("/api/v1/admin/users")); got != 200 {
		t.Errorf("town admin list: %d", got)
	}
	// A plain person is refused.
	p := e.client(t, "ptown")
	p.ensureCSRF()
	if r := p.post("/api/v1/auth/register", obj("email", "plain@x.test", "password", "validpassword12")); r.StatusCode != 200 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	for _, path := range []string{"/api/v1/admin/users", "/api/v1/admin/roles"} {
		if got := status(t, p.get(path)); got != 403 {
			t.Errorf("plain person %s: %d, want 403", path, got)
		}
	}
	if got := status(t, p.put("/api/v1/admin/navigation", obj("order", []string{}))); got != 403 {
		t.Errorf("plain person navigation: %d", got)
	}
	anon := e.client(t, "ptown")
	if got := status(t, anon.get("/api/v1/admin/roles")); got != 401 {
		t.Errorf("anonymous roles: %d, want 401", got)
	}
}

// Every /admin/* route sits behind one of the three admin guards. A route group that loses its
// guard in a refactor would expose a console or a town admin route (plan risk R2).
func TestEveryAdminRouteHasAGuard(t *testing.T) {
	e := setupAPI(t)
	routes, ok := e.handler.(chi.Routes)
	if !ok {
		t.Fatalf("the router is not a chi router: %T", e.handler)
	}
	guards := map[string]bool{
		"auth.RequireAdmin": true, "auth.RequireStaffOrPlatform": true, "auth.RequireSuperAdmin": true,
	}
	seen := 0
	err := chi.Walk(routes, func(method, route string, _ http.Handler, mws ...func(http.Handler) http.Handler) error {
		if !strings.Contains(route, "/admin/") {
			return nil
		}
		seen++
		for _, mw := range mws {
			name := runtime.FuncForPC(reflect.ValueOf(mw).Pointer()).Name()
			if guards[name[strings.LastIndex(name, "/")+1:]] {
				return nil
			}
		}
		t.Errorf("%s %s has no admin guard", method, route)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if seen < 100 {
		t.Fatalf("walked only %d admin routes", seen)
	}
}
