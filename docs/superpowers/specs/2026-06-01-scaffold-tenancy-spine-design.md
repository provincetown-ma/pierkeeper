# Harbor Master — Scaffold + Tenancy Spine (Design)

**Date:** 2026-06-01
**Status:** Approved (design); implementation pending
**Scope:** First deliverable only — project scaffold (build order step 1) and the
multi-tenancy spine (build order step 2). **We stop at a passing cross-tenant
isolation test** and confirm before any feature work.

---

## 0. Context & boundaries

Harbor Master is a multi-tenant SaaS platform for municipal harbor management. Each
tenant is a municipality served on its own domain (e.g.
`harbormaster.provincetown.com`) or via the shared apex (`harbor.app/login`). The
core (tenancy, users, billing, admin) is reusable infrastructure; moorings is the
first module on top.

**This spec covers only the scaffold and tenancy spine.** Everything else —
auth flows, geospatial domain tables, moorings/applications/billing/admin, theming
polish, the marketing page, the interactive map — is explicitly deferred to later
specs (see §10).

### Locked stack decisions

| Area | Decision |
|------|----------|
| Backend language | Go (1.22+) |
| HTTP routing | chi |
| DB | PostgreSQL + PostGIS, SRID 4326 |
| DB access | sqlc (raw SQL → type-safe Go), pgx/v5 driver |
| Migrations | golang-migrate (ordered, checked-in `.sql` up/down) |
| API contract | OpenAPI, spec-first, versioned `/api/v1` from day one |
| Go codegen | oapi-codegen (chi server interface + types) |
| TS codegen | openapi-typescript + openapi-fetch |
| Frontend | React + Vite + TypeScript + React Router + Tailwind |
| Monorepo (JS) | pnpm workspaces |
| Auth (direction) | Self-hosted Go sessions (flows built in step 3, not here) |
| Isolation test infra | testcontainers-go (hermetic, ephemeral PostGIS container) |
| Deploy target | Railway (Dockerfile + env config scaffolded; full wiring later) |

---

## 1. Repository layout (monorepo)

```
harbor_master/
├── openapi/openapi.yaml        # API contract — source of truth, feeds both ends
├── backend/                    # Go module
│   ├── cmd/server/main.go
│   ├── internal/
│   │   ├── tenancy/            # Resolver interface, middleware, context helpers
│   │   ├── db/                 # pgx pool + WithTenantTx wrapper + sqlc output
│   │   ├── config/             # env loading
│   │   └── api/                # oapi-codegen server, handlers, middleware chain
│   ├── queries/                # raw SQL for sqlc
│   ├── migrations/             # golang-migrate .sql files
│   ├── sqlc.yaml
│   └── Dockerfile
├── packages/core/              # shared TS: generated types + API client + validation
├── web/                        # React + Vite + TS + React Router + Tailwind
├── pnpm-workspace.yaml
├── docker-compose.yml          # local Postgres + PostGIS (dev runtime)
├── Makefile                    # migrate / sqlc gen / openapi gen / test targets
├── CLAUDE.md  README.md  .gitignore
```

Rationale: Go lives under `backend/` so the repo root isn't a Go/JS hybrid;
`openapi/` sits at the root because it feeds both ends; `packages/core` is the
framework-agnostic shared layer (generated types + client + validation/business
logic). The web app consumes it today and a future Expo app could consume it later.
**No web-specific UI ever goes in `packages/core`.**

---

## 2. Tenancy resolution (injectable)

A single interface; everything downstream reads tenant from the same place
regardless of source:

```go
type Resolver interface {
    // Resolve maps an inbound request to a tenant, or (nil, nil) for platform context.
    Resolve(ctx context.Context, r *http.Request) (*Tenant, error)
}
```

- **Today:** `HostResolver` looks up the request `Host` header against a
  `tenant_domains` table. This handles **both** custom domains and subdomains
  uniformly (any hostname maps to at most one tenant).
- The platform apex (`harbor.app`) resolves to **nil** → platform context
  (marketing page / generic login chooser). Tenant-scoped routes require a non-nil
  tenant; if absent they return 404 (do not reveal existence).
- **Future:** a native app gets a different `Resolver` (e.g. token/config-based)
  behind the same interface — no downstream code changes.

### Context propagation

```go
func WithTenant(ctx context.Context, t *Tenant) context.Context
func FromContext(ctx context.Context) (*Tenant, bool)
```

- **Handlers read tenant only from context, never from the `Host` header directly.**
- No client-supplied ID, header, or body field can influence tenant selection — the
  resolver derives tenant solely from the resolved domain and ignores any
  client-provided tenant identifier.
- **No dev-only header override** (e.g. `X-Tenant-Host`): it would violate the
  "client cannot influence tenant" rule. Local multi-tenant testing instead relies
  on `*.localhost` hostnames (`provincetown.localhost`, `gloucester.localhost`),
  which modern browsers auto-resolve to `127.0.0.1` with no `/etc/hosts` edits. The
  Vite dev server proxies API calls to the Go backend, forwarding the `Host` header.

---

## 3. Two-layer tenant scoping + RLS backstop

Cross-tenant data leakage is the single worst failure mode. Defense in depth:

1. **Application layer:** every tenant-scoped query takes `tenant_id` from context,
   never from client input.
2. **Database backstop (RLS):** Postgres Row-Level Security on every tenant-scoped
   table, keyed off a per-transaction session variable.

### Mechanism

- The app connects as a **dedicated non-superuser** Postgres role.
- Tenant-scoped tables use `FORCE ROW LEVEL SECURITY` so even the table owner is
  subject to policies.
- Non-tenant-scoped tables (read during resolution, before any tenant exists):
  `tenants`, `tenant_domains`.
- Every tenant-scoped table carries `tenant_id uuid not null references tenants(id)`
  and a policy of the form:

  ```sql
  alter table users enable row level security;
  alter table users force row level security;
  create policy tenant_isolation on users
    using      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    with check (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
  ```

  `missing_ok = true` means an unset variable yields `NULL` → the comparison is
  `NULL` → **zero rows returned (fail-closed)**, never an error that could leak
  information.

- **Per-request enforcement:** a `db.WithTenantTx(ctx, tenantID, fn)` helper opens a
  transaction, runs `SET LOCAL app.current_tenant_id = $1`, executes the closure
  (where sqlc queries run), then commits. `SET LOCAL` is transaction-scoped, so the
  setting cannot leak across pooled pgx connections.

---

## 4. Scaffold schema (minimal but real)

Ordered golang-migrate migrations:

1. `CREATE EXTENSION IF NOT EXISTS postgis;` — proves the PostGIS pipeline now. **No
   geometry tables yet** (deferred to the geospatial spec).
2. `tenants` — `id uuid pk default gen_random_uuid()`, `slug text unique not null`,
   `name text not null`, `created_at timestamptz not null default now()`.
3. `tenant_domains` — `id`, `tenant_id fk`, `hostname text unique not null`,
   `is_primary boolean not null default false`, `created_at`.
4. `users` — `id`, `tenant_id fk`, `email text not null`, `role text not null`,
   `created_at`. **No credentials/sessions yet** (those are the auth spec, step 3).
   `email` is unique per tenant (`unique (tenant_id, email)`). RLS enabled + forced
   with the `tenant_isolation` policy above.
5. A dedicated non-superuser app role + grants; tenant-scoped tables forced RLS.

`users` is the canonical tenant-scoped table the isolation test exercises.

A seed (dev only) inserts two tenants — Provincetown and Gloucester — with
`*.localhost` domains and a couple of users each, so the two tenants are visibly
distinct and the isolation test has fixtures.

**RLS and privileged writes:** seeding and migrations run as a privileged role (the
table owner / migration role), which is *not* the runtime app role. Only the app
role is subject to the forced RLS policies; the seed therefore writes rows across
both tenants without tripping `tenant_id` checks. The isolation test's
cross-tenant-insert assertion (§6.2) deliberately runs as the **app role inside a
tenant-A-scoped transaction** to prove `WITH CHECK` rejects it — the test never uses
the privileged role for that assertion.

---

## 5. OpenAPI pipeline (proves the spine end-to-end)

- `openapi/openapi.yaml`, versioned base path `/api/v1`.
- Endpoints in this deliverable:
  - `GET /api/v1/health` — liveness, no tenant required.
  - `GET /api/v1/tenant` — returns the resolved tenant's public identity
    (name + theme stub). Exercises the full path: `Host` → resolver → context →
    tenant-scoped response. Returns 404 in platform context.
- **Codegen:**
  - Go: `oapi-codegen` → chi server interface + request/response types.
  - TS: `openapi-typescript` + `openapi-fetch` → typed client + types emitted into
    `packages/core`, consumed by `web`.
- `make generate` regenerates both ends. **Contract rule (enshrined in CLAUDE.md):
  spec changes first, then both ends regenerate — the contract never drifts.**
- API-key access control and strict CORS are designed into the middleware chain but
  kept minimal in the scaffold; full policy lands with the auth spec.

---

## 6. The isolation test — the gate (we stop here)

A Go integration test using **testcontainers-go** to spin an ephemeral
Postgres+PostGIS container (hermetic; runs in CI without a shared DB). Assertions:

1. Seed tenants A and B, each with users. Open a tenant-A-scoped transaction
   (`SET LOCAL app.current_tenant_id = A`), run `SELECT * FROM users` **with no
   WHERE clause** → only A's rows return (RLS backstop works even when the query
   forgets to scope).
2. While scoped to A, attempt to insert/update a row with `tenant_id = B` →
   `WITH CHECK` rejects it.
3. `HostResolver` maps tenant B's hostname → B; a forged tenant id in a header/body
   is ignored (tenant derives only from the resolved domain).
4. The platform apex hostname resolves to nil tenant (platform context).

**When this test passes, implementation stops and is handed back for confirmation
before any feature work begins.**

---

## 7. Frontend skeleton

- Vite + React + TS + React Router + Tailwind, consuming `packages/core`.
- A `TenantThemeProvider` fetches `GET /api/v1/tenant` on load and supplies a theme
  object (name, colors, logo). **Branding is data, never hardcoded into a
  component.**
- A placeholder page renders the tenant's identity so the two seeded tenants look
  visibly different on their two `*.localhost` hostnames — a minimal proof of
  data-isolation + data-driven theming. (Full theming, the marketing page, and the
  full-bleed interactive map are later specs.)

---

## 8. Supporting artifacts (this deliverable)

- **CLAUDE.md** — architecture, conventions, and non-negotiables (spec-first
  codegen, RLS backstop, tenant-from-context-only, explicit state machines, server
  as source of truth). Kept up to date as the app evolves.
- **README.md** — setup, run, test instructions.
- **.gitignore** — Go, Node, env files, build artifacts.
- **docker-compose.yml** — local Postgres+PostGIS for development runtime.
- **Makefile** — `migrate`, `sqlc`, `generate`, `test`, `dev` targets.
- **backend/Dockerfile** + env-based config for Railway (full deploy wiring later).

---

## 9. Non-negotiable conventions (carried forward into CLAUDE.md)

- OpenAPI spec is updated before handler/client code; both ends regenerate from it.
- sqlc-generated types are the DB boundary; no ad-hoc stringly-typed SQL in handlers.
- Every tenant-scoped query is scoped, with RLS as the backstop. Unscoped access is
  a defect.
- Server is the source of truth for spatial validation, authorization, and money;
  the client may preview/optimize UX but never decides these.
- Explicit state machines for lifecycles (applications, payments) — no boolean soup.
- Strict CORS; API key for programmatic access; all inputs validated/sanitized;
  permitted params only.
- Verbose and checkable beats clever and implicit.

---

## 10. Roadmap — later deliverables (out of scope for *this* deliverable)

These are not built now, but they are committed roadmap items, each getting its own
spec → plan → build cycle, slotted in where it makes sense as the app grows.

- **Auth + roles** (step 3): self-hosted Go sessions, password hashing, role
  enforcement on every endpoint, super-admin via terminal SQL only, harbor-master
  provisioning, boater self-registration + rental flow.
- **Theming end-to-end** (step 4): full per-tenant branding, ownership-visibility
  policy.
- **Geospatial domain** (step 5): harbor boundary, restricted areas, moorings
  (points + reserved radius), approved waters, the authoritative mooring-placement
  validation query — all PostGIS, GiST-indexed, geography for real-world meters.
- **Moorings UX** (step 6): map view, existing moorings, ownership display,
  point-pick application flow, pre-approved claim boxes.
- **Application lifecycle** (step 7): `submitted → under_review → approved →
  assigned` (+ `rejected`/`withdrawn`) explicit state machine + admin review queue.
- **Billing** (roadmap, added where it fits — depends on tenancy + auth; tied to
  user and, where relevant, a mooring): invoices, line items, and payment status,
  all tenant-scoped, behind a `PaymentProvider` interface. Now a core part of the
  platform, not an afterthought. Decided model:
  - **Money flow: Stripe Connect with per-municipality connected accounts** — the
    boater (fee payer) pays, Stripe settles funds directly into the municipality's
    own connected bank account, and the platform takes an `application_fee`. The
    schema stays provider-agnostic behind `PaymentProvider`; the exact charge type
    (direct vs. destination, merchant of record) is a wiring detail decided in the
    billing spec.
  - **Tenant-configured product/service catalog:** the admin defines sellable
    products (e.g. mooring permit, kayak rack), each with a **price** and a **GL
    code** (general ledger code) for the municipality's accounting. The catalog is
    tenant-scoped config — the platform sells more than just moorings.
  - **GL codes on transactions:** when a boater buys a product, the product's GL
    code is **snapshotted onto the invoice line item** at time of purchase, so
    historical accounting stays stable even if the admin later edits the product's
    GL code. The GL code is an accounting category (carried on the line item and on
    the Stripe transfer metadata) — funds still settle into the single municipal
    connected account; the GL code does **not** route to different accounts.
- **Admin console** (step 9): harbor config editors (graphical + lat/long), user
  management, audit log of admin mutations (audited from the start).
- **Marketing page** + **full-bleed interactive map** root experiences.
