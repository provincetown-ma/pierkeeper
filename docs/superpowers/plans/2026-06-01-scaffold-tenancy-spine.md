# Scaffold + Tenancy Spine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the Harbor Master monorepo and a defense-in-depth multi-tenancy spine, proven by a cross-tenant isolation test that must pass before any feature work.

**Architecture:** Go (chi) backend with Postgres+PostGIS accessed via sqlc/pgx; tenancy is resolved once from the request `Host` into request context behind an injectable `Resolver`, and every tenant-scoped query runs inside a transaction that sets a `SET LOCAL`-equivalent session variable, backstopped by Postgres Row-Level Security on a dedicated non-superuser app role. An OpenAPI contract generates both Go server types and a TypeScript client consumed by a React/Vite web app through a shared `packages/core`.

**Tech Stack:** Go 1.23 · chi v5 · pgx v5 · sqlc · golang-migrate · oapi-codegen v2 · PostgreSQL 16 + PostGIS 3.4 · testcontainers-go · OpenAPI 3.1 · openapi-typescript + openapi-fetch · React + Vite + TypeScript + React Router + Tailwind · pnpm workspaces.

**Module path:** `github.com/arelenglish/harbor_master/backend`

**Conventions for the implementer:**
- Spec is the source of truth: `docs/superpowers/specs/2026-06-01-scaffold-tenancy-spine-design.md`.
- Commit after every task (frequent commits). Use `git -c commit.gpgsign=false` and end commit messages with the Co-Authored-By trailer used in the repo.
- The runtime app role is **never** a superuser — superusers bypass RLS, which would make the isolation test falsely pass. Connect as `harbor_app`.
- Handlers read tenant from context only; never from `Host`, never from client input.

---

## File Structure

**Root**
- `.gitignore`, `README.md`, `CLAUDE.md`
- `pnpm-workspace.yaml`, `package.json` (workspace root)
- `Makefile` (dev/test targets)
- `docker-compose.yml` (local Postgres+PostGIS)
- `.env.example`
- `openapi/openapi.yaml` (contract — source of truth)

**backend/** (Go module)
- `go.mod`, `go.sum`
- `cmd/server/main.go` — wires config → db → resolver → router → http.Server
- `internal/config/config.go` — env config
- `internal/tenancy/tenant.go` — `Tenant` struct + context helpers
- `internal/tenancy/resolver.go` — `Resolver` interface + `HostResolver`
- `internal/tenancy/middleware.go` — `Middleware`, `RequireTenant`
- `internal/tenancy/resolver_test.go` — resolver unit tests
- `internal/db/db.go` — pool + `Store.WithTenantTx`
- `internal/db/migrate.go` — programmatic migration runner (embedded)
- `internal/db/isolation_test.go` — **the gate** (testcontainers)
- `internal/db/gen/` — sqlc output (package `gen`)
- `internal/api/gen.go` — oapi-codegen output (package `api`)
- `internal/api/server.go` — handler implementations
- `internal/api/router.go` — chi wiring + middleware chain
- `internal/api/server_test.go` — handler integration test
- `migrations/embed.go` + `migrations/000*.sql` — ordered migrations (embedded)
- `queries/*.sql` — raw SQL for sqlc
- `sqlc.yaml`, `oapi-codegen.yaml`
- `Dockerfile`
- `seed/seed.sql` — dev seed (two tenants)

**packages/core/** (shared TS)
- `package.json`, `tsconfig.json`
- `src/generated/schema.ts` — openapi-typescript output
- `src/client.ts` — openapi-fetch typed client factory
- `src/index.ts` — public exports

**web/** (React app)
- `package.json`, `tsconfig.json`, `tsconfig.node.json`, `vite.config.ts`, `index.html`
- `tailwind.config.js`, `postcss.config.js`, `src/index.css`
- `src/main.tsx`, `src/App.tsx`
- `src/tenant/TenantThemeProvider.tsx`
- `src/pages/Home.tsx`

---

## Phase A — Monorepo & tooling scaffold

### Task A1: Root project files

**Files:** Create `.gitignore`, `pnpm-workspace.yaml`, `package.json`, `.env.example`

- [ ] **Step 1: `.gitignore`**
```gitignore
# Go
/backend/server
*.test
*.out
# Node
node_modules/
dist/
.vite/
# Env / secrets
.env
.env.local
*.local
# OS / editor
.DS_Store
.idea/
.vscode/
# Build
/backend/bin/
```

- [ ] **Step 2: `pnpm-workspace.yaml`**
```yaml
packages:
  - "packages/*"
  - "web"
```

- [ ] **Step 3: root `package.json`**
```json
{
  "name": "harbor-master",
  "private": true,
  "version": "0.0.0",
  "scripts": {
    "gen:ts": "openapi-typescript openapi/openapi.yaml -o packages/core/src/generated/schema.ts",
    "build:core": "pnpm --filter @harbor/core build",
    "dev:web": "pnpm --filter web dev"
  },
  "devDependencies": {
    "openapi-typescript": "^7.4.0"
  }
}
```

- [ ] **Step 4: `.env.example`**
```bash
# Backend
PORT=8080
# Superuser/owner connection (migrations + dev seed)
DATABASE_URL=postgres://postgres:postgres@localhost:5432/harbor?sslmode=disable
# Runtime app role (non-superuser; RLS applies)
APP_DATABASE_URL=postgres://harbor_app:harbor_app_dev_pw@localhost:5432/harbor?sslmode=disable
# Platform apex host that resolves to NO tenant
PLATFORM_HOST=harbor.app
# CORS
ALLOWED_ORIGINS=http://provincetown.localhost:5173,http://gloucester.localhost:5173
```

- [ ] **Step 5: Commit**
```bash
git add .gitignore pnpm-workspace.yaml package.json .env.example
git -c commit.gpgsign=false commit -m "chore: monorepo root scaffolding"
```

### Task A2: docker-compose + Makefile

**Files:** Create `docker-compose.yml`, `Makefile`

- [ ] **Step 1: `docker-compose.yml`**
```yaml
services:
  db:
    image: postgis/postgis:16-3.4
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: harbor
    ports:
      - "5432:5432"
    volumes:
      - harbor_pgdata:/var/lib/postgresql/data
volumes:
  harbor_pgdata:
```

- [ ] **Step 2: `Makefile`** (tabs, not spaces, for recipe lines)
```make
.PHONY: db-up db-down migrate seed sqlc gen-go gen-ts generate test-backend dev-api dev-web

db-up:
	docker compose up -d db

db-down:
	docker compose down

migrate:
	cd backend && go run ./cmd/migrate

seed:
	psql "$$DATABASE_URL" -f backend/seed/seed.sql

sqlc:
	cd backend && sqlc generate

gen-go:
	cd backend && go generate ./...

gen-ts:
	pnpm gen:ts

generate: gen-go sqlc gen-ts

test-backend:
	cd backend && go test ./...

dev-api:
	cd backend && go run ./cmd/server

dev-web:
	pnpm --filter web dev
```

- [ ] **Step 3: Verify compose config parses**

Run: `docker compose config >/dev/null && echo OK`
Expected: `OK`

- [ ] **Step 4: Commit**
```bash
git add docker-compose.yml Makefile
git -c commit.gpgsign=false commit -m "chore: local db (postgis) + make targets"
```

### Task A3: Toolchain preflight

- [ ] **Step 1: Verify required tools are present**

Run each; note any that are missing and install before proceeding:
```bash
go version            # need >= 1.22
docker --version      # needed for testcontainers + compose
pnpm --version        # need >= 8
sqlc version          # else: brew install sqlc
which oapi-codegen || echo "install via go install github.com/oapi-codegen/oapi-codegen/v2/cmd/oapi-codegen@latest"
```
Expected: versions print; install anything missing. testcontainers requires a running Docker daemon — confirm `docker ps` works.

> If Docker is unavailable in this environment, STOP and surface to the user: the isolation-test gate (Phase D) cannot run without it.

---

## Phase B — Database schema & migrations

### Task B1: Migrations (embedded) + migration runner

**Files:** Create `backend/go.mod`, `backend/migrations/*.sql`, `backend/migrations/embed.go`, `backend/internal/db/migrate.go`, `backend/cmd/migrate/main.go`

- [ ] **Step 1: init Go module**
```bash
cd backend && go mod init github.com/arelenglish/harbor_master/backend
```

- [ ] **Step 2: `migrations/0001_postgis.up.sql`**
```sql
CREATE EXTENSION IF NOT EXISTS postgis;
```
`migrations/0001_postgis.down.sql`
```sql
DROP EXTENSION IF EXISTS postgis;
```

- [ ] **Step 3: `migrations/0002_tenants.up.sql`**
```sql
CREATE TABLE tenants (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug          text NOT NULL UNIQUE,
    name          text NOT NULL,
    primary_color text NOT NULL DEFAULT '#0ea5e9',
    logo_url      text,
    created_at    timestamptz NOT NULL DEFAULT now()
);
```
`migrations/0002_tenants.down.sql`
```sql
DROP TABLE IF EXISTS tenants;
```

- [ ] **Step 4: `migrations/0003_tenant_domains.up.sql`**
```sql
CREATE TABLE tenant_domains (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    hostname   text NOT NULL UNIQUE,
    is_primary boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_tenant_domains_tenant_id ON tenant_domains(tenant_id);
```
`migrations/0003_tenant_domains.down.sql`
```sql
DROP TABLE IF EXISTS tenant_domains;
```

- [ ] **Step 5: `migrations/0004_users.up.sql`** (tenant-scoped + RLS)
```sql
CREATE TABLE users (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    email      text NOT NULL,
    role       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, email)
);
CREATE INDEX idx_users_tenant_id ON users(tenant_id);

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON users
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
`migrations/0004_users.down.sql`
```sql
DROP TABLE IF EXISTS users;
```

- [ ] **Step 6: `migrations/0005_app_role.up.sql`** (non-superuser runtime role + grants)
```sql
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'harbor_app') THEN
        CREATE ROLE harbor_app LOGIN PASSWORD 'harbor_app_dev_pw'
            NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO harbor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO harbor_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO harbor_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO harbor_app;
-- tenants/tenant_domains are intentionally NOT row-level secured: resolution reads
-- them before any tenant context exists. harbor_app gets plain table grants above.
```
`migrations/0005_app_role.down.sql`
```sql
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM harbor_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM harbor_app;
REVOKE USAGE ON SCHEMA public FROM harbor_app;
-- role left in place (cluster-global); drop manually if needed.
```

- [ ] **Step 7: `migrations/embed.go`**
```go
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
```

- [ ] **Step 8: `internal/db/migrate.go`**
```go
package db

import (
	"fmt"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database/postgres"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5/stdlib" // register pgx stdlib driver via database/sql
	"database/sql"

	"github.com/arelenglish/harbor_master/backend/migrations"
)

// RunMigrations applies all up migrations using the given (superuser/owner) DSN.
func RunMigrations(databaseURL string) error {
	src, err := iofs.New(migrations.FS, ".")
	if err != nil {
		return fmt.Errorf("migration source: %w", err)
	}
	sqlDB, err := sql.Open("pgx", databaseURL)
	if err != nil {
		return fmt.Errorf("open db: %w", err)
	}
	defer sqlDB.Close()
	driver, err := postgres.WithInstance(sqlDB, &postgres.Config{})
	if err != nil {
		return fmt.Errorf("migrate driver: %w", err)
	}
	m, err := migrate.NewWithInstance("iofs", src, "postgres", driver)
	if err != nil {
		return fmt.Errorf("migrate init: %w", err)
	}
	if err := m.Up(); err != nil && err != migrate.ErrNoChange {
		return fmt.Errorf("migrate up: %w", err)
	}
	_ = stdlib.GetDefaultDriver // keep import
	return nil
}
```
> If the unused `stdlib` reference is awkward, instead add a blank import `_ "github.com/jackc/pgx/v5/stdlib"` and delete the `stdlib.GetDefaultDriver` line.

- [ ] **Step 9: `cmd/migrate/main.go`**
```go
package main

import (
	"log"
	"os"

	"github.com/arelenglish/harbor_master/backend/internal/db"
)

func main() {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		log.Fatal("DATABASE_URL is required")
	}
	if err := db.RunMigrations(url); err != nil {
		log.Fatalf("migrations failed: %v", err)
	}
	log.Println("migrations applied")
}
```

- [ ] **Step 10: fetch deps + tidy**
```bash
cd backend && go get github.com/golang-migrate/migrate/v4@latest github.com/jackc/pgx/v5@latest && go mod tidy
```

- [ ] **Step 11: Apply against local db and verify schema**
```bash
make db-up
sleep 3
DATABASE_URL='postgres://postgres:postgres@localhost:5432/harbor?sslmode=disable' make migrate
psql "postgres://postgres:postgres@localhost:5432/harbor?sslmode=disable" -c "\dt"
```
Expected: tables `tenants`, `tenant_domains`, `users`, plus `schema_migrations`.

- [ ] **Step 12: Commit**
```bash
git add backend/go.mod backend/go.sum backend/migrations backend/internal/db/migrate.go backend/cmd/migrate
git -c commit.gpgsign=false commit -m "feat(db): schema, RLS policy, non-superuser app role, embedded migrations"
```

---

## Phase C — sqlc + queries

### Task C1: sqlc config and queries

**Files:** Create `backend/sqlc.yaml`, `backend/queries/tenants.sql`, `backend/queries/users.sql`

- [ ] **Step 1: `backend/sqlc.yaml`**
```yaml
version: "2"
sql:
  - engine: "postgresql"
    # Explicit file list (NOT the whole migrations/ dir): the DO $$ / CREATE ROLE /
    # GRANT statements in 0005 are not DDL sqlc can model and would error. Also
    # exclude *.down.sql. List only the up migrations that define tables, in order.
    schema:
      - "migrations/0001_postgis.up.sql"
      - "migrations/0002_tenants.up.sql"
      - "migrations/0003_tenant_domains.up.sql"
      - "migrations/0004_users.up.sql"
    queries: "queries"
    gen:
      go:
        package: "gen"
        out: "internal/db/gen"
        sql_package: "pgx/v5"
        emit_json_tags: true
        emit_pointers_for_null_types: true
        overrides:
          - db_type: "uuid"
            go_type: "github.com/google/uuid.UUID"
```
> sqlc parses only the listed files as the schema. `CREATE EXTENSION postgis` in 0001 is fine; if sqlc trips on it, drop 0001 from the list (the geometry types aren't referenced by any query yet).

- [ ] **Step 2: `backend/queries/tenants.sql`**
```sql
-- name: GetTenantByHostname :one
SELECT t.id, t.slug, t.name, t.primary_color, t.logo_url
FROM tenant_domains d
JOIN tenants t ON t.id = d.tenant_id
WHERE d.hostname = $1;
```

- [ ] **Step 3: `backend/queries/users.sql`**
```sql
-- name: ListUsers :many
SELECT id, tenant_id, email, role, created_at
FROM users
ORDER BY created_at;

-- name: CreateUser :one
INSERT INTO users (tenant_id, email, role)
VALUES ($1, $2, $3)
RETURNING id, tenant_id, email, role, created_at;
```
> Note: `ListUsers` has **no** `WHERE tenant_id` clause — deliberately. RLS scopes it. This query is the isolation-test fixture proving the backstop works when the app layer "forgets."

- [ ] **Step 4: Generate + get uuid dep**
```bash
cd backend && go get github.com/google/uuid && sqlc generate && go build ./...
```
Expected: `internal/db/gen/` populated; build succeeds.

- [ ] **Step 5: Commit**
```bash
git add backend/sqlc.yaml backend/queries backend/internal/db/gen backend/go.mod backend/go.sum
git -c commit.gpgsign=false commit -m "feat(db): sqlc queries + generated type-safe accessors"
```

---

## Phase D — DB layer + the isolation test (THE GATE)

### Task D1: Store + WithTenantTx

**Files:** Create `backend/internal/db/db.go`

- [ ] **Step 1: `internal/db/db.go`**
```go
package db

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// Store wraps the pgx pool. The pool MUST connect as a non-superuser role so RLS applies.
type Store struct {
	pool *pgxpool.Pool
}

func NewStore(pool *pgxpool.Pool) *Store { return &Store{pool: pool} }

func (s *Store) Pool() *pgxpool.Pool { return s.pool }

// Queries returns a non-tenant-scoped accessor (for tenants/tenant_domains lookups only).
func (s *Store) Queries() *gen.Queries { return gen.New(s.pool) }

// WithTenantTx runs fn inside a transaction whose session is scoped to tenantID.
// set_config(..., true) is transaction-local, so it cannot leak across pooled conns.
func (s *Store) WithTenantTx(ctx context.Context, tenantID uuid.UUID, fn func(q *gen.Queries) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	if _, err := tx.Exec(ctx, "SELECT set_config('app.current_tenant_id', $1, true)", tenantID.String()); err != nil {
		return fmt.Errorf("set tenant scope: %w", err)
	}
	if err := fn(gen.New(tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
```

- [ ] **Step 2: build**
```bash
cd backend && go build ./...
```
Expected: success.

- [ ] **Step 3: Commit**
```bash
git add backend/internal/db/db.go
git -c commit.gpgsign=false commit -m "feat(db): Store with tenant-scoped transaction wrapper"
```

### Task D2: The cross-tenant isolation test

**Files:** Create `backend/internal/db/isolation_test.go`

- [ ] **Step 1: Write the failing test** (testcontainers spins ephemeral PostGIS)
```go
package db_test

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	tcpostgres "github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/testcontainers/testcontainers-go/wait"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// appDSN rewrites a superuser DSN to connect as the non-superuser harbor_app role.
func appDSN(t *testing.T, superDSN string) string {
	u, err := url.Parse(superDSN)
	if err != nil {
		t.Fatalf("parse dsn: %v", err)
	}
	u.User = url.UserPassword("harbor_app", "harbor_app_dev_pw")
	return u.String()
}

func startPostgis(t *testing.T) (superDSN string) {
	t.Helper()
	ctx := context.Background()
	c, err := tcpostgres.Run(ctx, "postgis/postgis:16-3.4",
		tcpostgres.WithDatabase("harbor"),
		tcpostgres.WithUsername("postgres"),
		tcpostgres.WithPassword("postgres"),
		testcontainers.WithWaitStrategy(
			wait.ForLog("database system is ready to accept connections").
				WithOccurrence(2).WithStartupTimeout(90*time.Second)),
	)
	if err != nil {
		t.Fatalf("start container: %v", err)
	}
	t.Cleanup(func() { _ = c.Terminate(ctx) })
	dsn, err := c.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		t.Fatalf("conn string: %v", err)
	}
	return dsn
}

func TestCrossTenantIsolation(t *testing.T) {
	ctx := context.Background()
	superDSN := startPostgis(t)

	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("migrations: %v", err)
	}

	// Seed as superuser (bypasses RLS — privileged path, as per spec §4).
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	defer superPool.Close()

	var tenantA, tenantB uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug, name) VALUES ('ptown','Provincetown') RETURNING id`).Scan(&tenantA); err != nil {
		t.Fatalf("seed A: %v", err)
	}
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug, name) VALUES ('gloucester','Gloucester') RETURNING id`).Scan(&tenantB); err != nil {
		t.Fatalf("seed B: %v", err)
	}
	if _, err := superPool.Exec(ctx,
		`INSERT INTO tenant_domains (tenant_id, hostname, is_primary) VALUES ($1,'gloucester.localhost',true)`,
		tenantB); err != nil {
		t.Fatalf("seed domain B: %v", err)
	}
	if _, err := superPool.Exec(ctx,
		`INSERT INTO users (tenant_id, email, role) VALUES ($1,'a@ptown.test','boater'),($2,'b@gloucester.test','boater')`,
		tenantA, tenantB); err != nil {
		t.Fatalf("seed users: %v", err)
	}

	// Runtime app pool: non-superuser, RLS applies.
	appPool, err := pgxpool.New(ctx, appDSN(t, superDSN))
	if err != nil {
		t.Fatalf("app pool: %v", err)
	}
	defer appPool.Close()
	store := db.NewStore(appPool)

	// (1) Unscoped SELECT returns only tenant A's rows when scoped to A.
	var aEmails []string
	if err := store.WithTenantTx(ctx, tenantA, func(q *gen.Queries) error {
		rows, err := q.ListUsers(ctx)
		if err != nil {
			return err
		}
		for _, r := range rows {
			aEmails = append(aEmails, r.Email)
		}
		return nil
	}); err != nil {
		t.Fatalf("scoped read A: %v", err)
	}
	if len(aEmails) != 1 || aEmails[0] != "a@ptown.test" {
		t.Fatalf("RLS leak: expected only a@ptown.test, got %v", aEmails)
	}

	// (2) WITH CHECK rejects inserting a row for tenant B while scoped to A.
	err = store.WithTenantTx(ctx, tenantA, func(q *gen.Queries) error {
		_, e := q.CreateUser(ctx, gen.CreateUserParams{
			TenantID: tenantB, // forging another tenant's id
			Email:    "intruder@evil.test",
			Role:     "boater",
		})
		return e
	})
	if err == nil {
		t.Fatal("expected WITH CHECK violation inserting cross-tenant row, got nil")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "row-level security") &&
		!strings.Contains(strings.ToLower(err.Error()), "policy") {
		t.Fatalf("expected RLS violation, got: %v", err)
	}

	// (3) Scoped to B, the same unscoped SELECT returns only B's rows.
	var bCount int
	if err := store.WithTenantTx(ctx, tenantB, func(q *gen.Queries) error {
		rows, e := q.ListUsers(ctx)
		bCount = len(rows)
		return e
	}); err != nil {
		t.Fatalf("scoped read B: %v", err)
	}
	if bCount != 1 {
		t.Fatalf("expected exactly 1 row for tenant B, got %d", bCount)
	}
}
```

- [ ] **Step 2: get testcontainers deps**
```bash
cd backend && go get github.com/testcontainers/testcontainers-go@latest github.com/testcontainers/testcontainers-go/modules/postgres@latest && go mod tidy
```

- [ ] **Step 3: Run the test (THE GATE)**
```bash
cd backend && go test ./internal/db/ -run TestCrossTenantIsolation -v -timeout 300s
```
Expected: PASS. (Requires a running Docker daemon.) The `-timeout 300s` covers a cold Docker image pull on first run. If it fails because the app role can read all rows, the runtime pool is likely connecting as a superuser — fix the DSN/role.

- [ ] **Step 4: Commit**
```bash
git add backend/internal/db/isolation_test.go backend/go.mod backend/go.sum
git -c commit.gpgsign=false commit -m "test(db): cross-tenant isolation gate (RLS + WITH CHECK) passes"
```

---

## Phase E — Tenancy resolver + middleware

### Task E1: Tenant type + context helpers

**Files:** Create `backend/internal/tenancy/tenant.go`

- [ ] **Step 1: `internal/tenancy/tenant.go`**
```go
package tenancy

import (
	"context"

	"github.com/google/uuid"
)

type Tenant struct {
	ID           uuid.UUID
	Slug         string
	Name         string
	PrimaryColor string
	LogoURL      *string
}

type ctxKey struct{}

func WithTenant(ctx context.Context, t *Tenant) context.Context {
	return context.WithValue(ctx, ctxKey{}, t)
}

// FromContext returns the resolved tenant, or (nil,false) in platform context.
func FromContext(ctx context.Context) (*Tenant, bool) {
	t, ok := ctx.Value(ctxKey{}).(*Tenant)
	return t, ok && t != nil
}
```

- [ ] **Step 2: Commit**
```bash
git add backend/internal/tenancy/tenant.go
git -c commit.gpgsign=false commit -m "feat(tenancy): Tenant type + request-context helpers"
```

### Task E2: Resolver (TDD)

**Files:** Create `backend/internal/tenancy/resolver.go`, `backend/internal/tenancy/resolver_test.go`

- [ ] **Step 1: Write failing test `resolver_test.go`**
```go
package tenancy

import (
	"context"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
)

type fakeLookup struct{ byHost map[string]*Tenant }

func (f fakeLookup) TenantForHost(_ context.Context, host string) (*Tenant, error) {
	return f.byHost[host], nil
}

func TestHostResolver(t *testing.T) {
	tA := &Tenant{ID: uuid.New(), Slug: "ptown", Name: "Provincetown"}
	r := NewHostResolver(fakeLookup{byHost: map[string]*Tenant{
		"provincetown.localhost": tA,
	}}, "harbor.app")

	cases := []struct {
		name, host string
		want       *Tenant
	}{
		{"subdomain with port", "provincetown.localhost:5173", tA},
		{"unknown host -> nil", "unknown.localhost", nil},
		{"platform apex -> nil", "harbor.app", nil},
		{"platform apex with port -> nil", "harbor.app:8080", nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "http://x/", nil)
			req.Host = c.host
			got, err := r.Resolve(context.Background(), req)
			if err != nil {
				t.Fatalf("err: %v", err)
			}
			if got != c.want {
				t.Fatalf("host %q: got %v want %v", c.host, got, c.want)
			}
		})
	}
}
```

- [ ] **Step 2: Run — expect FAIL** (`NewHostResolver` undefined)
```bash
cd backend && go test ./internal/tenancy/ -run TestHostResolver -v
```

- [ ] **Step 3: Implement `resolver.go`**
```go
package tenancy

import (
	"context"
	"net/http"
	"strings"
)

// Resolver maps a request to a tenant, or (nil,nil) for platform context.
type Resolver interface {
	Resolve(ctx context.Context, r *http.Request) (*Tenant, error)
}

// HostLookup abstracts the DB lookup so the resolver is unit-testable.
type HostLookup interface {
	TenantForHost(ctx context.Context, host string) (*Tenant, error)
}

type HostResolver struct {
	lookup       HostLookup
	platformHost string
}

func NewHostResolver(lookup HostLookup, platformHost string) *HostResolver {
	return &HostResolver{lookup: lookup, platformHost: platformHost}
}

func hostname(raw string) string {
	if i := strings.IndexByte(raw, ':'); i >= 0 {
		raw = raw[:i]
	}
	return strings.ToLower(strings.TrimSpace(raw))
}

func (h *HostResolver) Resolve(ctx context.Context, r *http.Request) (*Tenant, error) {
	host := hostname(r.Host)
	if host == "" || host == hostname(h.platformHost) {
		return nil, nil // platform context
	}
	return h.lookup.TenantForHost(ctx, host)
}
```

- [ ] **Step 4: Run — expect PASS**
```bash
cd backend && go test ./internal/tenancy/ -run TestHostResolver -v
```

- [ ] **Step 5: Commit**
```bash
git add backend/internal/tenancy/resolver.go backend/internal/tenancy/resolver_test.go
git -c commit.gpgsign=false commit -m "feat(tenancy): injectable Host resolver (TDD)"
```

### Task E3: DB-backed HostLookup + middleware

**Files:** Create `backend/internal/tenancy/middleware.go`; add a `dbLookup` adapter (can live in `internal/api` to avoid import cycles — implement where `*db.Store` is available).

- [ ] **Step 1: `internal/tenancy/middleware.go`**
```go
package tenancy

import "net/http"

// Middleware resolves the tenant once and stores it in context. It never rejects;
// downstream RequireTenant guards tenant-only routes.
func Middleware(r Resolver) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			t, err := r.Resolve(req.Context(), req)
			if err != nil {
				http.Error(w, "tenant resolution failed", http.StatusBadGateway)
				return
			}
			next.ServeHTTP(w, req.WithContext(WithTenant(req.Context(), t)))
		})
	}
}

// RequireTenant returns 404 in platform context (do not reveal tenant-only routes).
func RequireTenant(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if _, ok := FromContext(req.Context()); !ok {
			http.NotFound(w, req)
			return
		}
		next.ServeHTTP(w, req)
	})
}
```

- [ ] **Step 2: build**
```bash
cd backend && go build ./...
```

- [ ] **Step 3: Commit**
```bash
git add backend/internal/tenancy/middleware.go
git -c commit.gpgsign=false commit -m "feat(tenancy): resolution + RequireTenant middleware"
```

---

## Phase F — OpenAPI contract, codegen, handlers, server

### Task F1: OpenAPI contract

**Files:** Create `openapi/openapi.yaml`

- [ ] **Step 1: `openapi/openapi.yaml`**
```yaml
openapi: 3.1.0
info:
  title: Harbor Master API
  version: 1.0.0
servers:
  - url: /api/v1
paths:
  /health:
    get:
      operationId: getHealth
      summary: Liveness check (no tenant required)
      responses:
        "200":
          description: OK
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Health" }
  /tenant:
    get:
      operationId: getTenant
      summary: Public identity/theme of the resolved tenant
      responses:
        "200":
          description: Resolved tenant
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Tenant" }
        "404":
          description: Platform context (no tenant)
components:
  schemas:
    Health:
      type: object
      required: [status]
      properties:
        status: { type: string, example: ok }
    Theme:
      type: object
      required: [primaryColor]
      properties:
        primaryColor: { type: string, example: "#0ea5e9" }
        logoUrl: { type: string, nullable: true }
    Tenant:
      type: object
      required: [slug, name, theme]
      properties:
        slug: { type: string }
        name: { type: string }
        theme: { $ref: "#/components/schemas/Theme" }
```

- [ ] **Step 2: Commit**
```bash
git add openapi/openapi.yaml
git -c commit.gpgsign=false commit -m "feat(api): OpenAPI v1 contract (health, tenant)"
```

### Task F2: Generate Go server types

**Files:** Create `backend/oapi-codegen.yaml`, `backend/internal/api/gen.go` (via go:generate)

- [ ] **Step 1: `backend/oapi-codegen.yaml`**
```yaml
package: api
output: internal/api/gen.go
generate:
  models: true
  chi-server: true
  strict-server: true
```

- [ ] **Step 2: add generate directive** — create `backend/internal/api/doc.go`
```go
package api

//go:generate sh -c "oapi-codegen -config ../../oapi-codegen.yaml ../../../openapi/openapi.yaml"
```

- [ ] **Step 3: install tool + generate**
```bash
go install github.com/oapi-codegen/oapi-codegen/v2/cmd/oapi-codegen@latest
cd backend && go generate ./... && go get github.com/oapi-codegen/runtime@latest && go mod tidy && go build ./...
```
Expected: `internal/api/gen.go` exists with `StrictServerInterface`, `Tenant`, `Health`, `Theme` types.

- [ ] **Step 4: Commit**
```bash
git add backend/oapi-codegen.yaml backend/internal/api/doc.go backend/internal/api/gen.go backend/go.mod backend/go.sum
git -c commit.gpgsign=false commit -m "feat(api): generate chi strict server from OpenAPI"
```

### Task F3: Handlers + DB-backed lookup + router

**Files:** Create `backend/internal/api/server.go`, `backend/internal/api/router.go`

- [ ] **Step 1: `internal/api/server.go`** (implements the generated strict interface; adapts `*db.Store` into a `tenancy.HostLookup`)
```go
package api

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

type Server struct {
	store *db.Store
}

func NewServer(store *db.Store) *Server { return &Server{store: store} }

// Lookup adapts the store into tenancy.HostLookup (non-tenant-scoped read).
type Lookup struct{ store *db.Store }

func NewLookup(store *db.Store) *Lookup { return &Lookup{store: store} }

func (l *Lookup) TenantForHost(ctx context.Context, host string) (*tenancy.Tenant, error) {
	row, err := l.store.Queries().GetTenantByHostname(ctx, host)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil // unknown host -> platform/unknown (nil tenant)
	}
	if err != nil {
		return nil, err // real DB error -> surface so middleware returns 502, not silent apex
	}
	return &tenancy.Tenant{
		ID:           row.ID,
		Slug:         row.Slug,
		Name:         row.Name,
		PrimaryColor: row.PrimaryColor,
		LogoURL:      row.LogoUrl,
	}, nil
}

func (s *Server) GetHealth(ctx context.Context, _ GetHealthRequestObject) (GetHealthResponseObject, error) {
	return GetHealth200JSONResponse{Status: "ok"}, nil
}

func (s *Server) GetTenant(ctx context.Context, _ GetTenantRequestObject) (GetTenantResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok {
		return GetTenant404Response{}, nil
	}
	return GetTenant200JSONResponse{
		Slug: t.Slug,
		Name: t.Name,
		Theme: Theme{
			PrimaryColor: t.PrimaryColor,
			LogoUrl:      t.LogoURL,
		},
	}, nil
}
```
> The exact generated type names (`GetHealth200JSONResponse`, `GetTenant404Response`, field casing like `LogoUrl`) come from oapi-codegen — open `gen.go` after Task F2 and match them precisely. Adjust this file to the real symbols.

- [ ] **Step 2: `internal/api/router.go`**
```go
package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"

	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

func NewRouter(server *Server, resolver tenancy.Resolver, allowedOrigins []string) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.RealIP, middleware.Recoverer)
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   allowedOrigins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Authorization", "Content-Type"},
		AllowCredentials: true,
		MaxAge:           300,
	}))
	r.Use(tenancy.Middleware(resolver))

	strict := NewStrictHandler(server, nil)

	r.Route("/api/v1", func(r chi.Router) {
		// health: no tenant required
		r.Get("/health", func(w http.ResponseWriter, req *http.Request) {
			HandlerFromMux(strict, chi.NewRouter()) // placeholder; see note
		})
	})
	// NOTE: prefer the generated HandlerWithOptions to mount all routes; gate
	// tenant-only routes with tenancy.RequireTenant. See Step 3.
	return r
}
```
> The generated server exposes `HandlerWithOptions(strict, ChiServerOptions{BaseURL: "/api/v1", BaseRouter: <chi.Router>, Middlewares: []MiddlewareFunc{...}})`. Replace the placeholder body: build a chi subrouter, apply `tenancy.RequireTenant` to `/tenant` but not `/health`. Concretely: mount health on a router without RequireTenant, and tenant routes on a group with RequireTenant. Match the generated mounting helper names in `gen.go`.

- [ ] **Step 3: get chi + cors, finalize router to match generated helpers, build**
```bash
cd backend && go get github.com/go-chi/chi/v5 github.com/go-chi/cors && go mod tidy && go build ./...
```
Expected: build succeeds. Iterate `router.go`/`server.go` against the real generated symbols until it compiles.

- [ ] **Step 4: Commit**
```bash
git add backend/internal/api/server.go backend/internal/api/router.go backend/go.mod backend/go.sum
git -c commit.gpgsign=false commit -m "feat(api): health + tenant handlers, chi router, CORS, tenant gating"
```

### Task F4: config + main.go

**Files:** Create `backend/internal/config/config.go`, `backend/cmd/server/main.go`

- [ ] **Step 1: `internal/config/config.go`**
```go
package config

import (
	"os"
	"strings"
)

type Config struct {
	Port           string
	AppDatabaseURL string
	PlatformHost   string
	AllowedOrigins []string
}

func Load() Config {
	return Config{
		Port:           env("PORT", "8080"),
		AppDatabaseURL: env("APP_DATABASE_URL", ""),
		PlatformHost:   env("PLATFORM_HOST", "harbor.app"),
		AllowedOrigins: splitCSV(env("ALLOWED_ORIGINS", "")),
	}
}

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func splitCSV(s string) []string {
	if s == "" {
		return nil
	}
	parts := strings.Split(s, ",")
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	return parts
}
```

- [ ] **Step 2: `cmd/server/main.go`**
```go
package main

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/config"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

func main() {
	cfg := config.Load()
	if cfg.AppDatabaseURL == "" {
		log.Fatal("APP_DATABASE_URL is required")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, cfg.AppDatabaseURL)
	if err != nil {
		log.Fatalf("db pool: %v", err)
	}
	defer pool.Close()

	store := db.NewStore(pool)
	server := api.NewServer(store)
	resolver := tenancy.NewHostResolver(api.NewLookup(store), cfg.PlatformHost)
	handler := api.NewRouter(server, resolver, cfg.AllowedOrigins)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("harbor-master listening on :%s", cfg.Port)
	log.Fatal(srv.ListenAndServe())
}
```

- [ ] **Step 3: build + run smoke**
```bash
cd backend && go build ./... && \
APP_DATABASE_URL='postgres://harbor_app:harbor_app_dev_pw@localhost:5432/harbor?sslmode=disable' \
ALLOWED_ORIGINS='http://provincetown.localhost:5173' PORT=8080 \
go run ./cmd/server &
sleep 1
curl -s localhost:8080/api/v1/health
```
Expected: `{"status":"ok"}`. Stop the server after.

- [ ] **Step 4: Commit**
```bash
git add backend/internal/config backend/cmd/server
git -c commit.gpgsign=false commit -m "feat(api): config + server entrypoint"
```

### Task F5: Seed + end-to-end tenant endpoint test

**Files:** Create `backend/seed/seed.sql`, `backend/internal/api/server_test.go`

- [ ] **Step 1: `backend/seed/seed.sql`** (dev; run as superuser)
```sql
INSERT INTO tenants (slug, name, primary_color) VALUES
  ('ptown', 'Provincetown Harbor', '#0ea5e9'),
  ('gloucester', 'Gloucester Harbor', '#16a34a')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO tenant_domains (tenant_id, hostname, is_primary)
SELECT id, 'provincetown.localhost', true FROM tenants WHERE slug='ptown'
ON CONFLICT (hostname) DO NOTHING;
INSERT INTO tenant_domains (tenant_id, hostname, is_primary)
SELECT id, 'gloucester.localhost', true FROM tenants WHERE slug='gloucester'
ON CONFLICT (hostname) DO NOTHING;
```

- [ ] **Step 2: `internal/api/server_test.go`** — boot the real router against a seeded testcontainer; assert Host-based theming differs and platform apex 404s.
```go
package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	tcpostgres "github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/testcontainers/testcontainers-go/wait"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

func TestTenantEndpointResolvesByHost(t *testing.T) {
	ctx := context.Background()
	c, err := tcpostgres.Run(ctx, "postgis/postgis:16-3.4",
		tcpostgres.WithDatabase("harbor"), tcpostgres.WithUsername("postgres"), tcpostgres.WithPassword("postgres"),
		testcontainers.WithWaitStrategy(wait.ForLog("database system is ready to accept connections").
			WithOccurrence(2).WithStartupTimeout(90*time.Second)))
	if err != nil {
		t.Fatalf("container: %v", err)
	}
	t.Cleanup(func() { _ = c.Terminate(ctx) })
	superDSN, _ := c.ConnectionString(ctx, "sslmode=disable")
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	superPool, _ := pgxpool.New(ctx, superDSN)
	defer superPool.Close()
	if _, err := superPool.Exec(ctx, `
		INSERT INTO tenants (slug,name,primary_color) VALUES ('ptown','Provincetown Harbor','#0ea5e9');
		INSERT INTO tenant_domains (tenant_id,hostname,is_primary)
		SELECT id,'provincetown.localhost',true FROM tenants WHERE slug='ptown';`); err != nil {
		t.Fatalf("seed: %v", err)
	}

	u, _ := url.Parse(superDSN)
	u.User = url.UserPassword("harbor_app", "harbor_app_dev_pw")
	appPool, _ := pgxpool.New(ctx, u.String())
	defer appPool.Close()

	store := db.NewStore(appPool)
	resolver := tenancy.NewHostResolver(api.NewLookup(store), "harbor.app")
	h := api.NewRouter(api.NewServer(store), resolver, nil)

	// Tenant host resolves and returns that tenant's theme.
	req := httptest.NewRequest("GET", "http://provincetown.localhost/api/v1/tenant", nil)
	req.Host = "provincetown.localhost"
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("tenant host: got %d", rr.Code)
	}
	var body struct {
		Name  string `json:"name"`
		Theme struct {
			PrimaryColor string `json:"primaryColor"`
		} `json:"theme"`
	}
	_ = json.Unmarshal(rr.Body.Bytes(), &body)
	if body.Name != "Provincetown Harbor" || body.Theme.PrimaryColor != "#0ea5e9" {
		t.Fatalf("unexpected tenant body: %+v", body)
	}

	// Platform apex -> 404 (RequireTenant).
	req2 := httptest.NewRequest("GET", "http://harbor.app/api/v1/tenant", nil)
	req2.Host = "harbor.app"
	rr2 := httptest.NewRecorder()
	h.ServeHTTP(rr2, req2)
	if rr2.Code != http.StatusNotFound {
		t.Fatalf("apex: expected 404, got %d", rr2.Code)
	}
}
```

- [ ] **Step 3: Run full backend test suite**
```bash
cd backend && go test ./... -v -timeout 300s
```
Expected: all PASS (isolation, resolver, tenant endpoint).

- [ ] **Step 4: Commit**
```bash
git add backend/seed backend/internal/api/server_test.go
git -c commit.gpgsign=false commit -m "test(api): host-based tenant resolution + theming e2e; dev seed"
```

---

## Phase G — Shared core package (TS)

### Task G1: packages/core

**Files:** Create `packages/core/package.json`, `tsconfig.json`, `src/client.ts`, `src/index.ts`, and generate `src/generated/schema.ts`

- [ ] **Step 1: `packages/core/package.json`**
```json
{
  "name": "@harbor/core",
  "version": "0.0.0",
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": { ".": "./src/index.ts" },
  "scripts": { "build": "tsc -p tsconfig.json --noEmit" },
  "dependencies": { "openapi-fetch": "^0.13.0" },
  "devDependencies": { "typescript": "^5.6.0" }
}
```

- [ ] **Step 2: `packages/core/tsconfig.json`**
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "declaration": true
  },
  "include": ["src"]
}
```

- [ ] **Step 3: `packages/core/src/client.ts`**
```ts
import createClient from "openapi-fetch";
import type { paths } from "./generated/schema";

export function createApiClient(baseUrl: string) {
  return createClient<paths>({ baseUrl, credentials: "include" });
}
```

- [ ] **Step 4: `packages/core/src/index.ts`**
```ts
export * from "./client";
export type { paths, components } from "./generated/schema";
export type Tenant = import("./generated/schema").components["schemas"]["Tenant"];
```

- [ ] **Step 5: install + generate the TS types from the contract**
```bash
pnpm install
pnpm gen:ts
pnpm --filter @harbor/core build
```
Expected: `packages/core/src/generated/schema.ts` created; typecheck passes.

- [ ] **Step 6: Commit**
```bash
git add packages/core pnpm-lock.yaml
git -c commit.gpgsign=false commit -m "feat(core): shared OpenAPI types + typed api client"
```

---

## Phase H — Web app

### Task H1: Vite + React + TS + Tailwind skeleton

**Files:** Create `web/package.json`, `web/tsconfig.json`, `web/tsconfig.node.json`, `web/vite.config.ts`, `web/index.html`, `web/tailwind.config.js`, `web/postcss.config.js`, `web/src/index.css`, `web/src/main.tsx`

- [ ] **Step 1: `web/package.json`**
```json
{
  "name": "web",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite --host",
    "build": "tsc -b && vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "@harbor/core": "workspace:*",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-router-dom": "^6.26.0"
  },
  "devDependencies": {
    "@types/react": "^18.3.0",
    "@types/react-dom": "^18.3.0",
    "@vitejs/plugin-react": "^4.3.0",
    "autoprefixer": "^10.4.0",
    "postcss": "^8.4.0",
    "tailwindcss": "^3.4.0",
    "typescript": "^5.6.0",
    "vite": "^5.4.0"
  }
}
```

- [ ] **Step 2: `web/vite.config.ts`** (proxy `/api` to Go, preserving Host)
```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:8080",
        changeOrigin: false, // keep Host header so backend resolves the tenant
      },
    },
  },
});
```

- [ ] **Step 3: tsconfig files**

`web/tsconfig.json`
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "useDefineForClassFields": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src"],
  "references": [{ "path": "./tsconfig.node.json" }]
}
```
`web/tsconfig.node.json`
```json
{
  "compilerOptions": { "composite": true, "module": "ESNext", "moduleResolution": "Bundler", "skipLibCheck": true },
  "include": ["vite.config.ts"]
}
```

- [ ] **Step 4: Tailwind + entry**

`web/postcss.config.js`
```js
export default { plugins: { tailwindcss: {}, autoprefixer: {} } };
```
`web/tailwind.config.js`
```js
/** @type {import('tailwindcss').Config} */
export default { content: ["./index.html", "./src/**/*.{ts,tsx}"], theme: { extend: {} }, plugins: [] };
```
`web/src/index.css`
```css
@tailwind base;
@tailwind components;
@tailwind utilities;
```
`web/index.html`
```html
<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>Harbor Master</title></head>
  <body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>
</html>
```
`web/src/main.tsx`
```tsx
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
```

- [ ] **Step 5: temporary `App.tsx` stub so `tsc -b` is green at this commit boundary**

`web/src/App.tsx` (replaced fully in Task H2):
```tsx
export default function App() {
  return <div>Harbor Master</div>;
}
```

- [ ] **Step 6: install + typecheck**
```bash
pnpm install
pnpm --filter web exec tsc -b
```
Expected: no type errors. (`@harbor/core` must be built first — run `pnpm --filter @harbor/core build` if resolution fails.)

- [ ] **Step 7: Commit**
```bash
git add web pnpm-lock.yaml
git -c commit.gpgsign=false commit -m "feat(web): vite+react+ts+tailwind skeleton with api proxy"
```

### Task H2: TenantThemeProvider + Home (branding is data)

**Files:** Create `web/src/tenant/TenantThemeProvider.tsx`, `web/src/pages/Home.tsx`, `web/src/App.tsx`

- [ ] **Step 1: `web/src/tenant/TenantThemeProvider.tsx`**
```tsx
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createApiClient, type Tenant } from "@harbor/core";

const api = createApiClient(window.location.origin);
const TenantCtx = createContext<Tenant | null>(null);

export function useTenant() {
  return useContext(TenantCtx);
}

export function TenantThemeProvider({ children }: { children: ReactNode }) {
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api.GET("/tenant").then(({ data }) => {
      if (data) {
        setTenant(data);
        document.documentElement.style.setProperty("--brand", data.theme.primaryColor);
      }
      setLoaded(true);
    });
  }, []);

  if (!loaded) return null;
  return <TenantCtx.Provider value={tenant}>{children}</TenantCtx.Provider>;
}
```

- [ ] **Step 2: `web/src/pages/Home.tsx`** (renders tenant identity from data, never hardcoded)
```tsx
import { useTenant } from "../tenant/TenantThemeProvider";

export default function Home() {
  const tenant = useTenant();
  if (!tenant) {
    return (
      <main className="min-h-screen grid place-items-center">
        <div className="text-center">
          <h1 className="text-3xl font-bold">Harbor Master</h1>
          <p className="text-gray-500">Municipal harbor management platform.</p>
        </div>
      </main>
    );
  }
  return (
    <main className="min-h-screen grid place-items-center" style={{ background: tenant.theme.primaryColor }}>
      <div className="bg-white/90 rounded-2xl px-10 py-8 text-center shadow-xl">
        <h1 className="text-3xl font-bold" style={{ color: tenant.theme.primaryColor }}>{tenant.name}</h1>
        <p className="text-gray-600 mt-2">Welcome to your harbor.</p>
      </div>
    </main>
  );
}
```

- [ ] **Step 3: `web/src/App.tsx`**
```tsx
import { Routes, Route } from "react-router-dom";
import { TenantThemeProvider } from "./tenant/TenantThemeProvider";
import Home from "./pages/Home";

export default function App() {
  return (
    <TenantThemeProvider>
      <Routes>
        <Route path="/" element={<Home />} />
      </Routes>
    </TenantThemeProvider>
  );
}
```

- [ ] **Step 4: typecheck + manual two-tenant verification**
```bash
pnpm --filter web exec tsc -b
```
Then with `make db-up`, seed, and `make dev-api` running, start `make dev-web` and open:
- `http://provincetown.localhost:5173` → "Provincetown Harbor", blue background
- `http://gloucester.localhost:5173` → "Gloucester Harbor", green background

Expected: two visibly different tenants, fully isolated data, zero hardcoded branding.

- [ ] **Step 5: Commit**
```bash
git add web/src
git -c commit.gpgsign=false commit -m "feat(web): data-driven tenant theming + home page"
```

---

## Phase I — Docs + Dockerfile + final gate

### Task I1: CLAUDE.md, README, Dockerfile

**Files:** Create `CLAUDE.md`, `README.md`, `backend/Dockerfile`

- [ ] **Step 1: `CLAUDE.md`** — capture architecture + non-negotiables (see spec §9). Must include: spec-first codegen rule; sqlc as DB boundary; tenant-from-context-only; RLS backstop + non-superuser app role; explicit state machines for future lifecycles; server is source of truth for spatial/authz/money; `*.localhost` dev hosts; how to run/test/generate; the roadmap (auth, theming, geospatial, moorings UX, application lifecycle, billing[Stripe Connect + product catalog with GL codes snapshotted on line items], admin+audit, marketing/map).

- [ ] **Step 2: `README.md`** — prerequisites (Go, Docker, pnpm, sqlc, oapi-codegen), setup (`make db-up`, `make migrate`, `make seed`), run (`make dev-api`, `make dev-web`), test (`make test-backend`), the two `*.localhost` URLs, project layout.

- [ ] **Step 3: `backend/Dockerfile`**
```dockerfile
FROM golang:1.23-alpine AS build
WORKDIR /src
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 go build -o /out/server ./cmd/server

FROM gcr.io/distroless/static-debian12
COPY --from=build /out/server /server
EXPOSE 8080
ENTRYPOINT ["/server"]
```

- [ ] **Step 4: Commit**
```bash
git add CLAUDE.md README.md backend/Dockerfile
git -c commit.gpgsign=false commit -m "docs: CLAUDE.md, README, backend Dockerfile"
```

### Task I2: Full verification gate

- [ ] **Step 1: Backend tests (incl. isolation gate)**
```bash
cd backend && go vet ./... && go test ./... -v -timeout 300s
```
Expected: all PASS. The cross-tenant isolation test is the hard gate.

- [ ] **Step 2: Frontend typecheck + build**
```bash
pnpm install && pnpm --filter @harbor/core build && pnpm --filter web build
```
Expected: clean build.

- [ ] **Step 3: Contract-drift check**
```bash
cd backend && go generate ./... && git diff --exit-code internal/api/gen.go
pnpm gen:ts && git diff --exit-code packages/core/src/generated/schema.ts
```
Expected: no diff (generated code matches committed contract).

- [ ] **Step 4: STOP and report to the user.** Per the spec, implementation halts here for confirmation of the tenancy spine before any feature work. Summarize: what was built, isolation-test result, the two working tenant URLs, and the deferred roadmap.

---

## Done = the gate is green
- `go test ./...` passes, including `TestCrossTenantIsolation` and `TestTenantEndpointResolvesByHost`.
- Two `*.localhost` tenants render visibly different, data-isolated branding.
- OpenAPI generates both ends with no drift.
- Stop and confirm before building features.
