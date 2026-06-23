# Permit Show Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A read-only, authenticated `/permits/:key` show page for any permit record (application phase or granted-permit phase), reachable from anywhere a permit/number appears.

**Architecture:** One new authenticated, holder-or-admin-scoped read endpoint `GET /permits/view/{key}` that resolves a key (permit number → permit, or UUID → permit-id/application-id), authorizes, and returns a unified `PermitView` DTO assembled in one `WithTenantTx`. A new `PermitShow.tsx` renders it. A partial unique index makes permit numbers addressable. We do NOT merge the `permit_applications`/`permits` tables.

**Tech Stack:** Go (chi, pgx, sqlc), OpenAPI (oapi-codegen / openapi-typescript), Postgres+RLS, React+Vite+TS, Vitest+MSW+RTL.

**Spec:** `docs/superpowers/specs/2026-06-23-permit-show-page-design.md`

---

### Task 1: Migration 0058 — unique permit numbers

**Files:**
- Create: `backend/migrations/0058_unique_permit_number.up.sql`, `...down.sql`
- Test: `backend/internal/db/migrate_unique_permit_number_test.go`

- [ ] Up: pre-check no tenant has duplicate non-blank numbers (raise exception if so), then
  `CREATE UNIQUE INDEX permits_tenant_number_key ON permits (tenant_id, permit_number) WHERE permit_number <> '';`
- [ ] Down: `DROP INDEX permits_tenant_number_key;`
- [ ] Migration up/down reversibility test (mirrors existing `migrate_*_test.go`): up creates the index, a duplicate non-blank number within a tenant violates, blanks coexist, down drops it.
- [ ] Run: `cd backend && go test ./internal/db/ -run UniquePermitNumber`. Commit.

### Task 2: sqlc queries — resolve + assemble

**Files:**
- Modify: `backend/queries/granted_permits.sql`, `backend/queries/charges.sql`, `backend/queries/applications.sql`
- Generated: `backend/internal/db/gen/` via `cd backend && sqlc generate`

- [ ] `GetPermitByNumber` — resolve a non-blank permit number within tenant (RLS) → the full permit row (same columns as `GetPermitForHolder`, no holder filter).
- [ ] `GetPermitByID` — same columns, by id, no holder filter (admin/any path; holder check in service).
- [ ] `GetApplicationRecordForView` — the application-phase row by id (status, vessel snapshot, requested/proposed point via `ST_AsGeoJSON`, applicant, permit_type_name, field_values).
- [ ] `GetGrantApprover` — `SELECT i.display_name FROM mooring_application_events e LEFT JOIN users u ON u.id=e.actor_user_id LEFT JOIN identities i ON i.id=u.identity_id WHERE e.application_id=$1 AND e.to_status='granted' AND e.actor_kind='admin' ORDER BY e.created_at DESC LIMIT 1;`
- [ ] `ListChargesForPermit` (by `permit_id`) and reuse/extend a by-`application_id` charge read for the application phase.
- [ ] Mooring location read: `GetMooringLocation` (label + `ST_AsGeoJSON(geom)` point) by id; spot label already available.
- [ ] `sqlc generate`, `go build ./...`. Commit.

### Task 3: OpenAPI — `PermitView` + path

**Files:**
- Modify: `openapi/openapi.yaml`
- Generated: `make generate` (Go `internal/api/gen.go` + TS `packages/core/src/generated/schema.ts`)

- [ ] Add `PermitView` schema: `phase` (application|granted), `permitTypeName`, `permitNumber`, `status`, `conditional`, `periodStart`/`periodEnd` (nullable), `location` (`{kind, label, point}` nullable), `vessel` (`{name,type,loaFt}` nullable), `holderName`, `holderEmail` (nullable, gated), `approvedByName` (nullable), `fieldValues` (object), `charges` (array of `Charge`), `balanceCents`.
- [ ] Add `GET /permits/view/{key}` → `PermitView`, 404 not-found.
- [ ] `make generate`; `go build ./...` + `pnpm --filter @harbor/core build`. Commit.

### Task 4: Service — `GetPermitRecord`

**Files:**
- Create: `backend/internal/applications/permit_view.go`
- Test: `backend/internal/applications/permit_view_test.go` (or fold into the e2e in Task 5)

- [ ] `Service.GetPermitRecord(ctx, tenantID, viewerUserID, isAdmin, key string) (PermitView, error)` in one `WithTenantTx`:
  - Resolve: try `GetPermitByNumber(key)`; else if key parses as UUID, `GetPermitByID`; else `GetApplicationRecordForView`. Not found → `ErrNotFound`.
  - Authorize: `isAdmin` OR `holder/applicant == viewerUserID`; else `ErrNotFound` (no leak).
  - Assemble money (charges by permit_id or application_id + balance), location (mooring/spot/none), vessel, holder (email only when admin or self), approver (granted only), labeled field values.
- [ ] Map `pgx.ErrNoRows` → `ErrNotFound`.

### Task 5: HTTP handler + route + e2e

**Files:**
- Modify: `backend/internal/api/application_handlers.go` (handler `GetPermitView`), `backend/internal/api/router.go` (mount under tenant+auth group)
- Test: `backend/internal/api/permit_view_e2e_test.go`

- [ ] Handler reads `tenancy.FromContext` + `auth` principal (`IsAdminHere`, identity/user id), calls `GetPermitRecord`, maps `ErrNotFound`→404.
- [ ] Route `GET /permits/view/{key}` in the `RequireTenant`+`RequireAuth` group (no CSRF, GET).
- [ ] e2e: by-number; by-uuid (permit + application); holder sees own; admin sees any; non-owner non-admin → 404; pending (blank number) via uuid; charges + approver + location surfaced; assign-number duplicate → 409 (extend assign-number/grant to map unique-violation→409 if not already).
- [ ] `cd backend && go test ./... -timeout 300s`. Commit.

### Task 6: Frontend — `PermitShow.tsx` + route

**Files:**
- Create: `web/src/pages/PermitShow.tsx`
- Modify: `web/src/App.tsx` (route `/permits/:key`; redirect `/account/permits/:id` → `/permits/:id`), delete/replace `web/src/pages/MyPermit.tsx`
- Extract if needed: `PermitStatusBadge`/`ChargeStatusBadge` to `web/src/ui` (from `MyApplications.tsx`)
- Test: `web/src/pages/PermitShow.test.tsx`

- [ ] Page: `usePageTitle`, fetch `GET /permits/view/{key}`, cards (header/term/location+read-only map/vessel/holder+approver/custom fields/cost), inline not-found, flash on error.
- [ ] Read-only locator map on granted permits with a location point (reuse map components, non-interactive).
- [ ] Test (MSW+RTL): renders fields; not-found; admin-vs-holder email gating; redirect works.
- [ ] `pnpm --filter web test` + `pnpm --filter web build`. Commit.

### Task 7: Reachability — repoint links

**Files:** `web/src/pages/AdminPermits.tsx`, `web/src/pages/MyApplications.tsx`, `web/src/map/featureStyles.ts` (`mooringPopupHTML`), `web/src/pages/ApplicationWorkspace.tsx`, `backend/internal/applications/email.go` (`permitLink`)

- [ ] Point permit references at `/permits/{number || id}`; email CTA → canonical URL.
- [ ] Update affected tests. `pnpm --filter web test`. Commit.

### Task 8: Docs

**Files:** `CLAUDE.md`, `backend/internal/webui/embed.go` (`routeTable`)

- [ ] CLAUDE.md: endpoint, `PermitView`, route, uniqueness invariant, app↔permit read reconciliation.
- [ ] `routeTable`: `/permits/:key` → "Permit".
- [ ] Final gate: `cd backend && go test ./... -timeout 300s` + `pnpm --filter web test` + `pnpm --filter web build`. Commit.
