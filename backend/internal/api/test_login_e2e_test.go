package api_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/config"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

const testReviewerCode = "synthetic-reviewer-code-for-integration-tests"

func pickerPolicy() config.TestLogin {
	sum := sha256.Sum256([]byte(testReviewerCode))
	return config.TestLogin{Enabled: true, Branch: "feature/262", PlatformHost: "harbor.app", EnvironmentName: "harbor-master-pr-262", EnvironmentID: "d3755b84-ec66-4f9e-bbf0-a25e81d350d2", ApprovedEnvironmentID: "d3755b84-ec66-4f9e-bbf0-a25e81d350d2", ReviewerKeySHA256: hex.EncodeToString(sum[:])}
}

func TestTestLoginPickerRLSAndSessions(t *testing.T) {
	e := setupAPI(t, func(s *api.Server) { s.SetTestLogin(pickerPolicy()) })
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	hash, err := auth.Hash("fixturepassword12")
	if err != nil {
		t.Fatal(err)
	}
	var tenantB uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM tenants WHERE slug='glou'`).Scan(&tenantB); err != nil {
		t.Fatal(err)
	}
	type fixture struct {
		id          uuid.UUID
		email, role string
		platform    bool
	}
	fixtures := []fixture{}
	for _, spec := range []struct {
		label, role, status string
		platform, claimed   bool
		tenant              uuid.UUID
	}{
		{"member", "user", "active", false, true, e.tenantA},
		{"admin", "admin", "active", false, true, e.tenantA},
		{"platform", "admin", "active", true, true, e.tenantA},
		{"inactive", "user", "deactivated", false, true, e.tenantA},
		{"unclaimed", "user", "active", false, false, e.tenantA},
		{"foreign", "admin", "active", false, true, tenantB},
	} {
		email := spec.label + "@example.test"
		var id uuid.UUID
		var password *string
		if spec.claimed {
			password = &hash
		}
		if err := pool.QueryRow(ctx, `INSERT INTO identities(email,password_hash,display_name,status,is_platform_admin) VALUES($1,$2,'Duplicate long display name',$3,$4) RETURNING id`, email, password, spec.status, spec.platform).Scan(&id); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO users(tenant_id,identity_id,email,role,status,permissions) VALUES($1,$2,$3,$4,'active',ARRAY[]::text[])`, spec.tenant, id, email, spec.role); err != nil {
			t.Fatal(err)
		}
		fixtures = append(fixtures, fixture{id, email, spec.role, spec.platform})
	}
	if _, err := pool.Exec(ctx, `INSERT INTO users(tenant_id,identity_id,email,role,status) VALUES($1,$2,$3,'admin','active')`, tenantB, fixtures[0].id, fixtures[0].email); err != nil {
		t.Fatal(err)
	}
	c := e.client(t, "provincetown.localhost")
	c.ensureCSRF()
	assertStatus := func(r *http.Response, want int) {
		t.Helper()
		defer r.Body.Close()
		if r.StatusCode != want {
			t.Fatalf("status=%d, want %d", r.StatusCode, want)
		}
	}
	assertStatus(c.get("/api/v1/auth/test-login/users"), 403)
	assertStatus(c.post("/api/v1/auth/test-login/select", obj("identityId", fixtures[0].id)), 403)
	oldCSRF := c.csrf
	c.csrf = ""
	assertStatus(c.post("/api/v1/auth/test-login/unlock", obj("accessCode", testReviewerCode)), 403)
	c.csrf = oldCSRF
	assertStatus(c.post("/api/v1/auth/test-login/unlock", obj("accessCode", testReviewerCode)), 204)
	r := c.get("/api/v1/auth/test-login/users")
	var users []api.TestLoginUser
	if err := json.NewDecoder(r.Body).Decode(&users); err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if len(users) != 3 {
		t.Fatalf("got %d eligible users, want 3", len(users))
	}
	seen := map[string]string{}
	for _, u := range users {
		seen[u.Email] = string(u.Group)
	}
	if seen[fixtures[0].email] != "member" || seen[fixtures[1].email] != "admin" || seen[fixtures[2].email] != "platformAdmin" {
		t.Fatalf("wrong groups: %v", seen)
	}
	for _, f := range fixtures[3:] {
		assertStatus(c.post("/api/v1/auth/test-login/select", obj("identityId", f.id)), 403)
	}

	// Each selected identity has the same effective principal as credential login.
	for _, f := range fixtures[:3] {
		r := c.post("/api/v1/auth/test-login/select", obj("identityId", f.id))
		var selected api.Me
		if err := json.NewDecoder(r.Body).Decode(&selected); err != nil {
			t.Fatal(err)
		}
		r.Body.Close()
		if r.StatusCode != 200 || selected.Role != f.role || selected.IsPlatformAdmin != f.platform {
			t.Fatalf("selected principal: %+v", selected)
		}
		credential := e.client(t, "provincetown.localhost")
		credential.ensureCSRF()
		r = credential.post("/api/v1/auth/login", obj("email", f.email, "password", "fixturepassword12"))
		var ordinary api.Me
		if err := json.NewDecoder(r.Body).Decode(&ordinary); err != nil {
			t.Fatal(err)
		}
		r.Body.Close()
		a, _ := json.Marshal(selected)
		b, _ := json.Marshal(ordinary)
		if string(a) != string(b) {
			t.Fatalf("test principal differs from normal login: %s / %s", a, b)
		}
	}
	// Eligibility changes after enumeration must be rechecked on selection.
	if _, err := pool.Exec(ctx, `UPDATE users SET status='deactivated' WHERE tenant_id=$1 AND identity_id=$2`, e.tenantA, fixtures[0].id); err != nil {
		t.Fatal(err)
	}
	assertStatus(c.post("/api/v1/auth/test-login/select", obj("identityId", fixtures[0].id)), 403)
	if _, err := pool.Exec(ctx, `UPDATE users SET status='active' WHERE tenant_id=$1 AND identity_id=$2`, e.tenantA, fixtures[0].id); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE identities SET login_locked_until=now()+interval '15 minutes' WHERE id=$1`, fixtures[0].id); err != nil {
		t.Fatal(err)
	}
	assertStatus(c.post("/api/v1/auth/test-login/select", obj("identityId", fixtures[0].id)), 403)
	if _, err := pool.Exec(ctx, `UPDATE identities SET login_locked_until=NULL WHERE id=$1`, fixtures[0].id); err != nil {
		t.Fatal(err)
	}
	apex := e.client(t, "harbor.app")
	apex.ensureCSRF()
	assertStatus(apex.post("/api/v1/auth/test-login/unlock", obj("accessCode", testReviewerCode)), 204)
	r = apex.get("/api/v1/auth/test-login/users")
	var apexUsers []api.TestLoginUser
	if err := json.NewDecoder(r.Body).Decode(&apexUsers); err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if len(apexUsers) != 1 || apexUsers[0].IdentityId != fixtures[2].id {
		t.Fatalf("apex directory escaped scope: %+v", apexUsers)
	}
	var emptyTenant uuid.UUID
	if err := pool.QueryRow(ctx, `INSERT INTO tenants(slug,name) VALUES('empty','Empty municipality') RETURNING id`).Scan(&emptyTenant); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO tenant_domains(tenant_id,hostname,is_primary) VALUES($1,'empty.localhost',true)`, emptyTenant); err != nil {
		t.Fatal(err)
	}
	empty := e.client(t, "empty.localhost")
	empty.ensureCSRF()
	assertStatus(empty.post("/api/v1/auth/test-login/unlock", obj("accessCode", testReviewerCode)), 204)
	r = empty.get("/api/v1/auth/test-login/users")
	var emptyUsers []api.TestLoginUser
	if err := json.NewDecoder(r.Body).Decode(&emptyUsers); err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if len(emptyUsers) != 0 {
		t.Fatal("empty municipality must return an empty list")
	}
	// Stored permission and role data win over forged fields.
	hostURL, _ := url.Parse(c.base)
	before := c.http.Jar.Cookies(hostURL)[0].Value
	r = c.post("/api/v1/auth/test-login/select", obj("identityId", fixtures[0].id, "role", "admin", "permissions", []string{"messages.send"}))
	var me api.Me
	if err := json.NewDecoder(r.Body).Decode(&me); err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if r.StatusCode != 200 || me.Role != "user" || me.IsPlatformAdmin || me.Permissions == nil || len(*me.Permissions) != 0 {
		t.Fatalf("forged permissions took effect: %+v", me)
	}
	if before == c.http.Jar.Cookies(hostURL)[0].Value {
		t.Fatal("selection must rotate the session token")
	}
	for _, cookie := range r.Cookies() {
		if cookie.Name == "harbor_session" && (!cookie.HttpOnly || cookie.Domain != "") {
			t.Fatal("session must remain host-scoped and HttpOnly")
		}
	}
	assertStatus(c.get("/api/v1/auth/me"), 200)
	assertStatus(c.get("/api/v1/admin/users"), 403)
	// The same identity has a different stored role at municipality B.
	r = c.post("/api/v1/auth/handoff", obj("tenantId", tenantB))
	var handoff api.HandoffResponse
	if err := json.NewDecoder(r.Body).Decode(&handoff); err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	b := e.client(t, "gloucester.localhost")
	r = b.get("/api/v1/auth/accept?token=" + url.QueryEscape(handoff.Token))
	r.Body.Close()
	r = b.get("/api/v1/auth/me")
	var atB api.Me
	_ = json.NewDecoder(r.Body).Decode(&atB)
	r.Body.Close()
	if atB.Role != "admin" {
		t.Fatalf("host B role=%s", atB.Role)
	}
	// A second unconsumed handoff must also stop working after disabling.
	r = c.post("/api/v1/auth/handoff", obj("tenantId", tenantB))
	var pending api.HandoffResponse
	_ = json.NewDecoder(r.Body).Decode(&pending)
	r.Body.Close()
	// Audit evidence records the method without the reviewer code.
	var detail string
	if err := pool.QueryRow(ctx, `SELECT detail::text FROM platform_audit_log WHERE action='auth.test_login' ORDER BY created_at DESC LIMIT 1`).Scan(&detail); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(detail, "test_login") || strings.Contains(detail, testReviewerCode) {
		t.Fatal("unsafe or missing test-sign-in audit")
	}
	normal := e.client(t, "provincetown.localhost")
	normal.ensureCSRF()
	assertStatus(normal.post("/api/v1/auth/login", obj("email", fixtures[0].email, "password", "fixturepassword12")), 200)
	off := pickerPolicy()
	off.Enabled = false
	e.server.SetTestLogin(off)
	assertStatus(c.get("/api/v1/auth/me"), 401)
	assertStatus(b.get("/api/v1/auth/me"), 401)
	assertStatus(normal.get("/api/v1/auth/me"), 200)
	assertStatus(c.get("/api/v1/auth/test-login/users"), 404)
	fresh := e.client(t, "gloucester.localhost")
	r = fresh.get("/api/v1/auth/accept?token=" + url.QueryEscape(pending.Token))
	r.Body.Close()
	assertStatus(fresh.get("/api/v1/auth/me"), 401)
}
