package api_test

import (
	"context"
	"testing"
)

// A town admin who blocks a person blocks the person in every town where that admin holds an
// active admin grant. A town where the admin has no grant is not touched.
func TestBlockPersonInEveryTownOfTheAdmin(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	var glou, rock string
	for slug, dst := range map[string]*string{"gloucester": &glou, "rockport": &rock} {
		if err := e.superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ($1,$1) RETURNING id::text`, slug).Scan(dst); err != nil {
			t.Fatal(err)
		}
	}
	// The admin of Provincetown also holds an admin grant in Gloucester, not in Rockport.
	if _, err := e.superPool.Exec(ctx, `INSERT INTO users (tenant_id, identity_id, email, role, status)
		SELECT $1, ie.identity_id, ie.email, 'admin', 'active' FROM identity_emails ie WHERE ie.email=$2`, glou, e.adminEmail); err != nil {
		t.Fatal(err)
	}
	person := func(email string, towns ...string) string {
		var id string
		if err := e.superPool.QueryRow(ctx, `WITH i AS (INSERT INTO identities (status) VALUES ('active') RETURNING id), e AS (INSERT INTO identity_emails (identity_id, email, is_primary, verified_at) SELECT id, $1, true, now() FROM i) SELECT id::text FROM i`, email).Scan(&id); err != nil {
			t.Fatal(err)
		}
		for _, tid := range towns {
			if _, err := e.superPool.Exec(ctx, `INSERT INTO users (tenant_id, identity_id, email, role, status) VALUES ($1,$2,$3,'user','active')`, tid, id, email); err != nil {
				t.Fatal(err)
			}
		}
		return id
	}
	status := func(identity, tenant string) string {
		var s string
		if err := e.superPool.QueryRow(ctx, `SELECT status FROM users WHERE identity_id=$1 AND tenant_id=$2`, identity, tenant).Scan(&s); err != nil {
			return "none"
		}
		return s
	}
	count := func(q string, args ...any) (n int) {
		if err := e.superPool.QueryRow(ctx, q, args...).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	ptown := e.tenantID.String()
	wide := person("wide@x.test", ptown, glou, rock)
	narrow := person("narrow@x.test", ptown) // no record in Gloucester yet

	admin := e.anon(t, "ptown")
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("login: %d", r.StatusCode)
	}
	record := func(identity string) string {
		var id string
		if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE identity_id=$1 AND tenant_id=$2`, identity, ptown).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}

	if r := admin.post("/api/v1/admin/users/"+record(wide)+"/deactivate", nil); r.StatusCode != 204 {
		t.Fatalf("block: %d", r.StatusCode)
	}
	for tenant, want := range map[string]string{ptown: "deactivated", glou: "deactivated", rock: "active"} {
		if got := status(wide, tenant); got != want {
			t.Fatalf("after block, tenant %s: %s, want %s", tenant, got, want)
		}
	}
	// Each town has its own audit row and its own Logbook row. Rockport has none.
	for tenant, want := range map[string]int{ptown: 1, glou: 1, rock: 0} {
		if n := count(`SELECT count(*) FROM admin_audit_log WHERE action='member.deactivated' AND tenant_id=$1 AND target_user_id IN (SELECT id FROM users WHERE identity_id=$2)`, tenant, wide); n != want {
			t.Fatalf("audit rows in %s: %d, want %d", tenant, n, want)
		}
		if n := count(`SELECT count(*) FROM activity_feed WHERE kind='member.deactivated' AND tenant_id=$1 AND subject_name='wide@x.test' AND summary LIKE '% blocked %'`, tenant); n != want {
			t.Fatalf("feed rows in %s: %d, want %d", tenant, n, want)
		}
	}
	// A second press changes nothing and writes nothing.
	if r := admin.post("/api/v1/admin/users/"+record(wide)+"/deactivate", nil); r.StatusCode != 204 {
		t.Fatalf("block again: %d", r.StatusCode)
	}
	if n := count(`SELECT count(*) FROM admin_audit_log WHERE action='member.deactivated'`); n != 2 {
		t.Fatalf("audit rows after a second press: %d, want 2", n)
	}

	// A person with no record in Gloucester gets a blocked record there, so the person cannot
	// act in a town of the admin later.
	if r := admin.post("/api/v1/admin/users/"+record(narrow)+"/deactivate", nil); r.StatusCode != 204 {
		t.Fatalf("block narrow: %d", r.StatusCode)
	}
	if got := status(narrow, glou); got != "deactivated" {
		t.Fatalf("narrow person in Gloucester: %s, want deactivated", got)
	}
	if got := status(narrow, rock); got != "none" {
		t.Fatalf("narrow person in Rockport: %s, want none", got)
	}

	// Unblock follows the same rule.
	if r := admin.post("/api/v1/admin/users/"+record(wide)+"/reactivate", nil); r.StatusCode != 204 {
		t.Fatalf("unblock: %d", r.StatusCode)
	}
	for tenant, want := range map[string]string{ptown: "active", glou: "active", rock: "active"} {
		if got := status(wide, tenant); got != want {
			t.Fatalf("after unblock, tenant %s: %s, want %s", tenant, got, want)
		}
	}
	if n := count(`SELECT count(*) FROM admin_audit_log WHERE action='member.reactivated'`); n != 2 {
		t.Fatalf("unblock audit rows: %d, want 2", n)
	}
}

// A super user blocks an account from the whole service: the open sessions end at once, the
// person cannot sign in, sign-up with the email answers 409, and the platform audit log records it.
func TestSuperUserBlocksAnAccountFromTheService(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	var opsID string
	if err := e.superPool.QueryRow(ctx, `WITH i AS (INSERT INTO identities (password_hash,display_name,is_platform_admin,status)
		VALUES ($1,'Olive Ops',true,'active') RETURNING id), e AS (INSERT INTO identity_emails (identity_id,email,is_primary,verified_at) SELECT id,'ops@harbor.app',true,now() FROM i) SELECT id::text FROM i`, mustHash(t, "superadminpw12")).Scan(&opsID); err != nil {
		t.Fatal(err)
	}
	boss := e.anon(t, "ptown")
	if r := boss.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("login: %d", r.StatusCode)
	}
	if r := boss.get("/api/v1/auth/me"); r.StatusCode != 200 {
		t.Fatalf("me before the block: %d", r.StatusCode)
	}
	ops := e.anon(t, "")
	if r := ops.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("super login: %d", r.StatusCode)
	}
	var bossID string
	if err := e.superPool.QueryRow(ctx, `SELECT identity_id::text FROM identity_emails WHERE email=$1`, e.adminEmail).Scan(&bossID); err != nil {
		t.Fatal(err)
	}
	if r := ops.put("/api/v1/admin/platform/people/"+opsID+"/status", obj("status", "deactivated")); r.StatusCode != 409 {
		t.Fatalf("a super user blocks himself: %d", r.StatusCode)
	}
	if r := ops.put("/api/v1/admin/platform/people/"+bossID+"/status", obj("status", "deactivated")); r.StatusCode != 200 {
		t.Fatalf("block: %d", r.StatusCode)
	}
	if r := boss.get("/api/v1/auth/me"); r.StatusCode != 401 {
		t.Fatalf("the session of a blocked account: %d, want 401", r.StatusCode)
	}
	fresh := e.anon(t, "ptown")
	if r := fresh.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 401 {
		t.Fatalf("sign-in of a blocked account: %d", r.StatusCode)
	}
	if r := fresh.post("/api/v1/auth/register", obj("email", e.adminEmail, "password", "anotherpassword12")); r.StatusCode != 409 {
		t.Fatalf("sign-up with a blocked email: %d, want 409", r.StatusCode)
	}
	var n int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log WHERE action='platform.account.deactivate'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("platform audit rows: %d %v", n, err)
	}
	if r := ops.put("/api/v1/admin/platform/people/"+bossID+"/status", obj("status", "active")); r.StatusCode != 200 {
		t.Fatalf("unblock: %d", r.StatusCode)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM platform_audit_log WHERE action='platform.account.reactivate'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("unblock audit rows: %d %v", n, err)
	}
	if r := fresh.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("sign-in after the unblock: %d", r.StatusCode)
	}
}
