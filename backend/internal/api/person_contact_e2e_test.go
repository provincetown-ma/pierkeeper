package api_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// TestSetPersonContactE2E: a town admin edits the phone of a person and adds an email to a
// person who has none. The email is set only when it is empty; one set-password email goes to
// it; an email of another account is refused and nothing changes. Each change is audited and
// shows in the Logbook.
func TestSetPersonContactE2E(t *testing.T) {
	e := setupAPI(t)
	ctx := context.Background()
	root := e.superAdmin(t)
	if r := root.post("/api/v1/admin/users", obj("email", "admin@ptown.test", "tenantSlug", "ptown")); r.StatusCode != 200 {
		t.Fatalf("seed admin: %d", r.StatusCode)
	}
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
	type user struct {
		Id            string  `json:"id"`
		Email         string  `json:"email"`
		Phone         *string `json:"phone"`
		EmailVerified bool    `json:"emailVerified"`
		Lock          string  `json:"contactLockedReason"`
	}
	type errBody struct {
		Message string `json:"message"`
		Field   string `json:"field"`
	}
	var made struct {
		Person user `json:"person"`
	}
	decode(t, admin.post("/api/v1/admin/people", obj("displayName", "Pat Phone", "phone", "508-555-0142")), &made)
	pat := made.Person.Id
	url := "/api/v1/admin/users/" + pat + "/contact"

	// The single read shows the phone.
	var got user
	decode(t, admin.get("/api/v1/admin/users/"+pat), &got)
	if got.Phone == nil || *got.Phone != "+15085550142" || got.Email != "" {
		t.Fatalf("GET /admin/users/{id}: %+v", got)
	}

	// An email that belongs to another account is refused. Nothing changes and nothing is sent.
	var other made2
	decode(t, admin.post("/api/v1/admin/people", obj("displayName", "Other", "email", "taken@x.test")), &other)
	r := admin.put(url, obj("email", "Taken@x.test"))
	if r.StatusCode != 409 {
		t.Fatalf("taken email: want 409, got %d", r.StatusCode)
	}
	var eb errBody
	decode(t, r, &eb)
	if eb.Field != "email" || !strings.HasPrefix(eb.Message, "That email already belongs to an account.") {
		t.Fatalf("taken email body: %+v", eb)
	}
	if n(`SELECT count(*) FROM identities i JOIN users u ON u.identity_id=i.id WHERE u.id=$1 AND NOT EXISTS (SELECT 1 FROM identity_emails ie WHERE ie.identity_id=i.id)`, pat) != 1 {
		t.Fatal("a refused request changed the email")
	}
	if n(`SELECT count(*) FROM admin_audit_log WHERE action='member.contact' AND target_user_id=$1`, pat) != 0 {
		t.Fatal("a refused request wrote an audit row")
	}

	// A bad email, and an empty request.
	for _, tt := range []struct {
		name string
		body map[string]any
		code int
		fld  string
	}{
		{"bad email", obj("email", "nope"), 400, "email"},
		{"bad phone", obj("phone", "555-0142"), 400, "phone"},
		{"nothing to change", obj(), 400, "email"},
		{"clear the only contact", obj("phone", ""), 400, "phone"},
	} {
		r := admin.put(url, tt.body)
		if r.StatusCode != tt.code {
			t.Fatalf("%s: want %d, got %d", tt.name, tt.code, r.StatusCode)
		}
		var b errBody
		decode(t, r, &b)
		if b.Field != tt.fld || b.Message == "" {
			t.Fatalf("%s: %+v", tt.name, b)
		}
	}
	if n(`SELECT count(*) FROM identities i JOIN users u ON u.identity_id=i.id WHERE u.id=$1 AND i.phone='+15085550142'`, pat) != 1 {
		t.Fatal("a refused request changed the phone")
	}

	// Add an email: one set-password email, unverified, audited, in the Logbook.
	before := len(e.mailer.to("pat@x.test"))
	var out user
	r = admin.put(url, obj("email", "Pat@X.test"))
	if r.StatusCode != 200 {
		t.Fatalf("add email: %d", r.StatusCode)
	}
	decode(t, r, &out)
	if out.Id != pat || out.Email != "pat@x.test" || out.EmailVerified || out.Phone == nil || *out.Phone != "+15085550142" {
		t.Fatalf("add email result: %+v", out)
	}
	mails := e.mailer.to("pat@x.test")
	if len(mails)-before != 1 || !strings.Contains(mails[len(mails)-1].TextBody, "token=") {
		t.Fatalf("want one set-password email, got %d", len(mails)-before)
	}
	if n(`SELECT count(*) FROM admin_audit_log WHERE action='member.contact' AND target_user_id=$1`, pat) != 1 {
		t.Fatal("want one member.contact audit row")
	}
	var summary string
	if err := pool.QueryRow(ctx, `SELECT summary FROM activity_feed WHERE kind='member.contact' AND subject_user_id=$1`, pat).Scan(&summary); err != nil ||
		!strings.Contains(summary, "added an email for Pat Phone") {
		t.Fatalf("Logbook row %q (%v)", summary, err)
	}
	// The email cannot be changed here, not even to the same value.
	for _, v := range []string{"pat@x.test", "other.new@x.test"} {
		r = admin.put(url, obj("email", v))
		if r.StatusCode != 400 {
			t.Fatalf("change email to %s: want 400, got %d", v, r.StatusCode)
		}
		var b errBody
		decode(t, r, &b)
		if b.Field != "email" || b.Message != "This person already has an email. It cannot be changed here." {
			t.Fatalf("change email body: %+v", b)
		}
	}

	// Edit the phone: normalized, stored, audited; clearing it is allowed now (an email exists).
	decode(t, admin.put(url, obj("phone", "(617) 555-0199")), &out)
	if out.Phone == nil || *out.Phone != "+16175550199" {
		t.Fatalf("phone edit: %+v", out)
	}
	out = user{}
	decode(t, admin.put(url, obj("phone", "")), &out)
	if out.Phone != nil && *out.Phone != "" {
		t.Fatalf("clear phone: %+v", out)
	}
	if n(`SELECT count(*) FROM admin_audit_log WHERE action='member.contact' AND target_user_id=$1`, pat) != 3 {
		t.Fatal("want three member.contact audit rows (email, phone, phone)")
	}

	// The person sets a password with the link and signs in.
	pc := e.client(t, "ptown")
	pc.ensureCSRF()
	if c := status(t, pc.post("/api/v1/auth/set-password", obj("token", e.mailer.token(), "password", "patpassword123"))); c != 204 {
		t.Fatalf("set password: %d", c)
	}
	if c := status(t, pc.post("/api/v1/auth/login", obj("email", "pat@x.test", "password", "patpassword123"))); c != 200 {
		t.Fatalf("sign in: %d", c)
	}

	// The person has a password now: only they can change their contact details. Nothing changes.
	for _, tt := range []struct {
		name  string
		body  map[string]any
		field string
	}{
		{"edit the phone", obj("phone", "(617) 555-0111"), "phone"},
		{"clear the phone", obj("phone", ""), "phone"},
		{"add an email", obj("email", "again@x.test"), "email"},
	} {
		r := admin.put(url, tt.body)
		if r.StatusCode != 409 {
			t.Fatalf("%s with a password: want 409, got %d", tt.name, r.StatusCode)
		}
		var b errBody
		decode(t, r, &b)
		if b.Field != tt.field || b.Message != "This person has already set a password, so only they can change their contact details." {
			t.Fatalf("%s: %+v", tt.name, b)
		}
	}
	if n(`SELECT count(*) FROM admin_audit_log WHERE action='member.contact' AND target_user_id=$1`, pat) != 3 {
		t.Fatal("a locked request wrote an audit row")
	}
	// The profile form cannot change the phone either, but it can save other values.
	if c := status(t, admin.put("/api/v1/admin/users/"+pat+"/profile", obj("values", obj("phone", "617-555-0111")))); c != 409 {
		t.Fatalf("profile phone with a password: want 409, got %d", c)
	}
	var one user
	decode(t, admin.get("/api/v1/admin/users/"+pat), &one)
	if one.Lock != "This person has already set a password, so only they can change their contact details." {
		t.Fatalf("GET must say why: %q", one.Lock)
	}

	// A person with no password but a record in another town is locked too. A super user does
	// not bypass it.
	var madeB made2
	decode(t, admin.post("/api/v1/admin/people", obj("displayName", "Two Towns", "phone", "508-555-0166")), &madeB)
	two := madeB.Person.Id
	var otherTown string
	if err := pool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('elsewhere','Elsewhere') RETURNING id`).Scan(&otherTown); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO users (tenant_id,identity_id,email,role)
		SELECT $1, identity_id, NULL, 'user' FROM users WHERE id=$2`, otherTown, two); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE identities SET is_platform_admin=true WHERE id=(SELECT identity_id FROM identity_emails WHERE email='admin@ptown.test')`); err != nil {
		t.Fatal(err)
	}
	// A super user needs a strong sign-in (#634): sign in again after the promotion.
	if r := admin.post("/api/v1/auth/login", obj("email", "admin@ptown.test", "password", "adminpw12345")); r.StatusCode != 200 {
		t.Fatalf("login as a super user: %d", r.StatusCode)
	}
	const otherMsg = "This person also uses PierKeeper in other towns, so only they can change their contact details."
	for _, body := range []map[string]any{obj("phone", "617-555-0112"), obj("phone", ""), obj("email", "two@x.test")} {
		r := admin.put("/api/v1/admin/users/"+two+"/contact", body)
		if r.StatusCode != 409 {
			t.Fatalf("other town %v: want 409, got %d", body, r.StatusCode)
		}
		var b errBody
		decode(t, r, &b)
		if b.Message != otherMsg {
			t.Fatalf("other town body: %+v", b)
		}
	}
	if c := status(t, admin.put("/api/v1/admin/users/"+two+"/profile", obj("values", obj("phone", "617-555-0112")))); c != 409 {
		t.Fatalf("profile phone, other town: want 409, got %d", c)
	}
	// The same number is not a change, so the profile form still saves.
	if c := status(t, admin.put("/api/v1/admin/users/"+two+"/profile", obj("values", obj("full_name", "Two Towns", "phone", "508-555-0166")))); c == 409 {
		t.Fatal("saving the same phone must not be refused")
	}
	var twoView user
	decode(t, admin.get("/api/v1/admin/users/"+two), &twoView)
	if twoView.Lock != otherMsg || twoView.Phone == nil || *twoView.Phone != "+15085550166" {
		t.Fatalf("two towns view: %+v", twoView)
	}

	// A customer is refused; an id from no record in this town is 404.
	cust := e.client(t, "ptown")
	cust.ensureCSRF()
	if c := status(t, cust.post("/api/v1/auth/register", obj("email", "cust@ptown.test", "password", "supersecret12"))); c != 200 && c != 201 {
		t.Fatalf("register: %d", c)
	}
	e.giveRecord(t, "cust@ptown.test")
	if c := status(t, cust.put(url, obj("phone", "508-555-0199"))); c != http.StatusForbidden {
		t.Fatalf("customer: want 403, got %d", c)
	}
	if c := status(t, admin.put("/api/v1/admin/users/00000000-0000-4000-8000-000000000000/contact", obj("phone", "508-555-0199"))); c != http.StatusNotFound {
		t.Fatalf("unknown id: want 404, got %d", c)
	}
}

type made2 struct {
	Person struct {
		Id string `json:"id"`
	} `json:"person"`
}
