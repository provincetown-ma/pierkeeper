# Sonar imagery layer (side-scan backdrop) — design

**Date:** 2026-06-18
**Status:** Design (approved to write spec)
**Builds on:** the shipped depth-raster pipeline (`docs/superpowers/specs/2026-06-10-depth-map-ux-design.md`) —
`depth_surveys`/`depth_raster_tiles` (postgis_raster, migration 0035), the server-rendered XYZ tile endpoint
`GET /map/depth-tiles/{z}/{x}/{y}.png` (migration 0036 PNG driver), the MapLibre raster layer +
`layerToggles`/`layerPrefs`, and the AdminHarbor "Survey data" upload UI.

## 1. Summary

Add a **side-scan sonar imagery layer** to the harbor map: the HM uploads the CCS side-scan mosaic
(`2025_Ptown_Harbor_HF_rev1.tif` — the **HF / high-frequency** product), it's tiled in-DB, and it renders
as a **public, toggleable raster backdrop** on the map — exactly like the depth raster, but as plain RGB
imagery instead of a color-by-depth ramp. It is **display-only**: it does NOT feed mooring placement
validation (that's what the depth survey is for).

**Scope decisions (from brainstorming):**
- **HF only** (one mosaic). LF and the per-contact `GeoTiff/Contact*.tif` files are out of scope.
- **Public** visibility (anyone on the tenant map can toggle it on), mirroring depth.
- **Full-res upload**: raise the upload cap to accept the ~351 MB HF GeoTIFF as-is (no client-side
  downsample). Operational caveat documented (memory headroom on the first prod ingest).

## 2. Why a parallel pipeline (not reuse / not generalize)

The depth pipeline is the template, but sonar differs enough that **reusing depth's tables is wrong**:
sonar is **display-only RGB** (no colormap, no depth range, no datum/offset, doesn't drive `too_shallow`),
whereas `depth_surveys` is a single-band elevation grid wired into validation. So this is a **parallel,
self-contained slice** with its own tables/queries/handlers/render, leaving the live depth feature
untouched.

- **Rejected — generalize into one `raster_overlays` table:** YAGNI (only two raster types; they render
  differently — colormap vs raw RGB), and refactoring the working depth code adds risk for little gain.
- **Rejected — stuff sonar into the depth tables with a `kind` flag:** conflates a validation input with a
  display layer.

**Genuinely-shared pieces reused (not copied):**
- The in-process **tile cache** — generalize its key from `tenantID|z|x|y` → `tenantID|layer|z|x|y` so
  depth + sonar coexist; cleared per-tenant on either survey's ingest/delete.
- The **`sridIsMetric`** CRS check (already a `Service` method).
- The depth tile-render **scaffolding** (tile-envelope → native-CRS clip → union → reproject 3857 →
  resample 256² aligned to the tile). Only the final coloring step differs.

## 3. Backend — migration 0044 (`sonar_surveys` + `sonar_raster_tiles`)

GTiff (0035) + PNG (0036) GDAL drivers are already enabled DB-wide, so **no GUC migration** is needed.

- `sonar_surveys` — one active survey per tenant (replace on re-upload):
  `id uuid PK, tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name text NOT NULL
  DEFAULT '', source_srid integer NOT NULL, extent geometry(Polygon,4326), created_at timestamptz NOT
  NULL DEFAULT now()`. No datum/offset/depth-range columns (it's imagery). Index on `tenant_id`.
  RLS `ENABLE`+`FORCE` + `tenant_isolation` policy (`current_setting('app.current_tenant_id', true)::uuid`).
- `sonar_raster_tiles` — `id uuid PK, tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  survey_id uuid NOT NULL REFERENCES sonar_surveys(id) ON DELETE CASCADE, rast raster NOT NULL`. GiST on
  `ST_ConvexHull(rast)` + a `tenant_id` index. RLS `ENABLE`+`FORCE` + `tenant_isolation`.
- **Down:** drop `sonar_raster_tiles` then `sonar_surveys` (no GUC to revert). Down-reversibility test.

Both tables added to `sqlc.yaml`'s schema list (the `rast raster` column needs no Go override — no query
selects a raw raster value, same as depth).

## 4. Backend — service (`internal/spatial/sonar.go`, new file)

Keeps `service.go` focused; mirrors the depth methods.

- `IngestSonarSurvey(ctx, tid, data []byte, name string) (SonarSurvey, error)` — one `WithTenantTx`:
  `SetDepthIngestTimeout` (reuse the existing statement-timeout query), `GdalRasterMeta` (reuse) → validate
  `Srid != 0` and `sridIsMetric` else `ErrBadSurvey`; `GdalRasterExtentGeoJSON` (reuse) for `extent`;
  capture band-1 NODATA via a new `SonarNoData` `:one` (`ST_BandNoDataValue(ST_FromGDALRaster($1), 1)` →
  nullable float) — **persisted is not required** (the render recomputes from the stored tiles), but we
  capture it at ingest to confirm the HF file's actual no-data and to drive the render branch; delete the
  prior survey (`DeleteSonarSurveysForTenant`), `InsertSonarSurvey`, then `TileSonarSurvey` (`ST_Tile`
  into `sonar_raster_tiles`, native CRS — mirrors `TileDepthSurvey`). Returns the `SonarSurvey` DTO.
- `GetSonarSurvey(ctx, tid) (SonarSurvey, bool, error)` — mirrors `GetDepthSurvey`.
- `DeleteSonarSurvey(ctx, tid) error` — `DeleteSonarSurveysForTenant` (cascades tiles).
- `RenderSonarTile(ctx, tid, z, x, y) (png []byte, hasContent bool, err error)` — `WithTenantTx`: load the
  survey (`pgx.ErrNoRows` → no content); `SonarTileHasContent` guard (intersect-EXISTS, like
  `DepthTileHasContent`); then `RenderSonarTile` query → PNG; empty bytes → no content. No colormap.

`SonarSurvey` DTO: `{ ID, Name string, SourceSrid int, ExtentGeoJSON string, CreatedAt time.Time }`.

## 5. Backend — the RGB render (the one genuinely new bit)

The HF GeoTIFF is **3-band RGB, no alpha**; outside the survey swath the raster is filled (a NODATA value
or pure black). Rendering it straight would paint a black rectangle. So `RenderSonarTile` produces an
**RGBA** PNG:

1. `env3857 := ST_TileEnvelope(z,x,y)`; clip the tenant's `sonar_raster_tiles` intersecting
   `ST_Transform(env3857, source_srid)`, `ST_Union`, `ST_Transform(...,3857)`, `ST_Resample` onto a 256²
   grid aligned to the tile (same chain as the depth render).
2. Build an **alpha band** so border/no-data pixels are transparent:
   - If the source band has a real NODATA, the resample/clip already yields NODATA there; derive alpha
     from band-1 NODATA presence (`ST_MapAlgebra` / `ST_SetBandIsNoData` semantics).
   - Fallback when there is no NODATA: **all three bands == 0 → transparent** (a legitimately-black sonar
     pixel going transparent is an acceptable cosmetic edge case).
3. `ST_AsPNG(ST_AddBand(rgb, alpha), ARRAY['ZLEVEL=6'])` → an RGBA PNG.

**Determine the HF file's actual NODATA at ingest** (the `SonarNoData` capture) so the render branch is
chosen correctly; the query handles both the NODATA-present and the all-zero-fallback cases so it's robust
either way. The exact `ST_MapAlgebra` expression is settled during implementation against a real RGB
fixture (the depth render was likewise spike-validated).

## 6. Backend — handlers / routes

Mirror the depth handlers (hand-mounted; the generated strict handlers stay stubs).

- **`POST /admin/sonar-survey`** (`auth.RequireAdmin`) — hand-mounted multipart upload
  (`handleSonarSurveyUpload`, modeled on `handleDepthSurveyUpload`): multipart `file` + `name`; **upload
  cap raised to 512 MB** (`maxSonarUploadBytes = 512 << 20`; Content-Length precheck → 413 +
  `MaxBytesReader`). Bad/geographic-CRS/unreadable raster → 400; success → 200 + the `SonarSurvey`
  summary. Clears the tenant's sonar tile-cache entries.
- **`GET /admin/sonar-survey`** (`auth.RequireAdmin`) → the `SonarSurvey` summary or 404.
- **`DELETE /admin/sonar-survey`** (`auth.RequireAdmin`) → 204; cascades tiles; clears the tile cache.
- **`GET /map/sonar-tiles/{z}/{x}/{y}`** (public, tenant-required, no auth; `.png` suffix on `y` allowed)
  → 256×256 `image/png` (binary; hand-mounted like depth-tiles). Outside coverage → **204**; apex /
  no-survey → 404 / 204. `Cache-Control: public, max-age=…`. Memoized in the shared tile cache
  (`layer="sonar"`).
- **`GET /map`** `settings` gains **`hasSonarSurvey`** (bool) — drives the toggle's `present`. Computed in
  `GetMap` from `GetSonarSurveyForTenant` (cheap EXISTS); no other `/map` shape change (the survey itself
  isn't a FeatureCollection — it's a tile layer, like depth).

`MapSettings` in `GetMap` already carries `hasDepthSurvey`; add the sibling boolean.

## 7. Contract (OpenAPI, additive)

- New path `POST/GET/DELETE /admin/sonar-survey` — document the upload (multipart) + the `SonarSurvey`
  response schema (`{ id, name, sourceSrid, extentGeoJson, createdAt }`); the multipart POST + the binary
  tile GET are **hand-mounted, not generated** (same documented pattern as depth-survey).
- New path `GET /map/sonar-tiles/{z}/{x}/{y}` returning `image/png` (documentary; hand-mounted).
- `MapSettings` schema gains **`hasSonarSurvey`** (bool). Regenerate both ends (`make generate`).

## 8. Web

- **`MapView.tsx`** — `addSonarRaster(map, data)` mirroring `addDepthRaster`: a MapLibre **raster source**
  `sonar-tiles` (`${origin}/api/v1/map/sonar-tiles/{z}/{x}/{y}.png`, `tileSize:256`) + layer `sonar-raster`
  (`raster-opacity ~0.85`), inserted at **the very bottom** (just above the basemap, below `depth-raster`)
  via `beforeId`, so when both are on, depth's semi-transparent colors read over the sonar imagery and the
  vector overlays/markers stay on top. Added once, guarded (like depth). Gated on `settings.hasSonarSurvey`.
- **`layerToggles.ts`** — a new `"sonar"` group. **Extend the `ToggleGroup.key` union** with `"sonar"`
  (it's a closed string union today) and reuse an **existing swatch kind** (no new kind — the union is
  `"outline" | "fill" | "dash" | "dot" | "gradient"`; use a neutral grayscale `fill`, e.g.
  `swatch:{ kind:"fill", color:"#64748b" }`, since sonar imagery reads as gray):
  `{ key:"sonar", label:"Sonar", layers:["sonar-raster"], present:(d)=>d.settings.hasSonarSurvey===true,
  swatch:{ kind:"fill", color:"#64748b" } }`. `presentToggleGroups` already renders only data-bearing groups;
  `layerPrefs` already persists per-group (so sonar gets its own persisted on/off **for free**, per-origin).
  **Default off** (a heavy backdrop). No legend (imagery, not a ramp).
- **`AdminHarbor.tsx`** "Survey data" panel — a **Sonar** uploader mirroring the bathymetry GeoTIFF one:
  `file` + `name` inputs, an in-flight "Uploading…" + disabled affordance on the big POST (the `uploading`
  state pattern), success/error flash, and a **"Remove sonar"** action (`DELETE /admin/sonar-survey`). No
  datum/offset fields (imagery needs none).

## 9. Error handling

Non-metric/geographic CRS or unreadable raster → 400 (`ErrBadSurvey`, reused); > 512 MB → 413; tile
outside coverage → 204; apex / no-survey tile → 404 / 204; non-admin on any `/admin/sonar-survey` → 403.
Tile cache cleared per-tenant on sonar ingest/delete.

## 10. Out of scope / future

- The LF mosaic; per-contact `Contact*.tif` overlays; client-side downsample/compression; configurable
  opacity/contrast; sonar as a placement restriction; promoting a sonar contact into a managed mooring.
  v1 is one HF mosaic, uploaded full-res, rendered on demand + cached, toggleable, public.

## 11. Testing

- **Migration 0044** up/down reversibility (`internal/db`): tables + RLS forced + policy present; down
  drops both.
- **Ingest/render e2e** (`internal/api`, real PostGIS w/ GDAL): upload a **small RGB GeoTIFF fixture**
  (built in-test, mirroring the depth fixture approach) → a `sonar_surveys` row + ≥1 `sonar_raster_tiles`;
  `GET /map/sonar-tiles/...` over a covered tile → 200 `image/png` with a valid PNG signature + non-trivial
  bytes; an uncovered tile → 204; `DELETE` cascades the tiles; `GET /map` reports `hasSonarSurvey=true`
  then `false` after delete; non-admin on the admin endpoints → 403; apex tile → 404. RLS: one tenant's
  tiles aren't visible to another.
- **No colormap unit** needed; the alpha/NODATA-transparency logic is exercised by the render e2e
  (assert the covered tile is a valid PNG and an out-of-swath/uncovered request is 204).
- **Frontend** (Vitest+RTL+MSW): `layerToggles.test.ts` gains the **Sonar** group (present when
  `hasSonarSurvey`, absent otherwise). The MapLibre raster source/layer render is the documented **jsdom
  carve-out** (manual smoke).
- **Gate:** `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build` + clean `make generate`.

## 12. Definition of done

The HM uploads the HF side-scan mosaic via AdminHarbor → "Survey data" (full-res, with in-flight feedback);
a boater/visitor on that tenant can **toggle "Sonar"** on and see the seafloor imagery as a map backdrop
(off by default, choice persisted per-browser; no-data borders transparent). Tiles render on demand from the
stored raster (RGBA PNG), are cached + tenant-scoped + public-readable, and are display-only (no effect on
placement validation). Migration 0044 is down-reversible; the upload cap is 512 MB; tests cover the
migration, the ingest/render e2e (valid PNG, uncovered 204, delete-cascade, `hasSonarSurvey`, RLS, 403/404),
and the web toggle group; the full gate passes; **CLAUDE.md** documents the new tables, endpoints, the
`hasSonarSurvey` settings field, the frontend sonar layer/toggle, and the raised upload cap (convention #12).
