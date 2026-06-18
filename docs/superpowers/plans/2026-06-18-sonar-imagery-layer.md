# Sonar Imagery Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a public, toggleable **side-scan sonar imagery** raster layer to the harbor map — the HM uploads the HF mosaic, it's tiled in-DB, and it renders as an RGBA backdrop, mirroring the depth-raster pipeline.

**Architecture:** A parallel pipeline to depth: new `sonar_surveys` + `sonar_raster_tiles` tables (migration 0044), in-DB GDAL ingest + `ST_Tile`, and a PostGIS-rendered XYZ PNG tile endpoint. Differs from depth only at the render step (raw 3-band RGB + a computed alpha for transparent no-data borders, no colormap). Display-only — it does NOT feed placement validation. The in-process tile cache is generalized to key by layer so depth + sonar coexist.

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate), PostGIS + postgis_raster (GDAL GTiff/PNG drivers already enabled by migrations 0035/0036), React + MapLibre + Vite, OpenAPI (oapi-codegen + openapi-typescript).

**Spec:** `docs/superpowers/specs/2026-06-18-sonar-imagery-layer-design.md`

**Reference (the depth analog to mirror):**
- `backend/internal/spatial/service.go:614-814` (IngestDepthSurvey/GetDepthSurvey/DeleteDepthSurvey/RenderDepthTile/depthColorMap/sridIsMetric)
- `backend/queries/spatial.sql:196-298` (depth queries)
- `backend/internal/api/depth_handlers.go`, `backend/internal/api/depth_tiles_handler.go`
- `backend/migrations/0035_depth_surveys.up.sql`, `backend/internal/db/migrate_depth_test.go`
- `backend/internal/api/depth_e2e_test.go`
- `backend/internal/api/router.go:67,176-178`, `backend/internal/spatial/service.go:163-196` (GetMap settings)
- `openapi/openapi.yaml:454-520,1307-1360` (depth-tiles + depth-survey paths, MapSettings, DepthSurvey schema)
- `web/src/map/MapView.tsx:290,431` (addDepthRaster + call site), `web/src/map/layerToggles.ts:42-66`, `web/src/pages/AdminHarbor.tsx:60-62,327-373,644-690`

**Convention reminders:** OpenAPI-first (regen both ends — convention #1); sqlc is the DB boundary (#2); every tenant table carries `tenant_id` + RLS forced (#3); server is source of truth (#6); all code ships with tests (#17); CLAUDE.md updated in the SAME change (#12).

---

## Task 0: Branch

- [ ] **Step 1: Create a feature branch** (we're on `master`).

```bash
git checkout -b feat/sonar-imagery-layer
```

---

## Task 1: Migration 0044 — sonar tables

**Files:**
- Create: `backend/migrations/0044_sonar_surveys.up.sql`
- Create: `backend/migrations/0044_sonar_surveys.down.sql`
- Test: `backend/internal/db/migrate_sonar_test.go`

- [ ] **Step 1: Write the up migration** (mirror 0035's depth tables; no GUC — drivers already on).

```sql
-- 0044_sonar_surveys.up.sql
-- Side-scan sonar imagery: a per-tenant uploaded RGB mosaic (postgis_raster), rendered as a
-- display-only map backdrop. Parallel to depth_surveys/depth_raster_tiles (migration 0035);
-- the GTiff + PNG GDAL drivers are already enabled DB-wide (0035/0036).

-- One active sonar survey per tenant (replace on re-upload).
CREATE TABLE sonar_surveys (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name        text NOT NULL DEFAULT '',
    source_srid integer NOT NULL,
    extent      geometry(Polygon,4326),
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sonar_surveys_tenant ON sonar_surveys (tenant_id);
ALTER TABLE sonar_surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE sonar_surveys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sonar_surveys
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

CREATE TABLE sonar_raster_tiles (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    survey_id uuid NOT NULL REFERENCES sonar_surveys(id) ON DELETE CASCADE,
    rast      raster NOT NULL
);
CREATE INDEX idx_sonar_raster_tiles_conv ON sonar_raster_tiles USING GIST (ST_ConvexHull(rast));
CREATE INDEX idx_sonar_raster_tiles_tenant ON sonar_raster_tiles (tenant_id);
ALTER TABLE sonar_raster_tiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE sonar_raster_tiles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sonar_raster_tiles
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```

- [ ] **Step 2: Write the down migration.**

```sql
-- 0044_sonar_surveys.down.sql
DROP TABLE IF EXISTS sonar_raster_tiles;
DROP TABLE IF EXISTS sonar_surveys;
```

- [ ] **Step 3: Write the migration test** (mirror `migrate_depth_test.go`'s structure — apply up, assert tables + RLS forced + policy, apply down, assert gone). Read `backend/internal/db/migrate_depth_test.go` first and copy its harness. Adjust: migrate to `Migrate(44)` (depth's test uses `Migrate(35)`); assert only `sonar_surveys`/`sonar_raster_tiles` (drop the depth test's `survey_vector_features` assertion); after `Steps(-1)` assert both sonar tables are gone.

- [ ] **Step 4: Run the migration test.**

Run: `cd backend && go test ./internal/db/ -run Sonar -timeout 300s`
Expected: PASS (testcontainers or `HARBOR_TEST_DATABASE_URL`).

- [ ] **Step 5: Commit.**

```bash
git add backend/migrations/0044_sonar_surveys.*.sql backend/internal/db/migrate_sonar_test.go
git commit -m "feat(sonar): migration 0044 — sonar_surveys + sonar_raster_tiles (RLS forced)"
```

---

## Task 2: sqlc queries + schema registration

**Files:**
- Modify: `backend/queries/spatial.sql` (append a sonar section)
- Modify: `backend/sqlc.yaml` (add the 0044 schema file if it lists migrations explicitly)
- Generates: `backend/internal/db/gen/spatial.sql.go`

- [ ] **Step 1: Confirm how sqlc reads the schema.** Read `backend/sqlc.yaml` — if it enumerates migration files, add `migrations/0044_sonar_surveys.up.sql`; if it globs `migrations/*.up.sql`, no change (0005/0033/0036 are excluded as GUC-only — 0044 is NOT GUC-only, so it must be included).

- [ ] **Step 2: Append sonar queries to `queries/spatial.sql`.** Reuse the existing `GdalRasterMeta`/`GdalRasterExtentGeoJSON`/`SetDepthIngestTimeout` (shared, not duplicated). Add:

```sql
-- ---------- sonar imagery (display-only RGB backdrop) ----------

-- name: SonarNoData :one
-- Band-1 NODATA of the uploaded raster (NULL when the source declares none). Diagnostic at
-- ingest; the render recomputes transparency from the stored tiles.
SELECT ST_BandNoDataValue(ST_FromGDALRaster(sqlc.arg(data)::bytea), 1)::float8 AS nodata;

-- name: DeleteSonarSurveysForTenant :exec
DELETE FROM sonar_surveys WHERE tenant_id = $1;

-- name: InsertSonarSurvey :one
INSERT INTO sonar_surveys (tenant_id, name, source_srid, extent)
VALUES ($1, $2, $3, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(extent)), 4326))
RETURNING id, created_at;

-- name: TileSonarSurvey :exec
-- Tile the uploaded RGB raster into 128x128 chunks under the survey (native CRS, all in DB).
INSERT INTO sonar_raster_tiles (tenant_id, survey_id, rast)
SELECT $1, $2, ST_Tile(ST_FromGDALRaster(sqlc.arg(data)::bytea), 128, 128);

-- name: GetSonarSurveyForTenant :one
SELECT id, name, source_srid,
       COALESCE(ST_AsGeoJSON(extent)::text, '')::text AS extent_json, created_at
FROM sonar_surveys WHERE tenant_id = $1
ORDER BY created_at DESC LIMIT 1;

-- name: SonarTileHasContent :one
WITH env AS (SELECT ST_TileEnvelope(sqlc.arg(z)::int, sqlc.arg(x)::int, sqlc.arg(y)::int) AS e3857),
     env_native AS (SELECT ST_Transform((SELECT e3857 FROM env), sqlc.arg(srid)::int) AS en)
SELECT EXISTS(
         SELECT 1 FROM sonar_raster_tiles t
         WHERE ST_Intersects(t.rast, (SELECT en FROM env_native))
       )::bool AS has_content;

-- name: RenderSonarTile :one
-- PLACEHOLDER — the exact RGBA expression is settled by the Task 3 spike against a real RGB
-- fixture, then pasted here verbatim. See Task 3 for the starting-point query + iteration steps.
SELECT NULL::bytea AS png WHERE false;
```

- [ ] **Step 3: Regenerate sqlc.** (The `RenderSonarTile` placeholder is finalized in Task 3 — regen again then.)

Run: `cd backend && sqlc generate` (or `make generate` from repo root).
Expected: no errors; `internal/db/gen/spatial.sql.go` gains the sonar funcs.

- [ ] **Step 4: Commit.**

```bash
git add backend/queries/spatial.sql backend/sqlc.yaml backend/internal/db/gen/
git commit -m "feat(sonar): sqlc queries for sonar survey ingest/read/tile (render placeholder)"
```

---

## Task 3: Render spike + finalize the RGBA tile query

The depth render single-bands + colormaps. Sonar needs **3 RGB bands + an alpha** so no-data/black borders are transparent. `ST_Union` over multiband tiles and the alpha construction need to be validated against a real RGB raster before being trusted — exactly how the depth render was spike-validated.

**Files:**
- Modify: `backend/queries/spatial.sql` (replace the `RenderSonarTile` placeholder)
- Scratch (not committed): a psql session

- [ ] **Step 1: Stand up a scratch RGB raster in psql.** Against the dev DB (`harbor start` running, or the superuser `DATABASE_URL`), build a 3-band 8BUI raster covering a known web-mercator tile so you can iterate:

```sql
-- a 256x256 3-band RGB raster in 3857 over tile z=14 of a Provincetown-ish location, with a
-- black (0,0,0) border block to test transparency. Adjust the envelope to a real z/x/y.
CREATE TEMP TABLE scratch AS
SELECT ST_AddBand(
         ST_AddBand(
           ST_AddBand(ST_MakeEmptyRaster(256,256, -7849000, 5215000, 30, -30, 0,0, 3857),
                      '8BUI'::text, 200, 0),     -- R
           '8BUI'::text, 120, 0),                -- G
         '8BUI'::text, 60, 0) AS rast;           -- B
```

- [ ] **Step 2: Iterate the render expression** until `ST_AsPNG` returns a valid 4-band RGBA PNG with transparent no-data. Starting point (adapt the depth `RenderDepthTile` scaffolding to 3 bands + alpha):

```sql
WITH env AS (SELECT ST_TileEnvelope(:z,:x,:y) AS e3857),
     bounds AS (SELECT ST_XMin(e3857) xmin, ST_YMin(e3857) ymin, ST_XMax(e3857) xmax, ST_YMax(e3857) ymax, e3857 FROM env),
     ref AS (  -- 3-band 8BUI empty reference, NODATA 0, spanning the whole tile
       SELECT ST_AddBand(ST_MakeEmptyRaster(256,256,b.xmin,b.ymax,(b.xmax-b.xmin)/256.0,-((b.ymax-b.ymin)/256.0),0,0,3857),
                ARRAY[ROW('8BUI',0,0)::addbandarg, ROW('8BUI',0,0)::addbandarg, ROW('8BUI',0,0)::addbandarg]) AS rast
       FROM bounds b),
     env_native AS (SELECT ST_Transform((SELECT e3857 FROM bounds), :srid) AS en),
     clipped AS (  -- union each of the 3 bands across intersecting native tiles
       SELECT ST_Union(t.rast, ARRAY[ROW(1,'LAST')::unionarg, ROW(2,'LAST')::unionarg, ROW(3,'LAST')::unionarg]) AS rast
       FROM sonar_raster_tiles t WHERE ST_Intersects(t.rast, (SELECT en FROM env_native))
       HAVING ST_Union(t.rast, ARRAY[ROW(1,'LAST')::unionarg]) IS NOT NULL),
     aligned AS (SELECT ST_Resample(ST_Transform((SELECT rast FROM clipped),3857),(SELECT rast FROM ref)) AS rast),
     rgb AS (  -- map each band onto the full-tile ref so the output spans 256x256
       SELECT ST_AddBand(ST_AddBand(
                ST_MapAlgebra((SELECT rast FROM ref),1,(SELECT rast FROM aligned),1,'[rast2]','8BUI','FIRST'),
                ST_MapAlgebra((SELECT rast FROM ref),2,(SELECT rast FROM aligned),2,'[rast2]','8BUI','FIRST')),
                ST_MapAlgebra((SELECT rast FROM ref),3,(SELECT rast FROM aligned),3,'[rast2]','8BUI','FIRST')) AS rast),
     alpha AS (  -- 0 where all three bands are 0 (no-data / black border), else 255
       SELECT ST_MapAlgebra((SELECT rast FROM rgb),1,(SELECT rast FROM rgb),2,
                'CASE WHEN [rast1]=0 AND [rast2]=0 THEN 0 ELSE 255 END','8BUI') AS a)
SELECT ST_AsPNG(ST_AddBand((SELECT rast FROM rgb), (SELECT a FROM alpha)))::bytea;
```

Notes while iterating: if `ST_Union(rast, unionarg[])` misbehaves on the fixture, fall back to per-band `ST_Union(rast, 1|2|3)` combined via `ST_AddBand`. The alpha's "all-zero → transparent" rule is the no-NODATA fallback; if the real HF GeoTIFF declares a band NODATA (check `SonarNoData` at ingest — see Task 4), the clip already yields NODATA there and the alpha CASE still produces 0 for those cells. Confirm `ST_AsPNG` of a 4-band raster yields RGBA (PNG driver supports 1/3/4 bands).

- [ ] **Step 3: Paste the validated query** into `queries/spatial.sql` replacing the `RenderSonarTile` placeholder, parameterized as `sqlc.arg(z|x|y|srid)` (no colormap arg). Keep the leading comment documenting the RGBA/alpha approach.

- [ ] **Step 4: Regenerate + build.**

Run: `cd backend && sqlc generate && go build ./...`
Expected: clean; `RenderSonarTile` returns `[]byte`.

- [ ] **Step 5: Commit.**

```bash
git add backend/queries/spatial.sql backend/internal/db/gen/
git commit -m "feat(sonar): RGBA tile render query (spike-validated, transparent no-data)"
```

---

## Task 4: spatial service — `sonar.go`

**Files:**
- Create: `backend/internal/spatial/sonar.go`
- Test: `backend/internal/spatial/sonar_test.go` (DB-backed, mirror `depth_test.go`)

- [ ] **Step 1: Write the service** mirroring the depth methods (`service.go:614-800`):

```go
package spatial

// SonarSurvey is the tenant's active sonar imagery mosaic (display-only).
type SonarSurvey struct {
	ID            uuid.UUID `json:"id"`
	Name          string    `json:"name"`
	SourceSrid    int       `json:"sourceSrid"`
	ExtentGeoJSON string    `json:"extentGeoJson"`
	CreatedAt     time.Time `json:"createdAt"`
}

// IngestSonarSurvey ingests an uploaded RGB sonar GeoTIFF into the sonar tables, entirely in
// the DB (GDAL lives in the DB). Validates the CRS is projected/metric (else ErrBadSurvey),
// replaces the tenant's prior survey, and tiles the raster. One tenant tx.
func (s *Service) IngestSonarSurvey(ctx context.Context, tenantID uuid.UUID, data []byte, name string) (SonarSurvey, error) {
	var out SonarSurvey
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if e := q.SetDepthIngestTimeout(ctx); e != nil { return e }
		meta, e := q.GdalRasterMeta(ctx, data)
		if e != nil { return e }
		if meta.Srid == 0 { return ErrBadSurvey }
		metric, e := s.sridIsMetric(ctx, int(meta.Srid))
		if e != nil { return e }
		if !metric { return ErrBadSurvey }
		// NODATA is diagnostic only (render recomputes transparency); ignore errors.
		_, _ = q.SonarNoData(ctx, data)
		extent, e := q.GdalRasterExtentGeoJSON(ctx, data)
		if e != nil { return e }
		if e := q.DeleteSonarSurveysForTenant(ctx, tenantID); e != nil { return e }
		row, e := q.InsertSonarSurvey(ctx, gen.InsertSonarSurveyParams{
			TenantID: tenantID, Name: name, SourceSrid: meta.Srid, Extent: extent,
		})
		if e != nil { return e }
		if e := q.TileSonarSurvey(ctx, gen.TileSonarSurveyParams{TenantID: tenantID, SurveyID: row.ID, Data: data}); e != nil { return e }
		out = SonarSurvey{ID: row.ID, Name: name, SourceSrid: int(meta.Srid), ExtentGeoJSON: extent, CreatedAt: row.CreatedAt.Time}
		return nil
	})
	return out, err
}

// GetSonarSurvey returns the tenant's active sonar survey (exists=false when none).
func (s *Service) GetSonarSurvey(ctx context.Context, tenantID uuid.UUID) (SonarSurvey, bool, error) { /* mirror GetDepthSurvey */ }

// DeleteSonarSurvey removes the tenant's sonar survey (cascades its raster tiles).
func (s *Service) DeleteSonarSurvey(ctx context.Context, tenantID uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		return q.DeleteSonarSurveysForTenant(ctx, tenantID)
	})
}

// RenderSonarTile renders one RGBA XYZ PNG tile from the tenant's sonar raster. hasContent is
// false (png nil) when there's no survey OR the tile is outside coverage (caller → 204).
func (s *Service) RenderSonarTile(ctx context.Context, tenantID uuid.UUID, z, x, y int) (png []byte, hasContent bool, err error) {
	err = s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		ss, e := q.GetSonarSurveyForTenant(ctx, tenantID)
		if errors.Is(e, pgx.ErrNoRows) { return nil } else if e != nil { return e }
		has, e := q.SonarTileHasContent(ctx, gen.SonarTileHasContentParams{Z: int32(z), X: int32(x), Y: int32(y), Srid: ss.SourceSrid})
		if e != nil { return e }
		if !has { return nil }
		b, e := q.RenderSonarTile(ctx, gen.RenderSonarTileParams{Z: int32(z), X: int32(x), Y: int32(y), Srid: ss.SourceSrid})
		if e != nil { return e }
		if len(b) == 0 { return nil }
		png, hasContent = b, true
		return nil
	})
	return png, hasContent, err
}
```

(Fill `GetSonarSurvey` by copying `GetDepthSurvey` and dropping the datum/offset/range fields. Confirm the generated `InsertSonarSurveyParams.Extent` type matches what `GdalRasterExtentGeoJSON` returns — it's a `string` GeoJSON, same as depth.)

- [ ] **Step 2: Write the service test** (`sonar_test.go`): a DB-backed test that builds a tiny in-DB RGB GeoTIFF (reuse whatever `depth_test.go` does to synthesize a raster — likely `ST_AsGDALRaster(... , 'GTiff')` to get bytes), ingests it, asserts a `sonar_surveys` row + ≥1 tile, and `RenderSonarTile` over a covering tile returns a valid PNG (`\x89PNG` signature) while an off-coverage tile returns `hasContent=false`. Read `depth_test.go` for the fixture-synthesis pattern first.

- [ ] **Step 3: Run the test.**

Run: `cd backend && go test ./internal/spatial/ -run Sonar -timeout 300s`
Expected: PASS.

- [ ] **Step 4: Commit.**

```bash
git add backend/internal/spatial/sonar.go backend/internal/spatial/sonar_test.go
git commit -m "feat(sonar): spatial service — ingest/get/delete/render sonar survey"
```

---

## Task 5: Generalize the tile cache by layer

**Files:**
- Modify: `backend/internal/api/depth_tiles_handler.go`

- [ ] **Step 1: Add a layer discriminator to the cache key + clear helper.** Change `tileKey` to take a `layer string` (`tenantID + "|" + layer + "|" + z + "|" + x + "|" + y`); update the depth call site to pass `"depth"`. Generalize `clearDepthTileCache` → keep it (calls `clearTenant`, which prefix-matches `tenantID + "|"` — still correct since the layer segment follows). Add `clearSonarTileCache(tid)` as a sibling (also delegates to `clearTenant`, which already drops ALL of the tenant's tiles regardless of layer — acceptable; both layers re-render lazily). Update the doc comment on `tileKey`/`tileCache` to mention the layer segment.

- [ ] **Step 2: Build + run the existing depth tile tests** to confirm no regression.

Run: `cd backend && go build ./... && go test ./internal/api/ -run Depth -timeout 300s`
Expected: PASS.

- [ ] **Step 3: Commit.**

```bash
git add backend/internal/api/depth_tiles_handler.go
git commit -m "refactor(sonar): key the tile cache by layer so depth + sonar coexist"
```

---

## Task 6: OpenAPI contract additions

**Files:**
- Modify: `openapi/openapi.yaml`
- Generates: `backend/internal/api/gen.go`, `packages/core/src/generated/schema.ts`

- [ ] **Step 1: Add the paths + schema**, mirroring the depth equivalents (`openapi.yaml:454-520,1349`):
  - `GET /map/sonar-tiles/{z}/{x}/{y}` → `image/png` (operationId `getSonarTile`; 200/204/404; document "hand-mounted binary").
  - `/admin/sonar-survey`: `GET` (operationId `getSonarSurvey` → 200 `SonarSurvey` / 404), `POST` (operationId `uploadSonarSurvey`, multipart `file`+`name`, 200 `SonarSurvey` / 400 / 413; document "hand-mounted"), `DELETE` (operationId `deleteSonarSurvey` → 204).
  - `MapSettings`: add `hasSonarSurvey: { type: boolean, ... }` and add it to the `required` list.
  - New schema `SonarSurvey`: `{ id (uuid), name (string), sourceSrid (integer), extentGeoJson? , createdAt (date-time) }` with `required: [id, name, sourceSrid, createdAt]`. (Mirror `DepthSurvey` minus datum/offset/range; for `extent` follow how `DepthSurvey.extent` is modeled. NOTE: the depth schema names its CRS field `srid` — we intentionally use `sourceSrid` here for clarity; the handler maps the Go DTO's `SourceSrid` → `SonarSurvey.SourceSrid`.)

- [ ] **Step 2: Regenerate both ends.**

Run: `make generate`
Expected: clean; `gen.go` gains `UploadSonarSurvey`/`GetSonarSurvey`/`DeleteSonarSurvey`/`GetSonarTile` strict types + `MapSettings.HasSonarSurvey`; `schema.ts` gains the TS types.

- [ ] **Step 3: Commit.**

```bash
git add openapi/openapi.yaml backend/internal/api/gen.go packages/core/src/generated/
git commit -m "feat(sonar): OpenAPI — sonar-survey + sonar-tiles paths, SonarSurvey, hasSonarSurvey"
```

---

## Task 7: API handlers + router + GetMap

**Files:**
- Create: `backend/internal/api/sonar_handlers.go`
- Modify: `backend/internal/api/depth_tiles_handler.go` (add `handleSonarTile`) OR put it in `sonar_handlers.go`
- Modify: `backend/internal/api/router.go`
- Modify: `backend/internal/spatial/service.go` (GetMap: set `HasSonarSurvey`) + `MapSettings` struct

- [ ] **Step 1: `MapSettings` + GetMap.** In `service.go`, add `HasSonarSurvey bool \`json:"hasSonarSurvey"\`` to `MapSettings` (near `HasDepthSurvey`, line ~137). In `GetMap` (after the depth-survey block, ~line 195) add:

```go
// sonar survey presence (drives the display-only imagery toggle)
if _, e := q.GetSonarSurveyForTenant(ctx, tenantID); e == nil {
	out.Settings.HasSonarSurvey = true
} else if !errors.Is(e, pgx.ErrNoRows) {
	return e
}
```

- [ ] **Step 2: `sonar_handlers.go`** — mirror `depth_handlers.go`: `maxSonarUploadBytes = 512 << 20`; `sonarSurveyToAPI(ss spatial.SonarSurvey) SonarSurvey`; `handleSonarSurveyUpload` (hand-mounted multipart — `file`+`name`, 413/400, calls `IngestSonarSurvey`, `ErrBadSurvey`→400, then `s.clearSonarTileCache(tid)`, 200 JSON); strict `GetSonarSurvey`/`DeleteSonarSurvey` (DeleteSonarSurvey clears the cache); stub `UploadSonarSurvey`/`GetSonarTile` (return the 400/404 strict responses, NOT mounted). Add `handleSonarTile` mirroring `handleDepthTile` (uses `tileKey(t.ID, "sonar", z, x, y)` + `RenderSonarTile`).

- [ ] **Step 3: Router wiring** (`router.go`): public tile route next to depth (line ~67): `r.Get("/map/sonar-tiles/{z}/{x}/{y}", server.handleSonarTile)`; admin routes next to depth (lines ~176-178): `r.Get("/admin/sonar-survey", si.GetSonarSurvey)`, `r.Post("/admin/sonar-survey", server.handleSonarSurveyUpload)`, `r.Delete("/admin/sonar-survey", si.DeleteSonarSurvey)`.

- [ ] **Step 4: Build.**

Run: `cd backend && go build ./...`
Expected: clean (the strict interface is fully satisfied by the stubs + real methods).

- [ ] **Step 5: Commit.**

```bash
git add backend/internal/api/sonar_handlers.go backend/internal/api/depth_tiles_handler.go backend/internal/api/router.go backend/internal/spatial/service.go
git commit -m "feat(sonar): API handlers + routes + GetMap hasSonarSurvey"
```

---

## Task 8: Backend e2e test

**Files:**
- Create: `backend/internal/api/sonar_e2e_test.go`

- [ ] **Step 1: Write the e2e** mirroring `depth_e2e_test.go`. Read it first for the test harness (server setup, admin auth, tenant context, raster fixture). Cover:
  - Upload a small RGB GeoTIFF (synthesize fixture bytes like depth's, but 3-band 8BUI) via `POST /admin/sonar-survey` → 200 + `SonarSurvey`.
  - `GET /map` → `settings.hasSonarSurvey == true`.
  - `GET /map/sonar-tiles/{z}/{x}/{y}` over a covering tile → 200 `image/png` + valid PNG signature; an off-coverage tile → 204.
  - `DELETE /admin/sonar-survey` → 204; then `GET /map` → `hasSonarSurvey == false` and the tile → 204.
  - Non-admin on each `/admin/sonar-survey` verb → 403; apex (no tenant) tile → 404.
  - (If the depth e2e asserts RLS cross-tenant isolation, mirror it.)

- [ ] **Step 2: Run.**

Run: `cd backend && go test ./internal/api/ -run Sonar -timeout 300s`
Expected: PASS.

- [ ] **Step 3: Commit.**

```bash
git add backend/internal/api/sonar_e2e_test.go
git commit -m "test(sonar): ingest/render/delete e2e + hasSonarSurvey + 403/404/RLS"
```

---

## Task 9: Frontend — toggle group

**Files:**
- Modify: `web/src/map/layerToggles.ts`
- Modify: `web/src/map/useMapData.ts` (the hand-written `MapSettings` local type — add `hasSonarSurvey?: boolean` next to `hasDepthSurvey`; WITHOUT this, `d.settings.hasSonarSurvey` here and `data.settings.hasSonarSurvey` in Task 10 won't typecheck)
- Modify/verify: `web/src/map/layerToggles.test.ts`

- [ ] **Step 1: Write the failing test.** In `layerToggles.test.ts`, add a case: a `MapData` with `settings.hasSonarSurvey: true` yields a group with `key:"sonar"` from `presentToggleGroups`; with it false/absent, no sonar group. (Match the existing depth test's shape.)

- [ ] **Step 2: Run it — fails.**

Run: `pnpm --filter web test -- layerToggles`
Expected: FAIL (no sonar group yet).

- [ ] **Step 3: Implement.** Extend `ToggleGroup.key` union (line 43) with `"sonar"`. Add to `LAYER_TOGGLE_GROUPS` (after `depth`, line 63):

```ts
{ key: "sonar", label: "Sonar", layers: ["sonar-raster"], present: (d) => d.settings.hasSonarSurvey === true, swatch: { kind: "fill", color: "#64748b" } },
```

(If `MapData`/`settings` is a generated type, `hasSonarSurvey` arrives via the regenerated `@harbor/core` schema from Task 6 — verify it's present; otherwise widen the local type.)

- [ ] **Step 4: Run — passes.**

Run: `pnpm --filter web test -- layerToggles`
Expected: PASS.

- [ ] **Step 5: Commit.**

```bash
git add web/src/map/layerToggles.ts web/src/map/layerToggles.test.ts
git commit -m "feat(sonar): Sonar layer-toggle group (present when hasSonarSurvey)"
```

---

## Task 10: Frontend — MapView raster layer

**Files:**
- Modify: `web/src/map/MapView.tsx`

- [ ] **Step 1: Add `addSonarRaster`** mirroring `addDepthRaster` (line 290). Source `sonar-tiles` (`${window.location.origin}/api/v1/map/sonar-tiles/{z}/{x}/{y}.png`, `tileSize:256`), layer `sonar-raster` (`type:"raster"`, `paint:{ "raster-opacity": 0.85 }`). Insert it at the **very bottom** — `beforeId` = `depth-raster` if present, else the same lowest-vector-overlay target `addDepthRaster` uses (so sonar sits below depth and below all vectors). Guard `if (!map.getSource(...))` / `if (!map.getLayer(...))`. Gate the whole call on `data.settings.hasSonarSurvey`.

- [ ] **Step 2: Call it** in `applyData` right before/after `addDepthRaster(map, data)` (line ~431) — order so sonar is added first (lands lowest) or use the `depth-raster` `beforeId` to force order; verify the intended stack: basemap < sonar < depth < vectors.

- [ ] **Step 3: Build + run the MapView tests** (the raster layer itself is the jsdom carve-out; just ensure nothing breaks).

Run: `pnpm --filter web test -- MapView && pnpm --filter web build`
Expected: PASS + clean build.

- [ ] **Step 4: Commit.**

```bash
git add web/src/map/MapView.tsx
git commit -m "feat(sonar): MapView sonar-raster layer (below depth + vectors, opacity 0.85)"
```

---

## Task 11: Frontend — AdminHarbor uploader

**Files:**
- Modify: `web/src/pages/AdminHarbor.tsx`

- [ ] **Step 1: Add sonar state + handlers** mirroring the depth uploader (`AdminHarbor.tsx:60-62,327-373,644-690`): a `sonarSurvey` fetch (`GET /admin/sonar-survey`), a `sonarFile` ref + `sonarUploading` state, an `uploadSonar()` (plain `fetch` `FormData` with `file`+`name` to `/api/v1/admin/sonar-survey`, same CSRF/credentials pattern as depth; on success refetch + flash), and a `removeSonar()` (`api.DELETE("/admin/sonar-survey")` + refetch). No datum/offset inputs.

- [ ] **Step 2: Add the Sonar uploader UI** in the "Survey data" panel (after the bathymetry block, ~line 690): a labeled "Sonar imagery" sub-section — when a survey exists show its name + a **Remove** button; else a file input + name field + an **Upload** button reading "Uploading…" + `disabled` while `sonarUploading`. Reuse the existing flash + button primitives.

- [ ] **Step 3: Build + test.**

Run: `pnpm --filter web test && pnpm --filter web build`
Expected: PASS + clean build (AdminHarbor's map is the jsdom carve-out; if there's an AdminHarbor test, keep it green).

- [ ] **Step 4: Commit.**

```bash
git add web/src/pages/AdminHarbor.tsx
git commit -m "feat(sonar): AdminHarbor sonar uploader + remove (Survey data panel)"
```

---

## Task 12: Docs (convention #12) + full gate

**Files:**
- Modify: `CLAUDE.md`
- Modify: `README.md` (only if user-facing setup/commands changed — likely just a one-line mention)

- [ ] **Step 1: Update CLAUDE.md** in the Geospatial section: document `sonar_surveys`/`sonar_raster_tiles` (migration 0044), the `POST/GET/DELETE /admin/sonar-survey` + public `GET /map/sonar-tiles/{z}/{x}/{y}` endpoints, the `hasSonarSurvey` MapSettings field, the 512 MB upload cap, the display-only RGBA render (transparent no-data, no colormap, doesn't feed validation), the layer-cache-by-layer change, and the frontend `sonar-raster` layer + Sonar toggle + AdminHarbor uploader. Note the migration number bump (latest is now 0044).

- [ ] **Step 2: Run the full gate.**

Run:
```bash
cd backend && go test ./... -timeout 600s
cd /Users/arelenglish/Developer/harbor_master && pnpm --filter web test && pnpm --filter web build
make generate   # confirm the contract is clean (no diff)
git status --porcelain   # generate produced no drift
```
Expected: all green; `make generate` leaves no diff.

- [ ] **Step 3: Commit.**

```bash
git add CLAUDE.md README.md
git commit -m "docs(sonar): document the sonar imagery layer (tables, endpoints, render, web)"
```

---

## Definition of done

The HM uploads the HF side-scan mosaic via AdminHarbor → "Survey data" (full-res, in-flight feedback); a visitor on that tenant toggles "Sonar" and sees the seafloor imagery as a backdrop (off by default, persisted per-browser, transparent no-data borders). Tiles render on demand (RGBA PNG), cached + tenant-scoped + public, display-only. Migration 0044 is down-reversible; the upload cap is 512 MB; tests cover the migration, ingest/render e2e (valid PNG, uncovered 204, delete-cascade, hasSonarSurvey, 403/404, RLS), and the web toggle group; the full gate passes; CLAUDE.md is updated in the same change.

## Notes / risks
- **Render SQL is spike-gated (Task 3)** — the multiband `ST_Union` + alpha is the one genuinely-new bit; validate against a real RGB raster before trusting it. The depth render was settled the same way.
- **512 MB upload** is read into memory then shuttled to Postgres — watch Railway container memory on the first prod ingest of the ~351 MB HF file (documented operational caveat, per the user's full-res choice).
- **Both depth + sonar on at once** — sonar sits lowest, depth's translucent colors read over it; verify the layer order visually during manual smoke.
