# Mooring Swing-Circle Placement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A boater applying for a mooring picks a vessel, sees a draggable swing circle sized to its LOA, drags it around a field full of other boats' circles, and it recolors green only where it fits (block inside the field, circle clear of restricted areas and every neighbor's circle — the two-sided rule); submit re-validates authoritatively, grant stores the computed radius.

**Architecture:** Server is the source of truth for the swing radius (`R_m = LOA_m + swing_allowance_m`) and the two-sided placement check. `ValidateMooringPoint` gains a `candidate_radius` param; passing `0` is bit-identical to today (the restricted check keeps `ST_Intersects` and only OR-s the circle term when `R_c > 0`). Web draws circles with Turf.js; the public-map candidate marker + circle live in `MapView`, driven by props/callbacks from `Harbor`.

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate), PostGIS (SRID 4326, `::geography` meter distances); OpenAPI-first (oapi-codegen → `internal/api/gen.go`; openapi-typescript → `packages/core/src/generated/schema.ts`, both via `make generate`); React + Vite + TS + Tailwind + MapLibre GL JS + `@turf/turf` (new); Vitest + RTL + MSW.

**Spec:** `docs/superpowers/specs/2026-06-09-mooring-swing-circle-design.md`

**Setup note:** `make generate` requires `$(go env GOPATH)/bin` on PATH (oapi-codegen + sqlc + openapi-typescript). The integration tests use a real PostGIS — either Docker (testcontainers) or `HARBOR_TEST_DATABASE_URL` (this Mac: Docker Desktop is broken; use an external PostGIS 17/18 with PostGIS available, see the local-dev memory).

---

## File Structure

**Phase A — backend + contract:**
- `backend/migrations/0034_swing_circle.up.sql` / `.down.sql` — `harbor_settings.mooring_swing_allowance_m` + `permit_applications.vessel_id` + backfill assigned moorings' `reserved_radius_m`.
- `backend/internal/spatial/radius.go` (new) — pure `SwingRadiusM(loaFt, allowanceM) float64` + `feetToMeters`.
- `backend/internal/spatial/radius_test.go` (new) — unit test for the helper.
- `backend/queries/spatial.sql` — `ValidateMooringPoint` gains `candidate_radius`; `UpsertHarborSettings` + `GetHarborSettings` gain `mooring_swing_allowance_m`.
- `backend/queries/vessels.sql` — new `GetVesselForUser :one` (holder-scoped).
- `backend/queries/applications.sql` — `CreateAssignedMooring` + `AssignExistingMooring` gain `reserved_radius_m`; the apply insert gains `vessel_id`.
- `backend/internal/spatial/service.go` — `Validate` computes `R_c` (holder-scoped vessel/LOA) + returns `RadiusM`; `MapSettings` + `GetMap` carry `MooringSwingAllowanceM`; `UpsertSettings` threads the allowance.
- `backend/internal/applications/service.go` — `SubmitInput.VesselID`; resolve `R_c` before `ValidateMooringPoint`; store `vessel_id`; grant sets `reserved_radius_m`.
- `backend/internal/api/map_handlers.go` — `ValidateMooring` resolves vessel + returns `radiusM`.
- `backend/internal/api/harbor_admin_handlers.go` + `application_handlers.go` — thread the new fields.
- `openapi/openapi.yaml` — `ValidationResult.radiusM`, `ValidateRequest.vesselId`, `ApplyRequest.vesselId`, `MapSettings.mooringSwingAllowanceM`, `SettingsInput.mooringSwingAllowanceM`.
- `backend/internal/db/isolation_test.go` siblings — integration tests for the two-sided validation, backfill, grant radius, apply `vessel_id` + R_c, validate/apply e2e.
- `CLAUDE.md` — document the swing-circle model + the depth seam.

**Phase B — web:**
- `web/package.json` — add `@turf/turf`.
- `web/src/lib/circle.ts` (new) — `circlePolygon(lng, lat, radiusM): GeoJSON.Feature<Polygon>` (Turf wrapper) + unit test.
- `web/src/map/MapView.tsx` — `mooring-circles` layer in `applyData`; `candidate`/`onCandidateMove` props → draggable marker + candidate-circle layer.
- `web/src/pages/Harbor.tsx` — candidate state, vessel selection wiring, debounced validate carrying `vesselId`.
- `web/src/map/ApplyPanel.tsx` — vessel picker (`GET /vessels/mine`) for logged-in users; free-text fallback for anonymous; submit carries `vesselId`.
- `web/src/pages/ApplicationWorkspace.tsx` — swing circle + neighbor circles on the proposed pin.
- `web/src/pages/AdminHarbor.tsx` — `mooringSwingAllowanceM` in `saveSettings`.
- `web/src/map/ApplyPanel.test.tsx` (new) + `web/src/lib/circle.test.ts` (new) — Vitest.

---

# Phase A — Backend + Contract

**Phase A gate:** `cd backend && go test ./... -timeout 300s` green + `make generate` produces no diff beyond the intended schema additions.

---

### Task A1: SwingRadiusM pure helper

**Files:**
- Create: `backend/internal/spatial/radius.go`
- Test: `backend/internal/spatial/radius_test.go`

- [ ] **Step 1: Write the failing test**

```go
package spatial

import (
	"math"
	"testing"
)

func TestSwingRadiusM(t *testing.T) {
	cases := []struct {
		name        string
		loaFt       float64
		allowanceM  float64
		want        float64
	}{
		// 30 ft × 0.3048 = 9.144 m + 5 m allowance = 14.144 m (≈ today's flat 15 m)
		{"thirty foot default allowance", 30, 5, 9.144 + 5},
		{"zero loa", 0, 5, 5},
		{"zero allowance", 40, 0, 40 * 0.3048},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := SwingRadiusM(c.loaFt, c.allowanceM)
			if math.Abs(got-c.want) > 1e-9 {
				t.Fatalf("SwingRadiusM(%v,%v) = %v, want %v", c.loaFt, c.allowanceM, got, c.want)
			}
		})
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && go test ./internal/spatial/ -run TestSwingRadiusM -v`
Expected: FAIL (compile error — `SwingRadiusM` undefined).

- [ ] **Step 3: Write minimal implementation**

```go
package spatial

// feetToMeters is the international-foot conversion (exact).
const feetToMeters = 0.3048

// SwingRadiusM computes a vessel's mooring swing-circle radius in meters:
// R = LOA(m) + swing_allowance(m). The block is the circle center, the boat's far
// end the edge. allowanceM is the per-harbor rode/chain horizontal reach (a
// harbor_settings knob). This is the server source of truth for the radius; the
// client only previews. (Depth-aware swing — sqrt(rode^2 - depth^2) + LOA — is a
// future Slice-2 extension once depth data exists.)
func SwingRadiusM(loaFt, allowanceM float64) float64 {
	return loaFt*feetToMeters + allowanceM
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && go test ./internal/spatial/ -run TestSwingRadiusM -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/spatial/radius.go backend/internal/spatial/radius_test.go
git commit -m "feat(spatial): add SwingRadiusM swing-circle radius helper"
```

---

### Task A2: Migration 0034 — allowance column + vessel_id + backfill

**Files:**
- Create: `backend/migrations/0034_swing_circle.up.sql`
- Create: `backend/migrations/0034_swing_circle.down.sql`
- Test: `backend/internal/db/migrate_swing_circle_test.go` (new — down-reversibility + backfill)

Reference the existing 0033 DO-block per-tenant pattern (`backend/migrations/0033_backfill_vessel_types.up.sql`). Latest migration before this is 0033 → this is **0034**.

- [ ] **Step 1: Write the up migration**

```sql
-- 0034_swing_circle.up.sql
-- Swing-circle placement: a per-harbor rode/chain allowance feeds the swing radius
-- (R = LOA_m + allowance_m), the apply flow links the chosen vessel, and existing
-- assigned moorings are backfilled to accurate per-boat radii.

ALTER TABLE harbor_settings
  ADD COLUMN mooring_swing_allowance_m double precision NOT NULL DEFAULT 5;

ALTER TABLE permit_applications
  ADD COLUMN vessel_id uuid REFERENCES vessels(id) ON DELETE SET NULL;

-- Backfill: assigned moorings missing a radius but carrying a snapshotted LOA get a
-- computed radius (LOA_m + their tenant's allowance), so the field shows accurate
-- circles immediately. Null-LOA moorings stay null (render at the tenant default).
-- Idempotent: re-running only touches still-null radii. Per-tenant DO block mirrors 0033.
DO $swing$
DECLARE
    t          record;
    allowance  double precision;
BEGIN
    FOR t IN SELECT id FROM tenants LOOP
        SELECT COALESCE(MAX(mooring_swing_allowance_m), 5)
          INTO allowance
          FROM harbor_settings WHERE tenant_id = t.id;
        UPDATE moorings
           SET reserved_radius_m = vessel_loa_ft * 0.3048 + allowance
         WHERE tenant_id = t.id
           AND status = 'assigned'
           AND reserved_radius_m IS NULL
           AND vessel_loa_ft IS NOT NULL;
    END LOOP;
END
$swing$;
```

- [ ] **Step 2: Write the down migration**

```sql
-- 0034_swing_circle.down.sql
-- Reverses 0034. The backfilled reserved_radius_m values are intentionally NOT
-- un-set (we can't distinguish backfilled from hand-edited rows; leaving them is
-- harmless — they just render accurate circles). Only the schema additions reverse.
ALTER TABLE permit_applications DROP COLUMN IF EXISTS vessel_id;
ALTER TABLE harbor_settings DROP COLUMN IF EXISTS mooring_swing_allowance_m;
```

- [ ] **Step 3: Write the failing test (down-reversibility + backfill)**

Mirror the existing migration-test style (use `internal/testutil` to get a PostGIS DB; apply all migrations, then assert). Find the existing backfill/migration test (`backend/internal/platform/seed_mooring_test.go` `TestMigrationBackfillsGrantedPermits`) for the harness pattern.

```go
package db_test

// TestMigration0034BackfillsMooringRadii applies all migrations against a fresh DB,
// seeds a tenant + an assigned mooring with a snapshotted LOA but null radius, and
// asserts the backfill computed reserved_radius_m = LOA*0.3048 + allowance. Also
// exercises down→up reversibility (the column round-trips).
//
// Implementer: follow the testutil setup used by internal/db/isolation_test.go.
// Seed via the superuser/migration path (not harbor_app) so you can INSERT a tenant +
// mooring directly; assert reserved_radius_m ≈ loaFt*0.3048 + 5 within 1e-6.
```

- [ ] **Step 4: Run — verify it fails, then passes after migrate**

Run: `cd backend && go test ./internal/db/ -run TestMigration0034 -v`
Expected: FAIL before the migration files exist / are wired; PASS once 0034 is embedded (migrations are `go:embed`-ed — no registration step, just the files).

- [ ] **Step 5: Verify the full migrate up/down cycle**

Run (against the test DB or local): apply up, then down, then up again — no error. The existing migration runner test (if any) covers ordering; otherwise rely on the runner in `internal/db`.

- [ ] **Step 6: Commit**

```bash
git add backend/migrations/0034_swing_circle.up.sql backend/migrations/0034_swing_circle.down.sql backend/internal/db/migrate_swing_circle_test.go
git commit -m "feat(db): migration 0034 — swing allowance, vessel_id, backfill mooring radii"
```

---

### Task A3: Two-sided ValidateMooringPoint (candidate_radius)

**Files:**
- Modify: `backend/queries/spatial.sql:105-117` (`ValidateMooringPoint`)
- Regenerate: `backend/internal/db/gen/spatial.sql.go` (via `sqlc generate` / `make generate`)
- Test: `backend/internal/spatial/validate_radius_test.go` (new integration test)

The bit-exact rule (spec §3): keep `ST_Intersects` as the restricted point gate, OR-in the geography circle term **only when `candidate_radius > 0`**; the mooring (rule 3) term adds `R_c` to the existing radius (already `::geography ST_DWithin`, exact at `R_c=0`).

- [ ] **Step 1: Write the failing integration test FIRST**

Mirror the cross-tenant isolation test harness (`backend/internal/db/isolation_test.go`) — get a tenant-scoped `*gen.Queries` via `store.WithTenantTx`. Seed a mooring field, a restricted area, and an existing mooring with a known `reserved_radius_m`. Assert:

```go
// TestValidateMooringPointTwoSided (real PostGIS, RLS-scoped):
//  a) radius=0 reduces to today's behavior — a point just outside an existing mooring's
//     reserved radius is NOT too_close; a point inside it IS (regression guard).
//  b) two boats whose CIRCLES overlap but whose CENTERS are far enough that a 0-radius
//     check would pass → candidate_radius>0 makes too_close=true.
//  c) a candidate circle that pokes into a restricted area (block outside it) →
//     in_restricted=true only when radius>0; radius=0 leaves in_restricted=false
//     (the ST_Intersects gate, bit-identical to today).
//  d) block outside every field → in_mooring_field=false regardless of radius.
//  e) a spot that fits among neighbors with radius>0 → all three false.
```

Use coordinates in a small metric-friendly area; compute expected meter distances with `::geography` semantics. Keep the seed minimal and deterministic.

- [ ] **Step 2: Run — verify it fails to compile**

Run: `cd backend && go test ./internal/spatial/ -run TestValidateMooringPointTwoSided -v`
Expected: FAIL (the query/param signature doesn't accept a radius yet).

- [ ] **Step 3: Update the SQL query**

```sql
-- name: ValidateMooringPoint :one
-- Authoritative placement check. The MOORING FIELD is the placement gate: a point is
-- placeable iff inside some field, the block (and, when sized, its swing circle) clears
-- every restricted area, and the candidate's swing circle doesn't overlap any existing
-- mooring's circle. candidate_radius is the applicant's swing radius in meters (0 = the
-- legacy point-only check; passing 0 is bit-identical to the pre-swing-circle behavior —
-- the restricted check keeps the planar ST_Intersects gate and only OR-s the geography
-- circle term when radius>0). RLS scopes all tables to the tenant.
WITH p AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(point)), 4326) AS geom),
     s AS (SELECT COALESCE(MAX(default_reserved_radius_m), 15) AS def FROM harbor_settings)
SELECT
  COALESCE((SELECT bool_or(ST_Covers(f.geom, p.geom)) FROM mooring_fields f, p), false)::boolean AS in_mooring_field,
  COALESCE((SELECT bool_or(
      ST_Intersects(r.geom, p.geom)
      OR (sqlc.arg(candidate_radius)::float8 > 0
          AND ST_DWithin(r.geom::geography, p.geom::geography, sqlc.arg(candidate_radius)::float8))
    ) FROM restricted_areas r, p), false)::boolean AS in_restricted,
  COALESCE((SELECT bool_or(ST_DWithin(m.geom::geography, p.geom::geography,
            sqlc.arg(candidate_radius)::float8 + COALESCE(m.reserved_radius_m, (SELECT def FROM s))))
            FROM moorings m, p), false)::boolean AS too_close
```

(Use the same `sqlc.arg(candidate_radius)` name in all three places — sqlc dedupes to a single param.)

- [ ] **Step 4: Regenerate sqlc**

Run: `cd backend && PATH="$(go env GOPATH)/bin:$PATH" make generate` (or `sqlc generate` from `backend/`).
Expected: `ValidateMooringPointParams{ Point string; CandidateRadius float64 }` now exists; `ValidateMooringPoint(ctx, params)` takes the struct. NOTE: this breaks **FOUR** call sites (the package won't compile, and the A3 Step 6 gate can't even build until they're fixed):
- `backend/internal/spatial/service.go:43` (the `Validate` method — rewired in A4)
- `backend/internal/applications/service.go:256` (submit — wired in A5)
- `backend/internal/applications/service.go:523` (the **propose** flow — wired in A5)
- `backend/internal/applications/service.go:664` (grant `transition` — wired in A5)

For now make all four compile by passing `gen.ValidateMooringPointParams{Point: <the existing point arg>, CandidateRadius: 0}` (radius 0 preserves today's exact behavior); A4/A5 replace the `0` with the real R_c.

- [ ] **Step 5: Run the test — verify it passes**

Run: `cd backend && go test ./internal/spatial/ -run TestValidateMooringPointTwoSided -v`
Expected: PASS.

- [ ] **Step 6: Run the existing isolation + spatial tests (no regression)**

Run: `cd backend && go test ./internal/db/ ./internal/spatial/ -timeout 300s`
Expected: PASS (the radius=0 callers are unchanged in behavior).

- [ ] **Step 7: Commit**

```bash
git add backend/queries/spatial.sql backend/internal/db/gen/ backend/internal/spatial/validate_radius_test.go backend/internal/spatial/service.go backend/internal/applications/service.go
git commit -m "feat(spatial): two-sided ValidateMooringPoint with candidate_radius (radius=0 bit-identical)"
```

---

### Task A4: Holder-scoped GetVesselForUser + spatial service computes radiusM

**Files:**
- Modify: `backend/queries/vessels.sql` (add `GetVesselForUser`)
- Regenerate: `backend/internal/db/gen/vessels.sql.go`
- Modify: `backend/internal/spatial/service.go` (`Validate` signature + `RadiusM`; `MapSettings`/`GetMap`/`UpsertSettings` allowance)
- Modify: `backend/queries/spatial.sql` (`UpsertHarborSettings` + `GetHarborSettings` allowance)
- Test: `backend/internal/spatial/service.go` callers' tests

- [ ] **Step 1: Add the holder-scoped vessel query**

```sql
-- name: GetVesselForUser :one
-- Holder-scoped read: a vessel is readable only by its owner. Used by the apply flow
-- to resolve the chosen vessel's LOA (so one tenant user can't read another's vessel).
SELECT id, user_id, vessel_type_id, name, length_ft, commercial, insurance_policy_id, field_values, created_at
FROM vessels WHERE id = $1 AND user_id = $2;
```

- [ ] **Step 2: Add allowance to harbor_settings queries**

In `UpsertHarborSettings` add `mooring_swing_allowance_m` (a new positional/`sqlc.arg` param) to the INSERT column list, the VALUES, and the `ON CONFLICT DO UPDATE SET`. In `GetHarborSettings` ensure the SELECT returns `mooring_swing_allowance_m` (if it's `SELECT *` it already will after the migration; if columns are explicit, add it).

- [ ] **Step 3: Regenerate sqlc + write the failing service test**

Run: `cd backend && make generate`.

Then update `internal/spatial/service.go`:
- `ValidationResult` gains `RadiusM *float64` (omitted/nil when no vessel).
- `Validate` gains parameters to resolve the radius: change signature to `Validate(ctx, tenantID uuid.UUID, pointGeoJSON string, vesselID *uuid.UUID, actingUserID *uuid.UUID) (ValidationResult, error)`. Inside the tx: if `vesselID != nil && actingUserID != nil`, `q.GetVesselForUser(...)` → `loa := v.LengthFt`; read the tenant allowance (`GetHarborSettings`, default 5 if absent); `R_c := SwingRadiusM(loa, allowance)`; set `res.RadiusM = &R_c`. Pass `CandidateRadius: rc` (0 when nil) into `ValidateMooringPoint`.
- `MapSettings` gains `MooringSwingAllowanceM float64` (json `mooringSwingAllowanceM`); `GetMap` reads it from `GetHarborSettings` (default 5).
- `UpsertSettings` gains an `allowanceM float64` param threaded to the query.

Write/extend a service-level test that calls `Validate` with a seeded vessel and asserts `RadiusM` is set + the two-sided result; and with `vesselID=nil` asserts `RadiusM==nil` and behavior == today.

- [ ] **Step 4: Run — verify pass**

Run: `cd backend && go test ./internal/spatial/ -timeout 300s -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/queries/ backend/internal/db/gen/ backend/internal/spatial/
git commit -m "feat(spatial): holder-scoped vessel LOA → radiusM in Validate; expose swing allowance"
```

---

### Task A5: Submit resolves R_c + stores vessel_id; grant sets reserved_radius_m

**Files:**
- Modify: `backend/internal/applications/service.go` (`SubmitInput.VesselID`; resolve R_c before validate; store `vessel_id`; grant radius)
- Modify: `backend/queries/applications.sql` (apply insert `vessel_id`; `CreateAssignedMooring`/`AssignExistingMooring` `reserved_radius_m`)
- Regenerate: `backend/internal/db/gen/applications.sql.go`
- Test: `backend/internal/applications/*_e2e_test.go` (extend the apply e2e)

- [ ] **Step 1: Write the failing e2e test**

Extend the apply e2e (find `TestPermitApplyE2E` / the mooring apply test) to:
- create a tenant user + a vessel (LOA 40 ft) for them,
- submit a mooring `point` application with `VesselID` set (NO free-text vessel name/type),
- assert the application row stored `vessel_id`, AND that the application's **snapshot `vessel_name`/`vessel_type`/`vessel_loa_ft` were populated from the chosen vessel** (not left blank — see Step 3), and that `ValidateMooringPoint` was called with `R_c = SwingRadiusM(40, allowance)` (assert indirectly: place the point so it's valid at R_c but a second mooring's circle would reject a too-close point → drives the two-sided path),
- grant it, then assert the created mooring's `reserved_radius_m ≈ SwingRadiusM(40, allowance)` **and** its `vessel_name`/`vessel_type` match the chosen vessel.
- **Propose/grant R_c assertion (mandatory):** place a point that is valid at radius 0 but rejected at the application's R_c, and assert the **propose** flow (`Propose`) and the **grant** flow each reject it (`ErrInvalidPlacement`) — proving both pass R_c into their own `ValidateMooringPoint` call, not radius 0.
- **Holder-scoping assertion (mandatory):** submitting with a `VesselID` that belongs to a *different* user must NOT use that vessel's LOA. Assert the resulting R_c is computed from the caller's own free-text `VesselLoaFt` (else 0) and **never equals** `SwingRadiusM(otherVesselLOA, allowance)`. (Semantics: `GetVesselForUser` is `WHERE id=$1 AND user_id=$2`; a foreign id → `pgx.ErrNoRows` → fall back to free-text LOA, else R_c=0.)

- [ ] **Step 2: Run — verify it fails to compile (`VesselID` missing)**

Run: `cd backend && go test ./internal/applications/ -run TestPermitApplyE2E -v`
Expected: FAIL.

- [ ] **Step 3: Implement**

- Add `VesselID *uuid.UUID` to `SubmitInput`.
- In `Submit`, in the `KindPoint` arm (and before the `ValidateMooringPoint` call), resolve the vessel: if `in.VesselID != nil && in.AuthedUserID != nil`, `q.GetVesselForUser(ctx, {ID:*in.VesselID, UserID:*in.AuthedUserID})` → on success **snapshot from the vessel** so a picker selection matches today's free-text behavior: set `in.VesselLoaFt = &v.LengthFt` (when not already provided), and populate `in.VesselName = v.Name` + `in.VesselType` (the vessel's type name) **when those free-text fields are empty** (the picker user typed nothing). On `pgx.ErrNoRows` (unknown / foreign-owned id) fall back to the existing free-text fields — do NOT use a foreign vessel's data. Compute allowance via `GetHarborSettings` (default 5). `rc := 0.0` unless an LOA is in hand → `SwingRadiusM(loa, allowance)`. Call `q.ValidateMooringPoint(ctx, gen.ValidateMooringPointParams{Point: *in.Point, CandidateRadius: rc})`.
- Add `vessel_id` to the apply insert (the `CreateApplication`/`SubmitParams` query) — `sqlc.narg(vessel_id)`; set from `in.VesselID`.
- **Grant `transition`** (`spatialMooring`/`KindPoint` arm, service.go:664): (a) compute `radius := SwingRadiusM(derefF(app.VesselLoaFt), allowance)` (allowance from `GetHarborSettings`; LOA nil → leave radius nil) and (b) **pass that radius into this arm's own `ValidateMooringPoint(ctx, gen.ValidateMooringPointParams{Point: finalPoint, CandidateRadius: radius})`** (the HM's placement obeys the same two-sided rule), then (c) pass `radius` to `CreateAssignedMooring` (new `sqlc.narg(reserved_radius_m)`) and `AssignExistingMooring` (claim path). Update both queries to set `reserved_radius_m = sqlc.narg(reserved_radius_m)`.
- **Propose flow** (service.go:523): pass the application's R_c into its `ValidateMooringPoint` call too — compute `radius` the SAME way as grant (nil LOA → radius 0, not `allowance`; i.e. guard `app.VesselLoaFt != nil` before `SwingRadiusM`) and pass `CandidateRadius: radius` so the HM's proposed point is checked against the same circle. (Keeping propose + grant identical for the null-LOA case avoids a surprise 5 m circle on legacy applications.)

Add a small helper for the allowance read (e.g. `tenantAllowance(ctx, q) float64` → `GetHarborSettings`, default 5) since submit, propose, and grant all need it — DRY (convention #15).

- [ ] **Step 4: Regenerate + run**

Run: `cd backend && make generate && go test ./internal/applications/ -timeout 300s -v`
Expected: PASS.

- [ ] **Step 5: Full backend gate**

Run: `cd backend && go test ./... -timeout 300s`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/applications/ backend/queries/applications.sql backend/internal/db/gen/
git commit -m "feat(applications): resolve swing R_c at submit, store vessel_id, set reserved_radius_m on grant"
```

---

### Task A6: OpenAPI additions + handlers thread the new fields

**Files:**
- Modify: `openapi/openapi.yaml` (`ValidationResult.radiusM`, `ValidateRequest.vesselId`, `ApplyRequest.vesselId`, `MapSettings.mooringSwingAllowanceM`, `SettingsInput.mooringSwingAllowanceM`)
- Regenerate: `backend/internal/api/gen.go` + `packages/core/src/generated/schema.ts` (via `make generate`)
- Modify: `backend/internal/api/map_handlers.go` (`ValidateMooring` resolves vessel + returns `radiusM`)
- Modify: `backend/internal/api/harbor_admin_handlers.go` (`PutHarborSettings` threads allowance)
- Modify: `backend/internal/api/application_handlers.go` (`Apply` maps `vesselId` → `SubmitInput.VesselID`)
- Test: `backend/internal/api/*` handler/e2e test for `/moorings/validate` returning `radiusM`

- [ ] **Step 1: Edit the OpenAPI spec (all additive)**

- `ValidationResult`: add `radiusM: { type: number, description: "Computed swing-circle radius (m); omitted when no vessel/radius." }` (NOT in `required`).
- `ValidateRequest`: add `vesselId: { type: string, format: uuid, nullable: true }`.
- `ApplyRequest`: add `vesselId: { type: string, format: uuid, nullable: true }`.
- `MapSettings`: add `mooringSwingAllowanceM: { type: number }` (output; document default 5).
- `SettingsInput`: add `mooringSwingAllowanceM: { type: number }` (the PUT /admin/harbor/settings body; optional with a server default).

- [ ] **Step 2: Regenerate**

Run: `cd backend && PATH="$(go env GOPATH)/bin:$PATH" make generate`
Expected: `gen.go` `ValidationResult` gains `RadiusM *float32`; `ValidateRequest`/`ApplyRequest` gain `VesselId *openapi_types.UUID`; `MapSettings`/`SettingsInput` gain `MooringSwingAllowanceM`. TS `schema.ts` mirrors. Verify no unintended diff.

- [ ] **Step 3: Write the failing handler test**

`/moorings/validate` with a `vesselId` returns `radiusM` and the two-sided `valid`/`reasons`. (Use the api test harness; seed a tenant + vessel.) Assert `radiusM != nil`. A no-vessel call returns `radiusM == nil`.

- [ ] **Step 4: Implement the handler wiring**

- `ValidateMooring`: pull the acting user (`auth.IdentityFrom(ctx)` when `RealmTenant`), pass `req.Body.VesselId` + the user id into `s.spatial.Validate(...)`; set `RadiusM` on the response from `res.RadiusM`.
- `PutHarborSettings`: thread `b.MooringSwingAllowanceM` into `UpsertSettings`. **`UpsertHarborSettings` is a full overwrite** (`ON CONFLICT DO UPDATE SET` rewrites every column), and `mooring_swing_allowance_m` is `NOT NULL` — so the handler MUST coerce a nil/omitted value to a real default (`5`) before threading it, or the upsert would error / write a bad value for any client that doesn't send the field. Make `SettingsInput.mooringSwingAllowanceM` a pointer (`*float32`) and coerce `nil → 5` in the handler (same robustness the spec wants; the B6 web side always sends the current value, but the server must not assume that). This mirrors how `defaultReservedRadiusM` is already always supplied.
- `Apply`: `in.VesselID = (*uuid.UUID)(b.VesselId)`.

- [ ] **Step 5: Run the api gate**

Run: `cd backend && go test ./internal/api/ -timeout 300s -v`
Expected: PASS.

- [ ] **Step 6: Full backend gate + clean generate**

Run: `cd backend && go test ./... -timeout 300s` and confirm `make generate` leaves no diff.
Expected: PASS, clean.

- [ ] **Step 7: Commit**

```bash
git add openapi/openapi.yaml backend/internal/api/ packages/core/src/generated/
git commit -m "feat(api): validate returns radiusM; vesselId on validate/apply; swing allowance on settings"
```

---

### Task A7: Update CLAUDE.md (Phase A — backend/contract)

**Files:**
- Modify: `CLAUDE.md` (Geospatial + Applications sections)

- [ ] **Step 1: Document the model**

Add to the Geospatial section: the swing-radius formula `R_m = LOA_m + swing_allowance_m`, the new `harbor_settings.mooring_swing_allowance_m` (default 5), the two-sided `ValidateMooringPoint(point, candidate_radius)` rule with the bit-exact radius=0 guarantee, grant setting `reserved_radius_m`, `permit_applications.vessel_id`, the holder-scoped `GetVesselForUser`, the new OpenAPI fields, and the **depth/draft = Slice 2 seam** (vessel_id link ready). Note migration 0034 + the backfill. Per convention #12 this lands in the same change.

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: document swing-circle model (Phase A) in CLAUDE.md"
```

---

# Phase B — Web

**Phase B gate:** `pnpm --filter web test` + `pnpm --filter web build` green.

---

### Task B1: Add @turf/turf + circlePolygon helper

**Files:**
- Modify: `web/package.json` (add `@turf/turf`)
- Create: `web/src/lib/circle.ts`
- Test: `web/src/lib/circle.test.ts`

- [ ] **Step 1: Add the dependency**

Run: `pnpm --filter web add @turf/turf`
(Workspace add; confirm it lands in `web/package.json` dependencies.)

- [ ] **Step 2: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { circlePolygon } from "./circle";

describe("circlePolygon", () => {
  it("returns a closed Polygon feature centered near the point", () => {
    const f = circlePolygon(-70.5, 42.3, 50);
    expect(f.geometry.type).toBe("Polygon");
    const ring = f.geometry.coordinates[0];
    // closed ring
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    // all vertices are within ~roughly the radius in degrees (sanity, not exact)
    expect(ring.length).toBeGreaterThan(8);
  });

  it("returns null/empty for a non-positive radius", () => {
    expect(circlePolygon(-70.5, 42.3, 0)).toBeNull();
  });
});
```

- [ ] **Step 3: Implement**

```ts
import { circle } from "@turf/turf";

// circlePolygon builds a GeoJSON Polygon approximating a swing circle of radiusM
// meters around (lng, lat), for rendering on MapLibre. Returns null for a
// non-positive radius (nothing to draw). Server is the source of truth for the
// radius value; this only draws it.
export function circlePolygon(
  lng: number,
  lat: number,
  radiusM: number,
): GeoJSON.Feature<GeoJSON.Polygon> | null {
  if (!(radiusM > 0)) return null;
  return circle([lng, lat], radiusM / 1000, { units: "kilometers", steps: 48 });
}
```

- [ ] **Step 4: Run — verify pass**

Run: `pnpm --filter web test -- circle`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/package.json pnpm-lock.yaml web/src/lib/circle.ts web/src/lib/circle.test.ts
git commit -m "feat(web): add @turf/turf + circlePolygon swing-circle helper"
```

---

### Task B2: mooring-circles layer in MapView.applyData

**Files:**
- Modify: `web/src/map/MapView.tsx` (`applyData` adds a faint `mooring-circles` polygon layer)

- [ ] **Step 1: Implement the neighbor-circles layer**

In `applyData`, build a FeatureCollection of `circlePolygon` from each mooring feature's geometry + `reservedRadiusM ?? settings.defaultReservedRadiusM`, and add a faint fill/line layer **below** `moorings-pt`. Use `upsertSource` like the existing layers. (`data.moorings` is a FeatureCollection; map its features → circles, dropping any with non-positive radius.)

```ts
// Swing circles for existing moorings (faint) — so the boater sees the field "full".
const def = data.settings.defaultReservedRadiusM ?? 15;
const circleFeatures = asFC(data.moorings).features
  .map((mf) => {
    const c = (mf.geometry as GeoJSON.Point)?.coordinates;
    if (!c) return null;
    const r = (mf.properties?.reservedRadiusM as number | undefined) ?? def;
    return circlePolygon(c[0], c[1], r);
  })
  .filter(Boolean) as GeoJSON.Feature[];
upsertSource(map, "mooring-circles", { type: "FeatureCollection", features: circleFeatures });
if (!map.getLayer("mooring-circles-fill"))
  map.addLayer(
    { id: "mooring-circles-fill", type: "fill", source: "mooring-circles", paint: { "fill-color": brand, "fill-opacity": 0.08 } },
    "moorings-pt", // beneath the points
  );
if (!map.getLayer("mooring-circles-line"))
  map.addLayer(
    { id: "mooring-circles-line", type: "line", source: "mooring-circles", paint: { "line-color": brand, "line-opacity": 0.25, "line-width": 1 } },
    "moorings-pt",
  );
```

Import `circlePolygon` from `../lib/circle`. **`renderHarborLayers` (the export used by `ApplicationWorkspace`) delegates to `applyData`** (MapView.tsx) — so adding the circles inside `applyData` here makes the neighbor circles appear in the workspace automatically. B5 therefore does NOT re-add neighbor circles; it only adds the candidate/proposed circle.

- [ ] **Step 2: Verify build + existing map tests**

Run: `pnpm --filter web build` and `pnpm --filter web test`
Expected: build OK; tests still green (no map test asserts layer internals — the carve-out).

- [ ] **Step 3: Commit**

```bash
git add web/src/map/MapView.tsx
git commit -m "feat(web): render existing moorings' swing circles on the map"
```

---

### Task B3: MapView draggable candidate + live recolor

**Files:**
- Modify: `web/src/map/MapView.tsx` (`candidate`/`onCandidateMove` props → draggable marker + candidate-circle layer)
- Modify: `web/src/pages/Harbor.tsx` (candidate state, debounced validate with `vesselId`, pass props)

- [ ] **Step 1: Add the MapView props + marker/circle**

Extend `MapView` props: `candidate?: { lng: number; lat: number; radiusM?: number; valid?: boolean } | null; onCandidateMove?: (lng: number, lat: number) => void`. Keep them in refs (like `onPickRef`). On `candidate` change: create/update a single `maplibregl.Marker({ draggable: true })` at the candidate position (color from `valid`: green `#16a34a` / red `#dc2626` / brand when unknown); on `dragend` call `onCandidateMove(ll.lng, ll.lat)`. Maintain a `candidate-circle` source/layer (`circlePolygon(lng, lat, radiusM)`), recolored by `valid`. Mirror the `ApplicationWorkspace` marker pattern (`new maplibregl.Marker({ draggable: true }).setLngLat(...).addTo(map)` + `m.on("dragend", ...)`), but driven by props so React owns the state.

Clean up the marker/source on unmount + when `candidate` becomes null.

- [ ] **Step 2: Wire Harbor.tsx**

`Harbor` already has `pick` state + `onPick`. Add: when a `point` is picked, store it as the candidate; the existing `onPick`/validate already POSTs `/moorings/validate` — extend that body to include `vesselId` (from the selected vessel, lifted into `Harbor` or passed up from `ApplyPanel` — see B4) and read `radiusM` from the response into the candidate. Add `onCandidateMove` → update candidate position + re-run the debounced validate. Pass `candidate` + `onCandidateMove` to `MapView`. Keep `ApplyPanel` as the overlay.

- [ ] **Step 3: Build + test**

Run: `pnpm --filter web build && pnpm --filter web test`
Expected: PASS (drag is the manual-smoke carve-out; no jsdom assertion on it).

- [ ] **Step 4: Commit**

```bash
git add web/src/map/MapView.tsx web/src/pages/Harbor.tsx
git commit -m "feat(web): draggable swing-circle candidate on the public map with live recolor"
```

---

### Task B4: ApplyPanel vessel picker

**Files:**
- Modify: `web/src/map/ApplyPanel.tsx` (vessel picker for logged-in; free-text for anonymous; submit carries `vesselId`)
- Test: `web/src/map/ApplyPanel.test.tsx` (new)

- [ ] **Step 1: Write the failing test**

```tsx
// renders with a logged-in user (defaultMe) + MSW GET /vessels/mine returning two vessels;
// asserts the picker lists them; selecting one + submitting POSTs /applications with the
// vesselId. A separate case: anonymous (loggedOutMeHandler) shows the free-text vessel
// fields + an email input, and submit carries vessel.{name,type,loaFt} (no vesselId).
```

Mirror `web/src/pages/Apply.test.tsx` (MSW `server.use`, `renderWithProviders`, `screen.findBy*`, `user.click`). For a logged-in user the default `defaultMe` is an admin tenant user; provide `GET /vessels/mine` → `[{id, name, lengthFt, typeName, ...}]`. ApplyPanel needs a `pick` prop — pass a `point` pick.

- [ ] **Step 2: Run — verify it fails**

Run: `pnpm --filter web test -- ApplyPanel`
Expected: FAIL.

- [ ] **Step 3: Implement**

In `ApplyPanel`: if `me` is set, `useEffect` → `GET /vessels/mine`; render a `<select>` of vessels (label = name + LOA) + an "Add a vessel" affordance (link to `/account/vessels` is the v1 minimum; inline-add is optional/out-of-scope per spec §7). On select, set a `vesselId` state. Anonymous keeps the existing free-text `vesselName`/`vesselType`/`loaFt` + email. On submit: include `vesselId` when set; the free-text `vessel` object otherwise (and always when anonymous). The selected vessel's LOA drives the preview circle — lift `vesselId` (and the picked vessel's `lengthFt`) up to `Harbor` (via an `onVesselChange` callback prop, or move vessel state into `Harbor` and pass down) so the validate body carries `vesselId` and the candidate circle uses the server `radiusM`.

Keep `blocked`/`reasonText` UX. The picker must not regress anonymous apply.

- [ ] **Step 4: Run — verify pass**

Run: `pnpm --filter web test -- ApplyPanel`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/map/ApplyPanel.tsx web/src/pages/Harbor.tsx web/src/map/ApplyPanel.test.tsx
git commit -m "feat(web): ApplyPanel vessel picker drives the swing-circle radius"
```

---

### Task B5: ApplicationWorkspace swing circle + neighbor circles

**Files:**
- Modify: `web/src/pages/ApplicationWorkspace.tsx` (proposed pin gets a swing circle; render neighbor circles; validate carries the app's radius)

- [ ] **Step 1: Implement**

The workspace already creates a map + a `draggable:true` proposed marker + `dragend → validate`, and neighbor circles already render here via `renderHarborLayers → applyData` (Task B2). Add only the **candidate/proposed circle**:
- A `proposed-circle` source/layer (`circlePolygon`) following the proposed marker, sized by the application's radius. The validate endpoint now returns `radiusM`, but the workspace validates by `point` only (no `vesselId` in the admin detail). **Simplest correct approach:** the `/moorings/validate` request from the workspace carries the application's LOA-derived radius via `vesselId` only if available; since the admin detail exposes `vessel.loaFt` (not a vessel id), compute the preview radius locally with a small `loaFt*0.3048 + allowance` (the workspace already loads `/map`, whose `settings.mooringSwingAllowanceM` gives the allowance) — this is preview-only; the server remains authoritative at grant. Recolor the circle by `validity.valid` (green/red).

Keep admin override behavior (admin mooring CRUD stays validation-exempt; this is preview only).

- [ ] **Step 2: Build + test**

Run: `pnpm --filter web build && pnpm --filter web test`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add web/src/pages/ApplicationWorkspace.tsx web/src/map/MapView.tsx
git commit -m "feat(web): swing circle + neighbor circles in the HM application workspace"
```

---

### Task B6: AdminHarbor swing-allowance setting

**Files:**
- Modify: `web/src/pages/AdminHarbor.tsx` (`saveSettings` sends `mooringSwingAllowanceM`; an input to edit it)

- [ ] **Step 1: Implement**

Add a numeric input (meters) for the swing allowance to the harbor-settings panel, defaulting from `data.settings.mooringSwingAllowanceM ?? 5`. In `saveSettings`, include `mooringSwingAllowanceM` in the PUT body (mirrors how `defaultReservedRadiusM` is already sent). Flash on save (existing pattern).

- [ ] **Step 2: Build + test**

Run: `pnpm --filter web build && pnpm --filter web test`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add web/src/pages/AdminHarbor.tsx
git commit -m "feat(web): edit the harbor swing allowance in admin settings"
```

---

### Task B7: Final docs + full gate

**Files:**
- Modify: `CLAUDE.md` (web behavior for the swing-circle apply flow)

- [ ] **Step 1: Document the web flow**

In the Applications "Web" subsection: the vessel picker, the draggable candidate + live swing circle, the field rendered full of neighbor circles, the workspace circle, and the admin swing-allowance setting.

- [ ] **Step 2: Full gate**

Run:
```bash
cd backend && go test ./... -timeout 300s
cd .. && pnpm --filter web test && pnpm --filter web build
cd backend && make generate   # confirm clean (no diff)
```
Expected: all green, no generate diff.

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: document swing-circle apply flow (Phase B) in CLAUDE.md"
```

---

## Definition of Done (from spec §9)

A boater picks/adds a vessel, sees a swing circle sized to its LOA, drags a dot around a field full of other boats' circles, and it recolors green only where it fits (two-sided rule). Submit re-validates authoritatively; grant creates the mooring with its computed radius; the HM workspace shows the same circles. Existing moorings backfilled to accurate radii. `mooring_swing_allowance_m` is tunable. Depth/draft is explicitly Slice 2 (vessel_id seam ready). Tests cover the radius math, the two-sided validation (incl. radius=0 regression guard), the backfill, grant, and the apply vessel-picker. The full gate passes; CLAUDE.md documents the model + the depth seam.
