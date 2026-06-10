# Depth / Draft Too-Shallow Check + Survey Display Layers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** The HM uploads a bathymetry GeoTIFF (+ optional eelgrass / mooring-block GeoJSON); the server ingests the raster in-DB; and a boater dragging a mooring candidate over water too shallow for their vessel's draft sees the swing circle turn red with a depth readout. Depths are referenced to MLLW via a per-survey NAVD88→MLLW offset; unknown depth or no draft never blocks.

**Architecture:** `postgis_raster` stores the tiled survey raster (native CRS); `ST_FromGDALRaster` ingests uploaded GeoTIFF bytes **in the DB** (GDAL is in the DB image, NOT the distroless server). `ValidateMooringPoint` gains `candidate_draft_m` → a `too_shallow` boolean + `min_depth_m` (shallowest depth-below-MLLW across the swing circle = `low_water_offset_m − max(elevation)`), gated on `draft>0 AND a survey exists` so all existing callers stay bit-identical. Two vector display layers (eelgrass lines, mooring-block points) follow the existing `restricted_areas`/`mooring_fields` GeoJSON pattern.

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate, postgis_raster), PostGIS; OpenAPI-first (oapi-codegen strict-server + hand-mounted chi for multipart; openapi-typescript); React+Vite+TS+MapLibre+@turf/turf; Vitest+RTL+MSW.

**Spec:** `docs/superpowers/specs/2026-06-10-depth-draft-design.md`

**Setup:** `export HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable"` for every backend test (local pg17+PostGIS 3.6; the CI testcontainer is `imresamu/postgis:16-3.4` — both have postgis_raster + GDAL GTiff, verified). `export PATH="$(go env GOPATH)/bin:$PATH"` for `make generate` (oapi-codegen v2.7.0, sqlc v1.31.1) — run `make generate` from the repo ROOT (the Makefile is there; there is no `backend/Makefile`).

---

## File Structure

**Phase A — DB foundation:**
- Create `backend/migrations/0035_depth_surveys.up.sql` / `.down.sql` — `postgis_raster` extension + dynamic `ALTER DATABASE … SET postgis.gdal_enabled_drivers='GTiff'`; `depth_surveys`, `depth_raster_tiles`, `survey_vector_features` (all RLS-forced); `harbor_settings.depth_safety_margin_m`.
- Modify `backend/sqlc.yaml` — add `0035_depth_surveys.up.sql` to the `schema:` list (in order). **Fallback:** if sqlc's parser rejects the `raster` column/typmod or the GiST-on-raster index, split the raster DDL into a separate `0036_*` excluded from the list (the 0005/0033 exclusion precedent) — verify `make generate` is clean.
- Test `backend/internal/db/migrate_depth_test.go` — extension present, GUC set, tables+RLS, down-reversibility.

**Phase B — raster ingest + too-shallow query:**
- Modify `backend/queries/spatial.sql` — `ValidateMooringPoint` gains `candidate_draft_m` → `too_shallow` + `min_depth_m`; new ingest queries (`InsertDepthSurvey`, `TileDepthRaster`, `DeleteDepthSurvey`, `GetDepthSurvey`, raster-summary). `GetHarborSettings`/`UpsertHarborSettings` gain `depth_safety_margin_m`.
- Modify `backend/internal/spatial/service.go` — `ValidationResult.MinDepthM`; `Validate` resolves draft (from the vessel's `field_values.draft_ft`) → `candidate_draft_m`; `MapSettings.DepthSafetyMarginM`+`HasDepthSurvey`+coverage; `UpsertSettings` threads margin; new `IngestDepthSurvey`/`GetDepthSurvey`/`DeleteDepthSurvey`.
- Modify `backend/internal/applications/service.go` — submit/propose/grant resolve draft → pass `candidate_draft_m`; append `too_shallow` reason. Add a `tenantDepthDraftM` helper if useful.
- Tests: `backend/internal/spatial/depth_test.go` (ingest + the too-shallow query, datum formula, regressions), `backend/internal/applications/*` (apply with draft).

**Phase C — depth contract + handlers + web:**
- Modify `openapi/openapi.yaml` — `ValidationResult.minDepthM`; `MapSettings`/`SettingsInput.depthSafetyMarginM`; `MapSettings.hasDepthSurvey`; `DepthSurvey` schema.
- Modify `backend/internal/api/{map_handlers,harbor_admin_handlers}.go` + new `backend/internal/api/depth_handlers.go` (hand-mounted multipart) + `router.go`.
- Web: `web/src/pages/AdminHarbor.tsx` (Survey-data upload + keel-clearance), `web/src/map/MapView.tsx` + `web/src/pages/Harbor.tsx` (depth readout/recolor), `web/src/map/useMapData.ts` (types).

**Phase D — vector layers:**
- Modify `backend/queries/spatial.sql` (survey_vector_features CRUD), `backend/internal/spatial/service.go` (+ `GetMap` layers), `backend/internal/api/depth_handlers.go` (or a new `survey_layer_handlers.go`) + `router.go`, `openapi/openapi.yaml` (`SurveyLayerInput`, MapData `eelgrass`/`mooringBlocks`).
- Web: `web/src/map/MapView.tsx` + `featureStyles.ts` (two layers + popup), `web/src/pages/AdminHarbor.tsx` (two GeoJSON uploads).

**Phase E:** `CLAUDE.md` + final gate.

---

# Phase A — DB foundation

**Gate:** `go test ./internal/db/ -run TestDepthMigration` green; `make generate` clean.

### Task A1: Migration 0035 (extension, GUC, tables)

**Files:** Create `backend/migrations/0035_depth_surveys.up.sql` + `.down.sql`; modify `backend/sqlc.yaml`; test `backend/internal/db/migrate_depth_test.go`.

- [ ] **Step 1: Write the up migration**

```sql
-- 0035_depth_surveys.up.sql
-- Depth/draft too-shallow check: a per-tenant uploaded bathymetric raster (postgis_raster),
-- plus two vector display layers (eelgrass, mooring blocks) imported from the survey.

CREATE EXTENSION IF NOT EXISTS postgis_raster;

-- Enable the GDAL GTiff driver at the DATABASE level so ST_FromGDALRaster can read uploaded
-- GeoTIFF bytes. ALTER DATABASE needs a literal name; resolve it dynamically so this works in
-- prod AND in each uniquely-named test DB. DB-level GUC ⇒ inherited by sessions opened AFTER
-- this migration (the server/app pool opens post-migrate; tests open the app pool after RunMigrations).
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET postgis.gdal_enabled_drivers = %L', current_database(), 'GTiff');
  EXECUTE format('ALTER DATABASE %I SET postgis.enable_outdb_rasters = %L', current_database(), 'false');
END $$;

ALTER TABLE harbor_settings
  ADD COLUMN depth_safety_margin_m double precision NOT NULL DEFAULT 0.5;

-- Snapshot the applicant's draft at submit (mirrors vessel_loa_ft), so propose/grant size the
-- depth check from a frozen value — consistent with how LOA is snapshotted, not a live vessel read.
ALTER TABLE permit_applications
  ADD COLUMN vessel_draft_ft double precision;

-- One active survey per tenant (replace on re-upload).
CREATE TABLE depth_surveys (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name               text NOT NULL DEFAULT '',
    source_srid        integer NOT NULL,
    vertical_datum     text NOT NULL DEFAULT '',
    low_water_offset_m double precision NOT NULL DEFAULT 0,  -- MLLW elevation in the survey datum
    pixel_size_m       double precision,
    min_depth_m        double precision,  -- below MLLW (= low_water_offset_m - max_elevation)
    max_depth_m        double precision,  -- below MLLW (= low_water_offset_m - min_elevation)
    extent             geometry(Polygon,4326),
    created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_depth_surveys_tenant ON depth_surveys (tenant_id);
ALTER TABLE depth_surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE depth_surveys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON depth_surveys
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE depth_raster_tiles (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    survey_id  uuid NOT NULL REFERENCES depth_surveys(id) ON DELETE CASCADE,
    rast       raster NOT NULL
);
CREATE INDEX idx_depth_raster_tiles_conv ON depth_raster_tiles USING GIST (ST_ConvexHull(rast));
CREATE INDEX idx_depth_raster_tiles_tenant ON depth_raster_tiles (tenant_id);
ALTER TABLE depth_raster_tiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE depth_raster_tiles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON depth_raster_tiles
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE survey_vector_features (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    kind       text NOT NULL CHECK (kind IN ('eelgrass','mooring_block')),
    geom       geometry(Geometry,4326) NOT NULL,
    properties jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_survey_vector_features_geom ON survey_vector_features USING GIST (geom);
CREATE INDEX idx_survey_vector_features_kind ON survey_vector_features (tenant_id, kind);
ALTER TABLE survey_vector_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE survey_vector_features FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON survey_vector_features
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```

- [ ] **Step 2: Write the down migration**

```sql
-- 0035_depth_surveys.down.sql
DROP TABLE IF EXISTS survey_vector_features;
DROP TABLE IF EXISTS depth_raster_tiles;
DROP TABLE IF EXISTS depth_surveys;
ALTER TABLE permit_applications DROP COLUMN IF EXISTS vessel_draft_ft;
ALTER TABLE harbor_settings DROP COLUMN IF EXISTS depth_safety_margin_m;
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I RESET postgis.gdal_enabled_drivers', current_database());
  EXECUTE format('ALTER DATABASE %I RESET postgis.enable_outdb_rasters', current_database());
END $$;
-- Leave the postgis_raster extension installed (harmless; other objects may not depend on it but
-- dropping an extension other migrations could rely on is riskier than leaving it).
```

- [ ] **Step 3: Add to sqlc.yaml** — append `- "migrations/0035_depth_surveys.up.sql"` after `0034_swing_circle.up.sql`.

- [ ] **Step 4: Write the failing test** `migrate_depth_test.go` (mirror `migrate_swing_circle_test.go`): after `RunMigrations`, assert (a) `postgis_raster` in `pg_extension`; (b) `current_setting('postgis.gdal_enabled_drivers')` includes `GTiff` **on a connection opened after migration**; (c) the three tables exist with RLS forced (`relforcerowsecurity`); (d) `harbor_settings.depth_safety_margin_m` default 0.5; (e) a `TestDepthMigrationDownReversible` that steps 0035 down (tables gone) + back up.

- [ ] **Step 5: Run** (`go test ./internal/db/ -run TestDepthMigration -v`) → fails, then implement-to-green. Then **Step 6: `make generate`** (root) → confirm clean; if the `raster` column breaks sqlc parsing, apply the Fallback (split raster DDL into `0036`, exclude from `sqlc.yaml`). **Step 7: commit** (`feat(db): migration 0035 — postgis_raster, depth surveys + tiles, survey vectors`).

---

# Phase B — Raster ingest + too-shallow query

**Gate:** `go test ./internal/spatial/ ./internal/applications/ ./internal/db/ -timeout 300s` green (incl. the cross-tenant isolation gate + the existing `validate_radius_test.go`).

### Task B1: Survey raster ingest (service + queries)

**Files:** `backend/queries/spatial.sql`, `backend/internal/spatial/service.go`, test `backend/internal/spatial/depth_test.go`.

The ingest runs in one `WithTenantTx` with `SET LOCAL statement_timeout`. Because the raster work is multi-step (FromGDALRaster → validate SRID → tile → summary), do it via raw SQL the service orchestrates. Key queries (raster never crosses sqlc as a Go type — `bytea` in, scalars out):

- [ ] **Step 1: Write the failing ingest test.** Generate a tiny GeoTIFF fixture **in-test** (no committed binary): in SQL, `ST_AsGDALRaster(ST_AddBand(ST_MakeEmptyRaster(20,20, <utm origin near Ptown>, 0.5,-0.5,0,0,6348),'32BF'::text), 'GTiff')` filled with known elevations (e.g. set a block of cells to −2.0, the rest −6.0), pass the resulting bytea to the ingest. Assert a `depth_surveys` row with `source_srid=6348`, `low_water_offset_m` as supplied, computed `min_depth_m`/`max_depth_m` (= offset − max/min elevation), and `depth_raster_tiles` rows. (Use the superuser pool to build the fixture bytea; call the service with the app store.)

- [ ] **Step 2: Add queries** to `spatial.sql`:
  - `ValidateGdalSrid` / inline: parse + SRID guard. Concretely the service runs (raw, via `q` exec/query):
    - `SELECT ST_SRID(r), ST_Width(r), ST_Height(r), (ST_MetaData(r)).scalex FROM ST_FromGDALRaster($1) r` → srid, dims, pixel size. Reject if srid=0 or geographic (`SELECT srtext ~ 'longlat' ... FROM spatial_ref_sys WHERE srid=$1`, or `proj4text LIKE '%+proj=longlat%'`).
    - summary: `SELECT (ST_SummaryStats(r)).min, (ST_SummaryStats(r)).max FROM ST_FromGDALRaster($1) r` (elevations; depth_min=offset−max_elev, depth_max=offset−min_elev), extent `ST_Transform(ST_Envelope(r),4326)`.
  - `InsertDepthSurvey :one` (tenant_id,name,source_srid,vertical_datum,low_water_offset_m,pixel_size_m,min_depth_m,max_depth_m,extent[ST_GeomFromGeoJSON]) RETURNING id.
  - `TileDepthSurvey :exec`: `INSERT INTO depth_raster_tiles (tenant_id, survey_id, rast) SELECT $1,$2, ST_Tile(ST_FromGDALRaster($3),128,128)`. (Pass bytea once; or stage the raster in a temp + tile — implementer's call. Simplest: tile straight from ST_FromGDALRaster.)
  - `DeleteDepthSurveysForTenant :exec` (delete depth_surveys WHERE tenant_id — cascades tiles).
  - `GetDepthSurvey :one` (the active survey row → for GET + the map `hasDepthSurvey`/extent).

- [ ] **Step 3: Service `IngestDepthSurvey(ctx, tenantID, bytes []byte, name, verticalDatum string, lowWaterOffsetM float64) (DepthSurvey, error)`** — one `WithTenantTx`: `SET LOCAL statement_timeout='120s'`; read srid/dims/pixel/summary/extent; validate srid (else `ErrBadSurvey`); delete prior; insert survey; tile. Return a `DepthSurvey` DTO. Plus `GetDepthSurvey`/`DeleteDepthSurvey`.

- [ ] **Step 4–6:** run green; `go build ./...`; commit (`feat(spatial): ingest a bathymetry GeoTIFF into postgis_raster (in-DB ST_FromGDALRaster)`).

### Task B2: too_shallow term on ValidateMooringPoint + draft resolution

**Files:** `backend/queries/spatial.sql` (`ValidateMooringPoint`, harbor_settings queries), `backend/internal/spatial/service.go`, `backend/internal/applications/service.go`, tests.

- [ ] **Step 1: Write the failing too-shallow tests** (`depth_test.go`, real PostGIS, after ingesting the fixture from B1): with a survey whose `low_water_offset_m=-1.45` and a shallow cell at elevation −2.0 (depth 0.55 m) vs deep cells at −6.0 (depth 4.55 m):
  - candidate over deep water, draft 2 m → `too_shallow=false`, `min_depth_m≈4.55`;
  - candidate whose swing circle overlaps the shallow cell, draft 2 m → `too_shallow=true`;
  - `candidate_draft_m=0` → `too_shallow=false`, `min_depth_m=NULL` (gate);
  - no survey → `too_shallow=false`, `min_depth_m=NULL`;
  - **datum formula:** assert `min_depth_m = low_water_offset_m − max_elevation` exactly (e.g. offset −1.45, shallowest cell −2.0 → 0.55 within 1e-6);
  - **regression:** a `CandidateRadius=…, CandidateDraftM=0` call equals the pre-change `in_mooring_field/in_restricted/too_close` (the swing-circle behavior unchanged).

- [ ] **Step 2: Extend `ValidateMooringPoint`** — add a `sqlc.arg(candidate_draft_m)::float8` param. **Extend the existing `s` CTE** to also carry the margin so the names are consistent:
  `s AS (SELECT COALESCE(MAX(default_reserved_radius_m),15) AS def, COALESCE(MAX(depth_safety_margin_m),0.5) AS def_margin FROM harbor_settings)`.
  Add `sv AS (SELECT id, source_srid, low_water_offset_m FROM depth_surveys LIMIT 1)` (one active survey per tenant). **Factor the shallowest-elevation lookup into a CTE so it's computed ONCE** (sqlc needs the `(stats).max::float8` cast, and the clip references the lateral point `p` — the CTE must `CROSS JOIN p` / reference `p`, not be independent):

```sql
-- WITH … , p AS (…), s AS (… def, def_margin …), sv AS (SELECT id,source_srid,low_water_offset_m FROM depth_surveys LIMIT 1),
-- circle (in the survey CRS; radius 0 → 0.5 m so a point still clips a cell — only built when radius>0, see gating),
-- shallow AS (
--   SELECT ((ST_SummaryStats(ST_Union(ST_Clip(t.rast,
--             ST_Buffer(ST_Transform(p.geom,(SELECT source_srid FROM sv)), sqlc.arg(candidate_radius)::float8))))).max)::float8 AS max_elev
--   FROM depth_raster_tiles t, p
--   WHERE EXISTS (SELECT 1 FROM sv)
--     AND t.survey_id=(SELECT id FROM sv)
--     AND ST_Intersects(t.rast, ST_Buffer(ST_Transform(p.geom,(SELECT source_srid FROM sv)), sqlc.arg(candidate_radius)::float8))
-- )
-- new outputs (after too_close):
  , CASE WHEN sqlc.arg(candidate_draft_m)::float8 > 0
              AND (SELECT max_elev FROM shallow) IS NOT NULL
      THEN ((SELECT def_margin FROM s) + sqlc.arg(candidate_draft_m)::float8) >
           ((SELECT low_water_offset_m FROM sv) - (SELECT max_elev FROM shallow))
      ELSE false END::boolean AS too_shallow
  , CASE WHEN (SELECT max_elev FROM shallow) IS NOT NULL
      THEN (SELECT low_water_offset_m FROM sv) - (SELECT max_elev FROM shallow)
      ELSE NULL END::float8 AS min_depth_m
```
  - **Bit-identical invariant + cost gating (load-bearing):** the `shallow` CTE's `WHERE` is gated on `EXISTS(sv)` AND its `ST_Buffer` uses `candidate_radius` directly — so when **`candidate_radius = 0`** the buffer is empty, the join matches no tiles, `max_elev` is NULL, and BOTH `too_shallow` and `min_depth_m` do **zero raster work** (matching the swing-circle radius=0 = pre-feature behavior). When **no survey** exists, `sv` is empty → `max_elev` NULL → both null/false. `min_depth_m` is therefore returned whenever **radius>0 AND a survey covers the circle** (so the boater sees the readout even with no draft — informational), and `too_shallow` additionally requires `draft>0`. **Test (Step 1) MUST assert the `candidate_radius=0` path returns `min_depth_m=NULL` and is bit-identical to the shipped swing-circle result** (no raster dependence).
  - Add `depth_safety_margin_m` to `GetHarborSettings` + `UpsertHarborSettings` (mirror `mooring_swing_allowance_m`).

- [ ] **Step 3: Regenerate sqlc.** `ValidateMooringPointParams` gains `CandidateDraftM float64`; Row gains `TooShallow bool` + `MinDepthM *float64` (interface/pointer). The existing `validate_radius_test.go` calls (no CandidateDraftM → 0) still compile + pass.

- [ ] **Step 4: Draft parsing helper.** `field_values` is jsonb keyed by field key; `draft_ft` may serialize as a JSON number OR a string (intake number fields can round-trip as strings). Add a shared helper `draftMetersFromFieldValues(fv []byte) float64` (in `internal/spatial` or `internal/fields`): `decodeFieldValues` → read `"draft_ft"` → coerce `float64` / `json.Number` / `string`(strconv) → ×0.3048; **absent/zero/unparseable → 0** (check N/A, never blocks). Unit-test it incl. a **string-typed** `draft_ft` and a missing key.

- [ ] **Step 5: Wire callers.** Add `too_shallow` to `spatial.ReasonsFor` (append `"too_shallow"` when true — extend its signature; update ALL callers: `spatial.Validate` + the 3 in `applications/service.go`). Add `ValidationResult.MinDepthM *float64`.
  - **`spatial.Validate`:** resolve the vessel's draft alongside LOA via `draftMetersFromFieldValues(v.FieldValues)`; pass `CandidateDraftM`; set `res.MinDepthM` from the row.
  - **`applications.Submit`:** when `VesselID`+`AuthedUserID` resolve a vessel, **snapshot `vessel_draft_ft`** onto the application (mirror the `vessel_loa_ft` snapshot, lines ~228–231) — add `vessel_draft_ft` to the apply INSERT (`sqlc.narg`). Compute `candidate_draft_m` from it; pass to `ValidateMooringPoint`.
  - **propose/grant:** read the snapshotted `app.VesselDraftFt` (frozen at submit, consistent with `app.VesselLoaFt` — no live vessel read, no behavior drift if the boater later edits the vessel); compute `candidate_draft_m`; pass it. Append the `too_shallow` reason where reasons are checked.

- [ ] **Step 6:** regenerate sqlc (Row gains `TooShallow bool` + `MinDepthM *float64`, Params gains `CandidateDraftM float64`; existing `validate_radius_test.go` named-field calls still compile/pass); full backend gate green; commit (`feat(spatial): too_shallow term on ValidateMooringPoint (NAVD88→MLLW, shallowest-in-circle)`).

---

# Phase C — Depth contract + handlers + web

**Gate:** `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build` + clean `make generate`.

### Task C1: OpenAPI + JSON handler wiring
- [ ] OpenAPI additive: `ValidationResult.minDepthM` (number, optional); `MapSettings`+`SettingsInput.depthSafetyMarginM` (output required / input optional, like `mooringSwingAllowanceM`); `MapSettings.hasDepthSurvey` (bool) + `depthCoverage` (a GeoJSON object, nullable — the survey extent); `DepthSurvey` schema (name, srid, verticalDatum, lowWaterOffsetM, pixelSizeM, minDepthM, maxDepthM, extent[GeoJSON], createdAt). `make generate` both ends.
- [ ] Wire `ValidateMooring` handler → set `RadiusM`+`MinDepthM` from `res`. `PutHarborSettings` → coerce nil `depthSafetyMarginM`→0.5 (mirror the allowance). `GetMap`/`MapSettings` struct → add `DepthSafetyMarginM float64`, `HasDepthSurvey bool`, `DepthCoverage json.RawMessage` (`json:"depthCoverage,omitempty"`) populated from `GetDepthSurvey()` (its `extent` via `ST_AsGeoJSON`; `hasDepthSurvey=true` + coverage when a survey row exists, else false/null).
- [ ] Test (api): `/moorings/validate` with a vessel that has a draft + a tenant survey → 200 with `minDepthM`; no survey → `minDepthM` absent. Commit.

### Task C2: Depth-survey upload handler (hand-mounted multipart)
**Files:** new `backend/internal/api/depth_handlers.go`; `router.go`.
- [ ] Write the failing e2e (api) — authenticated admin POSTs a multipart GeoTIFF (the in-test fixture bytes) to `/admin/depth-survey` → 200 + `DepthSurvey` summary; `GET` returns it; non-admin → 403; bad CRS fixture → 400; oversized → 413.
- [ ] Implement a **hand-written chi handler** (`r.ParseMultipartForm(256<<20)`, `r.FormFile("file")`, form fields `name`/`lowWaterOffsetM`/`verticalDatum`) under the `auth.RequireAdmin` group in `router.go` (mounted with `r.Post("/admin/depth-survey", server.handleDepthSurveyUpload)` alongside the `si.*` strict routes). Reads the tenant via `adminTenant(ctx)`, the file bytes, calls `s.spatial.IngestDepthSurvey`. `GET`/`DELETE` can be strict-server (JSON) or hand-mounted. Map `ErrBadSurvey`→400. Commit.

### Task C3: Web — Survey-data upload + boater depth readout
**Files:** `web/src/pages/AdminHarbor.tsx`, `web/src/map/useMapData.ts`, `web/src/map/MapView.tsx`, `web/src/pages/Harbor.tsx`, test `web/src/pages/AdminHarbor.depth.test.tsx`.
- [ ] AdminHarbor: a **"Survey data"** card — a bathymetry file input (`<input type="file" accept=".tif,.tiff">`) + `name` + `lowWaterOffsetM` + `verticalDatum`, POST via `FormData` to `/admin/depth-survey` (use `fetch`/the api client with multipart; attach CSRF from `web/src/auth/csrf.ts`), render the returned summary + a remove button; plus the **"Keel clearance (m)"** input round-tripping `depthSafetyMarginM` (mirror the swing-allowance input in `saveSettings`). MSW test: mock the multipart POST (read `request.formData()`) → assert the summary renders + the body carries the file + offset.
- [ ] Boater: `useMapData` types gain `depthSafetyMarginM`/`hasDepthSurvey`. `Harbor.validatePoint` already returns the validate result — surface `minDepthM` + the `too_shallow` reason on the candidate; `MapView` candidate circle recolors **red** when `too_shallow` (the reason is in `pick.reasons`); the panel shows "Shallowest in your swing: X m at low tide" / "depth unsurveyed here" (minDepthM null + hasDepthSurvey) / the no-draft nudge. (Reuse the Slice-1 candidate recolor — `too_shallow` joins the invalid set.) Commit.

---

# Phase D — Vector display layers (eelgrass + mooring blocks)

**Gate:** backend + web gates green.

### Task D1: survey_vector_features ingest + map layers
**Files:** `backend/queries/spatial.sql`, `backend/internal/spatial/service.go`, `backend/internal/api/depth_handlers.go` (+ router), `openapi/openapi.yaml`, tests.
- [ ] Failing test (real PostGIS): `IngestSurveyLayer(tenantID, kind, featureCollection)` stores rows (CRS-safe — see below); `GET /map` returns `eelgrass`+`mooringBlocks`; a FeatureCollection tagged a non-4326 `crs` is **reprojected** (coords land in-harbor, not ~0,0); replace-per-kind; bad kind→400; RLS isolation.
- [ ] Queries: `InsertSurveyFeature :exec` (tenant_id, kind, geom via the **CRS-safe** expression, properties jsonb) — the geom write must branch on parsed SRID:
  `CASE ST_SRID(ST_GeomFromGeoJSON($geom)) WHEN 0 THEN ST_SetSRID(ST_GeomFromGeoJSON($geom),4326) WHEN 4326 THEN ST_GeomFromGeoJSON($geom) ELSE ST_Transform(ST_GeomFromGeoJSON($geom),4326) END` (reproject non-4326, never relabel). `DeleteSurveyFeaturesByKind :exec`. `ListSurveyFeaturesByKind :many` (id, ST_AsGeoJSON(geom), properties).
- [ ] Service `IngestSurveyLayer`/`GetSurveyLayer`/`DeleteSurveyLayer` (one tx, replace-per-kind, empty FC = clear). `GetMap` assembles `Eelgrass`+`MooringBlocks` FeatureCollections (decode `properties` `[]byte`→`map[string]any` before `feat(geomJSON, props)`). `MapData` gains the two fields.
- [ ] Endpoints: `POST/GET/DELETE /admin/survey-layer/{kind}` (JSON, strict-server is fine here — non-multipart) under `RequireAdmin`. OpenAPI `SurveyLayerInput` (GeoJSON FC) + `MapData.eelgrass`/`mooringBlocks`. Regenerate. Commit.

### Task D2: Web — render the two layers + upload controls
**Files:** `web/src/map/MapView.tsx`, `web/src/map/featureStyles.ts`, `web/src/pages/AdminHarbor.tsx`.
- [ ] `featureStyles.ts`: add `eelgrass` (green line) + `mooring-block` (small marker) styles. `MapView.applyData`: upsert `eelgrass` (line layer) + `mooring-blocks` (circle layer); a click popup on blocks showing `properties` dimensions + classification (mirror the mooring popup). Driven by `data.eelgrass`/`data.mooringBlocks`.
- [ ] AdminHarbor "Survey data": two more controls — eelgrass GeoJSON upload + mooring-blocks GeoJSON upload (`POST /admin/survey-layer/{kind}` with the parsed GeoJSON as JSON body), each showing the returned `featureCount` + a remove. Commit.

---

# Phase E — Docs + final gate

### Task E1: CLAUDE.md + gate
- [ ] Update CLAUDE.md (Geospatial section): the depth model (`postgis_raster`, `ST_FromGDALRaster` in-DB ingest, the NAVD88→MLLW `low_water_offset_m`, the `too_shallow` term + `min_depth_m`, `depth_safety_margin_m`), the upload flow (hand-mounted multipart), and the two survey display layers (`survey_vector_features`, `/admin/survey-layer/{kind}`, GET /map `eelgrass`/`mooringBlocks`). Note migration 0035 + the GDAL GUC. README if setup changed.
- [ ] Full gate: `go test ./... -timeout 300s` + `pnpm --filter web test` + `pnpm --filter web build` + `make generate` clean. Commit.

---

## Definition of Done (from spec §11)
The HM uploads a bathymetric GeoTIFF (+ eelgrass/mooring-block GeoJSON) and sees the summaries/layers; a boater over water too shallow for their draft (referenced to MLLW via the survey's NAVD88→MLLW offset) sees the swing circle turn red with a depth readout; the shallowest depth across the whole swing circle governs; submit/grant re-check authoritatively; unknown depth / no draft never blocks; the keel margin is tunable; eelgrass + mooring blocks render as display layers; tests cover the migration (+ extension/GUC + down), ingest, the too_shallow query (datum formula + shallowest-in-circle + no-draft/no-survey/radius-0 regressions), draft resolution, the vector ingest (incl. CRS reprojection), and the web; the full gate passes; CLAUDE.md documents it.

**Post-merge (shipping):** load the Provincetown survey via `POST /admin/depth-survey` (GeoTIFF `2025_PtownH_bathy_50cm_rev0.tif`, `verticalDatum=NAVD88`, `lowWaterOffsetM`=the confirmed NOAA VDatum MLLW-in-NAVD88 for station 8446121 ≈ −1.45) + the eelgrass/mooring-block layers (export the shapefiles → GeoJSON via ogr2ogr). **Confirm the exact `lowWaterOffsetM` before loading** — it scales every depth.
