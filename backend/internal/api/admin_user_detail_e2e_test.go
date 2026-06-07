package api_test

import (
	"encoding/json"
	"testing"
)

// TestAdminUserDetailAndReactivate covers:
//   - GET /admin/users/{id}  — 200 for admin, 404 for unknown id, 403 for non-admin
//   - POST /admin/users/{id}/reactivate — 204 for admin after deactivate, 403 for non-admin
func TestAdminUserDetailAndReactivate(t *testing.T) {
	e := setupAPI(t)
	const ptown = "provincetown.localhost"

	sa := e.superAdmin(t)

	// Seed the acting tenant admin and capture its set-password token BEFORE
	// creating any other users (each CreateAdmin call overwrites mailer.last).
	r := sa.post("/api/v1/admin/users", obj("email", "admin@ptown.test", "tenantSlug", "ptown"))
	if r.StatusCode != 200 {
		t.Fatalf("seed tenant admin: %d", r.StatusCode)
	}
	var createdAdmin struct {
		Id string `json:"id"`
	}
	decode(t, r, &createdAdmin)
	adminID := createdAdmin.Id
	actingAdminToken := e.mailer.token() // capture before next CreateAdmin overwrites it

	// Seed the target admin (this overwrites mailer.last — that token is unused here).
	r2 := sa.post("/api/v1/admin/users", obj("email", "target@ptown.test", "tenantSlug", "ptown"))
	if r2.StatusCode != 200 {
		t.Fatalf("seed target admin: %d", r2.StatusCode)
	}
	var targetAdmin struct {
		Id     string `json:"id"`
		Email  string `json:"email"`
		Status string `json:"status"`
	}
	decode(t, r2, &targetAdmin)
	targetID := targetAdmin.Id

	// Claim the acting admin's password using the saved token, then log in.
	ct := e.client(t, ptown)
	ct.ensureCSRF()
	if r := ct.post("/api/v1/auth/set-password", obj("token", actingAdminToken, "password", "adminpw12345")); r.StatusCode != 204 {
		t.Fatalf("claim admin password: %d", r.StatusCode)
	}
	if r := ct.post("/api/v1/auth/login", obj("email", "admin@ptown.test", "password", "adminpw12345")); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	t.Run("get_admin_user_200", func(t *testing.T) {
		r := ct.get("/api/v1/admin/users/" + targetID)
		if r.StatusCode != 200 {
			t.Fatalf("GET /admin/users/{id}: expected 200, got %d", r.StatusCode)
		}
		var u struct {
			Id     string `json:"id"`
			Email  string `json:"email"`
			Status string `json:"status"`
		}
		if err := json.NewDecoder(r.Body).Decode(&u); err != nil {
			t.Fatalf("decode: %v", err)
		}
		r.Body.Close()
		if u.Id != targetID {
			t.Fatalf("id mismatch: got %q, want %q", u.Id, targetID)
		}
		if u.Email != "target@ptown.test" {
			t.Fatalf("email mismatch: got %q", u.Email)
		}
		if u.Status != "active" {
			t.Fatalf("status mismatch: got %q", u.Status)
		}
	})

	t.Run("get_admin_user_unknown_404", func(t *testing.T) {
		r := ct.get("/api/v1/admin/users/00000000-0000-0000-0000-000000000000")
		if r.StatusCode != 404 {
			t.Fatalf("GET unknown id: expected 404, got %d", r.StatusCode)
		}
		r.Body.Close()
	})

	t.Run("get_admin_user_non_admin_403", func(t *testing.T) {
		// A plain tenant user must get 403.
		user := e.client(t, ptown)
		user.ensureCSRF()
		user.post("/api/v1/auth/register", obj("email", "plain@ptown.test", "password", "plainpw12345"))
		if r := user.get("/api/v1/admin/users/" + targetID); r.StatusCode != 403 {
			t.Fatalf("non-admin GET: expected 403, got %d", r.StatusCode)
		}
		r.Body.Close()
	})

	t.Run("deactivate_then_reactivate", func(t *testing.T) {
		// Deactivate the target.
		if r := ct.post("/api/v1/admin/users/"+targetID+"/deactivate", nil); r.StatusCode != 204 {
			t.Fatalf("deactivate: expected 204, got %d", r.StatusCode)
		}
		// Verify status is deactivated via GET.
		r := ct.get("/api/v1/admin/users/" + targetID)
		if r.StatusCode != 200 {
			t.Fatalf("GET after deactivate: expected 200, got %d", r.StatusCode)
		}
		var u struct {
			Status string `json:"status"`
		}
		decode(t, r, &u)
		if u.Status != "deactivated" {
			t.Fatalf("expected status deactivated after deactivate, got %q", u.Status)
		}

		// Reactivate.
		if r := ct.post("/api/v1/admin/users/"+targetID+"/reactivate", nil); r.StatusCode != 204 {
			t.Fatalf("reactivate: expected 204, got %d", r.StatusCode)
		}
		// Verify status is active again via GET.
		r2 := ct.get("/api/v1/admin/users/" + targetID)
		if r2.StatusCode != 200 {
			t.Fatalf("GET after reactivate: expected 200, got %d", r2.StatusCode)
		}
		var u2 struct {
			Status string `json:"status"`
		}
		decode(t, r2, &u2)
		if u2.Status != "active" {
			t.Fatalf("expected status active after reactivate, got %q", u2.Status)
		}
	})

	t.Run("reactivate_non_admin_403", func(t *testing.T) {
		user := e.client(t, ptown)
		user.ensureCSRF()
		user.post("/api/v1/auth/register", obj("email", "plain2@ptown.test", "password", "plainpw12345"))
		if r := user.post("/api/v1/admin/users/"+adminID+"/reactivate", nil); r.StatusCode != 403 {
			t.Fatalf("non-admin reactivate: expected 403, got %d", r.StatusCode)
		}
	})
}
