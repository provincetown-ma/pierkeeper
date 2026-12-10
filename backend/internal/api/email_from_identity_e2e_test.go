package api_test

import (
	"context"
	"testing"
)

// The email of a person lives on the account (identities.email). The town record keeps a copy
// that nothing updates. After the account email changes, the invoice, the people list and a
// message must show and use the new email.
func TestEmailComesFromTheAccountE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	admin := e.client(t, "ptown")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE users SET permissions='{messages.send}' WHERE id=$1`, e.ownerID); err != nil {
		t.Fatal(err)
	}
	const oldEmail, newEmail = "old-address@x.test", "new-address@x.test"
	holder := e.client(t, "ptown")
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", oldEmail, "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	e.giveRecord(t, oldEmail)
	var holderID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE email=$1`, oldEmail).Scan(&holderID); err != nil {
		t.Fatal(err)
	}
	gl := glCodeID(t, admin, "6000-MISC")
	var inv struct {
		ID string `json:"id"`
	}
	decode(t, admin.post("/api/v1/admin/invoices", obj("holderUserId", holderID, "sendEmail", false,
		"lines", []any{obj("description", "Cleat", "amountCents", 2500, "glCodeId", gl)})), &inv)
	if inv.ID == "" {
		t.Fatal("no invoice")
	}

	// The account email changes; the copy on the town record stays old.
	if _, err := e.superPool.Exec(ctx, `UPDATE identity_emails SET email=$2 WHERE email=$1`, oldEmail, newEmail); err != nil {
		t.Fatal(err)
	}

	var invoices []struct {
		ID          string  `json:"id"`
		HolderEmail *string `json:"holderEmail"`
	}
	decode(t, admin.get("/api/v1/admin/invoices"), &invoices)
	found := false
	for _, i := range invoices {
		if i.ID == inv.ID {
			found = true
			if i.HolderEmail == nil || *i.HolderEmail != newEmail {
				t.Fatalf("invoice holder email: %v", i.HolderEmail)
			}
		}
	}
	if !found {
		t.Fatal("invoice not listed")
	}

	var people []struct {
		ID    string `json:"id"`
		Email string `json:"email"`
	}
	decode(t, admin.get("/api/v1/admin/users"), &people)
	seen := false
	for _, p := range people {
		if p.ID == holderID {
			seen = true
			if p.Email != newEmail {
				t.Fatalf("people list email: %q", p.Email)
			}
		}
	}
	if !seen {
		t.Fatal("person not listed")
	}

	if r := admin.post("/api/v1/admin/messages", obj("subject", "Notice", "body", "Hello.",
		"channels", []string{"in_app"}, "audience", obj("everyone", true))); r.StatusCode != 202 {
		t.Fatalf("broadcast: %d", r.StatusCode)
	}
	var n int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM broadcast_recipients WHERE user_id=$1 AND email=$2`, holderID, newEmail).Scan(&n); err != nil || n != 1 {
		t.Fatalf("message recipient email: %d %v", n, err)
	}
}
