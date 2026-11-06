package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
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
	Id      string `json:"id"`
	Slug    string `json:"slug"`
	Name    string `json:"name"`
	Domains []struct {
		Id        string `json:"id"`
		Hostname  string `json:"hostname"`
		IsPrimary bool   `json:"isPrimary"`
	} `json:"domains"`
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
			"name", "Newport", "slug", "newport", "primaryColor", "#112233", "hostname", "newport.localhost",
		))
		if r.StatusCode != 200 {
			t.Fatalf("create: %d", r.StatusCode)
		}
		decode(t, r, &newport)
		if newport.Slug != "newport" || len(newport.Domains) != 1 || newport.Domains[0].Hostname != "newport.localhost" || !newport.Domains[0].IsPrimary {
			t.Fatalf("unexpected detail: %+v", newport)
		}
	})

	t.Run("list_includes_new", func(t *testing.T) {
		r := sa.get("/api/v1/admin/tenants")
		if r.StatusCode != 200 {
			t.Fatalf("list: %d", r.StatusCode)
		}
		var list []struct {
			Slug    string   `json:"slug"`
			Domains []string `json:"domains"`
		}
		decode(t, r, &list)
		found := false
		for _, m := range list {
			if m.Slug == "newport" {
				found = true
				if len(m.Domains) != 1 || m.Domains[0] != "newport.localhost" {
					t.Fatalf("list domains: %+v", m.Domains)
				}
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

	t.Run("duplicate_hostname_409", func(t *testing.T) {
		if r := sa.post("/api/v1/admin/tenants", obj("name", "Other", "slug", "other", "hostname", "newport.localhost")); r.StatusCode != 409 {
			t.Fatalf("dup hostname: %d", r.StatusCode)
		}
	})

	t.Run("invalid_slug_400", func(t *testing.T) {
		if r := sa.post("/api/v1/admin/tenants", obj("name", "Bad", "slug", "Not A Slug")); r.StatusCode != 400 {
			t.Fatalf("invalid slug: %d", r.StatusCode)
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

	t.Run("domains_add_primary_delete", func(t *testing.T) {
		// add a second domain (not primary)
		r := sa.post("/api/v1/admin/tenants/"+newport.Id+"/domains", obj("hostname", "newport.example.com"))
		if r.StatusCode != 200 {
			t.Fatalf("add domain: %d", r.StatusCode)
		}
		var added struct {
			Id        string `json:"id"`
			IsPrimary bool   `json:"isPrimary"`
		}
		decode(t, r, &added)
		// adding the same hostname again -> 409
		if r := sa.post("/api/v1/admin/tenants/"+newport.Id+"/domains", obj("hostname", "newport.example.com")); r.StatusCode != 409 {
			t.Fatalf("dup domain: %d", r.StatusCode)
		}
		// make it primary
		if r := sa.post("/api/v1/admin/tenants/"+newport.Id+"/domains/"+added.Id+"/primary", nil); r.StatusCode != 204 {
			t.Fatalf("set primary: %d", r.StatusCode)
		}
		// delete it
		if r := sa.del("/api/v1/admin/tenants/" + newport.Id + "/domains/" + added.Id); r.StatusCode != 204 {
			t.Fatalf("delete domain: %d", r.StatusCode)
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
