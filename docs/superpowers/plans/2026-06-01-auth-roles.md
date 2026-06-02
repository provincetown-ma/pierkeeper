# Auth + Roles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add self-hosted authentication, the `admin`/`user` + super-admin role model, and server-side authorization to Harbor Master, with email (Postmark) and claimable accounts.

**Architecture:** Two identity realms — tenant `users` (per-tenant, RLS) and `platform_admins` (apex, no RLS). Opaque server-side sessions (`alexedwards/scs`, Postgres store, host-scoped cookie) carry `realm/subject_id/tenant_id`; middleware binds each session to the resolved host and enforces roles per route. Passwords are argon2id; accounts may be passwordless ("unclaimed") and claimed later via an emailed `set_password` token. Email goes through a `Mailer` interface (Postmark in prod, log in dev). Spec-first: OpenAPI → Go + TS.

**Tech Stack:** Go · chi · pgx · sqlc · golang-migrate · `alexedwards/scs/v2` + `scs/postgresstore` · `alexedwards/argon2id` · Postmark HTTP API · oapi-codegen · React/Vite/TS · openapi-fetch.

**Spec:** `docs/superpowers/specs/2026-06-01-auth-roles-design.md`

**Conventions (carry forward):** spec-first codegen; sqlc is the DB boundary; tenant-scoped queries run in `WithTenantTx` (RLS); the runtime role `harbor_app` is non-superuser; authorization is server-side on every endpoint; **update CLAUDE.md/README in the same change** (convention #12); commit per task with the repo's `Co-Authored-By` trailer; run integration tests with `HARBOR_TEST_DATABASE_URL` pointing at the dev DB (`postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable` once `harbor start`/`make db-up` is up) **or** Docker testcontainers.

---

## File Structure

**backend/migrations/** (new, ordered)
- `0006_users_auth.up.sql` / `.down.sql` — add auth columns + role CHECK to `users`
- `0007_platform_admins.up.sql` / `.down.sql` — super-admin table (no RLS)
- `0008_sessions.up.sql` / `.down.sql` — scs session table (no RLS)
- `0009_auth_tokens.up.sql` / `.down.sql` — tenant token table (RLS)
- `0010_platform_auth_tokens.up.sql` / `.down.sql` — platform token table (no RLS)

**backend/queries/** (new)
- `auth.sql` — users-by-email, platform-admins-by-email, set-password, set-verified, deactivate, insert; token insert/consume for both realms; admin list/create

**backend/internal/auth/** (new package — the auth domain)
- `password.go` — argon2id hash/verify (`Hash`, `Verify`)
- `tokens.go` — opaque token generation + hashing (`NewToken`, `HashToken`)
- `mailer.go` — `Mailer` interface + `Email` struct
- `postmark.go` — `PostmarkMailer`
- `logmailer.go` — `LogMailer` (dev fallback)
- `identity.go` — `Identity` struct + context helpers (`WithIdentity`/`FromContext`)
- `service.go` — `Service`: register, login, claim/set-password, reset request, verify, resend, `GetOrCreateUser`; depends on `*db.Store`, `Mailer`, link-builder
- `session.go` — scs manager construction + session keys + put/clear helpers
- `middleware.go` — `LoadIdentity` (session → identity, with host binding), `RequireAuth`, `RequireUser`, `RequireAdmin`, `RequireSuperAdmin`, `CSRF`
- `*_test.go` — unit tests (password, tokens) + integration tests (service, middleware)

**backend/internal/api/** (modify)
- `gen.go` — regenerated from OpenAPI (auth + admin endpoints)
- `auth_handlers.go` — strict handlers for `/auth/*`
- `admin_handlers.go` — strict handlers for `/admin/users*`
- `router.go` — wire scs `LoadAndSave`, `LoadIdentity`, CSRF, mount guarded routes
- `server.go` — `Server` gains `*auth.Service` + `*auth.SessionManager`
- `server_test.go` — extend with auth/admin HTTP integration tests

**backend/internal/config/config.go** (modify) — add Postmark + cookie/env config
**backend/cmd/server/main.go** (modify) — build mailer, session manager, auth service
**openapi/openapi.yaml** (modify) — `/auth/*`, `/admin/users*` paths + schemas

**packages/core/** (regenerated) — `schema.ts`

**web/src/auth/** (new)
- `AuthProvider.tsx` — context from `GET /auth/me`, `login/logout/register/...`
- `guards.tsx` — `<RequireAuth>`, `<RequireAdmin>`
- `csrf.ts` — read csrf cookie → header (openapi-fetch middleware)
**web/src/pages/** (new) — `Login.tsx`, `Register.tsx`, `SetPassword.tsx`, `RequestReset.tsx`, `VerifyEmail.tsx`, `AdminUsers.tsx`; modify `Home.tsx`
**web/src/App.tsx** (modify) — routes + guards + AuthProvider

---

## Phase A — Schema & sqlc

### Task A1: Migrations

**Files:** create the ten migration files above; modify `backend/internal/db/isolation_test.go`.

- [ ] **Step 1: `0006_users_auth.up.sql`**
```sql
ALTER TABLE users
    ADD COLUMN password_hash    text,
    ADD COLUMN email_verified_at timestamptz,
    ADD COLUMN status           text NOT NULL DEFAULT 'active',
    ADD COLUMN display_name     text;
ALTER TABLE users ADD CONSTRAINT users_role_check       CHECK (role   IN ('admin','user'));
ALTER TABLE users ADD CONSTRAINT users_status_check     CHECK (status IN ('active','deactivated'));
```
`0006_users_auth.down.sql`
```sql
ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_status_check,
    DROP CONSTRAINT IF EXISTS users_role_check,
    DROP COLUMN IF EXISTS display_name,
    DROP COLUMN IF EXISTS status,
    DROP COLUMN IF EXISTS email_verified_at,
    DROP COLUMN IF EXISTS password_hash;
```

- [ ] **Step 2: `0007_platform_admins.up.sql`**
```sql
CREATE TABLE platform_admins (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email            text NOT NULL UNIQUE,
    password_hash    text,
    display_name     text,
    email_verified_at timestamptz,
    status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deactivated')),
    created_at       timestamptz NOT NULL DEFAULT now()
);
```
`.down.sql`: `DROP TABLE IF EXISTS platform_admins;`

- [ ] **Step 3: `0008_sessions.up.sql`** (scs postgresstore schema)
```sql
CREATE TABLE sessions (
    token  text PRIMARY KEY,
    data   bytea NOT NULL,
    expiry timestamptz NOT NULL
);
CREATE INDEX sessions_expiry_idx ON sessions (expiry);
```
`.down.sql`: `DROP TABLE IF EXISTS sessions;`

- [ ] **Step 4: `0009_auth_tokens.up.sql`** (tenant realm, RLS)
```sql
CREATE TABLE auth_tokens (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
    kind       text NOT NULL CHECK (kind IN ('email_verification','set_password')),
    token_hash text NOT NULL,
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_auth_tokens_lookup ON auth_tokens (token_hash);
CREATE INDEX idx_auth_tokens_tenant ON auth_tokens (tenant_id);

ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON auth_tokens
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
`.down.sql`: `DROP TABLE IF EXISTS auth_tokens;`

- [ ] **Step 5: `0010_platform_auth_tokens.up.sql`** (platform realm, no RLS)
```sql
CREATE TABLE platform_auth_tokens (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    platform_admin_id uuid NOT NULL REFERENCES platform_admins(id) ON DELETE CASCADE,
    kind              text NOT NULL CHECK (kind IN ('email_verification','set_password')),
    token_hash        text NOT NULL,
    expires_at        timestamptz NOT NULL,
    consumed_at       timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_platform_auth_tokens_lookup ON platform_auth_tokens (token_hash);
```
`.down.sql`: `DROP TABLE IF EXISTS platform_auth_tokens;`

- [ ] **Step 6: fix isolation-test fixture** — in `backend/internal/db/isolation_test.go`, change the seeded `role` from `'boater'` to `'user'` (two inserts) and the intruder insert's `Role: "boater"` → `Role: "user"`, so rows satisfy the new CHECK.

- [ ] **Step 7: confirm no live data violates the new role CHECK** — the dev seed
  (`backend/seed/seed.sql`) only inserts tenants/domains (no users), so it's safe;
  just confirm nothing seeds `role='boater'`:
```bash
grep -rn "boater" backend/ || echo "no 'boater' literals remain"
```

- [ ] **Step 8: apply + verify**
```bash
cd backend && DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' go run ./cmd/migrate
psql 'postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' -c '\d users' -c '\dt'
```
Expected: `users` shows new columns; tables `platform_admins`, `sessions`, `auth_tokens`, `platform_auth_tokens` exist.

- [ ] **Step 9: commit**
```bash
git add backend/migrations backend/internal/db/isolation_test.go
git -c commit.gpgsign=false commit -m "feat(db): auth schema — users columns, platform_admins, sessions, token tables (RLS where tenant-scoped)"
```

### Task A2: sqlc queries

**Files:** modify `backend/sqlc.yaml`; create `backend/queries/auth.sql`; regenerate.

- [ ] **Step 1: add the new table-defining migrations to `backend/sqlc.yaml`** `schema:` list (in order, after 0004):
```yaml
      - "migrations/0006_users_auth.up.sql"
      - "migrations/0007_platform_admins.up.sql"
      - "migrations/0008_sessions.up.sql"
      - "migrations/0009_auth_tokens.up.sql"
      - "migrations/0010_platform_auth_tokens.up.sql"
```

- [ ] **Step 2: `backend/queries/auth.sql`** (tenant queries run under RLS via WithTenantTx; explicit `tenant_id` args still passed where helpful)
```sql
-- name: GetUserByEmail :one
SELECT id, tenant_id, email, role, status, password_hash, email_verified_at, display_name
FROM users WHERE email = $1;

-- name: GetUserByID :one
SELECT id, tenant_id, email, role, status, password_hash, email_verified_at, display_name
FROM users WHERE id = $1;

-- name: CreateUserAccount :one
INSERT INTO users (tenant_id, email, role, status, password_hash, display_name)
VALUES ($1, $2, $3, 'active', $4, $5)
RETURNING id, tenant_id, email, role, status, password_hash, email_verified_at, display_name;

-- name: SetUserPassword :exec
UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now())
WHERE id = $1;

-- name: SetUserVerified :exec
UPDATE users SET email_verified_at = now() WHERE id = $1;

-- name: DeactivateUser :exec
UPDATE users SET status = 'deactivated' WHERE id = $1;

-- name: ListTenantAdmins :many
SELECT id, email, role, status, email_verified_at, display_name, created_at
FROM users WHERE role = 'admin' ORDER BY created_at;

-- name: GetPlatformAdminByEmail :one
SELECT id, email, status, password_hash, email_verified_at, display_name
FROM platform_admins WHERE email = $1;

-- name: GetPlatformAdminByID :one
SELECT id, email, status, password_hash, email_verified_at, display_name
FROM platform_admins WHERE id = $1;

-- name: SetPlatformAdminPassword :exec
UPDATE platform_admins SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now())
WHERE id = $1;

-- name: InsertAuthToken :exec
INSERT INTO auth_tokens (tenant_id, user_id, kind, token_hash, expires_at)
VALUES ($1, $2, $3, $4, $5);

-- name: ConsumeAuthToken :one
UPDATE auth_tokens SET consumed_at = now()
WHERE token_hash = $1 AND kind = $2 AND consumed_at IS NULL AND expires_at > now()
RETURNING user_id, tenant_id;

-- name: InsertPlatformAuthToken :exec
INSERT INTO platform_auth_tokens (platform_admin_id, kind, token_hash, expires_at)
VALUES ($1, $2, $3, $4);

-- name: ConsumePlatformAuthToken :one
UPDATE platform_auth_tokens SET consumed_at = now()
WHERE token_hash = $1 AND kind = $2 AND consumed_at IS NULL AND expires_at > now()
RETURNING platform_admin_id;
```
> Note: `GetUserByEmail`/`ListTenantAdmins` rely on RLS for tenant scoping (run inside `WithTenantTx`). `GetPlatformAdminByEmail` and the platform-token queries run on the plain pool (no RLS).

- [ ] **Step 3: generate + build**
```bash
cd backend && sqlc generate && go build ./... 2>&1 | head
```
Expected: `internal/db/gen` updated (new `User` fields, new query funcs, `PlatformAdmin` etc.); build may fail only where callers don't exist yet — that's fine until later tasks. Confirm `gen` compiles: `go build ./internal/db/...`.

- [ ] **Step 4: commit**
```bash
git add backend/sqlc.yaml backend/queries/auth.sql backend/internal/db/gen
git -c commit.gpgsign=false commit -m "feat(db): sqlc auth queries (users, platform_admins, tokens)"
```

---

## Phase B — Password hashing (TDD)

### Task B1: argon2id wrapper

**Files:** create `backend/internal/auth/password.go`, `backend/internal/auth/password_test.go`.

- [ ] **Step 1: failing test `password_test.go`**
```go
package auth

import "testing"

func TestPasswordHashVerify(t *testing.T) {
	h, err := Hash("correct horse battery staple")
	if err != nil { t.Fatal(err) }
	if h == "" || h == "correct horse battery staple" { t.Fatal("hash not produced") }
	ok, err := Verify("correct horse battery staple", h)
	if err != nil { t.Fatal(err) }
	if !ok { t.Fatal("valid password rejected") }
	bad, _ := Verify("wrong", h)
	if bad { t.Fatal("wrong password accepted") }
}

func TestVerifyEmptyHash(t *testing.T) {
	ok, _ := Verify("anything", "") // unclaimed account: no hash
	if ok { t.Fatal("empty hash must never verify") }
}
```

- [ ] **Step 2: run → FAIL** `cd backend && go test ./internal/auth/ -run TestPassword -v` (undefined `Hash`)

- [ ] **Step 3: implement `password.go`**
```go
package auth

import "github.com/alexedwards/argon2id"

// Hash returns an argon2id encoded hash for the password.
func Hash(password string) (string, error) {
	return argon2id.CreateHash(password, argon2id.DefaultParams)
}

// Verify reports whether password matches the encoded hash. An empty hash
// (unclaimed account) never verifies.
func Verify(password, encodedHash string) (bool, error) {
	if encodedHash == "" {
		return false, nil
	}
	return argon2id.ComparePasswordAndHash(password, encodedHash)
}
```

- [ ] **Step 4: deps + run → PASS**
```bash
cd backend && go get github.com/alexedwards/argon2id && go mod tidy && go test ./internal/auth/ -run TestPassword -v
```

- [ ] **Step 5: commit** `feat(auth): argon2id password hashing`

---

## Phase C — Tokens (TDD)

### Task C1: opaque token generation + hashing

**Files:** create `backend/internal/auth/tokens.go`, `tokens_test.go`.

- [ ] **Step 1: failing test**
```go
package auth

import "testing"

func TestNewTokenIsRandomAndHashable(t *testing.T) {
	a, err := NewToken(); if err != nil { t.Fatal(err) }
	b, _ := NewToken()
	if a == b { t.Fatal("tokens must be unique") }
	if len(a) < 32 { t.Fatalf("token too short: %d", len(a)) }
	if HashToken(a) == a { t.Fatal("stored value must be a hash, not the raw token") }
	if HashToken(a) != HashToken(a) { t.Fatal("hash must be deterministic") }
}
```

- [ ] **Step 2: run → FAIL**

- [ ] **Step 3: implement `tokens.go`** (raw token is URL-safe; we store only its SHA-256)
```go
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
)

// NewToken returns a high-entropy URL-safe token to put in an email link.
func NewToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// HashToken returns the value we persist (never store the raw token).
func HashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}
```

- [ ] **Step 4: run → PASS; commit** `feat(auth): single-use token generation + hashing`

---

## Phase D — Mailer

### Task D1: Mailer interface + LogMailer + Postmark

**Files:** create `backend/internal/auth/mailer.go`, `logmailer.go`, `postmark.go`, `postmark_test.go`.

- [ ] **Step 1: `mailer.go`**
```go
package auth

import "context"

type Email struct {
	To       string
	Subject  string
	HTMLBody string
	TextBody string
}

type Mailer interface {
	Send(ctx context.Context, msg Email) error
}
```

- [ ] **Step 2: `logmailer.go`**
```go
package auth

import (
	"context"
	"log"
)

// LogMailer prints emails to the log — dev fallback when Postmark isn't configured.
type LogMailer struct{}

func (LogMailer) Send(_ context.Context, m Email) error {
	log.Printf("[email] to=%s subject=%q\n%s", m.To, m.Subject, m.TextBody)
	return nil
}
```

- [ ] **Step 3: failing test `postmark_test.go`** (httptest server stands in for Postmark)
```go
package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPostmarkMailerPostsExpectedRequest(t *testing.T) {
	var gotToken, gotFrom, gotTo string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotToken = r.Header.Get("X-Postmark-Server-Token")
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		gotFrom, _ = body["From"].(string)
		gotTo, _ = body["To"].(string)
		w.WriteHeader(200); _, _ = w.Write([]byte(`{"ErrorCode":0}`))
	}))
	defer srv.Close()

	m := &PostmarkMailer{Token: "tok", From: "no-reply@harbor.app", Endpoint: srv.URL, HTTP: srv.Client()}
	if err := m.Send(context.Background(), Email{To: "x@y.test", Subject: "Hi", TextBody: "body"}); err != nil {
		t.Fatal(err)
	}
	if gotToken != "tok" || gotFrom != "no-reply@harbor.app" || gotTo != "x@y.test" {
		t.Fatalf("unexpected request: token=%s from=%s to=%s", gotToken, gotFrom, gotTo)
	}
}
```

- [ ] **Step 4: implement `postmark.go`**
```go
package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

const postmarkEndpoint = "https://api.postmarkapp.com/email"

type PostmarkMailer struct {
	Token    string
	From     string
	Endpoint string       // defaults to postmarkEndpoint
	HTTP     *http.Client  // defaults to a 10s client
}

func (m *PostmarkMailer) Send(ctx context.Context, msg Email) error {
	endpoint := m.Endpoint
	if endpoint == "" { endpoint = postmarkEndpoint }
	client := m.HTTP
	if client == nil { client = &http.Client{Timeout: 10 * time.Second} }

	payload, _ := json.Marshal(map[string]string{
		"From": m.From, "To": msg.To, "Subject": msg.Subject,
		"HtmlBody": msg.HTMLBody, "TextBody": msg.TextBody, "MessageStream": "outbound",
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil { return err }
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Postmark-Server-Token", m.Token)

	resp, err := client.Do(req)
	if err != nil { return err }
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("postmark: status %d", resp.StatusCode)
	}
	return nil
}
```

- [ ] **Step 5: run → PASS; commit** `feat(auth): Mailer interface, Postmark + dev log implementations`

---

## Phase E — Identity, sessions, config

### Task E1: Identity type + context

**Files:** create `backend/internal/auth/identity.go`.

- [ ] **Step 1: `identity.go`**
```go
package auth

import (
	"context"
	"github.com/google/uuid"
)

type Realm string

const (
	RealmTenant   Realm = "tenant"
	RealmPlatform Realm = "platform"
)

// Identity is the authenticated principal for a request (or zero value if anon).
type Identity struct {
	Realm        Realm
	SubjectID    uuid.UUID // users.id or platform_admins.id
	TenantID     uuid.UUID // tenant realm only
	Email        string
	Role         string // "admin" | "user" (tenant) ; "super_admin" (platform)
	DisplayName  string
	EmailVerified bool
}

type idCtxKey struct{}

func WithIdentity(ctx context.Context, id *Identity) context.Context {
	return context.WithValue(ctx, idCtxKey{}, id)
}
func IdentityFrom(ctx context.Context) (*Identity, bool) {
	id, ok := ctx.Value(idCtxKey{}).(*Identity)
	return id, ok && id != nil
}
```

- [ ] **Step 2: build; commit** `feat(auth): request Identity + context helpers`

### Task E2: Session manager + config

**Files:** create `backend/internal/auth/session.go`; modify `backend/internal/config/config.go`.

- [ ] **Step 1: extend `config.go`** — add fields + loads:
```go
// add to Config struct:
//   Environment    string  // "development" | "production"
//   PostmarkToken  string
//   EmailFrom      string
// in Load():
//   Environment:   env("ENVIRONMENT", "development"),
//   PostmarkToken: env("POSTMARK_SERVER_TOKEN", ""),
//   EmailFrom:     env("EMAIL_FROM", "no-reply@harbor.app"),
```

- [ ] **Step 2: `session.go`** (scs manager; `secure` cookie only in production)
```go
package auth

import (
	"context"
	"database/sql"
	"net/http"
	"time"

	"github.com/alexedwards/scs/postgresstore"
	"github.com/alexedwards/scs/v2"
)

const (
	sessRealm    = "realm"
	sessSubject  = "subject_id"
	sessTenant   = "tenant_id"
	sessCSRF     = "csrf"
)

// NewSessionManager builds an scs manager backed by Postgres (uses a database/sql
// handle via the already-registered pgx stdlib driver).
func NewSessionManager(sqlDB *sql.DB, production bool) *scs.SessionManager {
	m := scs.New()
	m.Store = postgresstore.New(sqlDB)
	m.Lifetime = 7 * 24 * time.Hour
	m.IdleTimeout = 48 * time.Hour
	m.Cookie.Name = "harbor_session"
	m.Cookie.HttpOnly = true
	m.Cookie.SameSite = http.SameSiteLaxMode
	m.Cookie.Secure = production
	// NOTE: no Cookie.Domain -> host-scoped, so a tenant's cookie is never sent to
	// another host (core to cross-tenant session isolation).
	return m
}

// Helpers for storing the authenticated principal in the session.
func PutSession(ctx context.Context, m *scs.SessionManager, id Identity) {
	m.Put(ctx, sessRealm, string(id.Realm))
	m.Put(ctx, sessSubject, id.SubjectID.String())
	m.Put(ctx, sessTenant, id.TenantID.String())
}
```

- [ ] **Step 3: deps + build**
```bash
cd backend && go get github.com/alexedwards/scs/v2 github.com/alexedwards/scs/postgresstore && go mod tidy && go build ./internal/auth/ ./internal/config/
```

- [ ] **Step 4: commit** `feat(auth): scs session manager + email/env config`

---

## Phase F — Auth service (TDD against real DB)

The service holds the flows. It needs `*db.Store` (tenant + platform access), a `Mailer`, and a `LinkBuilder func(host, path, token string) string`. Tenant operations use `store.WithTenantTx`; platform operations use `store.Queries()` on the pool.

### Task F1: Service skeleton + GetOrCreateUser + register

**Files:** create `backend/internal/auth/service.go`, `service_test.go`.

- [ ] **Step 1: failing integration test `service_test.go`** — uses the existing `testutil` + migrations; seeds one tenant; exercises register + duplicate.
```go
package auth_test
// (full setup helper: testutil.RequirePostgis -> db.RunMigrations -> seed a tenant ->
//  build *db.Store on the harbor_app pool. Mailer = a capturing fake.)
// Tests:
//   TestRegisterCreatesUserAndSendsVerification: register returns identity (role "user"),
//     a verification email was captured, GetUserByEmail finds the user with a password hash.
//   TestRegisterDuplicateEmailSameTenant: second register with same email -> ErrEmailTaken.
```
(Write the capturing `fakeMailer` storing the last `Email`; assert subject/link present.)

- [ ] **Step 2: run → FAIL**

- [ ] **Step 3: implement `service.go`** — `Service` struct + `Register`, `GetOrCreateUser`, sentinel errors (`ErrEmailTaken`, `ErrInvalidCredentials`, `ErrInvalidToken`, `ErrDeactivated`). `Register`:
  1. `WithTenantTx(tenantID)`: `GetUserByEmail` → if found, return `ErrEmailTaken`.
  2. `Hash(password)`, `CreateUserAccount(role="user", hash, displayName)`.
  3. Issue verification token (`NewToken`, store `HashToken`, `InsertAuthToken(kind=email_verification, expiry=24h)`).
  4. `Mailer.Send` verification email with `LinkBuilder(host,"/verify-email",raw)`.
  5. Return `Identity{Realm:tenant, role:"user", ...}`.
  `GetOrCreateUser(tenantID, email, name)`: in `WithTenantTx`, get-or-`CreateUserAccount(role="user", hash=NULL)`; returns the user (unclaimed if created).

- [ ] **Step 4: run → PASS; commit** `feat(auth): service register + GetOrCreateUser`

### Task F2: login + set-password/claim + reset + verify

**Files:** modify `service.go`, `service_test.go`.

- [ ] **Step 1: failing tests** covering:
  - `Login` (tenant) success returns identity; wrong password → `ErrInvalidCredentials`; deactivated → `ErrDeactivated`; unclaimed (null hash) → `ErrInvalidCredentials` (with a claim hint flag).
  - `RequestSetPassword` for an unclaimed user issues a `set_password` token + email; `SetPassword(raw, newpw)` consumes it, sets hash + verified, and a subsequent `Login` works.
  - `SetPassword` with a consumed/expired token → `ErrInvalidToken`.
  - `RequestSetPassword`/issue is a **no-op for a deactivated account**, and a token presented for a deactivated account is rejected.
  - `VerifyEmail(raw)` consumes an `email_verification` token, sets `email_verified_at`.
  - Platform-realm variants: `LoginPlatform`, `RequestSetPasswordPlatform`, `SetPasswordPlatform` using `platform_admins` + `platform_auth_tokens` (no tenant tx).

- [ ] **Step 2: run → FAIL**

- [ ] **Step 3: implement** the methods. Tenant flows in `WithTenantTx`; platform flows on the pool. Always re-check `status='active'` before issuing/consuming a `set_password` token. `SetPassword` also invalidates the principal's *other* sessions — expose a hook `InvalidateSessions(subjectID)` (implemented in Task H when the session manager is wired; for the service test, accept an injected `func(uuid.UUID) error` defaulting to no-op). Keep enumeration-safe: request endpoints never reveal existence.

- [ ] **Step 4: run → PASS; commit** `feat(auth): login, claim/set-password, reset, verify (tenant + platform)`

---

## Phase G — OpenAPI + handlers

### Task G1: contract

**Files:** modify `openapi/openapi.yaml`; regenerate Go + TS.

- [ ] **Step 1:** add schemas (`RegisterRequest`, `LoginRequest`, `SetPasswordRequest`, `RequestResetRequest`, `VerifyEmailRequest`, `Me`, `AdminUser`, `CreateAdminRequest`, `CsrfToken`, `Error`) and paths: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/verify-email`, `POST /auth/resend-verification`, `POST /auth/request-password-reset`, `POST /auth/set-password`, `GET /auth/csrf`, `GET /admin/users`, `POST /admin/users`, `POST /admin/users/{id}/deactivate`. Use `3.0.3`. Mark 401/403/409 responses.

- [ ] **Step 2: regenerate**
```bash
cd backend && go generate ./... 2>&1 | grep -v WARNING; go build ./internal/api/ 2>&1 | head
cd .. && pnpm gen:ts && pnpm --filter @harbor/core build
```
Expected: new strict request/response types in `internal/api/gen.go`; TS types updated. (Handler interface now unsatisfied — implemented next.)

- [ ] **Step 3: commit** `feat(api): OpenAPI auth + admin-user endpoints; regen Go + TS`

### Task G2: auth handlers

**Files:** create `backend/internal/api/auth_handlers.go`; modify `server.go`.

- [ ] **Step 1:** extend `Server` with `Auth *auth.Service` and `Sessions *scs.SessionManager` and `Cfg` (platform host). Add `NewServer(store, authsvc, sessions, platformHost)`.
- [ ] **Step 2:** implement the strict handlers, deriving **realm from the resolved tenant** (`tenancy.FromContext`): tenant present → tenant flow; absent (apex) → platform flow. On `Login`/`Register` success: `s.Sessions.RenewToken(ctx)` then `auth.PutSession(ctx, s.Sessions, identity)`. `Logout`: `s.Sessions.Destroy(ctx)`. `Me`: read `auth.IdentityFrom(ctx)` → 200 or 401. `Csrf`: ensure+return the session CSRF token. Map service errors → 401/409/400. **No enumeration** on reset/resend (always 200/204).
- [ ] **Step 3:** build; **commit** `feat(api): /auth handlers (session-backed, realm by host)`

### Task G3: admin-user handlers

**Files:** create `backend/internal/api/admin_handlers.go`.

- [ ] **Step 1:** `GET /admin/users` (list tenant admins — tenant admins see own tenant; super-admin must target a tenant, see note), `POST /admin/users` (create `role=admin`, unclaimed, email a claim link), `POST /admin/users/{id}/deactivate`. Super-admin on the apex creating a tenant's first admin targets a tenant via a `tenant_slug`/`tenant_id` field in the body (resolved server-side, since the apex has no tenant context). Tenant-admin calls operate on their own tenant (from context). Enforce with the middleware from Phase H.
- [ ] **Step 2:** build; **commit** `feat(api): admin user management handlers`

---

## Phase H — Middleware & router wiring

### Task H1: LoadIdentity + guards + CSRF

**Files:** create `backend/internal/auth/middleware.go`, `middleware_test.go`.

- [ ] **Step 1: failing tests** (httptest, with a fake/seeded store):
  - `LoadIdentity` populates context from a valid session whose `tenant_id` matches the host; **drops identity** when session tenant ≠ host tenant; drops a platform session on a tenant host (and vice-versa); drops a deactivated principal.
  - `RequireAuth`/`RequireAdmin`/`RequireSuperAdmin` return 401/403 appropriately.
  - `CSRF` rejects an unsafe request without a matching `X-CSRF-Token` (403) and allows safe methods.

- [ ] **Step 2: run → FAIL**

- [ ] **Step 3: implement `middleware.go`:**
  - `LoadIdentity(store, sessions, platformHost)` middleware: read `realm/subject_id/tenant_id` from session; resolve the principal (`GetUserByID` in `WithTenantTx` for tenant; `GetPlatformAdminByID` on pool for platform); verify `status='active'`; verify realm/host binding against `tenancy.FromContext`; on success `auth.WithIdentity`. On any mismatch, leave anonymous (do not error).
  - `RequireAuth`/`RequireUser`/`RequireAdmin` (admin OR super-admin acting on tenant)/`RequireSuperAdmin`.
  - `CSRF(sessions)`: for `POST/PUT/PATCH/DELETE`, require header `X-CSRF-Token` == `sessions.GetString(ctx, sessCSRF)`; 403 otherwise. Ensure the token exists (generate via `NewToken` in `LoadIdentity` if missing) and is mirrored to a **readable** `csrf_token` cookie: `HttpOnly=false`, **no `Domain`** (host-scoped, same invariant as the session cookie), `SameSite=Lax`, `Secure` in production. The SPA reads it and echoes it in `X-CSRF-Token`.

- [ ] **Step 4: run → PASS; commit** `feat(auth): LoadIdentity, role guards, CSRF middleware`

### Task H2: router + main wiring

**Files:** modify `backend/internal/api/router.go`, `backend/cmd/server/main.go`.

- [ ] **Step 1: `router.go`** — new signature `NewRouter(server, resolver, sessions, store, cfg)`. Middleware order: `RequestID, RealIP, Recoverer` → CORS → **`sessions.LoadAndSave`** → `tenancy.Middleware(resolver)` → `auth.LoadIdentity(...)` → `auth.CSRF(sessions)`. Mount:
  - `/api/v1/health` (open), `/api/v1/auth/*` (open; realm by host), `/api/v1/tenant` (RequireTenant).
  - `/api/v1/admin/users*` under `RequireAdmin` (tenant) and a super-admin path allowance (super-admin permitted via RequireAdmin returning true for platform realm — see guard).
- [ ] **Step 2: `main.go`** — open a `*sql.DB` (`sql.Open("pgx", cfg.AppDatabaseURL)`) for scs; build mailer (`PostmarkMailer` if `cfg.PostmarkToken != ""` else `LogMailer{}`); build `LinkBuilder` from request host; `auth.NewService(store, mailer, linkBuilder, sessionInvalidator)`; `auth.NewSessionManager(sqlDB, cfg.Environment=="production")`; wire `InvalidateSessions` via scs `Iterate` (or a `sessions` table delete by subject). Pass everything to `NewRouter`.
- [ ] **Step 3:** build + run smoke (register → me → logout via curl with cookie jar on `provincetown.localhost`).
```bash
cd backend && go build ./... && echo OK
```
- [ ] **Step 4: commit** `feat(api): wire sessions, identity, CSRF into the router + server entrypoint`

---

## Phase I — HTTP integration tests (the security matrix)

### Task I1: end-to-end auth + isolation tests

**Files:** extend `backend/internal/api/server_test.go` (or new `auth_e2e_test.go`).

- [ ] **Step 1:** boot the real router against a seeded testcontainer/external DB with **two** tenants + one platform_admin (insert directly). Use an `http.Client` with a cookie jar per host. Assert the §9 matrix:
  - register → verify-email → login → `me` → logout (Provincetown).
  - claim an unclaimed account (`GetOrCreateUser` then request+set-password) → login works.
  - password reset sets a new hash and **kills other sessions** (old cookie now 401s).
  - **cross-tenant session rejection:** a Provincetown session cookie replayed against Gloucester's host → `me` is 401.
  - realm separation: platform_admin can log in at apex, not at a tenant host; a tenant user cannot log in at the apex.
  - role enforcement: a `user` calling `/admin/users` → 403; deactivated user → 401 on `me`.
  - register duplicate at same municipality → 409.
  - **cross-realm token rejection:** a tenant `set_password` token cannot be consumed at the apex (and vice-versa).
  - CSRF: a POST without `X-CSRF-Token` → 403.

- [ ] **Step 2: run the whole backend suite**
```bash
cd backend && HARBOR_TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' go test ./... -timeout 300s
```
Expected: all PASS.

- [ ] **Step 3: commit** `test(auth): end-to-end auth, role, and cross-tenant/realm isolation matrix`

---

## Phase J — Web

### Task J1: csrf + AuthProvider + guards

**Files:** create `web/src/auth/csrf.ts`, `AuthProvider.tsx`, `guards.tsx`.

- [ ] **Step 1: `csrf.ts`** — openapi-fetch middleware that, on non-GET, copies the readable `csrf_token` cookie into the `X-CSRF-Token` header. Export a configured client (`createApiClient("/api/v1")` + `.use(csrfMiddleware)`).
- [ ] **Step 2: `AuthProvider.tsx`** — context exposing `{ me, loading, refresh, login, register, logout, requestReset, setPassword, verifyEmail }`, each calling the typed client; `me` from `GET /auth/me` (401 → null).
- [ ] **Step 3: `guards.tsx`** — `<RequireAuth>` and `<RequireAdmin>` that redirect to `/login` or `/` based on `me`/role while loading-aware.
- [ ] **Step 4:** `pnpm --filter web exec tsc -b`; **commit** `feat(web): auth client (csrf), AuthProvider, route guards`

### Task J2: pages + routes

**Files:** create `web/src/pages/{Login,Register,SetPassword,RequestReset,VerifyEmail,AdminUsers}.tsx`; modify `Home.tsx`, `App.tsx`.

- [ ] **Step 1:** build the pages (themed; minimal, accessible forms). `Login`/`Register` show the "account exists → log in" path on 409. `SetPassword` reads `?token=`. `VerifyEmail` posts `?token=` on mount. `AdminUsers` lists/creates/deactivates admins (visible to admin/super-admin). `Home` shows "signed in as …" + logout when authed.
- [ ] **Step 2: `App.tsx` routes** — `/login`, `/register`, `/set-password`, `/reset`, `/verify-email`, `/admin/users` (wrapped in `<RequireAdmin>`), `/` (Home), all inside `<AuthProvider>` within `<TenantThemeProvider>`.
- [ ] **Step 3:** `pnpm --filter web build`; **commit** `feat(web): login/register/claim/reset/verify pages + admin users page`

---

## Phase K — Docs + final gate

### Task K1: docs

**Files:** modify `CLAUDE.md`, `README.md`, `.env.example`.

- [ ] **Step 1: `.env.example`** — add `ENVIRONMENT`, `POSTMARK_SERVER_TOKEN`, `EMAIL_FROM`.
- [ ] **Step 2: `CLAUDE.md`** — replace the "Auth" placeholder section with the built reality: two realms, session/cookie model, role guards, claim/unclaimed accounts, super-admin bootstrap via SQL + claim, Postmark/LogMailer, CSRF. Add the **super-admin bootstrap SQL** snippet. Move "Auth + roles" out of the roadmap's *unbuilt* list. Update the `harbor`/env docs if needed.
- [ ] **Step 3: `README.md`** — short "Accounts & auth" section: register/login at a tenant host; super-admin bootstrap SQL; Postmark env (dev logs links).
- [ ] **Step 4: commit** `docs: auth model, super-admin bootstrap, Postmark config (CLAUDE.md, README, .env)`

### Task K2: full verification gate

- [ ] **Step 1: backend** `cd backend && go vet ./... && HARBOR_TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' go test ./... -timeout 300s` → all PASS.
- [ ] **Step 2: frontend** `pnpm --filter @harbor/core build && pnpm --filter web build` → clean.
- [ ] **Step 3: contract drift** — `cd backend && go generate ./... && git diff --exit-code internal/api/gen.go` and `pnpm gen:ts && git diff --exit-code packages/core/src/generated/schema.ts` → no diff.
- [ ] **Step 4: live smoke** — `harbor start`; on `provincetown.localhost:5173` register an account, log in, see "signed in as"; insert a `platform_admins` row by SQL, set its password via the apex claim flow (grab the link from `harbor logs`), log in at the apex.
- [ ] **Step 5: finish** — invoke **superpowers:finishing-a-development-branch**.

---

## Done =
- Full backend suite green, including the cross-tenant/realm + role enforcement matrix.
- Register/login/claim/reset/verify work in the browser under tenant theming.
- Super-admin bootstraps via SQL + emailed claim link and logs in only at the apex.
- OpenAPI generates both ends with no drift; CLAUDE.md/README current.
