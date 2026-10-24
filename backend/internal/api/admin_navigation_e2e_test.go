package api_test

import (
	"context"
	"net/http"
	"reflect"
	"testing"
)

func TestAdminNavigationE2E(t *testing.T) {
	e := setupMapAPI(t)
	const host = "provincetown.localhost"
	const path = "/api/v1/admin/navigation"
	admin := e.client(t, host)
	admin.ensureCSRF()
	login := func(c *client, email, password string) {
		t.Helper()
		r := c.post("/api/v1/auth/login", obj("email", email, "password", password))
		if r.StatusCode != 200 {
			t.Fatalf("login: %d", r.StatusCode)
		}
		r.Body.Close()
	}
	login(admin, e.adminEmail, e.adminPass)
	order := []string{"/admin/inventory", "/admin/activity", "/admin/permits?tab=queue"}
	var initial struct {
		Order []string `json:"adminNavigationOrder"`
	}
	decode(t, admin.get("/api/v1/auth/me"), &initial)
	if initial.Order == nil || len(initial.Order) != 0 {
		t.Fatalf("default order: %#v", initial.Order)
	}
	r := putJSON(admin, path, obj("order", order))
	if r.StatusCode != 200 {
		t.Fatalf("save: %d", r.StatusCode)
	}
	r.Body.Close()
	// A new authenticated session reads the persisted profile preference.
	second := e.client(t, host)
	second.ensureCSRF()
	login(second, e.adminEmail, e.adminPass)
	decode(t, second.get("/api/v1/auth/me"), &initial)
	if !reflect.DeepEqual(initial.Order, order) {
		t.Fatalf("new session: %v", initial.Order)
	}
	// Invalid destinations, duplicates, missing arrays, and oversized input do not alter it.
	for _, bad := range []any{obj(), obj("order", nil), obj("order", []string{"https://evil.test"}), obj("order", []string{"/admin/users", "/admin/users"}), obj("order", make([]string, 20)), obj("order", []string{"section:work", "/admin/users"}), obj("order", []string{"/admin/users", "section:work", "section:setup", "section:platform"})} {
		r = putJSON(admin, path, bad)
		if r.StatusCode != 400 {
			t.Fatalf("invalid order %v: %d", bad, r.StatusCode)
		}
		r.Body.Close()
	}
	decode(t, second.get("/api/v1/auth/me"), &initial)
	if !reflect.DeepEqual(initial.Order, order) {
		t.Fatal("invalid input changed preferences")
	}
	// Another account cannot write admin preferences and keeps its own default.
	resident := e.client(t, host)
	resident.ensureCSRF()
	r = resident.post("/api/v1/auth/register", obj("email", "nav@ptown.test", "password", "supersecret12"))
	if r.StatusCode != 200 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	r.Body.Close()
	r = putJSON(resident, path, obj("order", []string{}))
	if r.StatusCode != 403 {
		t.Fatalf("resident save: %d", r.StatusCode)
	}
	r.Body.Close()
	var other struct {
		Order []string `json:"adminNavigationOrder"`
	}
	decode(t, resident.get("/api/v1/auth/me"), &other)
	if len(other.Order) != 0 {
		t.Fatal("preferences leaked to another account")
	}
	// A second admin saves an independent order on their own account.
	if _, err := e.superPool.Exec(context.Background(), `UPDATE users SET role='admin' WHERE email='nav@ptown.test'`); err != nil {
		t.Fatal(err)
	}
	r = putJSON(resident, path, obj("order", []string{"/admin/users"}))
	if r.StatusCode != 200 {
		t.Fatalf("second admin save: %d", r.StatusCode)
	}
	r.Body.Close()
	decode(t, second.get("/api/v1/auth/me"), &initial)
	if !reflect.DeepEqual(initial.Order, order) {
		t.Fatal("another admin changed this account's preference")
	}
	decode(t, resident.get("/api/v1/auth/me"), &other)
	if !reflect.DeepEqual(other.Order, []string{"/admin/users"}) {
		t.Fatal("second admin preference missing")
	}
	anon := e.client(t, host)
	anon.ensureCSRF()
	r = putJSON(anon, path, obj("order", order))
	if r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("anonymous save: %d", r.StatusCode)
	}
	r.Body.Close()
	noCSRF := e.client(t, host)
	noCSRF.ensureCSRF()
	login(noCSRF, e.adminEmail, e.adminPass)
	noCSRF.csrf = ""
	r = putJSON(noCSRF, path, obj("order", []string{}))
	if r.StatusCode != 403 {
		t.Fatalf("missing CSRF: %d", r.StatusCode)
	}
	r.Body.Close()
	// Only changed orders write audit and feed rows.
	r = putJSON(admin, path, obj("order", order))
	r.Body.Close()
	var audits, activities int
	ctx := context.Background()
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE action='person.navigation_updated' AND actor_email=$1`, e.adminEmail).Scan(&audits); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE kind='person.navigation_updated' AND prominence='major' AND actor_kind='staff' AND actor_user_id=$1`, e.ownerID).Scan(&activities); err != nil {
		t.Fatal(err)
	}
	if audits != 1 || activities != 1 {
		t.Fatalf("audit=%d feed=%d, want one of each", audits, activities)
	}
	// A section layout persists headings, empty sections, and cross-section link placement.
	sectionOrder := []string{"section:setup", "/admin/activity", "section:work", "/admin/issue", "/admin/sell", "/admin/permits?tab=queue", "/admin/messages", "/admin/accounting", "/admin/users", "/admin/vessels", "/admin/harbor", "/admin/finances", "/admin/permit-types", "/admin/products", "/admin/inventory", "/admin/vessel-types", "/admin/profile-fields", "/admin/municipalities", "section:platform"}
	r = putJSON(admin, path, obj("order", sectionOrder))
	if r.StatusCode != 200 {
		t.Fatalf("section layout: %d", r.StatusCode)
	}
	r.Body.Close()
	decode(t, second.get("/api/v1/auth/me"), &initial)
	if !reflect.DeepEqual(initial.Order, sectionOrder) {
		t.Fatalf("section layout was not retained: %v", initial.Order)
	}
	// Reset persists an empty array, which restores the default sections.
	r = putJSON(admin, path, obj("order", []string{}))
	if r.StatusCode != 200 {
		t.Fatalf("reset: %d", r.StatusCode)
	}
	r.Body.Close()
	decode(t, second.get("/api/v1/auth/me"), &initial)
	if initial.Order == nil || len(initial.Order) != 0 {
		t.Fatalf("reset: %#v", initial.Order)
	}
	// Global super-admin preferences also work at the apex, without tenant audit data.
	if _, err := e.superPool.Exec(ctx, `UPDATE identities SET is_platform_admin=true WHERE email=$1`, e.adminEmail); err != nil {
		t.Fatal(err)
	}
	apex := e.client(t, "localhost")
	apex.ensureCSRF()
	login(apex, e.adminEmail, e.adminPass)
	r = putJSON(apex, path, obj("order", []string{"/admin/municipalities"}))
	if r.StatusCode != 200 {
		t.Fatalf("apex save: %d", r.StatusCode)
	}
	r.Body.Close()
	decode(t, second.get("/api/v1/auth/me"), &initial)
	if !reflect.DeepEqual(initial.Order, []string{"/admin/municipalities"}) {
		t.Fatalf("global order: %v", initial.Order)
	}
}
