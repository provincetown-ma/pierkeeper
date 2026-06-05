# Unified Permit Applications — Slice 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One application → grant lifecycle for *any* permit type, with moorings folded in as the built-in spatial permit type; boaters apply / view pending applications / view granted permits, the HM reviews & grants from one queue.

**Architecture:** Evolve the existing `internal/applications` system in place. Rename `mooring_applications → permit_applications`, add `permit_type_id` + `field_values` + `permit_spot_id`; rename status `assigned → granted`; add a `permits` (granted instances) table. Moorings become a seeded built-in permit type (`spatial_mode='mooring'`). The existing mooring behavior is preserved as the `mooring` spatial branch; new generic behavior covers `none`/`area`/`spots`.

**Tech Stack:** Go 1.25 (chi, pgx/v5, sqlc, golang-migrate), PostGIS; OpenAPI-first (oapi-codegen, openapi-typescript); React + Vite + TS.

**Spec:** `docs/superpowers/specs/2026-06-05-unified-permit-applications-slice1-design.md`

---

## Conventions for every task

- **Backend tests** run against the external PG17 test DB (Docker is unavailable on this machine):
  ```bash
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  ```
  (pg17 must be running on :5433 with PostGIS — see `memory/local-dev-environment.md`.)
- **Codegen** needs the tools on PATH:
  ```bash
  export PATH="$PATH:$(go env GOPATH)/bin" && make generate   # or: make gen-go / sqlc generate / make gen-ts
  ```
- **Frontend build/typecheck:** `pnpm --filter web build`.
- **OpenAPI-first (convention #1):** change `openapi/openapi.yaml`, then `make gen-go` + `make gen-ts`. Never hand-edit `internal/api/gen.go` or `packages/core/src/generated/schema.ts`.
- **sqlc is the DB boundary (convention #2):** edit `queries/*.sql`, run `sqlc generate`.
- **The acceptance gate for the whole slice** is the existing isolation + mooring/application e2e suites staying green *plus* the new tests. Run the full suite after every task.
- Commit after each task with a `feat(permits): …` / `refactor(permits): …` message ending with the `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>` trailer.
- Work on a branch `unified-permit-applications` off `master`.

---

## File map

| File | Responsibility |
|---|---|
| `backend/migrations/0025_unified_permit_applications.{up,down}.sql` | rename + extend tables, enum, seed Mooring type, backfill, `permits` table |
| `backend/sqlc.yaml` | add 0025 to schema list |
| `backend/queries/applications.sql` | retable to `permit_applications`; add new columns; `assigned→granted` literals |
| `backend/queries/permits.sql` (new) | granted-permit CRUD/reads; seed/lookup Mooring type; spot-taken check |
| `backend/internal/applications/statemachine.go` | `StatusAssigned→StatusGranted`; statuses |
| `backend/internal/applications/service.go` | generic Submit (type+fields+spatial), Grant→permit, reads |
| `backend/internal/applications/permits.go` (new) | granted-permit assembly + creation helpers |
| `backend/internal/applications/fields.go` (new) | field-value validation against a permit type |
| `backend/internal/applications/email.go` | name the permit type in mail |
| `backend/internal/permits/service.go` | `EnsureMooringType` / seed helper; mooring enum |
| `backend/internal/platform/service.go` | seed Mooring type on tenant create |
| `openapi/openapi.yaml` | generalized application endpoints + `/permits/mine` + `/admin/permits` + apply read |
| `backend/internal/api/{application_handlers,permit_handlers,...}.go`, `router.go` | wiring |
| `web/src/pages/Apply.tsx` (new) | boater apply-for-a-permit-type page |
| `web/src/pages/MyApplications.tsx` | pending applications + **My permits** sections |
| `web/src/pages/AdminApplications.tsx`, `ApplicationWorkspace.tsx` | generalized queue + grant |
| `web/src/App.tsx`, `web/src/pages/Harbor.tsx` | `/apply` route + nav |
| `CLAUDE.md` | rewrite Applications section; fix permit-types convergence caveat |

> Naming: the catalog stays `permit_types` (`internal/permits`); the granted `permits` table is owned by `internal/applications`. Keep the package name `applications`.

---

## Phase A — Schema & rename foundation (moorings keep working)

### Task A1: Migration 0025 — rename table + columns + status enum

**Files:**
- Create: `backend/migrations/0025_unified_permit_applications.up.sql`, `…down.sql`
- Modify: `backend/sqlc.yaml`

- [ ] **Step 1: Write the up migration (part 1 — enum + table rename + columns).** Append the rest in later steps; this is one file built up across A1–A4. Start it:

```sql
-- Slice 1: unify permit applications. Moorings become the built-in 'mooring' spatial
-- permit type; mooring_applications generalizes to permit_applications; status
-- 'assigned' becomes 'granted'; a new permits table holds granted instances.

-- 1. allow spatial_mode='mooring' (reserved; not offered in the builder UI)
ALTER TABLE permit_types DROP CONSTRAINT permit_types_spatial_mode_check;
ALTER TABLE permit_types ADD CONSTRAINT permit_types_spatial_mode_check
  CHECK (spatial_mode IN ('none','area','spots','mooring'));

-- 2. rename the applications table + its events table (indexes/policies follow)
ALTER TABLE mooring_applications RENAME TO permit_applications;
ALTER TABLE mooring_application_events RENAME TO permit_application_events;

-- 3. new columns (permit_type_id added NULLABLE; set NOT NULL after backfill in step 6)
ALTER TABLE permit_applications
  ADD COLUMN permit_type_id uuid REFERENCES permit_types(id),
  ADD COLUMN field_values   jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN permit_spot_id uuid REFERENCES permit_spots(id) ON DELETE SET NULL;

-- 4. relax kind (mooring-only now) and migrate status assigned -> granted
ALTER TABLE permit_applications ALTER COLUMN kind DROP NOT NULL;
ALTER TABLE permit_applications DROP CONSTRAINT mooring_applications_status_check;
UPDATE permit_applications SET status = 'granted' WHERE status = 'assigned';
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','granted','rejected','withdrawn','proposed'));
UPDATE permit_application_events SET to_status   = 'granted' WHERE to_status   = 'assigned';
UPDATE permit_application_events SET from_status = 'granted' WHERE from_status = 'assigned';
```

- [ ] **Step 2: Write the matching down migration (reverse order).**

```sql
-- reverse of 0025 (parts added across A1–A4 reverse here too)
UPDATE permit_application_events SET from_status = 'assigned' WHERE from_status = 'granted';
UPDATE permit_application_events SET to_status   = 'assigned' WHERE to_status   = 'granted';
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_status_check;
UPDATE permit_applications SET status = 'assigned' WHERE status = 'granted';
ALTER TABLE permit_applications ADD CONSTRAINT mooring_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','assigned','rejected','withdrawn','proposed'));
ALTER TABLE permit_applications ALTER COLUMN kind SET NOT NULL;
ALTER TABLE permit_applications DROP COLUMN permit_spot_id, DROP COLUMN field_values, DROP COLUMN permit_type_id;
ALTER TABLE permit_application_events RENAME TO mooring_application_events;
ALTER TABLE permit_applications RENAME TO mooring_applications;
ALTER TABLE permit_types DROP CONSTRAINT permit_types_spatial_mode_check;
ALTER TABLE permit_types ADD CONSTRAINT permit_types_spatial_mode_check
  CHECK (spatial_mode IN ('none','area','spots'));
-- (permits table + seed are dropped in their A3/A4 down sections, authored above this)
```

- [ ] **Step 3: Register the migration in `backend/sqlc.yaml`** — add `- "migrations/0025_unified_permit_applications.up.sql"` after 0024 in the `schema:` list.

- [ ] **Step 4: Update `queries/applications.sql`** — replace every `mooring_applications` with `permit_applications` and `mooring_application_events` with `permit_application_events`. Do **not** add new columns yet. (Query `-- name:` identifiers stay the same → generated Go function names unchanged.)
  - ⚠️ **Leave the two `moorings ... status = 'assigned'` literals untouched** (currently lines ~74 & ~79 in this file — the `CreateAssignedMooring` INSERT and `AssignExistingMooring` UPDATE). `'assigned'` is the **`moorings.status` enum** (a *different* concept from the application status). Only the application table/events get renamed here; mooring status stays `'assigned'` forever.

- [ ] **Step 5: Regenerate + build.** `export PATH="$PATH:$(go env GOPATH)/bin" && cd backend && sqlc generate && go build ./...` — expect a clean build (gen symbols unchanged).

- [ ] **Step 6: Do NOT run tests yet** (status constant still says "assigned" → would violate the new CHECK). Proceed to A2 in the same commit unit. Commit A1+A2 together.

### Task A2: Rename application status `assigned → granted` in code + tests

> ⚠️ **CRITICAL — `assigned` is two different things.** The **application** status (`StatusAssigned`, written to `permit_applications.status` / events) becomes `granted`. The **mooring** status (`moorings.status = 'assigned'`) is a *separate enum* and must **NOT** change. Do **not** do a blanket string replace of `"assigned"`. The only things that change to `granted`: the Go const `StatusAssigned`, the application `status` CHECK (migration), the two migration `UPDATE … SET status/to_status/from_status = 'granted'` statements, and application-status test assertions. The following stay `'assigned'` and must be left alone: `queries/applications.sql` (the `CreateAssignedMooring`/`AssignExistingMooring` mooring writes), `internal/spatial/visibility.go` (`status == "assigned"` checks), `internal/spatial/service.go` (`m.Status == "assigned"`), and the A4 backfill (`WHERE m.status='assigned'`).

**Files:** `backend/internal/applications/statemachine.go`, `service.go`, `email.go`; application-status test assertions.

- [ ] **Step 1:** In `statemachine.go`, rename const `StatusAssigned = "assigned"` → `StatusGranted = "granted"`. Update the `allowed` map keys/values and comments.
- [ ] **Step 2:** In `internal/applications/` only, replace the **Go identifier** `StatusAssigned` → `StatusGranted` (compiler-checked — this cannot touch mooring-status string literals). The `Assign`/`transition` methods still exist; method rename Assign→Grant is B2. Verify nothing outside `internal/applications` referenced the const: `grep -rn "StatusAssigned" backend/`.
- [ ] **Step 3:** Update existing test assertions about **application** status `"assigned"` → `"granted"` (`internal/api/application_e2e_test.go`, `internal/applications/statemachine_test.go`, `transition_test.go`). When a test touches `moorings.status`, leave `"assigned"`. Distinguish by context (application vs mooring row).
- [ ] **Step 4: Run the full suite.** Expect green — moorings still work, now under the `granted` vocabulary and the renamed table.
  ```bash
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  ```
- [ ] **Step 5: Commit** A1+A2: `refactor(permits): rename mooring_applications→permit_applications and assigned→granted (moorings green)`.

### Task A3: Seed the built-in Mooring permit type + backfill `permit_type_id`

**Files:** the 0025 up/down migration (append); `backend/internal/permits/service.go`; `backend/internal/platform/service.go`; `backend/queries/permits.sql` (new — a lookup query).

- [ ] **Step 1: Append to the up migration** — seed one Mooring type per existing tenant, backfill, then enforce NOT NULL:

```sql
-- 5. seed a built-in Mooring permit type per existing tenant
INSERT INTO permit_types (tenant_id, name, description, price_cents, gl_code, active, billing_period, spatial_mode)
SELECT t.id, 'Mooring permit', '', 0, '4000-MOORING', true, 'seasonal', 'mooring'
FROM tenants t
WHERE NOT EXISTS (SELECT 1 FROM permit_types p WHERE p.tenant_id = t.id AND p.spatial_mode = 'mooring');

-- 6. backfill existing applications to their tenant's Mooring type, then enforce NOT NULL
UPDATE permit_applications a
SET permit_type_id = (SELECT p.id FROM permit_types p WHERE p.tenant_id = a.tenant_id AND p.spatial_mode = 'mooring' LIMIT 1)
WHERE permit_type_id IS NULL;
ALTER TABLE permit_applications ALTER COLUMN permit_type_id SET NOT NULL;
```
Add the reverse to the down migration **above** the table-rename reversal: `ALTER TABLE permit_applications ALTER COLUMN permit_type_id DROP NOT NULL;` (the seeded types are dropped by ON DELETE behavior / left as-is on down — acceptable; optionally `DELETE FROM permit_types WHERE spatial_mode='mooring';`).

- [ ] **Step 2: New-tenant seeding.** In `internal/permits/service.go`, add `Service.SeedMooringType(ctx, tid uuid.UUID) error` that inserts a Mooring type if none exists, **using `store.WithTenantTx`** (permit_types is RLS-forced → needs `app.current_tenant_id`).
  - ⚠️ **Transaction ordering.** `platform.Service.Create` runs inside `store.WithTx` (a plain tx, no tenant GUC). `WithTenantTx` opens a **separate** pooled connection. Seeding inside the `WithTx` closure would not see the not-yet-committed `tenants` row → the `permit_types.tenant_id → tenants(id)` FK fails. So call `SeedMooringType` **after `Create` has returned (committed)**, from the platform `Create` method body — not inside the closure. Accept that seeding is a separate transaction: if it fails, tenant creation is *not* rolled back; log the error and surface it (the HM can re-trigger, and the 0025 backfill / a future idempotent ensure covers gaps). `SeedMooringType` is idempotent (no-op if a mooring type already exists), so retries are safe.
  - Inject the permits service into the platform service (constructor param). ⚠️ In `cmd/server/main.go`, `platformsvc` is currently constructed *before* `permitsvc` — **reorder** so `permitsvc := permits.NewService(store)` comes first, then pass it into `platform.NewService(store, permitsvc)`. Update the platform constructor signature + any platform tests that call `NewService`.
- [ ] **Step 3: Test (TDD) — new tenant gets a Mooring type.** Add to `internal/api/platform_e2e_test.go` (or a new test): create a tenant via the console → `GET` its permit types (as that tenant's admin, or query directly) shows exactly one `spatial_mode='mooring'` type. Run it; make it pass.
- [ ] **Step 4: Migration-applied check.** Add a test in `internal/db` or `internal/api` that, on the standard seeded test DB, asserts every tenant has a Mooring permit type after migrations. (testutil applies all migrations.)
- [ ] **Step 5: Full suite green. Commit:** `feat(permits): seed built-in Mooring permit type (migration + on tenant-create)`.

### Task A4: `permits` table + backfill granted moorings

**Files:** 0025 migration (append); `backend/queries/permits.sql`.

- [ ] **Step 1: Append `permits` DDL to the up migration** (after the `permit_applications` rename/columns, since it FK-references that table):

```sql
-- 7. granted permit instances
CREATE TABLE permits (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    permit_type_id uuid NOT NULL REFERENCES permit_types(id),
    application_id uuid REFERENCES permit_applications(id) ON DELETE SET NULL,
    holder_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permit_number  text NOT NULL DEFAULT '',
    status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked')),
    period_start   date,
    period_end     date,
    field_values   jsonb NOT NULL DEFAULT '{}',
    mooring_id     uuid REFERENCES moorings(id) ON DELETE SET NULL,
    permit_spot_id uuid REFERENCES permit_spots(id) ON DELETE SET NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_permits_tenant ON permits (tenant_id);
CREATE INDEX idx_permits_holder ON permits (holder_user_id);
CREATE INDEX idx_permits_type   ON permits (permit_type_id);
ALTER TABLE permits ENABLE ROW LEVEL SECURITY;
ALTER TABLE permits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON permits
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- 8. backfill one permit per granted, owned mooring (holder NOT NULL; owner_user_id nullable)
INSERT INTO permits (tenant_id, permit_type_id, holder_user_id, permit_number, mooring_id, field_values, status)
SELECT m.tenant_id,
       (SELECT p.id FROM permit_types p WHERE p.tenant_id = m.tenant_id AND p.spatial_mode='mooring' LIMIT 1),
       m.owner_user_id, m.permit_number, m.id, '{}'::jsonb, 'active'
FROM moorings m
WHERE m.status = 'assigned' AND m.owner_user_id IS NOT NULL;
```
Down migration: `DROP TABLE IF EXISTS permits;` (place at the **top** of the down file so it drops before the `permit_applications` rename reverses).

- [ ] **Step 2: `queries/permits.sql`** — add: `CreatePermit :one`, `ListPermitsByHolder :many` (join permit_types for name), `ListPermitsForTenant :many`, `SpotHasActivePermit :one` (`SELECT EXISTS(SELECT 1 FROM permits WHERE permit_spot_id=$1 AND status='active')`), `GetMooringPermitTypeID :one` (`SELECT id FROM permit_types WHERE spatial_mode='mooring' LIMIT 1`). Geometry not needed here.
- [ ] **Step 3: Regenerate sqlc; build.**
- [ ] **Step 4: Migration backfill test.** Write a focused SQL test in `internal/db` using the **superuser pool** (RLS would otherwise hide the rows from a `harbor_app` read): on a freshly-migrated DB, INSERT a tenant + an `assigned` + owned mooring directly, re-run the relevant backfill INSERT (or assert against a DB the migration already processed), and assert exactly one `permits` row exists with that `holder_user_id` + `mooring_id`. (Use the superuser pool the isolation test already uses.)
- [ ] **Step 5: Full suite green. Commit:** `feat(permits): permits (granted instances) table + backfill granted moorings`.

---

## Phase B — Backend: generalize submit & grant

### Task B1: Field-value validation + generic Submit

**Files:** `backend/internal/applications/fields.go` (new), `service.go`, `openapi/openapi.yaml`, `queries/permits.sql` (field lookups), handlers.

- [ ] **Step 1 (TDD): Unit test for field validation.** `internal/applications/fields_test.go`: given a permit type's fields (text required, select with options, number), `ValidateFieldValues(fields, values)` returns nil for valid input and an error for: missing required, select value not in options, non-numeric for number. Write the test first; run → fail.
- [ ] **Step 2:** Implement `fields.go`: `type FieldDef struct{ ID, Type string; Required bool; Options []string }` and `func ValidateFieldValues(defs []FieldDef, values map[string]any) error`. Pure function. Run test → pass.
- [ ] **Step 3 (OpenAPI):** extend `ApplyRequest` (the `POST /applications` body) with `permitTypeId` (uuid, required), `fieldValues` (object), `permitSpotId` (uuid, optional). Keep `kind`/point/etc optional (mooring path). `make gen-go gen-ts`.
- [ ] **Step 4:** Generalize `Service.Submit` (`service.go`): load the permit type (must be active, tenant-owned), gather its fields (new query `ListPermitTypeFieldsForType :many WHERE permit_type_id=$1`), call `ValidateFieldValues`, persist `field_values` + `permit_type_id` + (for spots) validate `permit_spot_id` belongs to the type and `SpotHasActivePermit` is false (else 409), branch the existing mooring logic only when `spatial_mode='mooring'`. Keep the whole thing in the existing single `WithTenantTx`.
- [ ] **Step 5 (TDD): e2e.** In a new `internal/api/permit_apply_e2e_test.go`: admin creates a `none`-mode permit type with a required text field + a `spots`-mode type with 2 spots; a registered user submits an application for the `none` type with the field → 200; missing required field → 400; submit for the `spots` type choosing a spot → 200; submitting the same spot again after it's granted → covered in B2. Run → iterate to green.
- [ ] **Step 6: Full suite green. Commit:** `feat(permits): generic permit application submit (type + field values + spot)`.

### Task B2: Grant → create permit (rename Assign→Grant)

**Files:** `service.go`, `permits.go` (new), `openapi/openapi.yaml`, handlers, `router.go`.

- [ ] **Step 1 (OpenAPI):** rename `POST /admin/applications/{id}/assign` → `…/grant` (operationId `grantApplication`). `make gen-go gen-ts`. Update `router.go` + handler name.
- [ ] **Step 2:** In `permits.go`, `func (s *Service) grantPermit(ctx, q, tid, app, opts) (permitID, error)` — inserts a `permits` row (holder=app.user, snapshot field_values, permit_number from opts, period_start=today, period_end from the type's billing_period via a small `addPeriod(start, billingPeriod)` helper), and:
  - `mooring` type → existing CreateAssignedMooring / AssignExistingMooring (unchanged) + set `permits.mooring_id`.
  - `spots` type → re-check `SpotHasActivePermit(spot)=false` (else return a 409 sentinel) + set `permits.permit_spot_id`.
  - `none`/`area` → permit only.
- [ ] **Step 3:** Wire `Service.Grant` (renamed `Assign`) to call `grantPermit` inside the existing transition tx (status → `granted`, event written, email sent naming the type).
- [ ] **Step 4 (TDD): e2e.** Extend `permit_apply_e2e_test.go`: grant the generic `none` application → `GET /permits/mine` shows it; grant the `spots` application → spot is taken, a second pending application for that spot can't be granted (409). Existing mooring assign/grant e2e still green (now via `/grant`).
- [ ] **Step 5: Full suite green. Commit:** `feat(permits): grant creates a permit instance (mooring/spots/none)`.

### Task B3: Granted-permit reads + generalized DTOs

**Files:** `openapi/openapi.yaml`, `permits.go`, handlers, `MyApplications`/admin DTOs.

- [ ] **Step 1 (OpenAPI):** add `GET /permits/mine` (auth) → `[Permit]` and `GET /admin/permits` (admin) → `[Permit]`; schema `Permit { id, permitTypeId, permitTypeName, permitNumber, status, periodStart, periodEnd, fieldValues, mooringId?, spotLabel? }`. Generalize `Application`/`QueueApplication` DTOs to include `permitTypeName` + `fieldValues`. `make gen-go gen-ts`.
- [ ] **Step 2:** Implement the read handlers + service methods (`ListMyPermits`, `ListTenantPermits`) joining `permit_types` for the name and `permit_spots` for the spot label.
- [ ] **Step 3 (TDD): e2e** for `/permits/mine` (holder sees own, not others) and `/admin/permits` (admin sees tenant's; non-admin 403).
- [ ] **Step 4: Full suite green. Commit:** `feat(permits): granted-permit reads (/permits/mine, /admin/permits)`.

### Task B4: Apply read + email copy

**Files:** `openapi/openapi.yaml`, handlers, `internal/applications/email.go`.

- [ ] **Step 1 (OpenAPI):** add `GET /apply/permit-types` (tenant, auth-optional) → active permit types for the boater apply page: `[{ id, name, description, priceCents, billingPeriod, spatialMode, fields[], spots[] (available only) }]`. (Reuse `internal/permits.List` filtered to `active`, with spot availability computed via `SpotHasActivePermit`.) `make gen-go gen-ts`.
- [ ] **Step 2:** Update `email.go` so submit/grant/reject mail names the permit type (pass the type name through; default "permit" if missing).
- [ ] **Step 3 (TDD): e2e** that `/apply/permit-types` returns active types with their fields and only-available spots; inactive types excluded.
- [ ] **Step 4: Full suite green. Commit:** `feat(permits): boater apply read + permit-type-named emails`.

---

## Phase C — Web

### Task C1: Apply page

**Files:** `web/src/pages/Apply.tsx` (new), `web/src/App.tsx`, `web/src/pages/Harbor.tsx`, `web/src/usePageTitle.ts` (use it).

- [ ] **Step 1:** Build `Apply.tsx` (`/apply`, tenant): fetch `GET /apply/permit-types`; list types (name · price/period · description) with **Apply**. Apply opens a form rendering the type's fields by `type` (text/number/date input, select dropdown, boolean checkbox) + spatial step by `spatialMode`: `none` → nothing; `spots` → a `<select>` of available spots; `area` → a small note; `mooring` → a link/button to the map "Get a mooring" flow (navigate to `/` with apply mode). Submit → `POST /applications` with `permitTypeId` + `fieldValues` + `permitSpotId?`. Call `usePageTitle("Apply for a permit")`.
- [ ] **Step 2:** Add the `/apply` route in `App.tsx` (tenant context; no auth guard — anonymous apply allowed like the map). Add an "Apply for a permit" link in the Harbor admin/overlay and/or the public map header.
- [ ] **Step 3:** `pnpm --filter web build` (typecheck). Commit: `feat(web): boater 'Apply for a permit' page`.

### Task C2: My applications + My permits

**Files:** `web/src/pages/MyApplications.tsx`.

- [ ] **Step 1:** Generalize the pending list to show `permitTypeName` + status + key field values. Add a **"My permits"** section fetching `GET /permits/mine` (type name, permit number, period, status). One page, two sections (spec §7.1).
- [ ] **Step 2:** `pnpm --filter web build`. Commit: `feat(web): My applications + My permits sections`.

### Task C3: HM queue + grant

**Files:** `web/src/pages/AdminApplications.tsx`, `web/src/pages/ApplicationWorkspace.tsx`.

- [ ] **Step 1:** Generalize the queue to show permit type + applicant + status across all types. For a **mooring-type** application, "open" routes to the existing map `ApplicationWorkspace`. For a **non-mooring** application, show a simpler grant panel inline (or a lightweight workspace): review submitted field values → enter permit number → **Grant** (`POST /admin/applications/{id}/grant`). Update the assign→grant call + label.
- [ ] **Step 2:** Add a lightweight **Granted permits** view (admin) from `GET /admin/permits` (can be a section on the queue page).
- [ ] **Step 3:** `pnpm --filter web build`. Commit: `feat(web): unified HM review queue + grant (mooring keeps map workspace)`.

---

## Phase D — Docs & final gate

### Task D1: CLAUDE.md + full gate + ship

- [ ] **Step 1:** Rewrite the **"Applications / lifecycle (built)"** section in `CLAUDE.md` for the unified model (permit_applications, permit_type_id/field_values/permit_spot_id, statuses incl. `granted`, the `permits` table, grant-by-mode, the seeded Mooring type, the boater `/apply` page + My permits, the unified HM queue, endpoints). Update the **"Permit types — built"** section's caveat that "moorings remain their own specialized flow … convergence is future work" → now converged in Slice 1. Note Slice 2/3 (waitlist/payments) remain.
- [ ] **Step 2: Full backend suite + frontend build green.**
  ```bash
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  cd .. && pnpm --filter web build && export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code   # contract in sync
  ```
- [ ] **Step 3:** Use **superpowers:finishing-a-development-branch** to merge `unified-permit-applications` → master, push (deploy runs migration 0025), and verify live (e.g. apex 200; `/api/v1/admin/permits` → 401 unauth). Confirm the deploy's pre-deploy migrate succeeded.
- [ ] **Step 4: Commit** any doc-only remainder: `docs: CLAUDE.md unified permit applications (Slice 1)`.

---

## Definition of done (from spec §11)

A boater applies for a non-mooring permit type (fields + optional spot) and a mooring (map), sees both as pending, the HM grants both from one queue, and both appear under the boater's granted permits — while every pre-existing mooring test stays green and legacy mooring data is intact post-migration. CLAUDE.md updated in the same change.
