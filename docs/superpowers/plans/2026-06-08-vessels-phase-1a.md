# Vessels — Phase 1a Implementation Plan (data model + self-service)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** First-class **vessels** owned by tenant users, with municipality-scoped seeded **vessel types** (each a field schema), reusable **insurance policies**, and a self-service "My Vessels" smart form that expands by type + a `commercial` flag.

**Architecture:** Four RLS-forced tenant tables (`vessel_types`, `vessel_type_fields`, `insurance_policies`, `vessels`); a neutral `internal/fields` package (lifted from `internal/applications`) shared by applications + vessels for typed field validation; an `internal/vessels` service (CRUD + a pure conditional `ValidateVessel` + an idempotent per-tenant `SeedDefaults` wired into super-admin tenant creation); OpenAPI-first endpoints (schema-read + holder-scoped self-service); and a React `VesselForm` rendering each type's seeded schema via a shared `DynamicField` extracted from `Apply.tsx`.

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate), PostgreSQL, OpenAPI (oapi-codegen / openapi-typescript), React + Vite + TS + Tailwind + `@harbor/core`, Vitest+RTL+MSW.

**Spec:** `docs/superpowers/specs/2026-06-08-vessels-design.md` (Phase 1a section §9).

---

## Context for the implementer (read before starting)

- **House conventions (CLAUDE.md) you MUST follow:** OpenAPI spec first → `make generate` regenerates BOTH ends (#1); sqlc is the DB boundary (#2); every tenant table carries `tenant_id` + `ENABLE`/`FORCE ROW LEVEL SECURITY` + a `tenant_isolation` policy (#3); tenant comes from context only (#4); app-layer queries run inside `db.Store.WithTenantTx` (#5); server is the source of truth for validation (#6); DRY — consume generated `@harbor/core` types, no `as never` on request bodies you control (#15); all code ships with tests (#17); keep CLAUDE.md current in the SAME change (#12).
- **The build gate (run after each task):** `cd backend && go test ./... -timeout 300s` + `pnpm --filter web test` + `pnpm --filter web build` + `make generate` produces no diff. Integration tests use `internal/testutil` (testcontainers, or `HARBOR_TEST_DATABASE_URL` external PostGIS).
- **Migrations:** highest is `0031`; new files are `0032_vessels.up.sql` + `0032_vessels.down.sql`. **Add the up file to `backend/sqlc.yaml`'s schema list** (sqlc reads the explicit ordered list of `*.up.sql`). Migrations are embedded + run via `db.RunMigrations`.
- **RLS recipe (copy byte-for-byte from `backend/migrations/0024_permit_types.up.sql:19-52`):** `tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`, then `ENABLE`+`FORCE ROW LEVEL SECURITY`, then `CREATE POLICY tenant_isolation ... USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid) WITH CHECK (...)`.
- **Naming collision:** an existing tiny `Vessel` OpenAPI schema (`{name,type,loaFt}`) is the **application-intake snapshot** used only by `ApplyRequest`. Task 8 **renames it to `VesselIntake`** (free `Vessel` for the first-class entity) and fixes the one `$ref` + the apply handler's generated-type reference.
- **Holder-scoping pattern (`*/mine`):** the `RequireTenant`+`RequireAuth` group + a `WHERE user_id = $1` query, where the subject is `auth.IdentityFrom(ctx).SubjectID`. Mirror `/permits/mine`.
- **`field_values` is keyed by `field_key`** (NOT a row UUID — unlike applications, which key by the field UUID). The shared `DynamicField` is parameterized on the value-map key.
- Reference skills: @superpowers:test-driven-development, @superpowers:subagent-driven-development.

---

## File Structure

| File | Responsibility | Task |
|------|----------------|------|
| `backend/migrations/0032_vessels.{up,down}.sql` (Create) | The 4 tables + RLS + indexes | 1 |
| `backend/sqlc.yaml` (Modify) | Add `0032` to the schema list | 1 |
| `backend/internal/db/vessels_migration_test.go` (Create) | Down-reversibility test | 1 |
| `backend/internal/fields/fields.go` (Create) | Neutral `FieldDef` + `ValidateFieldValues` + helpers (lifted from applications) | 2 |
| `backend/internal/fields/fields_test.go` (Create) | Unit tests for the pure validators | 2 |
| `backend/internal/applications/fields.go` (Modify) | Re-point at `internal/fields` (keep the `*Service` helpers, drop the moved pure fns) | 2 |
| `backend/queries/vessels.sql` (Create) | sqlc queries: types, type-fields, insurance, vessels | 3 |
| `backend/internal/db/gen/*` (Generated) | `make sqlc` output | 3 |
| `backend/internal/vessels/catalog.go` (Create) | Built-in field catalog + the 7 seeded types' default schemas | 4 |
| `backend/internal/vessels/seed.go` (Create) | `SeedDefaults` (idempotent per-tenant) | 4 |
| `backend/internal/vessels/seed_test.go` (Create) | Seed idempotency + freshly-created-tenant test | 4, 7 |
| `backend/internal/vessels/validate.go` (Create) | Pure `ValidateVessel` (conditional + insurance) | 5 |
| `backend/internal/vessels/validate_test.go` (Create) | Validation unit tests | 5 |
| `backend/internal/vessels/service.go` (Create) | `Service` skeleton (struct+ctor+errors) in 4; ListTypes + vessel/insurance CRUD methods in 6 (all `WithTenantTx`) | 4, 6 |
| `backend/internal/vessels/service_test.go` (Create) | Service/RLS/holder-scope integration tests | 6 |
| `backend/internal/platform/service.go` (Modify) | Inject `*vessels.Service`; call `SeedDefaults` post-commit | 7 |
| `backend/cmd/server/main.go` + 3 platform test files (Modify) | `platform.NewService` new arg | 7 |
| `backend/seed/*.sql` (Modify) | Seed vessel defaults for demo tenants | 7 |
| `openapi/openapi.yaml` (Modify) | Rename `Vessel`→`VesselIntake`; add `Vessel`/`VesselType`/`VesselTypeField`/`InsurancePolicy`/`VesselInput` + paths | 8 |
| `backend/internal/api/gen.go` + `packages/core/src/generated/schema.ts` (Generated) | `make generate` | 8 |
| `backend/internal/api/vessel_handlers.go` (Create) | Strict handlers | 9 |
| `backend/internal/api/router.go` (Modify) | Wire routes (schema-read + self-service groups) | 9 |
| `backend/internal/api/vessels_e2e_test.go` (Create) | End-to-end + RLS isolation | 9 |
| `web/src/ui/DynamicField.tsx` (Create) | Shared field renderer (parameterized on key) | 10 |
| `web/src/pages/Apply.tsx` (Modify) | Consume `DynamicField` | 10 |
| `web/src/pages/MyVessels.tsx` (Create) | Self-service list + `VesselForm` + insurance picker | 11 |
| `web/src/pages/MyVessels.test.tsx` (Create) | Integration tests | 11 |
| `web/src/App.tsx` (Modify) | Route `/account/vessels` (`RequireAuth`) | 11 |
| `web/src/pages/Harbor.tsx` (Modify) | Nav link to My Vessels | 11 |
| `CLAUDE.md` + `README.md` (Modify) | Document Phase 1a | 12 |

---

## Task 1: Migration 0032 — the four tables

**Files:** Create `backend/migrations/0032_vessels.up.sql`, `backend/migrations/0032_vessels.down.sql`, `backend/internal/db/vessels_migration_test.go`; Modify `backend/sqlc.yaml`.

- [ ] **Step 1: Write the up migration** `backend/migrations/0032_vessels.up.sql`

```sql
-- Vessel types: the per-municipality catalog of vessel categories (seeded with smart
-- defaults). insurance_show/insurance_required govern the type-level insurance picker.
CREATE TABLE vessel_types (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name               text NOT NULL,
    slug               text NOT NULL,
    position           integer NOT NULL DEFAULT 0,
    built_in           boolean NOT NULL DEFAULT false,
    active             boolean NOT NULL DEFAULT true,
    insurance_show     text NOT NULL DEFAULT 'commercial' CHECK (insurance_show IN ('never','always','commercial')),
    insurance_required text NOT NULL DEFAULT 'required_if_commercial' CHECK (insurance_required IN ('optional','required','required_if_commercial')),
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, slug)
);
ALTER TABLE vessel_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_types FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_types
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Per-type field schema (the editable form definition). Every field's value lives in
-- vessels.field_values[field_key] (jsonb) — no special-cased columns.
CREATE TABLE vessel_type_fields (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    vessel_type_id  uuid NOT NULL REFERENCES vessel_types(id) ON DELETE CASCADE,
    field_key       text NOT NULL,
    label           text NOT NULL,
    field_type      text NOT NULL CHECK (field_type IN ('text','number','date','select','boolean')),
    show            text NOT NULL DEFAULT 'always' CHECK (show IN ('always','commercial')),
    requirement     text NOT NULL DEFAULT 'optional' CHECK (requirement IN ('optional','required','required_if_commercial')),
    options         jsonb NOT NULL DEFAULT '[]',
    position        integer NOT NULL DEFAULT 0,
    built_in        boolean NOT NULL DEFAULT false,
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, vessel_type_id, field_key)
);
CREATE INDEX idx_vessel_type_fields_vt ON vessel_type_fields (vessel_type_id, position);
ALTER TABLE vessel_type_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessel_type_fields FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessel_type_fields
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Reusable insurance policies, scoped to a user (a fleet's business policy entered once).
CREATE TABLE insurance_policies (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    insured_name    text NOT NULL,
    provider        text NOT NULL DEFAULT '',
    policy_number   text NOT NULL DEFAULT '',
    effective_date  date,
    expiry_date     date,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_insurance_policies_user ON insurance_policies (user_id);
ALTER TABLE insurance_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON insurance_policies
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- A user's vessel. Core columns (name, length_ft, commercial, insurance_policy_id) +
-- field_values jsonb for everything else, driven by the type's schema.
CREATE TABLE vessels (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vessel_type_id      uuid NOT NULL REFERENCES vessel_types(id),
    name                text NOT NULL DEFAULT '',
    length_ft           double precision NOT NULL CHECK (length_ft > 0),
    commercial          boolean NOT NULL DEFAULT false,
    insurance_policy_id uuid REFERENCES insurance_policies(id) ON DELETE SET NULL,
    field_values        jsonb NOT NULL DEFAULT '{}',
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_vessels_user ON vessels (user_id);
CREATE INDEX idx_vessels_type ON vessels (vessel_type_id);
ALTER TABLE vessels ENABLE ROW LEVEL SECURITY;
ALTER TABLE vessels FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vessels
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```

- [ ] **Step 2: Write the down migration** `backend/migrations/0032_vessels.down.sql`

```sql
DROP TABLE IF EXISTS vessels;
DROP TABLE IF EXISTS insurance_policies;
DROP TABLE IF EXISTS vessel_type_fields;
DROP TABLE IF EXISTS vessel_types;
```

- [ ] **Step 3: Add `0032` to `backend/sqlc.yaml`** — append `- migrations/0032_vessels.up.sql` to the schema list (after `0031_permit_type_slugs.up.sql`), preserving order/indentation.

- [ ] **Step 4: Write the down-reversibility test** `backend/internal/db/vessels_migration_test.go`. Mirror the pattern in `backend/internal/platform/seed_mooring_test.go` (the `*DownIsReversible` test): migrate up to 0032, assert the 4 tables exist + RLS is forced (`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname='vessels'` → both true), migrate down one step, assert the tables are gone, migrate up again. Use `internal/testutil` for the DB. (Read `seed_mooring_test.go` for the exact `migrate.Migrate`/testutil helpers; copy them.)

- [ ] **Step 5: Run it** — `cd backend && go test ./internal/db/ -run Vessels -timeout 300s` → PASS (up creates the tables with RLS forced; down drops them cleanly; up again works).

- [ ] **Step 6: Commit**

```bash
git add backend/migrations/0032_vessels.up.sql backend/migrations/0032_vessels.down.sql backend/sqlc.yaml backend/internal/db/vessels_migration_test.go
git commit -m "feat(vessels): migration 0032 — vessel_types, vessel_type_fields, insurance_policies, vessels (RLS forced)"
```

---

## Task 2: Neutral `internal/fields` package (shared field validation)

**Why:** `internal/vessels` must NOT import `internal/applications` (domain layering / cycle risk). Lift the **pure** field logic into a neutral package both import.

**Files:** Create `backend/internal/fields/fields.go`, `backend/internal/fields/fields_test.go`; Modify `backend/internal/applications/fields.go`.

- [ ] **Step 1: Write the test** `backend/internal/fields/fields_test.go` — unit-test `ValidateFieldValues` for: required-missing → error; select not in options → error; number/date/boolean/text typing; unknown keys ignored; non-required empty skipped. (Port the rules from `applications/fields.go`'s doc comment.)

- [ ] **Step 2: Run it** → FAIL (`package internal/fields` doesn't exist).

- [ ] **Step 3: Create `backend/internal/fields/fields.go`** — move the pure pieces from `backend/internal/applications/fields.go` VERBATIM into `package fields`: the `FieldDef` struct, `ValidateFieldValues`, and the helpers `isEmpty`/`isNumeric`/`isDate`/`contains`. Export `DecodeOptions` (rename `decodeOptions` → exported, since both packages need it) and `MarshalFieldValues` (from `marshalFieldValues`). Keep `ValidateFieldValues` signature identical.

- [ ] **Step 4: Re-point `backend/internal/applications/fields.go`** — delete the moved pure functions; keep the `*Service` methods (`fieldDefs`, etc.) but have them build `fields.FieldDef` and call `fields.ValidateFieldValues`. Update `applications/service.go:220`'s call to `fields.ValidateFieldValues(...)`. Replace internal uses of `decodeOptions`/`marshalFieldValues` with `fields.DecodeOptions`/`fields.MarshalFieldValues`. Add `import ".../internal/fields"`. **Remove now-unused imports** from `applications/fields.go` (after deleting the pure fns, `encoding/json`/`strconv`/`time`/`fmt` are likely unused — keep only what `fieldDefs` needs: `context`/`gen`/`uuid`; Go fails on unused imports).
- [ ] **Step 4b: Fix the existing `applications/fields_test.go`** — it lives in `package applications` and references the now-moved `FieldDef`/`ValidateFieldValues`, so it won't compile. **Delete it** (its coverage moved to the new `internal/fields/fields_test.go` in Step 1) — OR, if it tests applications-specific glue, re-point its references to `fields.FieldDef`/`fields.ValidateFieldValues`. Default to deleting it. (Do NOT touch `internal/permits` — it has its own private `decodeOptions`; the extraction is scoped to `applications` only.)

- [ ] **Step 5: Run** — `cd backend && go test ./internal/fields/ ./internal/applications/ -timeout 300s` → PASS (both green; applications behavior unchanged).

- [ ] **Step 6: Commit**

```bash
git add backend/internal/fields/ backend/internal/applications/
git commit -m "refactor(backend): extract pure field validation to internal/fields (shared by applications + vessels)"
```
(stages the new `internal/fields/`, the modified `applications/fields.go`+`service.go`, and the deleted/updated `applications/fields_test.go`.)

---

## Task 3: sqlc queries

**Files:** Create `backend/queries/vessels.sql`; generates `backend/internal/db/gen/*`.

- [ ] **Step 1: Write `backend/queries/vessels.sql`** (mirror the `-- name:` annotations + `sqlc.arg`/`sqlc.narg` style from `queries/permit_types.sql`):

```sql
-- name: ListVesselTypes :many
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types ORDER BY position, created_at;

-- name: ListActiveVesselTypes :many
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE active ORDER BY position, created_at;

-- name: GetVesselType :one
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE id = $1;

-- name: ListVesselTypeFields :many
SELECT id, vessel_type_id, field_key, label, field_type, show, requirement, options, position, built_in
FROM vessel_type_fields ORDER BY vessel_type_id, position;

-- name: ListFieldsForVesselType :many
SELECT id, vessel_type_id, field_key, label, field_type, show, requirement, options, position, built_in
FROM vessel_type_fields WHERE vessel_type_id = $1 ORDER BY position;

-- name: CountVesselTypes :one
SELECT count(*) FROM vessel_types;

-- name: InsertVesselType :one
INSERT INTO vessel_types (tenant_id, name, slug, position, built_in, active, insurance_show, insurance_required)
VALUES (sqlc.arg(tenant_id), sqlc.arg(name), sqlc.arg(slug), sqlc.arg(position), sqlc.arg(built_in), true, sqlc.arg(insurance_show), sqlc.arg(insurance_required))
RETURNING id;

-- name: InsertVesselTypeField :exec
INSERT INTO vessel_type_fields (tenant_id, vessel_type_id, field_key, label, field_type, show, requirement, options, position, built_in)
VALUES (sqlc.arg(tenant_id), sqlc.arg(vessel_type_id), sqlc.arg(field_key), sqlc.arg(label), sqlc.arg(field_type), sqlc.arg(show), sqlc.arg(requirement), sqlc.arg(options), sqlc.arg(position), sqlc.arg(built_in));

-- name: ListVesselsForUser :many
SELECT v.id, v.vessel_type_id, t.name AS type_name, v.name, v.length_ft, v.commercial, v.insurance_policy_id, v.field_values, v.created_at
FROM vessels v JOIN vessel_types t ON t.id = v.vessel_type_id
WHERE v.user_id = $1 ORDER BY v.created_at DESC;

-- name: ListVesselsForTenant :many
SELECT v.id, v.user_id, u.email AS owner_email, u.display_name AS owner_name, v.vessel_type_id, t.name AS type_name,
       v.name, v.length_ft, v.commercial, v.insurance_policy_id, v.field_values, v.created_at
FROM vessels v JOIN vessel_types t ON t.id = v.vessel_type_id JOIN users u ON u.id = v.user_id
ORDER BY v.created_at DESC;

-- name: GetVessel :one
SELECT id, user_id, vessel_type_id, name, length_ft, commercial, insurance_policy_id, field_values, created_at
FROM vessels WHERE id = $1;

-- name: CreateVessel :one
INSERT INTO vessels (tenant_id, user_id, vessel_type_id, name, length_ft, commercial, insurance_policy_id, field_values)
VALUES (sqlc.arg(tenant_id), sqlc.arg(user_id), sqlc.arg(vessel_type_id), sqlc.arg(name), sqlc.arg(length_ft), sqlc.arg(commercial), sqlc.narg(insurance_policy_id), sqlc.arg(field_values))
RETURNING id;

-- name: UpdateVessel :exec
UPDATE vessels SET vessel_type_id = sqlc.arg(vessel_type_id), name = sqlc.arg(name), length_ft = sqlc.arg(length_ft),
  commercial = sqlc.arg(commercial), insurance_policy_id = sqlc.narg(insurance_policy_id),
  field_values = sqlc.arg(field_values), updated_at = now()
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id);

-- name: DeleteVessel :exec
DELETE FROM vessels WHERE id = $1 AND user_id = $2;

-- name: ListInsuranceForUser :many
SELECT id, insured_name, provider, policy_number, effective_date, expiry_date, created_at
FROM insurance_policies WHERE user_id = $1 ORDER BY created_at DESC;

-- name: GetInsurancePolicy :one
SELECT id, user_id, insured_name, provider, policy_number, effective_date, expiry_date FROM insurance_policies WHERE id = $1;

-- name: CreateInsurancePolicy :one
INSERT INTO insurance_policies (tenant_id, user_id, insured_name, provider, policy_number, effective_date, expiry_date)
VALUES (sqlc.arg(tenant_id), sqlc.arg(user_id), sqlc.arg(insured_name), sqlc.arg(provider), sqlc.arg(policy_number), sqlc.narg(effective_date), sqlc.narg(expiry_date))
RETURNING id;

-- name: UpdateInsurancePolicy :exec
UPDATE insurance_policies SET insured_name = sqlc.arg(insured_name), provider = sqlc.arg(provider),
  policy_number = sqlc.arg(policy_number), effective_date = sqlc.narg(effective_date), expiry_date = sqlc.narg(expiry_date), updated_at = now()
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id);

-- name: DeleteInsurancePolicy :exec
DELETE FROM insurance_policies WHERE id = $1 AND user_id = $2;
```

- [ ] **Step 2: Generate** — `cd backend && make sqlc` (or `sqlc generate`). Expected: new methods in `internal/db/gen/`. Confirm no errors (sqlc must see the 0032 schema — Task 1 Step 3).
- [ ] **Step 3: Compile** — `cd backend && go build ./...` → PASS.
- [ ] **Step 4: Commit**

```bash
git add backend/queries/vessels.sql backend/internal/db/gen/
git commit -m "feat(vessels): sqlc queries for vessel types, fields, insurance, vessels"
```

---

## Task 4: Service skeleton + built-in catalog + default schemas + `SeedDefaults`

**Files:** Create `backend/internal/vessels/service.go` (skeleton only), `backend/internal/vessels/catalog.go`, `backend/internal/vessels/seed.go`, `backend/internal/vessels/seed_test.go`.

> **Ordering note (required):** `seed.go` is a `*Service` method, so the `Service` type must exist first. Create the skeleton `service.go` in this task (Step 0); Task 6 fills in the CRUD methods (it does NOT redefine `Service`/`NewService`/the errors created here).

- [ ] **Step 0: Create the `service.go` skeleton** (just the type + constructor + sentinel errors so this package compiles; Task 6 adds the methods):

```go
package vessels

import (
	"errors"

	"github.com/arelenglish/harbor_master/backend/internal/db"
)

type Service struct{ store *db.Store }

func NewService(store *db.Store) *Service { return &Service{store: store} }

var (
	ErrNotOwner          = errors.New("not the owner")
	ErrVesselTypeUnknown = errors.New("vessel type not found")
	ErrInvalidInsurance  = errors.New("insurance policy not found")
)
```

(Task 5's `validate.go` adds `ErrBadRequest`/`ErrInsuranceRequired`; Task 6's `service.go` additions must NOT re-declare the four errors above or the `Service` type — only add methods + DTO types.)

- [ ] **Step 1: Write `catalog.go`** — the built-in field catalog + the 7 seeded types (from spec §4). Define:

```go
package vessels

// fieldType maps a built-in field_key to its field_type (for the catalog + seed).
type catalogField struct {
	Key, Label, Type string
	Options          []string
}

// builtinFields is the known built-in field menu (the configurator + seed draw from it).
var builtinFields = []catalogField{
	{"propulsion", "Propulsion", "select", []string{"human", "power", "sail", "sail+power"}},
	{"beam_ft", "Beam (ft)", "number", nil},
	{"draft_ft", "Draft (ft)", "number", nil},
	{"registration_number", "Registration #", "text", nil},
	{"hull_id", "Hull ID (HIN)", "text", nil},
	{"town_permit_number", "Town permit #", "text", nil},
	{"commercial_use", "Commercial use", "select", []string{"fishing", "charter", "passenger", "rental", "other"}},
	{"year", "Year", "number", nil},
	{"make", "Make", "text", nil},
	{"model", "Model", "text", nil},
	{"color", "Color", "text", nil},
}

// seedField is one default schema row (show/requirement per the spec §4 matrix).
type seedField struct {
	Key, Show, Requirement string
}

// seedType is a seeded vessel type + its insurance settings + default field schema.
type seedType struct {
	Name, Slug                          string
	InsuranceShow, InsuranceRequired    string
	Fields                              []seedField
}

// defaultTypes encodes the spec §4 matrix. (Show: "always"|"commercial"; Requirement:
// "optional"|"required"|"required_if_commercial".)
var defaultTypes = []seedType{
	{Name: "Kayak / Canoe / Paddleboard", Slug: "kayak", InsuranceShow: "always", InsuranceRequired: "required_if_commercial",
		Fields: []seedField{{"color", "always", "optional"}, {"commercial_use", "commercial", "required"}, {"town_permit_number", "commercial", "optional"}}},
	{Name: "Dinghy / Tender", Slug: "dinghy", InsuranceShow: "always", InsuranceRequired: "required_if_commercial",
		Fields: []seedField{{"propulsion", "always", "optional"}, {"beam_ft", "always", "optional"}, {"registration_number", "always", "optional"}, {"hull_id", "always", "optional"}, {"commercial_use", "commercial", "required"}, {"town_permit_number", "commercial", "optional"}, {"year", "always", "optional"}, {"make", "always", "optional"}, {"model", "always", "optional"}, {"color", "always", "optional"}}},
	{Name: "Powerboat", Slug: "powerboat", InsuranceShow: "always", InsuranceRequired: "required_if_commercial",
		Fields: []seedField{{"propulsion", "always", "optional"}, {"beam_ft", "always", "optional"}, {"draft_ft", "always", "optional"}, {"registration_number", "always", "required"}, {"hull_id", "always", "optional"}, {"commercial_use", "commercial", "required"}, {"town_permit_number", "commercial", "optional"}, {"year", "always", "optional"}, {"make", "always", "optional"}, {"model", "always", "optional"}, {"color", "always", "optional"}}},
	{Name: "Sailboat", Slug: "sailboat", InsuranceShow: "always", InsuranceRequired: "required_if_commercial",
		Fields: []seedField{{"propulsion", "always", "optional"}, {"beam_ft", "always", "optional"}, {"draft_ft", "always", "optional"}, {"registration_number", "always", "optional"}, {"hull_id", "always", "optional"}, {"commercial_use", "commercial", "required"}, {"town_permit_number", "commercial", "optional"}, {"year", "always", "optional"}, {"make", "always", "optional"}, {"model", "always", "optional"}, {"color", "always", "optional"}}},
	{Name: "Personal watercraft", Slug: "pwc", InsuranceShow: "always", InsuranceRequired: "required_if_commercial",
		Fields: []seedField{{"registration_number", "always", "required"}, {"hull_id", "always", "optional"}, {"commercial_use", "commercial", "required"}, {"town_permit_number", "commercial", "optional"}, {"year", "always", "optional"}, {"make", "always", "optional"}, {"model", "always", "optional"}, {"color", "always", "optional"}}},
	{Name: "Commercial / working vessel", Slug: "commercial", InsuranceShow: "always", InsuranceRequired: "required",
		Fields: []seedField{{"propulsion", "always", "optional"}, {"beam_ft", "always", "optional"}, {"draft_ft", "always", "optional"}, {"registration_number", "always", "required"}, {"hull_id", "always", "optional"}, {"commercial_use", "always", "required"}, {"town_permit_number", "always", "optional"}, {"year", "always", "optional"}, {"make", "always", "optional"}, {"model", "always", "optional"}, {"color", "always", "optional"}}},
	{Name: "Other", Slug: "other", InsuranceShow: "always", InsuranceRequired: "required_if_commercial",
		Fields: []seedField{{"propulsion", "always", "optional"}, {"beam_ft", "always", "optional"}, {"draft_ft", "always", "optional"}, {"registration_number", "always", "optional"}, {"hull_id", "always", "optional"}, {"commercial_use", "commercial", "required"}, {"town_permit_number", "commercial", "optional"}, {"year", "always", "optional"}, {"make", "always", "optional"}, {"model", "always", "optional"}, {"color", "always", "optional"}}},
}

// labelFor / typeFor / optionsFor resolve a built-in field_key from the catalog.
func catalogLookup(key string) (catalogField, bool) {
	for _, f := range builtinFields {
		if f.Key == key {
			return f, true
		}
	}
	return catalogField{}, false
}
```

- [ ] **Step 2: Write `seed.go`** — `SeedDefaults`, idempotent + RLS-scoped (mirror `permits.SeedMooringType`):

```go
package vessels

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// SeedDefaults inserts the built-in vessel types + their default field schemas for a
// tenant. Idempotent: no-op if the tenant already has any vessel types. RLS-scoped.
func (s *Service) SeedDefaults(ctx context.Context, tid uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		n, err := q.CountVesselTypes(ctx)
		if err != nil {
			return err
		}
		if n > 0 {
			return nil
		}
		for ti, t := range defaultTypes {
			typeID, err := q.InsertVesselType(ctx, gen.InsertVesselTypeParams{
				TenantID: tid, Name: t.Name, Slug: t.Slug, Position: int32(ti), BuiltIn: true,
				InsuranceShow: t.InsuranceShow, InsuranceRequired: t.InsuranceRequired,
			})
			if err != nil {
				return err
			}
			for fi, f := range t.Fields {
				cf, ok := catalogLookup(f.Key)
				if !ok {
					continue
				}
				opts, _ := json.Marshal(cf.Options)
				if cf.Options == nil {
					opts = []byte("[]")
				}
				if err := q.InsertVesselTypeField(ctx, gen.InsertVesselTypeFieldParams{
					TenantID: tid, VesselTypeID: typeID, FieldKey: f.Key, Label: cf.Label, FieldType: cf.Type,
					Show: f.Show, Requirement: f.Requirement, Options: opts, Position: int32(fi), BuiltIn: true,
				}); err != nil {
					return err
				}
			}
		}
		return nil
	})
}
```

(`Service`/`NewService` come from the Step-0 skeleton above — do not redeclare them.)

- [ ] **Step 3: Write `seed_test.go`** — integration test (`internal/testutil` DB): create a tenant row, `SeedDefaults` → assert 7 types + their fields exist (RLS-scoped read); call `SeedDefaults` again → still 7 (idempotent, no dup). Assert e.g. the Powerboat type has `registration_number` required and `insurance_required='required_if_commercial'`.

- [ ] **Step 4: Run** — `cd backend && go test ./internal/vessels/ -run Seed -timeout 300s` → PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/vessels/catalog.go backend/internal/vessels/seed.go backend/internal/vessels/seed_test.go
git commit -m "feat(vessels): built-in type catalog + idempotent per-tenant SeedDefaults"
```

---

## Task 5: Pure `ValidateVessel`

**Files:** Create `backend/internal/vessels/validate.go`, `backend/internal/vessels/validate_test.go`.

- [ ] **Step 1: Write `validate_test.go`** — table tests for: kayak minimal (length only) passes; length ≤ 0 → error; a `required` field missing → error; a `required_if_commercial` field missing when `commercial=true` → error, but allowed when `commercial=false`; a `show=commercial` field is ignored when `commercial=false`; insurance `required_if_commercial` + `commercial=true` + no policy → `ErrInsuranceRequired`; unknown `field_values` key → error; select value not in options → error.

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Write `validate.go`:**

```go
package vessels

import (
	"errors"
	"fmt"

	"github.com/arelenglish/harbor_master/backend/internal/fields"
)

var (
	ErrBadRequest        = errors.New("invalid vessel")
	ErrInsuranceRequired = errors.New("insurance policy required")
)

// SchemaField is a type's field as the validator/renderer sees it.
type SchemaField struct {
	Key, Type, Show, Requirement string
	Options                      []string
}

// VesselInput is the data to validate (core + field_values + the chosen type's insurance settings).
type VesselInput struct {
	LengthFt          float64
	Commercial        bool
	InsurancePolicyID *string
	FieldValues       map[string]any
	InsuranceShow     string // from the vessel type
	InsuranceRequired string // from the vessel type
}

func effectiveRequired(req string, commercial bool) bool {
	return req == "required" || (req == "required_if_commercial" && commercial)
}
func effectiveVisible(show string, commercial bool) bool {
	return show == "always" || (show == "commercial" && commercial)
}

// ValidateVessel checks core fields + the conditional schema + the type-level insurance
// rule. Pure (the policy-ownership check is done by the service, not here).
func ValidateVessel(schema []SchemaField, in VesselInput) error {
	if in.LengthFt <= 0 {
		return fmt.Errorf("%w: length must be greater than 0", ErrBadRequest)
	}
	// Build the effective FieldDef set (only visible fields), then reuse fields.ValidateFieldValues.
	defs := make([]fields.FieldDef, 0, len(schema))
	allowed := map[string]bool{}
	for _, f := range schema {
		if !effectiveVisible(f.Show, in.Commercial) {
			continue
		}
		allowed[f.Key] = true
		defs = append(defs, fields.FieldDef{
			ID: f.Key, Type: f.Type, Required: effectiveRequired(f.Requirement, in.Commercial), Options: f.Options,
		})
	}
	// Reject unknown keys (not in the visible schema).
	for k := range in.FieldValues {
		if !allowed[k] {
			return fmt.Errorf("%w: unknown field %q", ErrBadRequest, k)
		}
	}
	if err := fields.ValidateFieldValues(defs, in.FieldValues); err != nil {
		return fmt.Errorf("%w: %v", ErrBadRequest, err)
	}
	// Type-level insurance: when effectively required, a policy must be linked.
	if effectiveVisible(in.InsuranceShow, in.Commercial) && effectiveRequired(in.InsuranceRequired, in.Commercial) {
		if in.InsurancePolicyID == nil || *in.InsurancePolicyID == "" {
			return ErrInsuranceRequired
		}
	}
	return nil
}
```

(Note: `insurance_show='never'` → `effectiveVisible` false → insurance ignored; the `show` enum for `vessel_type_fields` is only `always|commercial`, but `insurance_show` adds `never` — `effectiveVisible` handles it because `never` matches neither branch.)

- [ ] **Step 4: Run** → PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/vessels/validate.go backend/internal/vessels/validate_test.go
git commit -m "feat(vessels): pure ValidateVessel (conditional schema + type-level insurance)"
```

---

## Task 6: `internal/vessels` Service (CRUD + insurance)

**Files:** Create `backend/internal/vessels/service.go`, `backend/internal/vessels/service_test.go`.

- [ ] **Step 1: Extend `service.go`** — add the DTOs + methods to the existing skeleton (Task 4 Step 0). Do **NOT** re-declare `Service`/`NewService`/the four sentinel errors (they already exist); add the imports (`context`, `encoding/json`, `uuid`, `gen`, `fields`) the methods need. All methods run in `WithTenantTx`, holder-scoped. Mirror `permits.Service` structure.

```go
// (append to internal/vessels/service.go — the Service/NewService/errors are already
//  defined by the Task 4 Step-0 skeleton; add the DTOs + methods below.)

// --- DTOs (json tags become the API/handler mapping source) ---

type TypeField struct {
	Key, Label, Type, Show, Requirement string
	Options                             []string
	Position                            int
}
type VesselType struct {
	ID                uuid.UUID   `json:"id"`
	Name, Slug        string      `json:"-"`
	InsuranceShow     string      `json:"-"`
	InsuranceRequired string      `json:"-"`
	Fields            []TypeField `json:"-"`
}
type Vessel struct {
	ID                uuid.UUID
	VesselTypeID      uuid.UUID
	TypeName          string
	Name              string
	LengthFt          float64
	Commercial        bool
	InsurancePolicyID *uuid.UUID
	FieldValues       map[string]any
}
type VesselWrite struct {
	VesselTypeID      uuid.UUID
	Name              string
	LengthFt          float64
	Commercial        bool
	InsurancePolicyID *uuid.UUID
	FieldValues       map[string]any
}
type Policy struct {
	ID                       uuid.UUID
	InsuredName, Provider    string
	PolicyNumber             string
	EffectiveDate, ExpiryDate *string // YYYY-MM-DD or nil
}
```

Then the methods (signatures; bodies follow the `permits` patterns + the `WithTenantTx` aggregate-read style):
- `ListTypes(ctx, tid) ([]VesselType, error)` — active types + their fields (assemble like `permits.List`: `ListActiveVesselTypes` + `ListVesselTypeFields`, group by `vessel_type_id`).
- `typeSchemaForVessel(ctx, q, vesselTypeID) ([]SchemaField, VesselType, error)` — load ONE type (incl. inactive) + its fields → the `[]SchemaField` for validation (used by Create/Update so a deactivated type still edits).
- `ListMine(ctx, tid, userID) ([]Vessel, error)` — `ListVesselsForUser`; decode `field_values` jsonb → map.
- `Get(ctx, tid, userID, id) (Vessel, error)` — `GetVessel`; enforce `row.UserID == userID` else `ErrNotOwner`.
- `Create(ctx, tid, userID, in VesselWrite) (uuid.UUID, error)` and `Update(ctx, tid, userID, id, in)` — in one `WithTenantTx`: load the type schema (`ErrVesselTypeUnknown` if missing) → build `VesselInput` (incl. the type's insurance settings) → `ValidateVessel` → if an insurance policy is linked, `GetInsurancePolicy` and assert `UserID == userID` else `ErrInvalidInsurance` → marshal `field_values` (`fields.MarshalFieldValues`) → `CreateVessel`/`UpdateVessel` (Update is `WHERE id AND user_id`).
- `Delete(ctx, tid, userID, id)` — `DeleteVessel` (`WHERE id AND user_id`).
- `ListPolicies/CreatePolicy/UpdatePolicy/DeletePolicy(ctx, tid, userID, ...)` — straightforward holder-scoped CRUD; dates parsed/formatted as `YYYY-MM-DD`.

- [ ] **Step 2: Write `service_test.go`** (integration, `internal/testutil`): seed a tenant (`SeedDefaults`) + two users; create a vessel for user A (kayak, length 12) → succeeds; create with length 0 → `ErrBadRequest`; a commercial powerboat with no insurance policy → `ErrInsuranceRequired`; create an insurance policy for A, link it → succeeds; user B linking A's policy → `ErrInvalidInsurance`; `ListMine` for A returns A's vessels, for B returns none (holder scope); **RLS isolation**: a vessel created under tenant-1 is invisible when the tx runs under tenant-2 (extend the cross-tenant pattern from `internal/db/isolation_test.go`).

- [ ] **Step 3: Run** — `cd backend && go test ./internal/vessels/ -timeout 300s` → PASS.

- [ ] **Step 4: Commit**

```bash
git add backend/internal/vessels/service.go backend/internal/vessels/service_test.go
git commit -m "feat(vessels): service — type+schema reads, holder-scoped vessel & insurance CRUD"
```

---

## Task 7: Seed wiring (super-admin tenant creation + dev/prod seeds)

**Files:** Modify `backend/internal/platform/service.go`, `backend/cmd/server/main.go`, the 3 platform test files that call `platform.NewService`, `backend/seed/*.sql`. Extend `backend/internal/vessels/seed_test.go`.

- [ ] **Step 1: Inject `*vessels.Service` into platform.** In `backend/internal/platform/service.go`: add a `vessels *vessels.Service` field; change `NewService(store, permits)` → `NewService(store, permits, vessels)`; in `Create`, after the existing `s.permits.SeedMooringType(ctx, out.ID)` call, add `if err := s.vessels.SeedDefaults(ctx, out.ID); err != nil { return gen.Tenant{}, err }`. Import `internal/vessels`.

- [ ] **Step 2: Update ALL call sites.** `backend/cmd/server/main.go`: construct `vesselsvc := vessels.NewService(store)` and pass it to `platform.NewService(store, permitsvc, vesselsvc)`. Then `grep -rn "platform.NewService(" backend/` and update **all 4 test call sites** — note **3 of them live in `internal/api/`, not `internal/platform/`**: `internal/platform/seed_mooring_test.go`, `internal/api/auth_e2e_test.go`, `internal/api/map_e2e_test.go`, `internal/api/server_test.go` — each passes a `vessels.NewService(store)`. `cd backend && go build ./... && go vet ./...` must pass (it fails until all 4 + main.go are updated).

- [ ] **Step 3: Dev/prod seed SQL.** In `backend/seed/seed.sql` (and `prod_ptown.sql` if it seeds catalog data), add the vessel-type + field rows for the directly-inserted demo tenant(s), mirroring how the Mooring permit type is seeded (`seed.sql:18-21`). Keep it consistent with `SeedDefaults`' output (same slugs/keys/show/requirement). (A pragmatic approach: a `DO $$` block per tenant that inserts the 7 types + their fields; or document that the demo tenants get vessel types via the app's seed path. Match the existing seed file's style.)

- [ ] **Step 4: Test the wiring.** Extend `seed_test.go` with a test that calls `platform.Service.Create` for a new tenant and asserts the new tenant has the 7 vessel types seeded (proves the post-commit `SeedDefaults` runs). Mirror `seed_mooring_test.go`'s `TestMigrationBackfillsGrantedPermits`/the platform-create seed test.

- [ ] **Step 5: Run** — `cd backend && go test ./internal/platform/ ./internal/vessels/ -timeout 300s` → PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/platform/service.go backend/cmd/server/main.go backend/internal/platform/*_test.go backend/seed/ backend/internal/vessels/seed_test.go
git commit -m "feat(vessels): seed default types on tenant creation (platform.Service.Create) + dev/prod seeds"
```

---

## Task 8: OpenAPI — schemas + paths (+ rename the intake `Vessel`)

**Files:** Modify `openapi/openapi.yaml`; regenerate `backend/internal/api/gen.go` + `packages/core/src/generated/schema.ts`; fix the apply handler's renamed-type reference.

- [ ] **Step 1: Rename the intake snapshot.** In `openapi/openapi.yaml`, rename the existing `Vessel:` schema (`{name,type,loaFt}`, ~line 939) to `VesselIntake:`, and update **BOTH** `$ref: "#/components/schemas/Vessel"` references (grep — there are two: `ApplyRequest.vessel` ~line 1043 AND the `Application` response DTO ~line 1116) → `VesselIntake`. (The new first-class `Vessel` schema added in Step 2 then has no collision.)

- [ ] **Step 2: Add the new schemas** under `components/schemas` (match the file's inline style):

```yaml
    Vessel:
      type: object
      required: [id, vesselTypeId, typeName, name, lengthFt, commercial, fieldValues]
      properties:
        id: { type: string, format: uuid }
        vesselTypeId: { type: string, format: uuid }
        typeName: { type: string }
        name: { type: string }
        lengthFt: { type: number }
        commercial: { type: boolean }
        insurancePolicyId: { type: string, format: uuid, nullable: true }
        fieldValues: { type: object, additionalProperties: true, description: "values keyed by field_key" }
    VesselTypeField:
      type: object
      required: [key, label, type, show, requirement]
      properties:
        key: { type: string }
        label: { type: string }
        type: { type: string, enum: [text, number, date, select, boolean] }
        show: { type: string, enum: [always, commercial] }
        requirement: { type: string, enum: [optional, required, required_if_commercial] }
        options: { type: array, items: { type: string } }
    VesselType:
      type: object
      required: [id, name, slug, insuranceShow, insuranceRequired, fields]
      properties:
        id: { type: string, format: uuid }
        name: { type: string }
        slug: { type: string }
        insuranceShow: { type: string, enum: [never, always, commercial] }
        insuranceRequired: { type: string, enum: [optional, required, required_if_commercial] }
        fields: { type: array, items: { $ref: "#/components/schemas/VesselTypeField" } }
    VesselInput:
      type: object
      required: [vesselTypeId, lengthFt, commercial]
      properties:
        vesselTypeId: { type: string, format: uuid }
        name: { type: string }
        lengthFt: { type: number }
        commercial: { type: boolean }
        insurancePolicyId: { type: string, format: uuid, nullable: true }
        fieldValues: { type: object, additionalProperties: true }
    InsurancePolicy:
      type: object
      required: [id, insuredName]
      properties:
        id: { type: string, format: uuid }
        insuredName: { type: string }
        provider: { type: string }
        policyNumber: { type: string }
        effectiveDate: { type: string, nullable: true, description: "YYYY-MM-DD" }
        expiryDate: { type: string, nullable: true, description: "YYYY-MM-DD" }
    InsurancePolicyInput:
      type: object
      required: [insuredName]
      properties:
        insuredName: { type: string }
        provider: { type: string }
        policyNumber: { type: string }
        effectiveDate: { type: string, nullable: true }
        expiryDate: { type: string, nullable: true }
```

- [ ] **Step 3: Add the paths** (mirror the `apply/permit-types` + `*/mine` styles). Schema-read group (tenant required, auth optional): `GET /vessel-types` → `[VesselType]` (200) / 404 apex. Self-service group (auth): `GET /vessels/mine`→`[Vessel]`; `POST /vessels` (body `VesselInput`)→`Vessel` (200)/400; `GET /vessels/{id}`→`Vessel`/403/404; `PUT /vessels/{id}` (body `VesselInput`)→`Vessel`/400/403/404; `DELETE /vessels/{id}`→204/403/404; `GET /insurance-policies/mine`→`[InsurancePolicy]`; `POST /insurance-policies` (body `InsurancePolicyInput`)→`InsurancePolicy`; `PUT /insurance-policies/{id}`→`InsurancePolicy`/403/404; `DELETE /insurance-policies/{id}`→204. Give each an `operationId` (`listVesselTypes`, `listMyVessels`, `createVessel`, `getVessel`, `updateVessel`, `deleteVessel`, `listMyInsurance`, `createInsurance`, `updateInsurance`, `deleteInsurance`).

- [ ] **Step 4: Generate + fix renamed-type references.** `make generate`. The old generated `Vessel` struct (the intake) is now `VesselIntake` — grep `&Vessel{`/`\bapi\.Vessel\b`/`\bVessel\b` in `backend/internal/api/*.go` and fix every use of the OLD intake type. Known site: `application_handlers.go:220` constructs `&Vessel{Name:…, Type:…, LoaFt:…}` for the Application response → change to `&VesselIntake{...}`. (The `ApplyRequest` field is still named `Vessel` — `req.Body.Vessel.*` field reads are unaffected; only the struct *type* renamed.) Run `cd backend && go build ./...`.

- [ ] **Step 5: Verify** — `make generate` again → no diff. `pnpm --filter web build` → PASS (new `@harbor/core` types compile).

- [ ] **Step 6: Commit**

```bash
git add openapi/openapi.yaml backend/internal/api/gen.go packages/core/src/generated/schema.ts backend/internal/api/
git commit -m "feat(vessels): OpenAPI schemas + paths (rename intake Vessel→VesselIntake)"
```

---

## Task 9: Handlers + router wiring + e2e

**Files:** Create `backend/internal/api/vessel_handlers.go`, `backend/internal/api/vessels_e2e_test.go`; Modify `backend/internal/api/router.go` (and the `Server` struct + `main.go` to hold the `vessels.Service`).

- [ ] **Step 1: Add the service to the API server.** Wherever the `Server` struct holds `permits`/`applications` (e.g. `backend/internal/api/server.go`), add a `vessels *vessels.Service` field and thread it from `main.go` (the `vesselsvc` built in Task 7).

- [ ] **Step 2: Write `vessel_handlers.go`** — strict handlers mapping API ↔ service (mirror `permit_handlers.go`). For self-service, get the user via `auth.IdentityFrom(ctx)` → `id.SubjectID` (user) + `id.TenantID`; map service sentinels → status (`ErrNotOwner`→403, `ErrBadRequest`/`ErrInsuranceRequired`/`ErrInvalidInsurance`→400, `ErrVesselTypeUnknown`→404). For `GET /vessel-types` use the tenant from `tenancy.FromContext` (auth-optional). One full example:

```go
func (s *Server) ListMyVessels(ctx context.Context, _ ListMyVesselsRequestObject) (ListMyVesselsResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return ListMyVessels401Response{}, nil
	}
	vs, err := s.vessels.ListMine(ctx, id.TenantID, id.SubjectID)
	if err != nil {
		return nil, err
	}
	out := make([]Vessel, 0, len(vs))
	for _, v := range vs {
		out = append(out, vesselToAPI(v))
	}
	return ListMyVessels200JSONResponse(out), nil
}
```

Add `vesselToAPI`, `vesselTypeToAPI`, `policyToAPI`, and `buildVesselWrite(VesselInput)` mappers (jsonb `fieldValues` ↔ `map[string]any`; `insurancePolicyId` string ↔ `*uuid.UUID`).

- [ ] **Step 3: Wire routes in `router.go`.** Add `GET /vessel-types` to the existing `RequireTenant`-only auth-optional group (where `apply/permit-types` lives). Add the vessel + insurance routes to the `RequireTenant`+`RequireAuth` group (where `/permits/mine` lives).

- [ ] **Step 4: Write `vessels_e2e_test.go`** (integration; mirror `permit_types_e2e_test.go`): boot the router/testutil; as a logged-in tenant user, `GET /vessel-types` returns the 7 seeded types with schemas; `POST /vessels` (kayak) → 200; `POST /vessels` (commercial powerboat, no insurance) → 400; create a policy + link → 200; `GET /vessels/mine` lists them; another user gets 403 on the first user's `GET /vessels/{id}`; `GET /vessel-types` at the apex → 404; non-authed `POST /vessels` → 401.

- [ ] **Step 5: Run** — `cd backend && go test ./internal/api/ -run Vessel -timeout 300s` → PASS. Then the FULL gate: `cd backend && go test ./... -timeout 300s` → all green (incl. the cross-tenant isolation gate).

- [ ] **Step 6: Commit**

```bash
git add backend/internal/api/vessel_handlers.go backend/internal/api/router.go backend/internal/api/server.go backend/cmd/server/main.go backend/internal/api/vessels_e2e_test.go
git commit -m "feat(vessels): handlers + routes (schema-read + holder-scoped self-service) + e2e"
```

---

## Task 10: Web — extract shared `DynamicField` from Apply

**Files:** Create `web/src/ui/DynamicField.tsx`; Modify `web/src/pages/Apply.tsx`. Apply's existing test must stay green.

- [ ] **Step 1: Create `web/src/ui/DynamicField.tsx`** — the per-field render switch, parameterized on the value-map key (Apply passes the field UUID; VesselForm passes `field_key`):

```tsx
type FieldKind = "text" | "number" | "date" | "select" | "boolean";
export type DynField = { key: string; label: string; type: FieldKind; required?: boolean; options?: string[] };

export function DynamicField({ field, value, onChange, error, idPrefix }: {
  field: DynField;
  value: unknown;
  onChange: (v: unknown) => void;
  error?: string;
  idPrefix: string;
}) {
  const id = `${idPrefix}-${field.key}`;
  // …render label + (select | checkbox | text/number/date input) exactly as Apply.tsx
  // does today (lines ~246-287), using fieldBorder(error) + <FieldError msg={error}/>.
  // Boolean → checkbox (no required asterisk); others → asterisk when required.
}
```

(Lift the JSX verbatim from `Apply.tsx`'s field loop; keep the same Tailwind classes, the `apply-field-${id}` element-id convention generalized to `idPrefix`, `fieldBorder`, `FieldError`.)

- [ ] **Step 2: Re-point `Apply.tsx`** — replace its inline field switch with `<DynamicField field={{key:f.id!, label:f.label, type:f.type, required:f.required, options:f.options}} value={values[f.id!]} onChange={(v)=>set(f.id!, v)} error={fe.errors[\`field.${f.id}\`]} idPrefix="apply-field" />`. Keep the existing `apply-field-${f.id}` id so `Apply.test.tsx` (`document.getElementById("apply-field-f1")`) still passes.

- [ ] **Step 3: Run** — `pnpm --filter web test -- Apply` → PASS (unchanged behavior). `pnpm --filter web build` → PASS.

- [ ] **Step 4: Commit**

```bash
git add web/src/ui/DynamicField.tsx web/src/pages/Apply.tsx
git commit -m "refactor(web): extract shared DynamicField renderer; Apply consumes it"
```

---

## Task 11: Web — My Vessels page + smart form + insurance picker

**Files:** Create `web/src/pages/MyVessels.tsx`, `web/src/pages/MyVessels.test.tsx`; Modify `web/src/App.tsx`, `web/src/pages/Harbor.tsx`.

- [ ] **Step 1: Write the failing test** `web/src/pages/MyVessels.test.tsx` — mirror `Apply.test.tsx` (MSW + `waitFor`): MSW `GET /vessel-types` (return 2 types incl. a kayak with a `commercial_use` `show:commercial` field + `insuranceShow/Required`), `GET /vessels/mine` (empty), `GET /insurance-policies/mine` (empty), `POST /vessels`. Test 1: render `<MyVessels/>` at `/account/vessels`; click "Add a vessel"; pick the Powerboat type → the registration field appears; submit with no length → an inline error; fill length → `POST /vessels` fires → returns to the list showing the vessel. Test 2: check **commercial** → the `commercial_use` field + the insurance picker appear and are required (submitting without them → inline error). (Use `renderWithProviders` with `routes: [{path:"/account/vessels", element:<MyVessels/>}]`; `defaultMe` is logged in.)

- [ ] **Step 2: Run** → FAIL (no `MyVessels`).

- [ ] **Step 3: Write `MyVessels.tsx`** — `usePageTitle("My vessels")` FIRST hook; `useAuth()`; fetch `GET /vessel-types` + `GET /vessels/mine` + `GET /insurance-policies/mine` (parallel). A list (each vessel: name · typeName · length · commercial badge) with edit/delete via `useListDetail`/`RowLink`, an "Add a vessel" CTA, and a **`VesselForm`** (create/edit) that:
  - Picks a **type** (`<select>` of `vesselTypes`), always shows **Name** + **Length (ft, required)** + a **commercial** checkbox.
  - Renders the chosen type's `fields` via `<DynamicField idPrefix="vessel-field">`, filtering by `show` (always, or commercial && checked) and marking required by `requirement` (required, or required_if_commercial && checked) — re-evaluated live as commercial toggles.
  - Renders the **insurance picker** as a dedicated block (NOT a DynamicField) when the type's `insuranceShow` is effectively visible: a `<select>` of `insurancePolicies` (insuredName) + an "add a policy" inline mini-form (`POST /insurance-policies` → append + select); required per `insuranceRequired` (+ commercial).
  - Client-side: validate required-visible fields + length + insurance-when-required (show inline `FieldError`s via `useFormErrors`), then `POST`/`PUT` `{ vesselTypeId, name, lengthFt, commercial, insurancePolicyId, fieldValues }` (fieldValues keyed by `field_key`). On success `returnToList()` + `flash.success`. Consume `@harbor/core` types (`components["schemas"]["Vessel"|"VesselType"|"InsurancePolicy"]`) — no `as never`.

- [ ] **Step 4: Route + nav.** `App.tsx`: `<Route path="/account/vessels" element={<RequireAuth><MyVessels/></RequireAuth>} />`. `Harbor.tsx`: add a "My vessels" link in the boater overlay next to "My permits & applications".

- [ ] **Step 5: Run** — `pnpm --filter web test -- MyVessels` → PASS; `pnpm --filter web test` (full) → PASS; `pnpm --filter web build` → PASS.

- [ ] **Step 6: Commit**

```bash
git add web/src/pages/MyVessels.tsx web/src/pages/MyVessels.test.tsx web/src/App.tsx web/src/pages/Harbor.tsx
git commit -m "feat(web): My Vessels self-service — smart form (type + commercial) + insurance picker"
```

---

## Task 12: CLAUDE.md + README

**Files:** Modify `CLAUDE.md`, `README.md`.

- [ ] **Step 1: CLAUDE.md** — add a **"Vessels (built — Phase 1a)"** section: the 4 RLS tables; municipality-scoped seeded types + per-type field schema (`show`/`requirement` knobs) + the `commercial` flag; type-level `insurance_show`/`insurance_required` + reusable `insurance_policies`; `field_values` keyed by `field_key`; `internal/fields` shared validator; `SeedDefaults` wired into `platform.Service.Create`; self-service endpoints + `MyVessels`/`VesselForm` + shared `DynamicField`; the future mooring-radius seam; note Phase 1b (HM read) + Phase 2 (configurator) as upcoming. Update the **Roadmap**. Note `DynamicField` + `internal/fields` under conventions #15.
- [ ] **Step 2: README** — if it lists features/setup, add vessels + the `/account/vessels` page (only if user-facing setup changed; otherwise skip).
- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md README.md
git commit -m "docs: document vessels Phase 1a (model, seed, self-service, shared field/renderer)"
```

---

## Final verification (before finishing the branch)

- [ ] `cd backend && go test ./... -timeout 300s` — all green (incl. the cross-tenant isolation gate + the new vessels/migration/seed tests).
- [ ] `pnpm --filter web test` + `pnpm --filter web build` — green.
- [ ] `make generate` — no diff (contract in sync).
- [ ] Manual smoke (post-deploy, on a tenant host): log in as a boater → `/account/vessels` → add a kayak (3 fields), add a commercial powerboat (insurance picker required, add a policy inline) → both persist + list.

Then: @superpowers:finishing-a-development-branch (merge to master → push → Railway auto-deploys → verify on the **harbormaster.boats** custom domains).

> **Note:** this is **Phase 1a** of the vessels feature. Phase 1b (HM read surfaces: `/admin/vessels`, broadened users directory) and Phase 2 (the `/admin/vessel-types` configurator) are separate plans built after 1a ships.
