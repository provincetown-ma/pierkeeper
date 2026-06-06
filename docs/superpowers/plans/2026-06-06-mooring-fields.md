# Mooring fields + field-constrained mooring requests — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Rename "claim box" → "mooring field" end-to-end, and make a new mooring requestable **only inside a mooring field** (the field replaces the harbor boundary as the placement gate).

**Architecture:** A "claim box" is already a tenant-wide admin-drawn polygon a boater can request a mooring inside. We rename it contract-first (migration 0030 renames the table + FK column + collapses the `point`/`claim_box` apply kinds into one `point` kind) and change `ValidateMooringPoint` so a point is placeable iff inside some mooring field, outside restricted areas, and not too close to an existing mooring. The server resolves which field contains the point. Admin direct placement (`/admin/moorings`) stays exempt; `claim_existing` is untouched.

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate, PostGIS), OpenAPI-first (oapi-codegen v2.7.0 + openapi-typescript), React+Vite+TS+MapLibre.

**Spec:** `docs/superpowers/specs/2026-06-06-mooring-fields-design.md`

---

## Conventions (every task)
- **Backend tests:** `cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s` (local pg17 + PostGIS on :5433).
- **Codegen:** `export PATH="$PATH:$(go env GOPATH)/bin" && make generate` (regenerates `internal/api/gen.go` + `packages/core/src/generated/schema.ts` from `openapi/openapi.yaml` — NEVER hand-edit those; re-running must leave `git diff` clean). sqlc: edit `backend/queries/*.sql`, then `cd backend && sqlc generate`. New migration `.up.sql` goes in `backend/sqlc.yaml`.
- **Frontend:** `pnpm --filter web build`. Run `gofmt -w` on touched .go files. Commit after each task; trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Branch `mooring-fields` off master.
- **Gate:** the cross-tenant isolation test (`internal/db/isolation_test.go`) + Slices 1–3 + the mooring/applications suites stay green.
- **Vocabulary that must NOT change:** `claim_existing` (the kind for taking a placed mooring) and `ClaimMooringIfAvailable` — that "claim" is a different verb. Only the *zone* ("claim box") becomes "mooring field".

> **Transitional note:** the backend rename (A1) changes the OpenAPI contract, so the frontend (which consumes the generated TS client) will not compile against it until C1 reworks the web pages. Only the web task runs `pnpm build`, so that intermediate is expected and bounded.

## File map
| File | Responsibility |
|---|---|
| `backend/migrations/0030_mooring_fields.{up,down}.sql`, `backend/sqlc.yaml` | rename table + FK column + collapse kind |
| `backend/queries/{spatial,applications}.sql` | rename CRUD + map union; A2 rewrites `ValidateMooringPoint` (in `spatial.sql`); remove `PointInClaimBox` (in `applications.sql`) |
| `backend/internal/spatial/service.go` | rename `ClaimBox*`→`MooringField*` + `ReasonsFor` + the field-resolving validate |
| `backend/internal/applications/{service,statemachine}.go` | drop `claim_box` arm/`KindClaimBox`; A2 stores `mooring_field_id`; propose/grant re-validate |
| `backend/internal/api/{*_handlers,router}.go`, `openapi/openapi.yaml` | endpoints, `MapData`, `ApplyRequest`, `outside_harbor` fallback |
| `backend/seed/{seed,prod_ptown}.sql` | demo fields |
| `web/src/map/{MapView,ApplyPanel}.tsx`, `web/src/pages/{AdminHarbor,MyApplications,AdminApplications}.tsx` | rename + collapse pick + field-only UX |
| `CLAUDE.md` | geospatial + applications sections |

---

## Phase A — backend

### Task A1: Rename claim box → mooring field + collapse kinds (validation logic unchanged)

Full contract-first rename. **Placement behavior is NOT changed here** — `ValidateMooringPoint` still validates against the harbor boundary; A2 swaps it to fields. This task only renames and collapses `point`+`claim_box`→`point`.

**Files:** the migration, `sqlc.yaml`, `queries/{spatial,applications}.sql`, `internal/spatial/service.go`, `internal/applications/{service,statemachine}.go`, `internal/api/*` handlers + `router.go`, `openapi/openapi.yaml`, `backend/seed/*.sql`, affected tests.

- [ ] **Step 1 — read the surface first.** Confirm the latest migration is `0029` (so yours is **0030**). Read `0015_claim_boxes.up.sql` (table: `id, tenant_id, name, geom geometry(Polygon,4326), created_at`; GiST `idx_claim_boxes_geom`; `idx_claim_boxes_tenant`; RLS enable+force + `tenant_isolation` policy) and `0016_mooring_applications.up.sql:5` (the inline `kind` CHECK → auto-named `mooring_applications_kind_check`, NOT renamed by the 0025 table rename — verify by grepping `mooring_applications_kind_check`/`mooring_applications_status_check` in `0025_*`). Note `claim_box_id uuid REFERENCES claim_boxes(id) ON DELETE SET NULL` on `permit_applications`.

- [ ] **Step 2 — migration up** `backend/migrations/0030_mooring_fields.up.sql`:
```sql
-- "claim box" → "mooring field": rename the zone table + FK column, and collapse the
-- point/claim_box apply kinds into a single 'point' kind (a new mooring is now always
-- requested inside a mooring field).
ALTER TABLE claim_boxes RENAME TO mooring_fields;
ALTER INDEX idx_claim_boxes_geom RENAME TO idx_mooring_fields_geom;
ALTER INDEX idx_claim_boxes_tenant RENAME TO idx_mooring_fields_tenant;
-- (the tenant_isolation RLS policy + enable/force flags follow the table rename automatically)
ALTER TABLE permit_applications RENAME COLUMN claim_box_id TO mooring_field_id;
UPDATE permit_applications SET kind = 'point' WHERE kind = 'claim_box';
ALTER TABLE permit_applications DROP CONSTRAINT mooring_applications_kind_check;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_kind_check
  CHECK (kind IS NULL OR kind IN ('point','claim_existing'));
```
(The RLS policy is `tenant_isolation` — table-scoped, no "claim_boxes" in its name — so there is nothing to rename; do NOT `ALTER POLICY` here, or the down would need a matching rename. If the index names differ from Step 1's findings, use the real ones.)

- [ ] **Step 3 — migration down** `0030_mooring_fields.down.sql` (exact round-trip):
```sql
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_kind_check;
ALTER TABLE permit_applications ADD CONSTRAINT mooring_applications_kind_check
  CHECK (kind IS NULL OR kind IN ('point','claim_existing','claim_box'));
ALTER TABLE permit_applications RENAME COLUMN mooring_field_id TO claim_box_id;
ALTER INDEX idx_mooring_fields_tenant RENAME TO idx_claim_boxes_tenant;
ALTER INDEX idx_mooring_fields_geom RENAME TO idx_claim_boxes_geom;
ALTER TABLE mooring_fields RENAME TO claim_boxes;
```
(The `claim_box→point` rows are NOT un-migrated — they're valid `point` under the widened CHECK; accepted non-lossy asymmetry.) Add `migrations/0030_mooring_fields.up.sql` to `backend/sqlc.yaml` after 0029.

- [ ] **Step 4 — queries** (`queries/spatial.sql`): rename `ListClaimBoxes`/`CreateClaimBox`/`UpdateClaimBox`/`DeleteClaimBox` → `*MooringField*` and their table refs `claim_boxes`→`mooring_fields`; rename the `MapData` claim-box union query and its `claim_boxes` ref. (`queries/applications.sql`): rename `claim_box_id`→`mooring_field_id` in `CreateApplication` (`sqlc.narg`), `GetApplication`, `GetApplicationForAdmin`; **delete `PointInClaimBox`** (the collapsed `point` arm no longer needs it; A2 resolves the field in `ValidateMooringPoint`). Leave `ValidateMooringPoint` (harbor-based) UNCHANGED here. `cd backend && sqlc generate`.

- [ ] **Step 5 — Go rename.** `internal/spatial/service.go`: `ListClaimBoxes`/`CreateClaimBox`/`UpdateClaimBox`/`DeleteClaimBox` → `*MooringField*`; the `MapData` DTO `ClaimBoxes` field + `json:"claimBoxes"` → `MooringFields`/`json:"mooringFields"`, its `newFC()` init, and the assembly loop. `internal/applications/statemachine.go`: delete `KindClaimBox = "claim_box"`. `internal/applications/service.go`: remove the `case KindClaimBox` arm in the submit spatial switch (and its `PointInClaimBox` call); remove the now-dead `SubmitInput.ClaimBoxID` field; rename any remaining `claim_box_id`/`ClaimBoxID` references to `MooringFieldID`; keep the `point` arm calling `ValidateMooringPoint` as today (no field logic yet). `internal/api/application_handlers.go`: **delete the `in.ClaimBoxID = (*uuid.UUID)(b.ClaimBoxId)` line** (~line 48) — `b.ClaimBoxId` is gone once Step 6 regenerates `gen.go`, so this won't compile otherwise. `internal/api/*_handlers.go` + `router.go`: rename the `ClaimBox` handlers → `MooringField` and the routes.

- [ ] **Step 6 — OpenAPI** (`openapi/openapi.yaml`): rename the four `/admin/claim-boxes`(+`/{id}`) operations → `/admin/mooring-fields`; rename `MapData.claimBoxes`→`mooringFields` **including the `required:` array entry**; in `ApplyRequest` drop `claimBoxId` and remove `claim_box` from the `kind` + `point` field descriptions. `make generate`; reconcile handlers against the regenerated `gen.go`. (Frontend TS will now be out of sync — that's fixed in C1.)

- [ ] **Step 7 — seeds** (`backend/seed/seed.sql`, `prod_ptown.sql`): the demo claim-box INSERTs target `mooring_fields` (names can stay, e.g. "Seasonal transient zone").

- [ ] **Step 8 — tests.** Update/rename anything referencing the old names:
  - **`internal/applications/service_test.go`:** the shared `setup()` fixture does a raw `INSERT INTO claim_boxes (...)` (~line 75) — rename it to `mooring_fields` (a **runtime SQL string**, not a compile error, so it won't surface until tests run; the whole `service_test.go`/`transition_test.go` suite fails at setup otherwise). Rename the `fixture.claimBox` field + its consumers to a mooring-field name. **This fixture polygon must survive** (it encloses the coords A2's grant tests use) — rename it, don't delete it. Rewrite/remove `TestSubmitClaimBox` as a `point` case (no `KindClaimBox`/`PointInClaimBox`).
  - Update any test calling the renamed spatial methods, the `/admin/claim-boxes` routes, or asserting `claimBoxes` in the map response.
  - Do NOT change `outside_harbor` assertions yet (validation is still harbor-based until A2).

- [ ] **Step 9 — gate.** Full backend suite green; `gofmt -w`; re-run `make generate` and confirm `git diff` clean on generated files. `grep -rni "claim_box\|claimbox\|ClaimBox" backend openapi | grep -v migrations | grep -v claim_existing | grep -v ClaimMooringIfAvailable` → only intended/zero. Commit: `refactor: rename claim box → mooring field + collapse apply kinds (migration 0030)`.

### Task A2: Field-only placement rule

`ValidateMooringPoint` now gates on mooring fields; the server resolves + stores the containing field; the new `outside_mooring_field` reason replaces `outside_harbor`.

**Files:** `queries/spatial.sql`, `internal/spatial/service.go`, `internal/applications/service.go`, `internal/api/map_handlers.go`, `openapi/openapi.yaml` (reason doc only), tests.

- [ ] **Step 1 (TDD) — spatial unit test** (`internal/spatial/validate_test.go`): **first update the shared `seedHarbor` fixture** to insert a `mooring_fields` polygon enclosing the coordinates the existing tests assert as "valid" (else they regress). Then add/adjust: a point inside the field + clear → `valid` (no reasons) and the resolved field id is non-nil; a point outside every field → reasons contain `outside_mooring_field`; restricted + too-close still flagged; flip the existing `outside_harbor` expectation → `outside_mooring_field`. Run; expect FAIL (query/logic not changed yet).

- [ ] **Step 2 — rewrite `ValidateMooringPoint`** (`queries/spatial.sql`): replace the `bool_or(ST_Covers(harbors.geom, p.geom))` boundary test with `bool_or(ST_Covers(mooring_fields.geom, p.geom)) AS in_mooring_field` (boundary-inclusive `ST_Covers`, FROM `mooring_fields`), keeping the restricted + too-close booleans. Also resolve the containing field id deterministically — either a second column via a correlated `SELECT id FROM mooring_fields WHERE ST_Covers(geom, $point) ORDER BY created_at LIMIT 1` or a dedicated `FieldContainingPoint :one` query (oldest field wins overlaps). `sqlc generate`.

- [ ] **Step 3 — `internal/spatial/service.go`:** update `ReasonsFor` (param/reason `outside_harbor`→`outside_mooring_field`, keyed off `in_mooring_field`); surface the resolved field id from `Validate` (e.g. return it alongside the result, nullable) so `Submit` can store it.

- [ ] **Step 4 — `internal/api/map_handlers.go`:** the `ValidateMooring` handler's hardcoded no-tenant/no-body fallback `Reasons:["outside_harbor"]` → `outside_mooring_field`. (`POST /moorings/validate` reason doc in OpenAPI updated to mention `outside_mooring_field`; regenerate.)

- [ ] **Step 5 — Submit/propose/grant** (`internal/applications/service.go`): the `point` arm now validates via the field-based `ValidateMooringPoint` and **stores the resolved `mooring_field_id`** on the application. `propose` and grant's optional moved-point re-validate against the same rule (→ 422 `outside_mooring_field` if outside). The admin `/admin/moorings` CRUD path (`spatial.Service.CreateMooring`/`UpdateMooring`) is untouched (exempt — confirm it doesn't call `ValidateMooringPoint`).

- [ ] **Step 6 (TDD) — fix the existing e2e setups, then add cases.** Field-only validation breaks **three** existing api e2e tests that seed only a harbor (no field) and apply/validate at `point(-70.178, 42.046)` expecting success — each now returns `outside_mooring_field`. In the setup of **all three**, add a `POST /api/v1/admin/mooring-fields` call creating a polygon that **encloses `-70.178,42.046`** (within the existing `-70.19..-70.17, 42.04..42.06` harbor poly):
  - `internal/api/map_e2e_test.go` — the `POST /moorings/validate` `Valid:true` assertion (~line 186); also flip the `outside_harbor` assertion (~line 190) → `outside_mooring_field`.
  - `internal/api/application_e2e_test.go` (`TestApplicationLifecycleE2E`) — the anonymous `kind=point` apply + approve + grant flow.
  - `internal/api/permit_apply_e2e_test.go` — the back-compat mooring apply expecting 200.
  Then add the new cases (extend whichever file fits): `point` on open water (outside every field) → 422 `outside_mooring_field`; the granted mooring records `mooring_field_id`; `claim_existing` unaffected; admin `/admin/moorings` create outside any field → still 2xx (exempt); HM grant/propose with a moved point outside a field → 422.

- [ ] **Step 7 — gate.** Full suite green (the isolation test included); `gofmt -w`; `make generate` diff clean. Commit: `feat(spatial): require a new mooring to be inside a mooring field (outside_mooring_field)`.

## Phase B — migration reversibility

### Task B1: Migration 0030 reversibility test

- [ ] **Step 1** — add `TestMigration0030DownIsReversible` to `backend/internal/platform/seed_mooring_test.go` (package `platform_test`, the established template: `testutil.RequirePostgis`, `m.Migrate(30)`, `m.Steps(-1)`, re-apply). Optionally assert that after the up, no row has `kind='claim_box'`, and that `mooring_fields` exists / `claim_boxes` doesn't. Keep it consistent with the sibling `TestMigration0029DownIsReversible`.
- [ ] **Step 2** — run it green; commit: `test: migration 0030 down-reversibility`.

## Phase C — web

### Task C1: Field-only apply UX + rename

**Files:** `web/src/map/{MapView,ApplyPanel,useMapData}.ts(x)`, `web/src/pages/{Harbor,AdminHarbor,MyApplications,AdminApplications}.tsx`.

> Also touch: **`web/src/map/useMapData.ts`** (`claimBoxes: unknown` → `mooringFields`, to match the regenerated TS schema — else `pnpm build` fails) and **`web/src/pages/Harbor.tsx`** (the `claim_box` apply-mode pick comment/copy; it consumes the `MapPick` union being collapsed in `MapView.tsx`, so update both together).

- [ ] **Step 1 — `map/MapView.tsx`:** rename the `claim` source/layer → `mooring-field` (keep the green-zone styling); **remove the dedicated `claim_box` `MapPick` variant** — in apply mode every click on water is a candidate `point` (validated live via the preview), a click on a placed mooring stays `claim_existing`. Validity (incl. `outside_mooring_field`) comes from the preview response.
- [ ] **Step 2 — `map/ApplyPanel.tsx`:** one "Apply for a mooring here" affordance using the validity/reason text; **remove the `claimBoxId` body field** and the "Apply within this pre-approved zone" copy. Map `outside_mooring_field` to a friendly message (e.g. "Pick a spot inside a mooring field").
- [ ] **Step 3 — `pages/AdminHarbor.tsx`:** the claim-box target/list/rename/delete becomes **Mooring fields** (`Target` `"claim"`→`"mooring-field"`, list title "Mooring fields (N)" + noun, default name "Mooring field N", the `/admin/mooring-fields` endpoints, the feature-extraction from `mooringFields`).
- [ ] **Step 4 — `pages/{MyApplications,AdminApplications}.tsx`:** drop the `claim_box` entry from `KIND_LABEL`; `point` reads as "New mooring."
- [ ] **Step 5** — `grep -rn "claim" web/src` → only legitimate `claim_existing`/"claim" (taking a mooring) remain, no `claimBox`/`claim_box`/`claim-box`. `pnpm --filter web build` MUST pass (this reconciles the contract). Commit: `feat(web): mooring fields + field-only mooring apply UX`.

## Phase D — docs + ship

### Task D1: CLAUDE.md + full gate (controller ships)

- [ ] **Step 1 — CLAUDE.md:** update the **Geospatial/maps** section (claim_boxes → mooring_fields; the placement rule now "inside any mooring field, outside restricted, not too close"; reason codes drop `outside_harbor`, add `outside_mooring_field`; the admin exemption) and the **Applications** section (kinds are now `point`/`claim_existing`; `mooring_field_id`; server resolves the field; `claim_box` removed). Note migration 0030. Update the roadmap if it named claim boxes.
- [ ] **Step 2 — full gate:**
  ```
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  cd .. && pnpm --filter web build && export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code
  ```
- [ ] **Step 3** — controller runs superpowers:finishing-a-development-branch: merge `mooring-fields` → master, push (deploy runs 0030), verify live (apex health 200; a renamed endpoint reachable; `outside_harbor` gone).

## Definition of done (spec §13)
"Claim box" is gone from DB/API/code/UI — everything says "mooring field." A boater can request a new mooring only by picking a point inside a field; open water previews + submits invalid (`outside_mooring_field`); `claim_existing` unchanged; admins still place anywhere via the editor. Migration 0030 renames + collapses kinds reversibly, the isolation test stays green, CLAUDE.md updated.
