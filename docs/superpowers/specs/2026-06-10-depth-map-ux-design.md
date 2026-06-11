# Depth feature — map UX (tiles + toggles + upload feedback) — design

**Date:** 2026-06-10
**Status:** Design (approved to write spec)
**Builds on:** the shipped depth/draft feature (`docs/superpowers/specs/2026-06-10-depth-draft-design.md`) —
`depth_surveys`/`depth_raster_tiles` (postgis_raster, migration 0035), the `GET /map` survey layers
(`eelgrass`/`mooringBlocks`), and the AdminHarbor "Survey data" upload UI.

## 1. Summary

Three UX additions now that real survey data is loadable:
1. **Upload processing feedback** — the Survey-data upload controls show an in-flight state (the 90 MB
   bathymetry upload currently looks frozen until success).
2. **Map layer toggles** — show/hide the survey layers (Depth, Eelgrass, Mooring blocks) from a map
   control, alongside the existing satellite/zoom controls.
3. **Depth visualization** — the bathymetry rendered as a **color-by-depth raster overlay** (shallow =
   warm → deep = blue) via **server-rendered XYZ tiles**, toggleable, with a depth legend.

## 2. Depth tiles (the substantive part)

- **Endpoint:** `GET /api/v1/map/depth-tiles/{z}/{x}/{y}.png` — **public** (tenant resolved by host, like
  `GET /map`; auth-optional → 404 at the apex / no tenant). A **hand-mounted plain chi handler** (binary
  PNG output, not strict-server JSON — same pattern as the multipart upload handler). `204 No Content`
  (or a 1×1 transparent PNG) when the tenant has no survey or the tile is outside coverage.
- **Render (in-DB, per tile):** `env3857 := ST_TileEnvelope(z,x,y)`; transform to the survey's native CRS
  (`ST_Transform(env3857, source_srid)`); clip the tenant's `depth_raster_tiles` intersecting it, union;
  reproject/resample the result to a 256×256 raster aligned to the tile in Web Mercator (3857); apply
  **`ST_ColorMap`** with a depth ramp; `ST_AsPNG` (transparent over nodata so land/unsurveyed shows the
  basemap through). RLS-scoped (`WithTenantTx`).
- **The colormap** is built in **elevation space** (the raster band is NAVD88 elevation; depth =
  `low_water_offset_m − elevation`). The handler derives ~5 breakpoints from the survey's stored depth
  range: `elevation = low_water_offset_m − depth`, mapping shallow depths (≈0 m, high elevation) → warm
  (red/orange = caution) and deep (max_depth_m, low elevation) → blue, `nv 0 0 0 0` (transparent nodata).
- **GDAL PNG driver (de-risk finding):** migration 0035 enabled only `GTiff` in
  `postgis.gdal_enabled_drivers`; `ST_AsPNG` needs the **PNG output driver** too. **Migration 0036** sets
  the DB-level GUC to **`'GTiff PNG'`** (dynamic `ALTER DATABASE %I` per the 0035 precedent; inherited by
  the `harbor_app` pool opened after migrate). Down → back to `'GTiff'`. (Spike-verified: with
  `'GTiff PNG'`, `ST_AsPNG(ST_ColorMap(ST_Transform(rast,3857), …))` returns a valid PNG.)
- **Caching:** tiles are deterministic per (tenant, active survey, z/x/y). Set `Cache-Control:
  public, max-age=…`. Add a small in-memory LRU keyed by `tenant_id + survey_id + z/x/y` (bounded, e.g.
  a few hundred entries) so repeated pans don't re-query; invalidated implicitly when a new survey
  replaces the old (the survey_id changes). Keep it simple — no external cache in v1.
- **Cost/perf:** each tile clips a few native tiles + reprojects a small raster — acceptable for a
  harbor-scale survey, and cached. No tile pre-generation.

## 3. Web

- **Raster layer + legend (`MapView`):** a MapLibre **raster source** `{ type:'raster', tiles:
  ['{origin}/api/v1/map/depth-tiles/{z}/{x}/{y}.png'], tileSize:256 }` + a raster layer, added when a
  survey exists (`settings.hasDepthSurvey`). A **depth legend** (the color ramp + meter labels, derived
  from the survey's depth range exposed on `/map` settings — add `depthRange {minM,maxM}` or reuse the
  existing min/max via a small `depthRange` settings field) shown only when the Depth layer is on.
- **Layer toggle control:** a small custom MapLibre control (a panel of checkboxes, mounted like
  `addSatelliteToggle`) — **Depth**, **Eelgrass**, **Mooring blocks** — toggling each layer's
  `visibility` (`map.setLayoutProperty(id, 'visibility', 'visible'|'none')`). Default: Depth ON (when a
  survey exists), Eelgrass + blocks ON. Lives in `web/src/map/` (e.g. `layerToggles.ts`), used by both the
  public map (`MapView`) and the admin map where relevant. Only shows toggles for layers that have data.
- **Upload feedback (`AdminHarbor` Survey-data):** each upload control (bathymetry + the two GeoJSON
  layers) tracks `idle | uploading | done | error`; while `uploading` the button is disabled + shows a
  spinner + "Uploading…" (bathymetry: the 90 MB POST; GeoJSON: the parse + POST). Errors already flash;
  this adds the in-flight affordance so it never looks frozen.

## 4. Contract (additive)

- New path `GET /map/depth-tiles/{z}/{x}/{y}` returning `image/png` (document it; the handler is
  hand-mounted, not generated — like the depth-survey multipart POST).
- `MapSettings` gains **`depthRange`** (`{minM, maxM}` below MLLW, nullable — for the legend), populated
  from the active survey's `min_depth_m`/`max_depth_m`. (`hasDepthSurvey` already exists.)

## 5. Out of scope / future

- Tile pre-generation / CDN / mbtiles; hillshade/contour styling; a configurable color ramp; depth
  labels/soundings; tide-adjusted depth display. v1 is one fixed depth ramp rendered on demand + cached.

## 6. Testing

- **Backend (Go, real PostGIS w/ PNG driver):** migration 0036 (GUC = `GTiff PNG`, down-reversible); the
  tile handler — ingest a fixture survey, request a tile that covers it → 200 `image/png` with a valid
  PNG signature + non-trivial bytes; a tile outside coverage / no survey → 204 (or transparent); apex
  (no tenant) → 404; RLS (a tenant's tiles aren't another's). The colormap-breakpoint derivation is a
  pure unit (depth range → elevation stops).
- **Frontend (Vitest+RTL+MSW):** the upload feedback (the control shows "Uploading…"/disabled during the
  POST, then the summary); the layer-toggle control toggles visibility (assert the control renders the
  three checkboxes + calls setLayoutProperty — or, since MapLibre is the jsdom carve-out, unit-test the
  toggle state logic / the control's checkbox rendering in isolation). The raster tiles + legend render
  are the MapLibre carve-out (manual smoke).
- **Gate:** `go test ./...` (PNG-driver-enabled DB) + `pnpm --filter web test` + `pnpm --filter web
  build` + clean `make generate`.

## 7. Definition of done

A boater/visitor on a tenant with a loaded survey sees the harbor **colored by depth** (a legend explains
the ramp), can **toggle** Depth / Eelgrass / Mooring blocks on and off from a map control, and the HM sees
clear **in-flight feedback** while uploading any survey layer. Depth tiles render on demand from the stored
raster (PNG driver enabled by migration 0036), are cached, and are tenant-scoped + public-readable. Tests
cover the migration, the tile handler (valid PNG, no-survey/apex/RLS), the colormap derivation, and the web
upload-feedback + toggle logic; the full gate passes; CLAUDE.md documents the tile endpoint + the toggles.

---

**Spike (2026-06-10, local pg17 + PostGIS 3.6 / GDAL 3.13):** `ST_TileEnvelope(z,x,y)` returns the 3857
envelope; the native-CRS clip chain runs; **`ST_AsPNG` FAILS under the 0035 `GTiff`-only GUC** ("Could not
load the output GDAL driver") and **SUCCEEDS** once `postgis.gdal_enabled_drivers='GTiff PNG'` — a valid
163-byte PNG from `ST_AsPNG(ST_ColorMap(ST_Transform(rast,3857),1,'<elevation ramp> nv 0 0 0 0'))`. This
drove migration 0036.
