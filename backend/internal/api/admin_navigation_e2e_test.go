package api_test

import (
	"context"
	"net/http"
	"reflect"
	"testing"
)

func TestAdminNavigationE2E(t *testing.T) {
	e := setupMapAPI(t)
	const host = "ptown"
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
	order := []string{"/console/inventory", "/console/activity", "/console/permits?tab=queue"}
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
	// Legacy /admin/* entries normalize to /console/* on save, and cross-prefix duplicates fail.
	r = putJSON(admin, path, obj("order", []string{"/admin/inventory", "/admin/activity", "/admin/permits?tab=queue"}))
	if r.StatusCode != 200 {
		t.Fatalf("save legacy: %d", r.StatusCode)
	}
	r.Body.Close()
	// A new authenticated session reads the normalized persisted profile preference.
	second := e.client(t, host)
	second.ensureCSRF()
	login(second, e.adminEmail, e.adminPass)
	decode(t, second.get("/api/v1/auth/me"), &initial)
	if !reflect.DeepEqual(initial.Order, order) {
		t.Fatalf("new session: %v", initial.Order)
	}
	// Invalid destinations, duplicates (including /admin + /console), missing arrays, and oversized input do not alter it.
	for _, bad := range []any{obj(), obj("order", nil), obj("order", []string{"https://evil.test"}), obj("order", []string{"/console/users", "/console/users"}), obj("order", []string{"/admin/users", "/console/users"}), obj("order", make([]string, 20)), obj("order", []string{"section:work", "/console/users"}), obj("order", []string{"/console/users", "section:work", "section:setup", "section:platform"})} {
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
	e.giveRecord(t, "nav@ptown.test")
	if _, err := e.superPool.Exec(context.Background(), `UPDATE users SET role='admin' WHERE email='nav@ptown.test'`); err != nil {
		t.Fatal(err)
	}
	r = putJSON(resident, path, obj("order", []string{"/console/users"}))
	if r.StatusCode != 200 {
		t.Fatalf("second admin save: %d", r.StatusCode)
	}
	r.Body.Close()
	decode(t, second.get("/api/v1/auth/me"), &initial)
	if !reflect.DeepEqual(initial.Order, order) {
		t.Fatal("another admin changed this account's preference")
	}
	decode(t, resident.get("/api/v1/auth/me"), &other)
	if !reflect.DeepEqual(other.Order, []string{"/console/users"}) {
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
	sectionOrder := []string{"section:setup", "/console/activity", "section:work", "/console/issue", "/console/sell", "/console/permits?tab=queue", "/console/messages", "/console/accounting", "/console/users", "/console/vessels", "/console/harbor", "/console/finances", "/console/permit-types", "/console/products", "/console/inventory", "/console/vessel-types", "/console/profile-fields", "/console/authorities", "section:platform"}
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
	if _, err := e.superPool.Exec(ctx, `UPDATE identities SET is_platform_admin=true WHERE id=(SELECT identity_id FROM identity_emails WHERE email=$1)`, e.adminEmail); err != nil {
		t.Fatal(err)
	}
	apex := e.client(t, "")
	apex.ensureCSRF()
	login(apex, e.adminEmail, e.adminPass)
	r = putJSON(apex, path, obj("order", []string{"/console/municipalities"}))
	if r.StatusCode != 200 {
		t.Fatalf("apex save: %d", r.StatusCode)
	}
	r.Body.Close()
	decode(t, second.get("/api/v1/auth/me"), &initial)
	if !reflect.DeepEqual(initial.Order, []string{"/console/authorities"}) {
		t.Fatalf("global order: %v", initial.Order)
	}
}

func TestAdminNavigationInventoryE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	admin := e.client(t, "ptown")
	admin.ensureCSRF()
	r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass))
	if r.StatusCode != 200 {
		t.Fatal(r.StatusCode)
	}
	r.Body.Close()
	var root struct{ Id string }
	decodeStatus(t, admin.post("/api/v1/admin/inventory", obj("name", "Town Beach")), 200, &root)
	entry := "inventory:ptown:" + root.Id
	sections := []string{"section:work", "section:cargo", entry, "section:setup", "section:platform"}
	var saved struct{ Order []string }
	decodeStatus(t, putJSON(admin, "/api/v1/admin/navigation", obj("order", sections)), 200, &saved)
	if !reflect.DeepEqual(saved.Order, sections) {
		t.Fatal(saved.Order)
	}
	// A nested unit is not a root destination.
	var unit struct{ Id string }
	decodeStatus(t, admin.post("/api/v1/admin/inventory/nodes", obj("parentId", root.Id, "kind", "unit", "name", "Slot 1")), 200, &unit)
	for _, invalid := range []string{"inventory:gloucester:" + root.Id, "inventory:ptown:" + unit.Id, "inventory:ptown:00000000-0000-0000-0000-000000000001"} {
		r = putJSON(admin, "/api/v1/admin/navigation", obj("order", []string{invalid}))
		if r.StatusCode != 400 {
			t.Fatalf("foreign or non-root %s: %d", invalid, r.StatusCode)
		}
		r.Body.Close()
	}
	// Renaming the tree and its public slug preserves its UUID preference.
	decodeStatus(t, admin.patch("/api/v1/admin/inventory/nodes/"+root.Id, obj("name", "Beach storage", "slug", "beach-storage")), 200, &root)
	var me struct {
		Order []string `json:"adminNavigationOrder"`
	}
	decode(t, admin.get("/api/v1/auth/me"), &me)
	if !reflect.DeepEqual(me.Order, sections) {
		t.Fatal("rename lost placement", me.Order)
	}
	// A platform admin at a second municipality may retain, but not introduce,
	// the first municipality's tree entry. The tree read itself must answer 404.
	var otherID string
	if err := e.superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('gloucester','Gloucester') RETURNING id`).Scan(&otherID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE identities SET is_platform_admin=true WHERE id=(SELECT identity_id FROM identity_emails WHERE email=$1)`, e.adminEmail); err != nil {
		t.Fatal(err)
	}
	// An explicit admin grant at the second municipality: a super user has no admin power
	// there without one.
	if _, err := e.superPool.Exec(ctx, `INSERT INTO users (tenant_id, identity_id, email, role, status)
		SELECT $1, ie.identity_id, ie.email, 'admin', 'active' FROM identity_emails ie WHERE ie.email=$2`, otherID, e.adminEmail); err != nil {
		t.Fatal(err)
	}
	// A super user needs a strong sign-in (#634): sign in again after the promotion.
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("login as a super user: %d", r.StatusCode)
	}
	other := e.client(t, "gloucester")
	other.ensureCSRF()
	r = other.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass))
	if r.StatusCode != 200 {
		t.Fatal(r.StatusCode)
	}
	r.Body.Close()
	r = other.get("/api/v1/admin/inventory/" + root.Id)
	if r.StatusCode != 404 {
		t.Fatalf("cross-tenant read: %d", r.StatusCode)
	}
	r.Body.Close()
	var secondRoot struct{ Id string }
	decodeStatus(t, other.post("/api/v1/admin/inventory", obj("name", "Marina")), 200, &secondRoot)
	secondEntry := "inventory:gloucester:" + secondRoot.Id
	// No prior placement exists for this other municipality's root on the first host.
	r = putJSON(admin, "/api/v1/admin/navigation", obj("order", []string{secondEntry}))
	if r.StatusCode != 400 {
		t.Fatal("introduced foreign tree", r.StatusCode)
	}
	r.Body.Close()
	both := append(append([]string{}, sections...), secondEntry)
	decodeStatus(t, putJSON(other, "/api/v1/admin/navigation", obj("order", both)), 200, &saved)
	decodeStatus(t, putJSON(admin, "/api/v1/admin/navigation", obj("order", both)), 200, &saved)
	// A deleted tree is refused on its own host, then a cleaned layout saves.
	r = admin.del("/api/v1/admin/inventory/nodes/" + root.Id)
	if r.StatusCode != 204 {
		t.Fatal(r.StatusCode)
	}
	r.Body.Close()
	r = putJSON(admin, "/api/v1/admin/navigation", obj("order", both))
	if r.StatusCode != 400 {
		t.Fatalf("removed tree: %d", r.StatusCode)
	}
	r.Body.Close()
	clean := []string{"section:work", "section:cargo", "section:setup", "section:platform", secondEntry}
	decodeStatus(t, putJSON(admin, "/api/v1/admin/navigation", obj("order", clean)), 200, &saved)
}
