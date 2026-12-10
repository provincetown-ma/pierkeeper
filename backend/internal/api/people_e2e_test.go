package api_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// TestCreatePersonE2E: a town admin adds a person with a phone, an email or both. The call
// answers with the shapes the web reads, refuses a bad request with a field, and is closed to
// everyone who is not an admin of the town.
func TestCreatePersonE2E(t *testing.T) {
	e := setupAPI(t)
	ctx := context.Background()
	root := e.superAdmin(t)

	// A town admin, made through the console.
	r := root.post("/api/v1/admin/users", obj("email", "admin@ptown.test", "tenantSlug", "ptown"))
	if r.StatusCode != 200 {
		t.Fatalf("seed admin: %d", r.StatusCode)
	}
	r.Body.Close()
	tok := e.mailer.token()
	admin := e.client(t, "ptown")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/set-password", obj("token", tok, "password", "adminpw12345")); r.StatusCode != 204 {
		t.Fatalf("claim: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/auth/login", obj("email", "admin@ptown.test", "password", "adminpw12345")); r.StatusCode != 200 {
		t.Fatalf("login: %d", r.StatusCode)
	}
	pool, err := pgxpool.New(ctx, e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	n := func(sql string, args ...any) int {
		t.Helper()
		var c int
		if err := pool.QueryRow(ctx, sql, args...).Scan(&c); err != nil {
			t.Fatal(err)
		}
		return c
	}

	type person struct {
		Person struct {
			Id          string  `json:"id"`
			Email       string  `json:"email"`
			Phone       *string `json:"phone"`
			Role        string  `json:"role"`
			Status      string  `json:"status"`
			DisplayName string  `json:"displayName"`
		} `json:"person"`
		ExistingAccount bool `json:"existingAccount"`
	}
	type errBody struct {
		Message          string `json:"message"`
		Field            string `json:"field"`
		ExistingPersonId string `json:"existingPersonId"`
	}

	// Phone only, on account with a $500 limit.
	var got person
	r = admin.post("/api/v1/admin/people", obj("displayName", "Test Fisherman 15", "phone", "508-555-0142", "accountAllowed", true, "accountLimitCents", 50000))
	if r.StatusCode != 200 {
		t.Fatalf("create: %d", r.StatusCode)
	}
	decode(t, r, &got)
	if got.Person.Email != "" || got.Person.Phone == nil || *got.Person.Phone != "+15085550142" || got.Person.Role != "user" || got.ExistingAccount {
		t.Fatalf("result: %+v", got)
	}
	if n(`SELECT count(*) FROM users WHERE id=$1 AND account_allowed AND account_limit_cents=50000 AND email IS NULL`, got.Person.Id) != 1 {
		t.Fatal("the account settings were not stored")
	}
	if n(`SELECT count(*) FROM admin_audit_log WHERE action IN ('member.created','member.account') AND target_user_id=$1`, got.Person.Id) != 2 {
		t.Fatal("want a member.created and a member.account audit row")
	}
	if n(`SELECT count(*) FROM activity_feed WHERE kind='member.created' AND subject_user_id=$1`, got.Person.Id) != 1 {
		t.Fatal("want one Logbook row")
	}
	// The list shows the new person with the phone and no email.
	var list []struct {
		Id    string  `json:"id"`
		Email string  `json:"email"`
		Phone *string `json:"phone"`
	}
	decode(t, admin.get("/api/v1/admin/users"), &list)
	found := false
	for _, u := range list {
		if u.Id == got.Person.Id {
			found = u.Email == "" && u.Phone != nil && *u.Phone == "+15085550142"
		}
	}
	if !found {
		t.Fatalf("the list does not show the phone-only person: %+v", list)
	}

	// An email with the box on sends one set-password mail.
	before := len(e.mailer.to("new.person@x.test"))
	r = admin.post("/api/v1/admin/people", obj("displayName", "Email Person", "email", "New.Person@x.test", "sendSetPasswordLink", true))
	if r.StatusCode != 200 {
		t.Fatalf("create email person: %d", r.StatusCode)
	}
	r.Body.Close()
	if mails := e.mailer.to("new.person@x.test"); len(mails)-before != 1 || !strings.Contains(mails[len(mails)-1].TextBody, "token=") {
		t.Fatalf("want one set-password email, got %d", len(mails)-before)
	}

	// The same email again: 409 names the customer and carries the id of the record.
	r = admin.post("/api/v1/admin/people", obj("displayName", "Email Person", "email", "new.person@x.test", "accountAllowed", true))
	if r.StatusCode != 409 {
		t.Fatalf("existing customer: want 409, got %d", r.StatusCode)
	}
	var dup errBody
	decode(t, r, &dup)
	if dup.Field != "email" || dup.ExistingPersonId == "" || !strings.Contains(dup.Message, "Email Person is already a customer here.") {
		t.Fatalf("existing customer body: %+v", dup)
	}
	if n(`SELECT count(*) FROM users WHERE id=$1 AND account_allowed`, dup.ExistingPersonId) != 0 {
		t.Fatal("a refused create changed the account")
	}

	// Refusals say what was wrong.
	for _, tt := range []struct {
		name   string
		body   map[string]any
		status int
		field  string
	}{
		{"neither", obj("displayName", "X"), 400, "phone"},
		{"no name", obj("phone", "508-555-0188"), 400, "displayName"},
		{"bad phone", obj("displayName", "X", "phone", "555-0142"), 400, "phone"},
		{"bad email", obj("displayName", "X", "email", "nope"), 400, "email"},
		{"negative limit", obj("displayName", "X", "phone", "508-555-0188", "accountAllowed", true, "accountLimitCents", -5), 400, "limitCents"},
		{"same phone", obj("displayName", "Wife", "phone", "(508) 555-0142"), 409, "phone"},
	} {
		r := admin.post("/api/v1/admin/people", tt.body)
		if r.StatusCode != tt.status {
			t.Fatalf("%s: want %d, got %d", tt.name, tt.status, r.StatusCode)
		}
		var eb errBody
		decode(t, r, &eb)
		if eb.Field != tt.field || eb.Message == "" {
			t.Fatalf("%s: %+v", tt.name, eb)
		}
	}
	r = admin.post("/api/v1/admin/people", obj("displayName", "Wife", "phone", "508-555-0142", "allowDuplicatePhone", true))
	if r.StatusCode != 200 {
		t.Fatalf("add anyway: %d", r.StatusCode)
	}
	r.Body.Close()

	// A customer and an anonymous caller are refused; a superuser has standing town access.
	anon := e.client(t, "ptown")
	anon.ensureCSRF()
	if c := status(t, anon.post("/api/v1/admin/people", obj("displayName", "X", "phone", "508-555-0199"))); c != http.StatusUnauthorized {
		t.Fatalf("anonymous: want 401, got %d", c)
	}
	cust := e.client(t, "ptown")
	cust.ensureCSRF()
	if c := status(t, cust.post("/api/v1/auth/register", obj("email", "cust@ptown.test", "password", "supersecret12"))); c != 200 && c != 201 {
		t.Fatalf("register: %d", c)
	}
	e.giveRecord(t, "cust@ptown.test")
	if c := status(t, cust.post("/api/v1/admin/people", obj("displayName", "X", "phone", "508-555-0199"))); c != http.StatusForbidden {
		t.Fatalf("customer: want 403, got %d", c)
	}
	if n(`SELECT count(*) FROM identities WHERE phone='+15085550199'`) != 0 {
		t.Fatal("a refused request created an account")
	}
	super := e.superAdminAt(t, "ptown")
	if c := status(t, super.post("/api/v1/admin/people", obj("displayName", "Super Created", "phone", "508-555-0199"))); c != http.StatusOK {
		t.Fatalf("super user standing access: want 200, got %d", c)
	}
	if n(`SELECT count(*) FROM users u JOIN identity_emails ie ON ie.identity_id = u.identity_id WHERE ie.email='ops@harbor.app'`) != 0 {
		t.Fatal("superuser action created a users row for the superuser")
	}
}
