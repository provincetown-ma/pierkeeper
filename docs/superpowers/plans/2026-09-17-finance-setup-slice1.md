# Finance Slice 1 — Finances Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The GL-code registry (replacing free-text `permit_types.gl_code` with an FK), convenience-fee finance settings, Stripe Connect onboarding (Express accounts, status sync via the `account.updated` webhook), and the `/admin/finances` page with the find-or-create `GLCodeSelect`.

**Architecture:** Two migrations (0061 GL registry + FK swap; 0062 `finance_settings` [RLS] + `tenant_stripe_accounts` [non-RLS platform table]). A new `internal/finance` package holds the GL/settings service and the `PaymentProvider` interface (`StripeProvider` real, `FakeProvider` for every automated test). One new hand-mounted webhook `POST /api/v1/webhooks/stripe` (signature-verified, tenant resolved by connected-account id — the Postmark pattern). Raise-time GL snapshots keep working untouched: every query that read `permit_types.gl_code` now JOINs `gl_codes` and aliases `g.code AS gl_code`, so the generated Go field names don't change.

**Tech Stack:** Go (chi, pgx, sqlc, oapi-codegen), stripe-go v82, PostgreSQL RLS, React+Vite+TS, Vitest+RTL+MSW.

**Spec:** `docs/superpowers/specs/2026-09-17-finance-stripe-design.md` (Decisions 6, 4, 1; Data model; Connect onboarding; slice list).

**Conventions that bind every task** (from CLAUDE.md): OpenAPI-first (`make generate` after any spec change); sqlc is the DB boundary; tenant-scoped tables get RLS ENABLE+FORCE+`tenant_isolation`; tests ship with the change; CLAUDE.md updated in the same change. The full gate is `cd backend && go test ./... -timeout 300s` + `pnpm --filter web test` + `pnpm --filter web build`.

**Environment note:** Backend integration tests need PostGIS (testcontainers, or `HARBOR_TEST_DATABASE_URL` — see the `local-dev-environment` memory: Docker Desktop is broken on this Mac; use the external-DB fallback). No task calls Stripe: `FakeProvider` covers everything; sandbox smoke happens manually later.

---

## File structure

**New files**
- `backend/migrations/0061_gl_codes.{up,down}.sql` — registry + FK swap
- `backend/migrations/0062_finance_settings.{up,down}.sql` — settings + stripe accounts
- `backend/queries/finance.sql` — gl_codes + finance_settings queries (RLS, via `WithTenantTx`)
- `backend/queries/stripe_accounts.sql` — tenant_stripe_accounts queries (non-RLS, via `Queries()`)
- `backend/internal/finance/service.go` — Service: GL registry, settings, connect/status
- `backend/internal/finance/provider.go` — `PaymentProvider` interface + `Account` value
- `backend/internal/finance/stripe.go` — `StripeProvider` (stripe-go v82)
- `backend/internal/finance/fake.go` — exported `FakeProvider` (used by api e2e tests)
- `backend/internal/api/finance_handlers.go` — strict handlers for the new endpoints
- `backend/internal/api/stripe_webhook_handler.go` — hand-mounted signature-verified webhook
- `backend/internal/db/migrate_gl_codes_test.go`, `backend/internal/db/migrate_finance_test.go`
- `backend/internal/api/finance_e2e_test.go`, `backend/internal/api/stripe_webhook_e2e_test.go`
- `web/src/ui/GLCodeSelect.tsx` — find-or-create combobox (shared)
- `web/src/pages/AdminFinances.tsx` + `web/src/pages/AdminFinances.test.tsx`

**Modified (main ones)**
- `backend/sqlc.yaml` (append 0061+0062 to `schema:`)
- `backend/queries/{permit_types,applications,charges,granted_permits}.sql` — the gl_code JOIN swap
- `backend/internal/permits/service.go` (DTO `GLCodeID`, inputs, `SeedMooringType`, `ErrGLCodeUnknown`)
- `backend/internal/api/permit_handlers.go` (glCodeId mapping + 400)
- `openapi/openapi.yaml` (PermitType/PermitTypeInput; GLCode/FinanceSettings/FinanceStatus schemas; new paths)
- `backend/internal/api/{server.go,router.go}`, `backend/cmd/server/main.go`, `backend/internal/config/config.go`
- `backend/seed/{seed,prod_ptown}.sql`; test seeds/fixtures (inventory below)
- `web/src/pages/AdminPermitTypes.tsx` (+ its test), `web/src/pages/Harbor.tsx`, `web/src/App.tsx`, `backend/internal/webui/embed.go`
- `CLAUDE.md`, `README.md`

**Blast-radius inventory for the `gl_code` swap** (verified by grep; all must compile/pass after Task 3):
- Queries: `permit_types.sql` (ListPermitTypes L7, GetPermitTypeBySlug L16, CreatePermitType L28, UpdatePermitType L46), `charges.sql` (GetPermitTypeWaitlistFee L29 — the `charges` table's own `gl_code` snapshot column is UNTOUCHED), `applications.sql` (GetPermitTypeGrantInfo L25), `granted_permits.sql` (GetPermitForRenewal L72).
- Go that reads the generated `GlCode` field off those rows (`applications/service.go:1126`, `applications/renewal.go:119`, `applications/waitlist.go:34,339`) — **no edits needed** thanks to the `AS gl_code` alias.
- Raw SQL inserts of permit_types in tests/seeds: `backend/seed/seed.sql:18`, `backend/seed/prod_ptown.sql:19`, `internal/api/auth_e2e_test.go:112` (the shared e2e env seed), `internal/api/cross_municipality_apply_e2e_test.go:25,43`, `internal/api/map_e2e_test.go:68`, `internal/platform/seed_mooring_test.go:265,360,472,649,757,766` (⚠️ :370 there is a `charges` insert — untouched), `internal/db/migrate_messages_test.go:86,145`, `internal/profile/service_db_test.go:48`, `internal/applications/service_test.go:68`, `internal/applications/swing_circle_e2e_test.go:55`.
- JSON `"glCode"` bodies in api e2e tests (switch to `"glCodeId"` via a helper): `permit_types_e2e_test.go`, `charges_e2e_test.go`, `revoke_e2e_test.go`, `waitlist_e2e_test.go`, `apply_permit_types_e2e_test.go`, `capacity_e2e_test.go`, `permit_renewal_e2e_test.go`, `permit_apply_e2e_test.go`, `expiration_sweep_e2e_test.go`, `availability_e2e_test.go`, `applicant_profile_phase2_e2e_test.go`, `permit_view_e2e_test.go`, `permit_hm_assigned_e2e_test.go`, `permit_expiry_grant_e2e_test.go`, `pending_permit_number_e2e_test.go`.
- Web: `AdminPermitTypes.tsx` (11 hits) + `AdminPermitTypes.test.tsx`. (`AdminConsole.tsx`/`MyApplications.tsx`/`PermitShow.test.tsx` reference the **Charge**.glCode snapshot — unchanged.)
- Migration `0025`'s mooring seed keeps its `gl_code` INSERT — it runs *before* 0061 on a fresh DB. Do NOT edit shipped migrations.

---

### Task 0: Branch

- [ ] **Step 0.1:** `git checkout -b feat/finance-setup` (from a clean `master`).

---

### Task 1: Migration 0061 — GL registry + FK swap

**Files:**
- Create: `backend/migrations/0061_gl_codes.up.sql`, `backend/migrations/0061_gl_codes.down.sql`
- Create: `backend/internal/db/migrate_gl_codes_test.go`
- Modify: `backend/sqlc.yaml` (append `- "migrations/0061_gl_codes.up.sql"` to `schema:`)

- [ ] **Step 1.1: Write the failing migration test** — `backend/internal/db/migrate_gl_codes_test.go`, reusing the `newMigrator` helper already defined in `migrate_messages_test.go` (same package `db_test` — do not redeclare it):

```go
package db_test

import (
	"context"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// TestMigration0061GLRegistry proves 0061 creates gl_codes (RLS forced), seeds it from the
// existing free-text permit_types.gl_code values, backfills gl_code_id NOT NULL, drops the
// text column — and that down restores the text column from the registry.
func TestMigration0061GLRegistry(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)

	m, sqlDB := newMigrator(t, superDSN)
	defer sqlDB.Close()
	// Land on 0060, seed a tenant + two permit types with free-text GL codes.
	if err := m.Migrate(60); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 60: %v", err)
	}
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("pool: %v", err)
	}
	defer pool.Close()
	var tid string
	if err := pool.QueryRow(ctx,
		`INSERT INTO tenants (slug, name) VALUES ('glm','GLM') RETURNING id`).Scan(&tid); err != nil {
		t.Fatalf("tenant: %v", err)
	}
	for _, ins := range []string{
		`INSERT INTO permit_types (tenant_id, name, slug, price_cents, gl_code, billing_period, spatial_mode)
		 VALUES ($1,'Kayak rack','kayak',12000,'4200-KAYAK','annual','none')`,
		`INSERT INTO permit_types (tenant_id, name, slug, price_cents, gl_code, billing_period, spatial_mode)
		 VALUES ($1,'Dock','dock',5000,'4300-DOCK','annual','none')`,
	} {
		if _, err := pool.Exec(ctx, ins, tid); err != nil {
			t.Fatalf("seed permit type: %v", err)
		}
	}

	// Up to 0061.
	if err := m.Migrate(61); err != nil {
		t.Fatalf("migrate to 61: %v", err)
	}
	var relforce bool
	if err := pool.QueryRow(ctx,
		`SELECT relforcerowsecurity FROM pg_class WHERE relname='gl_codes'`).Scan(&relforce); err != nil {
		t.Fatalf("rls check: %v", err)
	}
	if !relforce {
		t.Fatal("gl_codes does not FORCE row level security")
	}
	var n int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM gl_codes WHERE tenant_id=$1 AND code IN ('4200-KAYAK','4300-DOCK')`, tid).Scan(&n); err != nil {
		t.Fatalf("registry count: %v", err)
	}
	if n != 2 {
		t.Fatalf("expected 2 seeded registry rows, got %d", n)
	}
	var code string
	if err := pool.QueryRow(ctx,
		`SELECT g.code FROM permit_types pt JOIN gl_codes g ON g.id = pt.gl_code_id WHERE pt.slug='kayak'`).Scan(&code); err != nil {
		t.Fatalf("fk backfill: %v", err)
	}
	if code != "4200-KAYAK" {
		t.Fatalf("fk points at %q, want 4200-KAYAK", code)
	}
	var hasText bool
	if err := pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='permit_types' AND column_name='gl_code')`).Scan(&hasText); err != nil {
		t.Fatalf("column check: %v", err)
	}
	if hasText {
		t.Fatal("permit_types.gl_code text column should be dropped after 0061 up")
	}

	// Down to 0060: text column restored from the registry, table gone.
	if err := m.Migrate(60); err != nil {
		t.Fatalf("migrate down to 60: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT gl_code FROM permit_types WHERE slug='dock'`).Scan(&code); err != nil {
		t.Fatalf("down restore: %v", err)
	}
	if code != "4300-DOCK" {
		t.Fatalf("down restored %q, want 4300-DOCK", code)
	}
}
```

- [ ] **Step 1.2: Run it to make sure it fails** — `cd backend && go test ./internal/db/ -run TestMigration0061 -timeout 300s`. Expected: FAIL (`migrate to 61: file does not exist`).

- [ ] **Step 1.3: Write the migration.** `backend/migrations/0061_gl_codes.up.sql`:

```sql
-- GL-code registry: the strict, admin-managed list of a municipality's accounting codes.
-- Replaces the free-text permit_types.gl_code with an FK; charges keep their snapshotted
-- gl_code TEXT (stable history — renaming a registry code affects only future charges).
CREATE TABLE gl_codes (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES tenants(id),
    code        text NOT NULL,
    description text NOT NULL DEFAULT '',
    active      boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, code)
);
CREATE INDEX idx_gl_codes_tenant ON gl_codes (tenant_id);

ALTER TABLE gl_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gl_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gl_codes
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Seed the registry from every distinct free-text code in use: permit types AND any
-- charge-only codes (a snapshot whose permit type was since deleted/renamed), so the
-- registry starts as the complete picture of codes the tenant has ever billed to.
INSERT INTO gl_codes (tenant_id, code)
SELECT DISTINCT tenant_id, gl_code FROM permit_types WHERE gl_code <> ''
ON CONFLICT (tenant_id, code) DO NOTHING;
INSERT INTO gl_codes (tenant_id, code)
SELECT DISTINCT tenant_id, gl_code FROM charges WHERE gl_code <> ''
ON CONFLICT (tenant_id, code) DO NOTHING;

-- Defensive: any permit type with an empty code (the API always required one, but be safe)
-- gets a per-tenant UNASSIGNED registry entry so the FK can go NOT NULL.
INSERT INTO gl_codes (tenant_id, code, description)
SELECT DISTINCT tenant_id, 'UNASSIGNED', 'Backfilled for permit types without a GL code'
FROM permit_types WHERE COALESCE(gl_code, '') = ''
ON CONFLICT (tenant_id, code) DO NOTHING;

ALTER TABLE permit_types ADD COLUMN gl_code_id uuid REFERENCES gl_codes(id);
UPDATE permit_types pt SET gl_code_id = g.id
FROM gl_codes g
WHERE g.tenant_id = pt.tenant_id AND g.code = pt.gl_code AND pt.gl_code <> '';
UPDATE permit_types pt SET gl_code_id = g.id
FROM gl_codes g
WHERE pt.gl_code_id IS NULL AND g.tenant_id = pt.tenant_id AND g.code = 'UNASSIGNED';
ALTER TABLE permit_types ALTER COLUMN gl_code_id SET NOT NULL;
ALTER TABLE permit_types DROP COLUMN gl_code;
```

`backend/migrations/0061_gl_codes.down.sql`:

```sql
ALTER TABLE permit_types ADD COLUMN gl_code text NOT NULL DEFAULT '';
UPDATE permit_types pt SET gl_code = g.code FROM gl_codes g WHERE g.id = pt.gl_code_id;
ALTER TABLE permit_types ALTER COLUMN gl_code DROP DEFAULT;
ALTER TABLE permit_types DROP COLUMN gl_code_id;
DROP TABLE gl_codes;
```

- [ ] **Step 1.4:** Append `- "migrations/0061_gl_codes.up.sql"` to the `schema:` list in `backend/sqlc.yaml` (after the 0060 line).

- [ ] **Step 1.5: Run the test** — `cd backend && go test ./internal/db/ -run TestMigration0061 -timeout 300s`. Expected: PASS. (The rest of the backend does not compile against the new schema yet — that's Task 2/3; only run this package.)

- [ ] **Step 1.6: Commit** — `git add backend/migrations/0061_* backend/internal/db/migrate_gl_codes_test.go backend/sqlc.yaml && git commit -m "feat(finance): migration 0061 — gl_codes registry, permit_types.gl_code → gl_code_id FK"`

---

### Task 2: Query swap + sqlc regen (the `AS gl_code` alias trick)

**Files:**
- Modify: `backend/queries/permit_types.sql`, `backend/queries/applications.sql`, `backend/queries/charges.sql`, `backend/queries/granted_permits.sql`
- Create: `backend/queries/finance.sql` (gl_codes queries only for now)
- Regenerate: `backend/internal/db/gen/*` via `make sqlc`

**The rule for every read:** alias `permit_types` as `pt`, add `JOIN gl_codes g ON g.id = pt.gl_code_id`, qualify every selected column with `pt.`, and select `pt.gl_code_id, g.code AS gl_code`. The alias keeps the generated field named `GlCode` (non-null, inner join), so `applications/service.go:1126`, `applications/renewal.go:119`, and `applications/waitlist.go:34,339` need **zero edits**. ⚠️ Both tables have a `description` column — qualification is mandatory, not stylistic.

- [ ] **Step 2.1:** In `backend/queries/permit_types.sql`:
  - `ListPermitTypes` and `GetPermitTypeBySlug`: apply the rule above to their entire column lists (including the `area_geom` COALESCE expression — prefix its column with `pt.`).
  - `CreatePermitType`: replace the `gl_code` column with `gl_code_id` (the `$6` positional arg becomes the uuid).
  - `UpdatePermitType`: replace `gl_code = COALESCE(sqlc.narg(gl_code), gl_code)` with `gl_code_id = COALESCE(sqlc.narg(gl_code_id), gl_code_id)`.

- [ ] **Step 2.2:** In `backend/queries/applications.sql`, rewrite `GetPermitTypeGrantInfo`:

```sql
-- name: GetPermitTypeGrantInfo :one
SELECT pt.spatial_mode, pt.billing_period, pt.price_cents, g.code AS gl_code, pt.name,
       pt.expiration_mode, pt.expiration_interval_months
FROM permit_types pt JOIN gl_codes g ON g.id = pt.gl_code_id
WHERE pt.id = $1;
```

- [ ] **Step 2.3:** In `backend/queries/charges.sql`, rewrite only `GetPermitTypeWaitlistFee` (every `charges`-table query is untouched):

```sql
-- name: GetPermitTypeWaitlistFee :one
SELECT pt.waitlist_fee_cents, g.code AS gl_code, pt.name
FROM permit_types pt JOIN gl_codes g ON g.id = pt.gl_code_id
WHERE pt.id = $1;
```

- [ ] **Step 2.4:** In `backend/queries/granted_permits.sql` (the `GetPermitForRenewal` query around L72): change `pt.gl_code` to `g.code AS gl_code` and add `JOIN gl_codes g ON g.id = pt.gl_code_id` to its FROM/JOIN clause.

- [ ] **Step 2.5:** Create `backend/queries/finance.sql`:

```sql
-- GL-code registry (tenant-scoped, RLS — run via WithTenantTx).

-- name: ListGLCodes :many
SELECT id, code, description, active, created_at FROM gl_codes ORDER BY code;

-- name: UpsertGLCode :one
-- Find-or-create: creating an existing code returns the existing row (reactivated,
-- description updated only when a non-empty one is supplied).
INSERT INTO gl_codes (tenant_id, code, description)
VALUES ($1, $2, $3)
ON CONFLICT (tenant_id, code) DO UPDATE SET
  description = CASE WHEN EXCLUDED.description <> '' THEN EXCLUDED.description ELSE gl_codes.description END,
  active = true
RETURNING id, code, description, active, created_at;

-- name: UpdateGLCode :one
UPDATE gl_codes SET
  code        = COALESCE(sqlc.narg(code), code),
  description = COALESCE(sqlc.narg(description), description),
  active      = COALESCE(sqlc.narg(active), active)
WHERE id = $1
RETURNING id, code, description, active, created_at;

-- name: GetGLCode :one
SELECT id, code, description, active, created_at FROM gl_codes WHERE id = $1;
```

- [ ] **Step 2.6:** `make sqlc`. Expected: clean generation; `git status` shows `backend/internal/db/gen/` diffs (new `finance.sql.go`, changed params/rows). The backend won't fully compile yet (permits service still passes `GlCode`) — next task.

- [ ] **Step 2.7: Commit** — `git add backend/queries backend/internal/db/gen && git commit -m "feat(finance): queries — gl_codes registry CRUD; permit-type reads JOIN gl_codes AS gl_code"`

---

### Task 3: Permits service + handlers + OpenAPI on `glCodeId`; fix every seed/test

**Files:**
- Modify: `backend/internal/permits/service.go`, `backend/internal/api/permit_handlers.go`, `openapi/openapi.yaml`
- Modify: seeds + tests per the blast-radius inventory
- Regenerate: `backend/internal/api/gen.go`, `packages/core/src/generated/schema.ts` via `make generate`

- [ ] **Step 3.1: OpenAPI.** In `openapi/openapi.yaml`:
  - `PermitType` (L1872): add `glCodeId` to `required` (keep `glCode` — it's the resolved text) and add `glCodeId: { type: string, format: uuid, description: "the registry entry this type bills to" }` under properties.
  - `PermitTypeInput` (L1928): `required` becomes `[name, priceCents, glCodeId, billingPeriod, spatialMode]`; delete the `glCode` property; add `glCodeId: { type: string, format: uuid }`.
  - `Charge` is untouched.

- [ ] **Step 3.2:** `make generate` (regenerates Go gen.go + TS schema.ts). Expected: succeeds; backend now has compile errors in `permits` + `permit_handlers` — fix next.

- [ ] **Step 3.3: permits service.** In `backend/internal/permits/service.go`:
  - Add sentinel: `var ErrGLCodeUnknown = errors.New("unknown GL code")` (doc: the supplied gl_code_id isn't in this municipality's registry → 400).
  - DTO: keep `GLCode string` (resolved text), add `GLCodeID uuid.UUID \`json:"glCodeId"\`` right above it.
  - `CreateInput`: `GLCode string` → `GLCodeID uuid.UUID` (split it off the `Name, Description` line). `UpdateInput`: `GLCode *string` → `GLCodeID *uuid.UUID`.
  - `List` mapping (L186 area) and the `GetPermitTypeBySlug`-backed reads: add `GLCodeID: r.GlCodeID,` next to `GLCode: r.GlCode,`.
  - In `Create`, inside the tx **before** `CreatePermitType`: resolve the registry entry (RLS makes a cross-tenant id invisible):

```go
if _, e := q.GetGLCode(ctx, in.GLCodeID); e != nil {
	if errors.Is(e, pgx.ErrNoRows) {
		return ErrGLCodeUnknown
	}
	return e
}
```

  and pass `GlCodeID: in.GLCodeID` in the params. In `Update`, do the same check only when `in.GLCodeID != nil`, and pass `GlCodeID: in.GLCodeID`.
  - `SeedMooringType`: find-or-create the registry row first, then reference it:

```go
gl, err := q.UpsertGLCode(ctx, gen.UpsertGLCodeParams{
	TenantID: tid, Code: "4000-MOORING", Description: "Mooring fees",
})
if err != nil {
	return err
}
_, err = q.CreatePermitType(ctx, gen.CreatePermitTypeParams{
	TenantID: tid, Name: "Mooring permit", Slug: "mooring-permit", Description: "", PriceCents: 0,
	GlCodeID: gl.ID, Active: true, BillingPeriod: "seasonal",
	SpatialMode: "mooring", WaitlistMode: "none", CapacityMode: "unlimited",
	ExpirationMode: "billing_period",
	AreaGeom:       nil,
})
return err
```

- [ ] **Step 3.4: handlers.** In `backend/internal/api/permit_handlers.go`:
  - `permitTypeToAPI`: `GlCode: p.GLCode, GlCodeId: p.GLCodeID,`.
  - `buildPermitInput` L65: `if b.Name == "" || b.GlCodeId == uuid.Nil || b.PriceCents < 0 {` and map `GLCodeID: b.GlCodeId`. (Check the generated type: `format: uuid` → `openapi_types.UUID`, which aliases `uuid.UUID`.)
  - Update handler (L357/L370): thread `GLCodeID: &b.GlCodeId` analogously (the generated input field is non-pointer since it's required; take its address).
  - In Create/Update handlers' error mapping, add `errors.Is(err, permits.ErrGLCodeUnknown)` to the existing 400 arm.

- [ ] **Step 3.5: seeds.** In `backend/seed/seed.sql` (and identically `prod_ptown.sql`, keeping its `WHERE t.slug='ptown'` scope): insert the registry row first, then reference it —

```sql
INSERT INTO gl_codes (tenant_id, code, description)
SELECT t.id, '4000-MOORING', 'Mooring fees' FROM tenants t
ON CONFLICT (tenant_id, code) DO NOTHING;

INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code_id, active, billing_period, spatial_mode)
SELECT t.id, 'Mooring permit', 'mooring-permit', '', 0, g.id, true, 'seasonal', 'mooring'
FROM tenants t JOIN gl_codes g ON g.tenant_id = t.id AND g.code = '4000-MOORING'
```

  …preserving each file's existing idempotency clause (`WHERE NOT EXISTS`/`ON CONFLICT`) verbatim from the current INSERT.

- [ ] **Step 3.6: the shared e2e env seed.** `backend/internal/api/auth_e2e_test.go:112` — replace the raw mooring-type INSERT with the two-statement version from Step 3.5 (same `SELECT id ... FROM tenants` shape).

- [ ] **Step 3.7: raw-SQL test inserts.** For every file in the inventory that does `INSERT INTO permit_types (... gl_code ...)` (`platform/seed_mooring_test.go` ×6 — its :370 hit is a `charges` insert, leave it; `api/cross_municipality_apply_e2e_test.go` ×2; `api/map_e2e_test.go` ×1; `db/migrate_messages_test.go` ×2; `profile/service_db_test.go`; `applications/service_test.go`; `applications/swing_circle_e2e_test.go`): insert a `gl_codes` row first (or `ON CONFLICT DO NOTHING` reuse) and swap the column to `gl_code_id`, e.g.

```sql
WITH g AS (
  INSERT INTO gl_codes (tenant_id, code) VALUES ($1, '4000-TEST')
  ON CONFLICT (tenant_id, code) DO UPDATE SET code = EXCLUDED.code
  RETURNING id
)
INSERT INTO permit_types (tenant_id, name, price_cents, gl_code_id, spatial_mode)
SELECT $1, 'X', 100, g.id, 'none' FROM g
```

  ⚠️ `db/migrate_messages_test.go` pins specific migration versions with `m.Migrate(N)`: for a version *before* 61 its old `gl_code` INSERT is CORRECT — only change inserts that run at version ≥ 61 (inspect each; the two hits there run at 37/38-era schemas, so they likely stay as-is).

- [ ] **Step 3.8: JSON test bodies.** Add one helper to `backend/internal/api/permit_types_e2e_test.go` (package-level, reusable from every api e2e file):

```go
// glCodeID find-or-creates a GL registry entry via the admin API and returns its id —
// the fixture path for every permit-type-creating e2e test since glCode became an FK.
func glCodeID(t *testing.T, c *client, code string) string {
	t.Helper()
	resp := c.post("/api/v1/admin/gl-codes", obj("code", code))
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("create gl code %s: status %d", code, resp.StatusCode)
	}
	var out struct {
		Id string `json:"id"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("decode gl code: %v", err)
	}
	return out.Id
}
```

  (Adjust `c.post`/`obj` to the exact helper names in that file.) Then sweep every `"glCode", "..."` body pair in the inventoried api e2e files to `"glCodeId", glCodeID(t, adminClient, "...")`. The `permit_types_e2e_test.go:165` missing-code assertion becomes: omit `glCodeId` entirely → 400; add a sibling assertion that a random `uuid.NewString()` glCodeId → 400 (`ErrGLCodeUnknown`).
  NOTE: this step depends on the `/admin/gl-codes` endpoint from Task 4 — implement Tasks 3 and 4 as one commit train and run the full suite at Task 4's end (Step 4.6 is the gate for both; Step 3.9's `go build` gate doesn't compile test files, so the helper referencing the not-yet-mounted endpoint is fine in between).

- [ ] **Step 3.9: Compile check** — `cd backend && go build ./...`. Expected: clean (tests may still reference the not-yet-existing endpoint; that's Task 4).

- [ ] **Step 3.10: Commit** — `git add -A && git commit -m "feat(finance): permit types reference the GL registry (glCodeId); seeds + fixtures migrated"`

---

### Task 4: `internal/finance` service (GL methods) + `/admin/gl-codes` endpoints

**Files:**
- Create: `backend/internal/finance/service.go`
- Create: `backend/internal/api/finance_handlers.go`, `backend/internal/api/finance_e2e_test.go`
- Modify: `openapi/openapi.yaml`, `backend/internal/api/{server.go,router.go}`, `backend/cmd/server/main.go`, the 3 test `NewServer` call sites (`api/auth_e2e_test.go`, `api/server_test.go`, `api/map_e2e_test.go`)

- [ ] **Step 4.1: OpenAPI.** Add schemas (components):

```yaml
    GLCode:
      type: object
      required: [id, code, description, active]
      properties:
        id: { type: string, format: uuid }
        code: { type: string }
        description: { type: string }
        active: { type: boolean }
    GLCodeInput:
      type: object
      required: [code]
      properties:
        code: { type: string }
        description: { type: string }
    GLCodeUpdate:
      type: object
      properties:
        code: { type: string }
        description: { type: string }
        active: { type: boolean }
```

  And paths (follow the house conventions — `(admin)` summaries, compact responses):

```yaml
  /admin/gl-codes:
    get:
      operationId: listGLCodes
      summary: The municipality's GL-code registry (admin)
      responses:
        "200": { description: gl codes, content: { application/json: { schema: { type: array, items: { $ref: "#/components/schemas/GLCode" } } } } }
        "401": { description: unauth }
        "403": { description: forbidden }
    post:
      operationId: createGLCode
      summary: Find-or-create a GL code in the registry (admin)
      requestBody: { required: true, content: { application/json: { schema: { $ref: "#/components/schemas/GLCodeInput" } } } }
      responses:
        "200": { description: the (existing or new) registry entry, content: { application/json: { schema: { $ref: "#/components/schemas/GLCode" } } } }
        "400": { description: invalid input }
        "401": { description: unauth }
        "403": { description: forbidden }
  /admin/gl-codes/{id}:
    put:
      operationId: updateGLCode
      summary: Edit a GL registry entry (rename propagates to permit types) (admin)
      parameters:
        - { name: id, in: path, required: true, schema: { type: string, format: uuid } }
      requestBody: { required: true, content: { application/json: { schema: { $ref: "#/components/schemas/GLCodeUpdate" } } } }
      responses:
        "200": { description: updated entry, content: { application/json: { schema: { $ref: "#/components/schemas/GLCode" } } } }
        "400": { description: invalid input }
        "401": { description: unauth }
        "403": { description: forbidden }
        "404": { description: unknown id }
        "409": { description: code already in use }
```

  Run `make generate`.

- [ ] **Step 4.2: the service.** `backend/internal/finance/service.go`:

```go
// Package finance holds the money-configuration side of the platform: the GL-code
// registry (the strict list every charge's accounting code comes from), per-tenant
// finance settings (convenience fee), and Stripe Connect onboarding. Payment
// collection itself (checkout, webhook-driven settlement) builds on this in later
// slices. GL codes + settings are tenant-scoped (RLS → WithTenantTx); the Stripe
// account link table is a non-RLS platform table (webhook resolution — see 0062).
package finance

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/pgerr"
)

var (
	// ErrBadRequest covers invalid registry/settings input (empty code, bad enum, …).
	ErrBadRequest = errors.New("invalid finance input")
	// ErrDuplicateCode is a rename collision with another registry entry (→ 409).
	ErrDuplicateCode = errors.New("gl code already in use")
	// ErrNotFound: unknown registry id (→ 404).
	ErrNotFound = errors.New("gl code not found")
	// ErrNotConfigured: the server has no Stripe keys (→ 503 on connect).
	ErrNotConfigured = errors.New("payments not configured")
)

type Service struct {
	store    *db.Store
	provider PaymentProvider // nil ⇒ online payments not configured
}

func NewService(store *db.Store, provider PaymentProvider) *Service {
	return &Service{store: store, provider: provider}
}

// GLCode is one registry entry.
type GLCode struct {
	ID          uuid.UUID `json:"id"`
	Code        string    `json:"code"`
	Description string    `json:"description"`
	Active      bool      `json:"active"`
}

func glToDTO(r gen.GlCode) GLCode {
	return GLCode{ID: r.ID, Code: r.Code, Description: r.Description, Active: r.Active}
}

// ListGLCodes returns the whole registry, ordered by code.
func (s *Service) ListGLCodes(ctx context.Context, tid uuid.UUID) ([]GLCode, error) {
	out := []GLCode{}
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListGLCodes(ctx)
		if e != nil {
			return e
		}
		for _, r := range rows {
			out = append(out, glToDTO(r))
		}
		return nil
	})
	return out, err
}

// UpsertGLCode find-or-creates an entry: an existing code returns the existing row
// (reactivated; description updated only when non-empty). The find-or-create combobox
// and SeedMooringType both go through this.
func (s *Service) UpsertGLCode(ctx context.Context, tid uuid.UUID, code, description string) (GLCode, error) {
	code = strings.TrimSpace(code)
	if code == "" {
		return GLCode{}, ErrBadRequest
	}
	var out GLCode
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		r, e := q.UpsertGLCode(ctx, gen.UpsertGLCodeParams{TenantID: tid, Code: code, Description: strings.TrimSpace(description)})
		if e != nil {
			return e
		}
		out = glToDTO(r)
		return nil
	})
	return out, err
}

// UpdateGLCode partially edits an entry. Renaming propagates to the permit types that
// reference it (FK); past charges keep their snapshotted text.
func (s *Service) UpdateGLCode(ctx context.Context, tid, id uuid.UUID, code, description *string, active *bool) (GLCode, error) {
	if code != nil {
		c := strings.TrimSpace(*code)
		if c == "" {
			return GLCode{}, ErrBadRequest
		}
		code = &c
	}
	var out GLCode
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		r, e := q.UpdateGLCode(ctx, gen.UpdateGLCodeParams{ID: id, Code: code, Description: description, Active: active})
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if e != nil {
			return e
		}
		out = glToDTO(r)
		return nil
	})
	if pgerr.IsUniqueViolation(err) {
		return GLCode{}, ErrDuplicateCode
	}
	return out, err
}
```

  (⚠️ sqlc emits **per-query row structs** here — `gen.ListGLCodesRow`, `gen.UpsertGLCodeRow`, `gen.UpdateGLCodeRow`, `gen.GetGLCodeRow` — because the queries select a column subset. `glToDTO(r gen.GlCode)` as sketched won't compile; write the small per-row conversions (or a tiny generic over the shared fields) instead.)

- [ ] **Step 4.3: handlers.** `backend/internal/api/finance_handlers.go` — follow `permit_handlers.go`'s idioms exactly (tenant via `tenancy.FromContext`, sentinel→status mapping):

```go
package api

import (
	"context"
	"errors"

	"github.com/arelenglish/harbor_master/backend/internal/finance"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

func glToAPI(g finance.GLCode) GLCode {
	return GLCode{Id: g.ID, Code: g.Code, Description: g.Description, Active: g.Active}
}

func (s *Server) ListGLCodes(ctx context.Context, _ ListGLCodesRequestObject) (ListGLCodesResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok {
		return ListGLCodes403Response{}, nil
	}
	rows, err := s.finance.ListGLCodes(ctx, t.ID)
	if err != nil {
		return nil, err
	}
	out := make([]GLCode, 0, len(rows))
	for _, g := range rows {
		out = append(out, glToAPI(g))
	}
	return ListGLCodes200JSONResponse(out), nil
}

func (s *Server) CreateGLCode(ctx context.Context, req CreateGLCodeRequestObject) (CreateGLCodeResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok {
		return CreateGLCode403Response{}, nil
	}
	desc := ""
	if req.Body.Description != nil {
		desc = *req.Body.Description
	}
	g, err := s.finance.UpsertGLCode(ctx, t.ID, req.Body.Code, desc)
	if errors.Is(err, finance.ErrBadRequest) {
		return CreateGLCode400Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	return CreateGLCode200JSONResponse(glToAPI(g)), nil
}

func (s *Server) UpdateGLCode(ctx context.Context, req UpdateGLCodeRequestObject) (UpdateGLCodeResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok {
		return UpdateGLCode403Response{}, nil
	}
	g, err := s.finance.UpdateGLCode(ctx, t.ID, req.Id, req.Body.Code, req.Body.Description, req.Body.Active)
	switch {
	case errors.Is(err, finance.ErrBadRequest):
		return UpdateGLCode400Response{}, nil
	case errors.Is(err, finance.ErrNotFound):
		return UpdateGLCode404Response{}, nil
	case errors.Is(err, finance.ErrDuplicateCode):
		return UpdateGLCode409Response{}, nil
	case err != nil:
		return nil, err
	}
	return UpdateGLCode200JSONResponse(glToAPI(g)), nil
}
```

  (Exact response-type names come from the regenerated `gen.go` — match what oapi-codegen emits, including whether empty responses are `XxxNNNResponse{}` structs.)

- [ ] **Step 4.4: wiring.** `server.go`: add `finance *finance.Service` + `stripeWebhookSecret string` to the `Server` struct and `NewServer` (both now, so call sites change ONCE for the whole slice). `router.go` (inside the `RequireAdmin` group, before the platform sub-group):

```go
// Finance setup: GL registry + settings + Stripe Connect (tenant admins).
r.Get("/admin/gl-codes", si.ListGLCodes)
r.Post("/admin/gl-codes", si.CreateGLCode)
r.Put("/admin/gl-codes/{id}", si.UpdateGLCode)
```

  `cmd/server/main.go`: `financesvc := finance.NewService(store, nil)` for now (provider lands in Task 6) and pass it + `""` webhook secret through `api.NewServer`. Update the 3 test call sites: construct `finance.NewService(store, <fake — Task 6 replaces nil>)` and pass a test webhook secret (`"stripe-test-secret"`); in `auth_e2e_test.go`'s env, keep the finance service on the `env` struct for later assertions.

- [ ] **Step 4.5: e2e test.** `backend/internal/api/finance_e2e_test.go` (bootstrap mirrors `charges_e2e_test.go` — same env/client/login helpers):
  - Admin creates `{code:"4200-KAYAK", description:"Kayak fees"}` → 200, id A. Creating `{code:"4200-KAYAK"}` again (empty description) → 200 with **the same id A and the description preserved** (find-or-create).
  - `GET /admin/gl-codes` lists it ordered by code.
  - `PUT /admin/gl-codes/{A}` rename to `4210-KAYAK` → 200; a permit type created with glCodeId=A now lists `glCode: "4210-KAYAK"` (rename propagation).
  - Rename onto another existing code → 409. Unknown id → 404. Empty code create → 400.
  - Non-admin boater → 403 on all three; apex (no tenant) super-admin → 403.
  - Permit-type create with a random uuid glCodeId → 400 (completes Step 3.8's assertion).

- [ ] **Step 4.6: Run the FULL backend suite** — `cd backend && go test ./... -timeout 300s`. This is the gate for Tasks 2–4 together (the glCode fixture sweep). Expected: PASS. Fix any missed inventory site (the compiler + grep `gl_code\|glCode` over `backend/` are your safety nets — `internal/db/gen` and 0025 are the only legitimate survivors besides `charges`).

- [ ] **Step 4.7: Commit** — `git add -A && git commit -m "feat(finance): GL registry service + /admin/gl-codes endpoints (find-or-create, rename propagation)"`

---

### Task 5: Migration 0062 + finance settings endpoints

**Files:**
- Create: `backend/migrations/0062_finance_settings.{up,down}.sql`, `backend/internal/db/migrate_finance_test.go`
- Modify: `backend/sqlc.yaml`, `backend/queries/finance.sql`, create `backend/queries/stripe_accounts.sql`
- Modify: `backend/internal/finance/service.go`, `openapi/openapi.yaml`, `backend/internal/api/finance_handlers.go`, `backend/internal/api/router.go`
- Extend: `backend/internal/api/finance_e2e_test.go`

- [ ] **Step 5.1: migration test first** (`migrate_finance_test.go`, same shape as Task 1): up to 62 → `finance_settings` exists with RLS forced + defaults (`'absorb'`, 290, 30); `tenant_stripe_accounts` exists with **rowsecurity=false** (platform table) and a UNIQUE index on `stripe_account_id`; down to 61 drops both. Run: FAIL.

- [ ] **Step 5.2:** `backend/migrations/0062_finance_settings.up.sql`:

```sql
-- Per-tenant finance settings (convenience fee) + the Stripe Connect account link.
CREATE TABLE finance_settings (
    tenant_id                   uuid PRIMARY KEY REFERENCES tenants(id),
    convenience_fee_mode        text NOT NULL DEFAULT 'absorb'
        CHECK (convenience_fee_mode IN ('absorb', 'pass_through')),
    convenience_fee_percent_bp  integer NOT NULL DEFAULT 290 CHECK (convenience_fee_percent_bp >= 0),
    convenience_fee_fixed_cents integer NOT NULL DEFAULT 30 CHECK (convenience_fee_fixed_cents >= 0),
    convenience_fee_gl_code_id  uuid REFERENCES gl_codes(id),
    updated_at                  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE finance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finance_settings
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Platform table: NO RLS (mirrors tenant_domains) — the Stripe webhook resolves a
-- connected-account id to a tenant before any tenant context exists.
CREATE TABLE tenant_stripe_accounts (
    tenant_id         uuid PRIMARY KEY REFERENCES tenants(id),
    stripe_account_id text NOT NULL UNIQUE,
    charges_enabled   boolean NOT NULL DEFAULT false,
    details_submitted boolean NOT NULL DEFAULT false,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
```

  Down: `DROP TABLE tenant_stripe_accounts; DROP TABLE finance_settings;`. Append 0062 to `sqlc.yaml` `schema:`. Run the migration test: PASS. Commit: `feat(finance): migration 0062 — finance_settings + tenant_stripe_accounts`.

- [ ] **Step 5.3: queries.** Append to `backend/queries/finance.sql`:

```sql
-- name: GetFinanceSettings :one
SELECT fs.convenience_fee_mode, fs.convenience_fee_percent_bp, fs.convenience_fee_fixed_cents,
       fs.convenience_fee_gl_code_id, g.code AS convenience_fee_gl_code
FROM finance_settings fs LEFT JOIN gl_codes g ON g.id = fs.convenience_fee_gl_code_id
WHERE fs.tenant_id = $1;

-- name: UpsertFinanceSettings :exec
INSERT INTO finance_settings (tenant_id, convenience_fee_mode, convenience_fee_percent_bp, convenience_fee_fixed_cents, convenience_fee_gl_code_id, updated_at)
VALUES ($1, $2, $3, $4, sqlc.narg(convenience_fee_gl_code_id), now())
ON CONFLICT (tenant_id) DO UPDATE SET
  convenience_fee_mode        = EXCLUDED.convenience_fee_mode,
  convenience_fee_percent_bp  = EXCLUDED.convenience_fee_percent_bp,
  convenience_fee_fixed_cents = EXCLUDED.convenience_fee_fixed_cents,
  convenience_fee_gl_code_id  = EXCLUDED.convenience_fee_gl_code_id,
  updated_at = now();
```

  New `backend/queries/stripe_accounts.sql` (non-RLS — only ever run via `store.Queries()`):

```sql
-- name: GetStripeAccountForTenant :one
SELECT tenant_id, stripe_account_id, charges_enabled, details_submitted
FROM tenant_stripe_accounts WHERE tenant_id = $1;

-- name: GetTenantForStripeAccount :one
SELECT tenant_id FROM tenant_stripe_accounts WHERE stripe_account_id = $1;

-- name: InsertStripeAccount :exec
INSERT INTO tenant_stripe_accounts (tenant_id, stripe_account_id) VALUES ($1, $2);

-- name: UpdateStripeAccountStatus :exec
UPDATE tenant_stripe_accounts SET charges_enabled = $2, details_submitted = $3, updated_at = now()
WHERE stripe_account_id = $1;
```

  `make sqlc`.

- [ ] **Step 5.4: service methods** (append to `internal/finance/service.go`). `FinanceSettings` DTO `{Mode string; PercentBp, FixedCents int; GLCodeID *uuid.UUID; GLCode *string}`. `GetSettings(ctx, tid)`: `pgx.ErrNoRows` → return the defaults (`absorb`, 290, 30, nil GL). `SaveSettings(ctx, tid, in)`: validate `Mode ∈ {absorb, pass_through}`, `PercentBp >= 0`, `FixedCents >= 0`; when `pass_through`, `GLCodeID` required AND must resolve via `q.GetGLCode` inside the tx (else `ErrBadRequest`); upsert. The whole check+write is one `WithTenantTx`.

- [ ] **Step 5.5: OpenAPI + handlers.** Schema `FinanceSettings` (required `[convenienceFeeMode, convenienceFeePercentBp, convenienceFeeFixedCents]`; nullable `convenienceFeeGlCodeId` uuid + read-only nullable `convenienceFeeGlCode` string; `convenienceFeeMode` enum `[absorb, pass_through]`). Paths `GET/PUT /admin/finance-settings` (`getFinanceSettings`/`saveFinanceSettings`, PUT → 200 with the saved settings; 400 invalid). `make generate`; handlers follow Task 4's pattern; routes into the same router block.

- [ ] **Step 5.6: extend the e2e** — GET before any save → the defaults; PUT `pass_through` **without** a GL id → 400; PUT with a real one → 200 echoing `convenienceFeeGlCode`; GET round-trips; PUT bad mode → 400; non-admin → 403.

- [ ] **Step 5.7:** `cd backend && go test ./... -timeout 300s` → PASS. Commit: `feat(finance): convenience-fee settings (GET/PUT /admin/finance-settings)`.

---

### Task 6: PaymentProvider + Stripe Connect onboarding endpoints

**Files:**
- Create: `backend/internal/finance/provider.go`, `backend/internal/finance/stripe.go`, `backend/internal/finance/fake.go`
- Modify: `backend/internal/finance/service.go` (connect/status), `openapi/openapi.yaml`, `backend/internal/api/finance_handlers.go`, `backend/internal/api/router.go`, `backend/internal/config/config.go`, `backend/cmd/server/main.go`, the test `NewServer` sites (inject `FakeProvider`)
- Extend: `backend/internal/api/finance_e2e_test.go`

- [ ] **Step 6.1:** `go get github.com/stripe/stripe-go/v82@latest` (from `backend/`).

- [ ] **Step 6.2: provider.go**:

```go
package finance

import "context"

// PaymentProvider abstracts the payment platform (Stripe). Slice 1 needs only the
// Connect-onboarding surface; later slices add CreateCheckoutSession /
// ExpireCheckoutSession / CreateRefund per the finance spec. Implementations:
// StripeProvider (stripe.go) and FakeProvider (fake.go — every automated test).
type PaymentProvider interface {
	// CreateAccount creates an Express connected account and returns its id.
	CreateAccount(ctx context.Context, municipalityName string) (string, error)
	// CreateAccountLink returns the Stripe-hosted onboarding URL for the account.
	CreateAccountLink(ctx context.Context, accountID, refreshURL, returnURL string) (string, error)
	// GetAccount fetches the account's onboarding/charge status.
	GetAccount(ctx context.Context, accountID string) (Account, error)
}

// Account is the subset of a connected account we track.
type Account struct {
	ID               string
	ChargesEnabled   bool
	DetailsSubmitted bool
}
```

- [ ] **Step 6.3: stripe.go**:

```go
package finance

import (
	"context"

	"github.com/stripe/stripe-go/v82"
	"github.com/stripe/stripe-go/v82/client"
)

// StripeProvider is the real PaymentProvider. The key may be a full secret key (sk_)
// or a restricted key (rk_) with Connect Accounts (write) + Account Links (write).
type StripeProvider struct{ api *client.API }

func NewStripeProvider(secretKey string) *StripeProvider {
	api := &client.API{}
	api.Init(secretKey, nil)
	return &StripeProvider{api: api}
}

func (p *StripeProvider) CreateAccount(ctx context.Context, municipalityName string) (string, error) {
	params := &stripe.AccountParams{
		Type:    stripe.String(string(stripe.AccountTypeExpress)),
		Country: stripe.String("US"),
		BusinessProfile: &stripe.AccountBusinessProfileParams{
			Name: stripe.String(municipalityName),
		},
		Capabilities: &stripe.AccountCapabilitiesParams{
			CardPayments: &stripe.AccountCapabilitiesCardPaymentsParams{Requested: stripe.Bool(true)},
			Transfers:    &stripe.AccountCapabilitiesTransfersParams{Requested: stripe.Bool(true)},
		},
	}
	params.Context = ctx
	acct, err := p.api.Accounts.New(params)
	if err != nil {
		return "", err
	}
	return acct.ID, nil
}

func (p *StripeProvider) CreateAccountLink(ctx context.Context, accountID, refreshURL, returnURL string) (string, error) {
	params := &stripe.AccountLinkParams{
		Account:    stripe.String(accountID),
		RefreshURL: stripe.String(refreshURL),
		ReturnURL:  stripe.String(returnURL),
		Type:       stripe.String("account_onboarding"),
	}
	params.Context = ctx
	link, err := p.api.AccountLinks.New(params)
	if err != nil {
		return "", err
	}
	return link.URL, nil
}

func (p *StripeProvider) GetAccount(ctx context.Context, accountID string) (Account, error) {
	params := &stripe.AccountParams{}
	params.Context = ctx
	acct, err := p.api.Accounts.GetByID(accountID, params)
	if err != nil {
		return Account{}, err
	}
	return Account{ID: acct.ID, ChargesEnabled: acct.ChargesEnabled, DetailsSubmitted: acct.DetailsSubmitted}, nil
}
```

  (If v82's API surface differs — e.g. `Accounts.GetByID` signature — adapt; run `go build` to verify against the fetched module, and check `stripe.AccountLinkTypeAccountOnboarding` exists as a constant to use instead of the literal.)

- [ ] **Step 6.4: fake.go**:

```go
package finance

import (
	"context"
	"fmt"
	"sync"
)

// FakeProvider is the test PaymentProvider: deterministic ids, in-memory accounts,
// mutable flags so tests can simulate onboarding completing.
type FakeProvider struct {
	mu       sync.Mutex
	n        int
	Accounts map[string]*Account
}

func NewFakeProvider() *FakeProvider { return &FakeProvider{Accounts: map[string]*Account{}} }

func (f *FakeProvider) CreateAccount(_ context.Context, _ string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.n++
	id := fmt.Sprintf("acct_fake%03d", f.n)
	f.Accounts[id] = &Account{ID: id}
	return id, nil
}

func (f *FakeProvider) CreateAccountLink(_ context.Context, accountID, _, returnURL string) (string, error) {
	return "https://connect.stripe.example/onboard/" + accountID + "?return=" + returnURL, nil
}

func (f *FakeProvider) GetAccount(_ context.Context, accountID string) (Account, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if a, ok := f.Accounts[accountID]; ok {
		return *a, nil
	}
	return Account{}, fmt.Errorf("fake: unknown account %s", accountID)
}

// SetFlags flips an account's onboarding flags (simulates Stripe-side completion).
func (f *FakeProvider) SetFlags(accountID string, charges, details bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if a, ok := f.Accounts[accountID]; ok {
		a.ChargesEnabled, a.DetailsSubmitted = charges, details
	}
}
```

- [ ] **Step 6.5: service connect/status** (append to service.go):

```go
// ConnectStatus is the Finances page's Stripe state.
type ConnectStatus struct {
	Configured       bool `json:"configured"`       // server has Stripe keys
	Connected        bool `json:"connected"`        // a connected account exists
	ChargesEnabled   bool `json:"chargesEnabled"`
	DetailsSubmitted bool `json:"detailsSubmitted"`
}

// Connect creates (once) the tenant's Express account and returns a fresh
// Stripe-hosted onboarding link. tenant_stripe_accounts is non-RLS (Queries()).
func (s *Service) Connect(ctx context.Context, tid uuid.UUID, municipalityName, refreshURL, returnURL string) (string, error) {
	if s.provider == nil {
		return "", ErrNotConfigured
	}
	q := s.store.Queries()
	row, err := q.GetStripeAccountForTenant(ctx, tid)
	accountID := ""
	switch {
	case err == nil:
		accountID = row.StripeAccountID
	case errors.Is(err, pgx.ErrNoRows):
		accountID, err = s.provider.CreateAccount(ctx, municipalityName)
		if err != nil {
			return "", err
		}
		if err := q.InsertStripeAccount(ctx, gen.InsertStripeAccountParams{TenantID: tid, StripeAccountID: accountID}); err != nil {
			return "", err
		}
	default:
		return "", err
	}
	return s.provider.CreateAccountLink(ctx, accountID, refreshURL, returnURL)
}

// Status reports the connection state, refreshing the stored flags from the provider
// (best-effort — a provider error returns the stored snapshot).
func (s *Service) Status(ctx context.Context, tid uuid.UUID) (ConnectStatus, error) {
	st := ConnectStatus{Configured: s.provider != nil}
	row, err := s.store.Queries().GetStripeAccountForTenant(ctx, tid)
	if errors.Is(err, pgx.ErrNoRows) {
		return st, nil
	}
	if err != nil {
		return st, err
	}
	st.Connected, st.ChargesEnabled, st.DetailsSubmitted = true, row.ChargesEnabled, row.DetailsSubmitted
	if s.provider != nil {
		if acct, e := s.provider.GetAccount(ctx, row.StripeAccountID); e == nil {
			st.ChargesEnabled, st.DetailsSubmitted = acct.ChargesEnabled, acct.DetailsSubmitted
			_ = s.store.Queries().UpdateStripeAccountStatus(ctx, gen.UpdateStripeAccountStatusParams{
				StripeAccountID: row.StripeAccountID, ChargesEnabled: acct.ChargesEnabled, DetailsSubmitted: acct.DetailsSubmitted,
			})
		}
	}
	return st, nil
}

// HandleAccountUpdated ingests an account.updated webhook event. Unknown account ids
// are a silent no-op (the webhook always 200-acks).
func (s *Service) HandleAccountUpdated(ctx context.Context, accountID string, chargesEnabled, detailsSubmitted bool) error {
	return s.store.Queries().UpdateStripeAccountStatus(ctx, gen.UpdateStripeAccountStatusParams{
		StripeAccountID: accountID, ChargesEnabled: chargesEnabled, DetailsSubmitted: detailsSubmitted,
	})
}
```

- [ ] **Step 6.6: OpenAPI + handlers + routes.** Schemas `FinanceStatus` (`required [configured, connected, chargesEnabled, detailsSubmitted]`, all booleans) and `ConnectResponse` (`required [url]`). Paths: `GET /admin/finance/status` (`getFinanceStatus` → 200 FinanceStatus) and `POST /admin/finance/connect` (`connectFinance` → 200 ConnectResponse; `"503": { description: payments not configured }`). `make generate`. Handler `ConnectFinance` builds the redirect URLs from the request host (`hostFrom(ctx)`):

```go
// webOrigin builds an absolute origin for redirect URLs. Dev hosts (*.localhost,
// with or without a port) are plain http; everything else https — mirrors how the
// auth/application email links treat hosts.
func webOrigin(host string) string {
	h := host
	if i := strings.Index(h, ":"); i >= 0 {
		h = h[:i]
	}
	if h == "localhost" || strings.HasSuffix(h, ".localhost") {
		return "http://" + host
	}
	return "https://" + host
}
```

  with `refresh := webOrigin(host) + "/admin/finances?connect=refresh"`, `return := ... + "?connect=return"`, tenant name from `tenancy.FromContext`. Map `finance.ErrNotConfigured` → 503. Routes under the admin group. `config.go`: add `StripeSecretKey`/`StripeWebhookSecret` fields loaded from `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET`. `main.go`:

```go
var paymentProvider finance.PaymentProvider
if cfg.StripeSecretKey != "" {
	paymentProvider = finance.NewStripeProvider(cfg.StripeSecretKey)
}
financesvc := finance.NewService(store, paymentProvider)
```

  and pass `cfg.StripeWebhookSecret` into `NewServer`. Swap the test call sites' provider from nil to a shared `finance.NewFakeProvider()` stored on the e2e `env`.

- [ ] **Step 6.7: e2e** (extend `finance_e2e_test.go`): status before connect → `{configured:true, connected:false}`; `POST /admin/finance/connect` → 200 with the fake URL AND a `tenant_stripe_accounts` row; second connect → same account id (no second row), fresh link; `env.fakeProvider.SetFlags(acct, true, true)` then status → both true AND the stored row updated; non-admin → 403. For not-configured: build one server with a nil provider (or a second env knob) and assert connect → 503, status.configured=false.

- [ ] **Step 6.8:** `go test ./... -timeout 300s` → PASS. Commit: `feat(finance): Stripe Connect onboarding (PaymentProvider, Express accounts, status)`.

---

### Task 7: Stripe webhook (`account.updated`)

**Files:**
- Create: `backend/internal/api/stripe_webhook_handler.go`, `backend/internal/api/stripe_webhook_e2e_test.go`
- Modify: `backend/internal/api/router.go`

- [ ] **Step 7.1: failing test.** `stripe_webhook_e2e_test.go`: helper that signs a payload with Stripe's scheme —

```go
func stripeSign(t *testing.T, secret string, payload []byte) string {
	t.Helper()
	ts := time.Now().Unix()
	mac := hmac.New(sha256.New, []byte(secret))
	fmt.Fprintf(mac, "%d.%s", ts, payload)
	return fmt.Sprintf("t=%d,v1=%s", ts, hex.EncodeToString(mac.Sum(nil)))
}
```

  Cases (POST `/api/v1/webhooks/stripe` with header `Stripe-Signature`): (1) valid `account.updated` for a connected account created via Task 6's flow → 200 and the row's flags updated; (2) bad signature → 401; (3) unknown account id → 200 (ack, no-op); (4) unrelated event type (`payout.paid`) → 200; (5) empty configured secret (a server built with `""`) → 503. Payload shape:

```json
{"id":"evt_1","type":"account.updated","account":"acct_fake001",
 "data":{"object":{"id":"acct_fake001","charges_enabled":true,"details_submitted":true}}}
```

  Run → FAIL (404: route not mounted).

- [ ] **Step 7.2: handler.** `stripe_webhook_handler.go`:

```go
package api

import (
	"encoding/json"
	"io"
	"log"
	"net/http"

	"github.com/stripe/stripe-go/v82/webhook"
)

// handleStripeWebhook ingests Stripe Connect events. Hand-mounted (not in the OpenAPI
// spec) at the /api/v1 top level: resolved by connected-account id, NOT tenant host, and
// CSRF-exempt via the /webhooks/ prefix — the Postmark-webhook pattern. Signature-
// verified with STRIPE_WEBHOOK_SECRET (empty ⇒ 503, never accept unauthenticated
// writes). Always 200-acks verified, well-formed events (even unknown accounts/types)
// so Stripe doesn't retry-storm; 5xx only on our own persistence failure.
func (s *Server) handleStripeWebhook(w http.ResponseWriter, r *http.Request) {
	if s.stripeWebhookSecret == "" {
		http.Error(w, "payments not configured", http.StatusServiceUnavailable)
		return
	}
	payload, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		http.Error(w, "bad payload", http.StatusBadRequest)
		return
	}
	event, err := webhook.ConstructEventWithOptions(payload, r.Header.Get("Stripe-Signature"),
		s.stripeWebhookSecret, webhook.ConstructEventOptions{IgnoreAPIVersionMismatch: true})
	if err != nil {
		http.Error(w, "bad signature", http.StatusUnauthorized)
		return
	}

	switch string(event.Type) {
	case "account.updated":
		var acct struct {
			ChargesEnabled   bool `json:"charges_enabled"`
			DetailsSubmitted bool `json:"details_submitted"`
		}
		if err := json.Unmarshal(event.Data.Raw, &acct); err != nil || event.Account == "" {
			w.WriteHeader(http.StatusOK) // malformed-but-signed: ack and ignore
			return
		}
		if err := s.finance.HandleAccountUpdated(r.Context(), event.Account, acct.ChargesEnabled, acct.DetailsSubmitted); err != nil {
			log.Printf("stripe webhook: account.updated %s: %v", event.Account, err)
			http.Error(w, "record failed", http.StatusInternalServerError) // let Stripe retry
			return
		}
	}
	w.WriteHeader(http.StatusOK)
}
```

  (`HandleAccountUpdated` on an unknown account id is a 0-row UPDATE — nil error — which gives the ack-and-ignore semantics for free. Verify `auth.CSRF` skips by the `/api/v1/webhooks/` prefix — it already does for Postmark.)

- [ ] **Step 7.3: route** (`router.go`, next to the Postmark line): `r.Post("/webhooks/stripe", server.handleStripeWebhook)`.

- [ ] **Step 7.4:** run the webhook test file, then the full suite → PASS. Commit: `feat(finance): Stripe webhook — signature-verified account.updated ingest`.

---

### Task 8: Web — `GLCodeSelect` + permit-type builder swap

**Files:**
- Create: `web/src/ui/GLCodeSelect.tsx`
- Modify: `web/src/pages/AdminPermitTypes.tsx`, `web/src/pages/AdminPermitTypes.test.tsx`

- [ ] **Step 8.1: the combobox.** `web/src/ui/GLCodeSelect.tsx` — self-contained find-or-create combobox. Contract: parent passes the loaded registry `codes`, the selected `value` (gl code **id** or null), `onChange(id, code)`, and `onCreate(code) => Promise<GLCode | null>` (the parent POSTs `/admin/gl-codes` so pages control flash/error handling). Behavior: a text input showing the selected code; typing filters `codes` (case-insensitive substring on code + description) into a listbox; clicking a row selects it; when no exact match exists, the last row is `Create "«text»"` which awaits `onCreate` then selects the result; Escape/blur closes. Accessible: input `role="combobox"` `aria-expanded`, list `role="listbox"`, rows `role="option"` — RTL drives it by role/text.

```tsx
import { useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";

type GLCode = components["schemas"]["GLCode"];

// Find-or-create combobox over the municipality's GL-code registry (spec decision 6/7:
// strict registry, creation inline — never a detour to the Finances page). Used by the
// permit-type builder, the convenience-fee form, and (later) manual invoice lines.
export function GLCodeSelect(props: {
  id: string;
  codes: GLCode[];
  value: string | null; // gl code id
  onChange: (id: string, code: string) => void;
  onCreate: (code: string) => Promise<GLCode | null>;
  error?: string;
}) {
  const selected = props.codes.find((c) => c.id === props.value) ?? null;
  const [text, setText] = useState(selected?.code ?? "");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Reflect an outside change of value (e.g. loading an existing permit type).
  useEffect(() => {
    setText(selected?.code ?? "");
  }, [selected?.code]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const q = text.trim().toLowerCase();
  const matches = props.codes.filter(
    (c) => c.active && (c.code.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)),
  );
  // Exact-match check runs over the VISIBLE matches (active only): typing an inactive
  // code exactly therefore shows the Create row, and the server upsert reactivates it —
  // never a dead end.
  const exact = matches.find((c) => c.code.toLowerCase() === q);

  async function create() {
    if (busy || !text.trim()) return;
    setBusy(true);
    const created = await props.onCreate(text.trim());
    setBusy(false);
    if (created) {
      props.onChange(created.id, created.code);
      setText(created.code);
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        id={props.id}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        className={`w-full rounded-md border px-3 py-2 text-sm ${props.error ? "border-red-400" : "border-slate-300"}`}
        placeholder="Search or create a GL code…"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && (
        <ul role="listbox" className="absolute z-20 mt-1 w-full max-h-56 overflow-auto rounded-md border border-slate-200 bg-white shadow-lg text-sm">
          {matches.map((c) => (
            <li key={c.id} role="option" aria-selected={c.id === props.value}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left hover:bg-slate-50"
                onClick={() => {
                  props.onChange(c.id, c.code);
                  setText(c.code);
                  setOpen(false);
                }}
              >
                <span className="font-medium">{c.code}</span>
                {c.description && <span className="text-slate-500"> — {c.description}</span>}
              </button>
            </li>
          ))}
          {!exact && text.trim() !== "" && (
            <li role="option" aria-selected={false}>
              <button type="button" className="w-full px-3 py-2 text-left text-emerald-700 hover:bg-emerald-50" disabled={busy} onClick={() => void create()}>
                {busy ? "Creating…" : `Create "${text.trim()}"`}
              </button>
            </li>
          )}
          {matches.length === 0 && text.trim() === "" && (
            <li className="px-3 py-2 text-slate-400">No GL codes yet — type to create one.</li>
          )}
        </ul>
      )}
    </div>
  );
}
```

- [ ] **Step 8.2: builder swap.** In `web/src/pages/AdminPermitTypes.tsx`: `Draft.glCode: string` → `glCodeId: string | null` (+ keep a `glCodeText` only if needed for display — the combobox owns display). Load the registry once alongside the permit types (`api.GET("/admin/gl-codes")` in `load()`); `toDraft`: `glCodeId: p.glCodeId`; validation L216 → `if (!draft.glCodeId) errs.glCode = "GL code is required.";`; body L286 → `glCodeId: draft.glCodeId`; the L455 `TextField` block becomes a labelled `GLCodeSelect` (`id="pt-glCode"` preserved for the scroll-to-error order) with `onCreate` POSTing `/admin/gl-codes` via `apiCall` (flash on failure, return the created row); list row L380 keeps `GL {p.glCode}` (the read DTO still carries the resolved text).

- [ ] **Step 8.3: tests.** Update `AdminPermitTypes.test.tsx`: fixture gains `glCodeId: "gl-1"` (keep `glCode: "4200-KAYAK"`); MSW handlers for `GET /admin/gl-codes` (returns `[{id:"gl-1",code:"4200-KAYAK",description:"",active:true}]`) and `POST /admin/gl-codes` (returns a new id for the created code); the L46 interaction becomes: type into the combobox, click `Create "4300-DOCK"`, assert the save body carries the returned id.

- [ ] **Step 8.4:** `pnpm --filter web test` → PASS (only this page's tests changed; charge-glCode fixtures elsewhere untouched). Commit: `feat(finance): GLCodeSelect find-or-create combobox; permit-type builder uses the registry`.

---

### Task 9: Web — `/admin/finances` page + nav + route metadata

**Files:**
- Create: `web/src/pages/AdminFinances.tsx`, `web/src/pages/AdminFinances.test.tsx`
- Modify: `web/src/App.tsx`, `web/src/pages/Harbor.tsx`, `backend/internal/webui/embed.go`

- [ ] **Step 9.1: failing test first.** `AdminFinances.test.tsx` (renderWithProviders + MSW, the house pattern — mirror `AdminProfileFields`' test if one exists, else `AdminPermitTypes.test.tsx`):
  - Renders the three sections ("Online payments", "GL codes", "Convenience fee") from mocked `GET /admin/finance/status` `{configured:true, connected:false,...}`, `GET /admin/gl-codes`, `GET /admin/finance-settings`.
  - Not-connected status shows a **Connect bank account** button; clicking it POSTs `/admin/finance/connect` (mock returns `{url:"https://connect.stripe.example/x"}`) — assert the POST fired (stub `window.location.assign`).
  - `configured:false` renders the "not configured" notice and no Connect button.
  - Connected+enabled status renders "Ready to accept payments".
  - GL section: rows render code+description; adding via the inline form POSTs and refreshes; toggling Active PUTs.
  - Convenience fee: switching to "Pass through to the payer" reveals percent/fixed/GL inputs; Save PUTs the converted values (`2.9` → `290` bp, `$0.30` → `30` cents) and flashes.

- [ ] **Step 9.2: the page.** `web/src/pages/AdminFinances.tsx` — follow `AdminProfileFields.tsx`'s skeleton exactly (`usePageTitle("Finances")`, `useFlash`, `useFormErrors`, `PageShell title="Finances" backLink={{to:"/",label:"Back to map"}} maxWidth="max-w-3xl"`; `apiCall` for every write). Three cards:
  1. **Online payments** — from `GET /admin/finance/status`: not `configured` → muted notice "Online payments aren't configured on the server yet." ; configured+not connected → explainer + `Button` "Connect bank account" → `POST /admin/finance/connect` → `window.location.assign(url)`; connected → status line ("Onboarding started — finish setting up with Stripe" with a Resume button [same connect POST], or "Ready to accept payments ✓" when `chargesEnabled`). Read `?connect=return|refresh` from the URL to re-fetch status on arrival back from Stripe.
  2. **GL codes** — table of registry rows (code · description · Active checkbox → PUT on toggle · inline edit of description on blur → PUT); an add-row (code + description inputs + Add button → POST, clears, reloads). 409 on rename → field error "That code already exists."
  3. **Convenience fee** — radio absorb/pass_through; when pass_through: percent input (display %, stored bp: `Math.round(parseFloat(v)*100)`), fixed input (display $, stored cents), and `GLCodeSelect` (reusing the registry list already loaded; `onCreate` POSTs). Save → `PUT /admin/finance-settings`; 400 → flash "Pass-through needs a GL code for the fee."

- [ ] **Step 9.3: wiring.** `App.tsx`: add the route next to `/admin/profile-fields` (L139's pattern): `<Route path="/admin/finances" element={<RequireAdmin><AdminFinances/></RequireAdmin>} />` (match the guard-wrapper idiom used by the sibling routes). `Harbor.tsx`: append `{ to: "/admin/finances", label: "Finances" }` to the **Setup** group (L41-47). `backend/internal/webui/embed.go` routeTable: `{[]string{"admin", "finances"}, "Finances", "Harbor administration — {M}."}`.

- [ ] **Step 9.4:** `pnpm --filter web test` → PASS; `pnpm --filter web build` → clean. Commit: `feat(finance): /admin/finances — Stripe status, GL registry, convenience fee`.

---

### Task 10: Docs + full gate

**Files:**
- Modify: `CLAUDE.md`, `README.md`

- [ ] **Step 10.1: CLAUDE.md.** Add a **"Finance — GL registry + Stripe Connect (Slice 1, built)"** section (place it near "Billing — charges ledger"): the gl_codes registry + FK swap (charges still snapshot text), finance_settings, tenant_stripe_accounts (non-RLS, webhook resolution), the `internal/finance` package + PaymentProvider (grows in slice 3), the endpoints, the webhook (+ that the live endpoint must listen to **Connected accounts** events), env vars (`STRIPE_SECRET_KEY` sk_ or rk_ [needs Connect Accounts/Account Links write], `STRIPE_WEBHOOK_SECRET`, both already set on Railway; unset ⇒ graceful not-configured), `/admin/finances`, GLCodeSelect, and the tests. Update the **Billing roadmap** bullet ("Stripe Connect onboarding" → done, slices 2-4 pending) and the router/permit-type sections' mention of glCode where inaccurate.
- [ ] **Step 10.2: README.** Add the two Stripe env vars to the backend env documentation with one line each + a "local Stripe testing" note (`stripe listen --forward-connect-to localhost:8080/api/v1/webhooks/stripe --forward-to <same>`; both vars empty = payments features hidden).
- [ ] **Step 10.3: the full gate.** `cd backend && go test ./... -timeout 300s` && `pnpm --filter web test` && `pnpm --filter web build`. All green, plus `grep -rn "glCode" web/src backend/queries` shows only intended survivors (Charge snapshot fields, the resolved read-side `glCode`).
- [ ] **Step 10.4: Commit** — `docs(finance): CLAUDE.md + README for slice 1 (GL registry, Connect onboarding)`.

---

## Out of scope for this plan (later slices per the spec)

Invoices (slice 2); checkout/cart/instant purchase/refunds + `ExpireCheckoutSession`/`CreateCheckoutSession`/`CreateRefund`/`VerifyWebhook` on the provider (slice 3); reports (slice 4); `permit_types.instant_purchase` (slice 3 — NOT added in 0061, YAGNI until the checkout exists); prod webhook-endpoint verification (Connected-accounts setting) — a manual/API step at slice-3 deploy time.
