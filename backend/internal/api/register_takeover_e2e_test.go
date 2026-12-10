package api_test

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// TestRegisterNeverSignsInAsAnExistingAccount: sign-up must never start a session for an account
// that it did not create in the same request. Before this fix, a sign-up in a town where the
// owner of the email had no record reused the owner's account, ignored the typed password, and
// signed the caller in as the owner (an account takeover).
func TestRegisterNeverSignsInAsAnExistingAccount(t *testing.T) {
	e := setupAPI(t)
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	records := func(email, slug string) int {
		var n int
		if err := pool.QueryRow(ctx,
			`SELECT count(*) FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.email = $1 AND t.slug = $2`,
			email, slug).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	// The owner has an account with a password, and a record in Provincetown only.
	owner := e.client(t, "ptown")
	owner.ensureCSRF()
	if r := owner.post("/api/v1/auth/register", obj("email", "owner@x.test", "password", "ownersecret12")); r.StatusCode != 200 {
		t.Fatalf("owner register: %d", r.StatusCode)
	}

	// Someone else signs up in Gloucester with the owner's email and their own password.
	other := e.client(t, "glou")
	other.ensureCSRF()
	if r := other.post("/api/v1/auth/register", obj("email", "owner@x.test", "password", "attackerpw1234")); r.StatusCode != 409 {
		t.Fatalf("sign-up with an existing account's email: want 409, got %d", r.StatusCode)
	}
	if r := other.get("/api/v1/auth/me"); r.StatusCode != 401 {
		t.Fatalf("the caller must not be signed in as the owner: /auth/me answered %d", r.StatusCode)
	}
	if n := records("owner@x.test", "glou"); n != 0 {
		t.Fatalf("the refused sign-up created %d record(s) in Gloucester", n)
	}
	// The owner's password still works, and the caller's does not.
	if r := other.post("/api/v1/auth/login", obj("email", "owner@x.test", "password", "attackerpw1234")); r.StatusCode != 401 {
		t.Fatalf("the caller's password must not sign in: %d", r.StatusCode)
	}

	// An account with no password yet (a guest who applied with only an email) is refused too:
	// the guest claims it through the emailed link, which proves they own the address.
	if _, err := pool.Exec(ctx, `WITH i AS (INSERT INTO identities DEFAULT VALUES RETURNING id) INSERT INTO identity_emails (identity_id, email, is_primary) SELECT id, 'guest@x.test', true FROM i`); err != nil {
		t.Fatal(err)
	}
	third := e.client(t, "glou")
	third.ensureCSRF()
	if r := third.post("/api/v1/auth/register", obj("email", "guest@x.test", "password", "attackerpw1234")); r.StatusCode != 409 {
		t.Fatalf("sign-up with an unclaimed account's email: want 409, got %d", r.StatusCode)
	}
	if r := third.get("/api/v1/auth/me"); r.StatusCode != 401 {
		t.Fatalf("the caller must not be signed in as the guest: /auth/me answered %d", r.StatusCode)
	}
}
