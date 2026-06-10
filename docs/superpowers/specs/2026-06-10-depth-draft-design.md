# Mooring application — depth / draft "too-shallow" check — design

**Date:** 2026-06-10
**Status:** Design (approved to write spec)
**Builds on:** the mooring swing-circle placement (Slice 1 — `ValidateMooringPoint(point, candidate_radius)`,
the two-sided rule, the draggable candidate + circle, `permit_applications.vessel_id`, `GetVesselForUser`),
the spatial pattern (`restricted_areas`/`mooring_fields` tenant-scoped RLS tables + admin CRUD + `GET /map`),
and the vessel catalog (`draft_ft` is a built-in vessel field). PostGIS `postgis_raster`, SRID 4326 app-side.

## 1. Summary

The Slice-1 swing-circle vision named depth as **Slice 2**: dragging your dot into water that's
**too shallow for your boat's draft** should turn the circle red. This slice delivers that, backed by
**real survey bathymetry**. The harbormaster uploads a bathymetric GeoTIFF (the 2025 Center for Coastal
Studies survey of Provincetown Harbor is the first one); the server ingests it into PostGIS as a raster;
and the authoritative placement check gains a `too_shallow` test: across the boat's **swing circle**, the
**shallowest** surveyed depth must clear the vessel's **draft + a keel-clearance margin**. Outside the
survey's coverage, or with no draft on file, the check **doesn't apply** (placement is allowed; the HM
still reviews at grant).

This is **exact-depth** (sample the real raster), not banded zones — the chosen architecture.

## 2. The data (Provincetown, the first survey)

The CCS 2025 survey (`/Users/arelenglish/Downloads/2025 CCS Harbor Survey Full Data/QGIS/Raster/
2025_PtownH_bathy_50cm_rev0.tif`, ~90 MB, **not committed to git**): a 50 cm bathymetric surface,
**EPSG:6348** (NAD83(2011)/UTM 19N — projected, metric), Float32, **values are elevation in meters,
negative below datum** (so `depth_m = −value`), NoData `−99999`, ~47% valid (only surveyed water). A
de-risk spike confirmed: `postgis_raster` loads + tiles it; `ST_Value` at the harbor center reads
−6.18 m (≈ 6 m depth); `ST_FromGDALRaster(pg_read_binary_file(...))` ingests it in-DB at SRID 6348; the
min-over-circle query works. The ~6 m MLLW reading matches NOAA chart 13249 → datum is **assumed MLLW**
(conservative low-water); **confirm with CCS before relying on it** (if MLLW, no tide modeling is needed
— the surveyed depth is already the worst case at any tide). Other survey assets (`Mooring_field_rev0.shp`
= 796 real mooring blocks, eelgrass boundaries) are **out of scope** here (future features).

## 3. Data model (tenant-scoped, RLS forced — the spatial spine)

- **`depth_surveys`** — one row per uploaded survey: `id, tenant_id, name, source_srid int, pixel_size_m,
  min_depth_m, max_depth_m, extent geometry(Polygon,4326), created_at`. **One active survey per tenant**
  (a new upload replaces the prior one — delete-then-insert in one tx). RLS `ENABLE`+`FORCE`,
  `tenant_isolation` policy (the standard `current_setting('app.current_tenant_id', true)::uuid` pattern).
- **`depth_raster_tiles`** — `id, tenant_id, survey_id uuid REFERENCES depth_surveys(id) ON DELETE CASCADE,
  rast raster`. Tiled (`ST_Tile`, e.g. 128×128) and **stored in the survey's native projected CRS**
  (6348 for CCS) — no resampling, exact values. GiST index on `ST_ConvexHull(rast)` + an index on
  `tenant_id`. RLS forced (same policy).
- **`harbor_settings.depth_safety_margin_m double precision NOT NULL DEFAULT 0.5`** — the keel-clearance
  margin (meters), tunable per harbor (mirrors `mooring_swing_allowance_m` from Slice 1).
- **Extension + GUC (superuser migration):** `CREATE EXTENSION IF NOT EXISTS postgis_raster;` and
  `ALTER DATABASE … SET postgis.gdal_enabled_drivers = 'GTiff';` + `… SET postgis.enable_outdb_rasters = false;`
  so `ST_FromGDALRaster` can read uploaded GeoTIFF bytes. The migrate step runs as the DATABASE_URL
  **superuser**, which can `ALTER DATABASE`; the runtime `harbor_app` role inherits the DB-level GUC.
  (golang-migrate runs each migration in a tx; `ALTER DATABASE … SET` and `CREATE EXTENSION` are
  tx-safe. `ALTER SYSTEM` is NOT used — it can't run in a tx and needs a reload.)

## 4. Ingest — the HM upload flow (in-DB GDAL, server just shuttles bytes)

- **`POST /admin/depth-survey`** (`auth.RequireAdmin`, multipart `file` = GeoTIFF + a `name`). The
  **distroless server image is untouched** — it does NOT run GDAL/raster2pgsql. It reads the upload
  (capped at a configurable **max ~256 MB**; reject larger → 413) and, in **one `WithTenantTx`**:
  1. `rast := ST_FromGDALRaster($bytes)` — GDAL (in the DB image) parses the GeoTIFF, embedded CRS + values.
  2. Validate: SRID must be set + **projected/metric** (geographic-degrees CRS → 400 with a clear message;
     a metric CRS is required so `ST_Buffer(point, R_c_meters)` is a true circle). Single band, numeric.
  3. Compute summary: pixel size, min/max depth (`= −max/−min elevation` over valid pixels via
     `ST_SummaryStats`/`ST_BandMetaData`), coverage extent (`ST_Envelope` → transform to 4326).
  4. Replace: delete the tenant's existing `depth_surveys` (+ cascade tiles), insert the new survey row,
     then `INSERT … SELECT (ST_Tile(rast,128,128)) …` into `depth_raster_tiles` (native SRID).
  - Returns a **summary** (`DepthSurvey`: name, srid, pixelSizeM, minDepthM, maxDepthM, coverage extent,
    createdAt) the HM confirms. **`GET /admin/depth-survey`** returns the active survey (or 404/empty);
    **`DELETE /admin/depth-survey`** clears it.
  - **Memory note:** a ~90 MB upload is held briefly in the server then passed as one `bytea` param;
    acceptable on a standard instance. The heavy raster work happens in the DB.

## 5. The check (extends the Slice-1 two-sided validation)

`ValidateMooringPoint` gains a third independent term, `too_shallow boolean`, computed only when a
`candidate_draft_m > 0` is supplied (else `false` — no draft ⇒ check N/A):

- Build the swing circle in the **survey's CRS**: `circle := ST_Buffer(ST_Transform(P_4326, srid), R_c)`
  where `R_c = candidate_radius` (Slice-1 swing radius, meters) and `srid` = the active survey's
  `source_srid`. (Buffer in a metric CRS ⇒ true metric circle. If `R_c = 0`, fall back to the point.)
- **Shallowest depth across the circle** = the **least-negative elevation** the boat sweeps:
  `shallow_elev := (ST_SummaryStats(ST_Union(ST_Clip(t.rast, circle)))).max` over the tenant's tiles
  intersecting `circle`. `min_depth_m := −shallow_elev`. (Per §2, depth = −elevation, so the shallowest
  water = the MAX elevation. The spike confirmed `.max` is the right stat.)
- `too_shallow := (min_depth_m IS NOT NULL) AND ((candidate_draft_m + margin) > min_depth_m)` where
  `margin = harbor_settings.depth_safety_margin_m`. **No survey, no coverage under the circle, or NULL
  stats ⇒ `too_shallow = false`** (allow-on-unknown, §1).
- **Reason code `too_shallow`** added to `ReasonsFor`. The `radius=0` / no-draft / no-survey paths are all
  **bit-identical to today** (the term is gated on a positive draft + an existing survey), preserving the
  Slice-1 invariant.

Because this needs a per-tenant survey + the candidate draft + the margin, the **service layer** resolves
those and passes `candidate_draft_m` into the (now depth-aware) query — analogous to how Slice 1 resolves
`candidate_radius`. The query reads the tenant's `depth_raster_tiles` under RLS (no draft/survey ⇒ the
term is skipped in SQL via the `candidate_draft_m > 0` guard, so the join/clip cost is only paid when a
draft is present).

**Draft resolution (server, holder-scoped):** the vessel's `draft_ft` lives in `vessels.field_values`
(jsonb, optional, feet). `GetVesselForUser` already returns `field_values`; `Submit`/`Validate` parse
`draft_ft` → `candidate_draft_m = draft_ft × 0.3048` (mirrors the LOA resolution). Free-text/anonymous
applicants have no draft → the check is N/A for them (a gentle web nudge to register a vessel with a draft).

**Min-over-circle is computed at submit + grant + the live `/moorings/validate` preview** (the HM workspace
proposed pin too), so the boater sees it while dragging and the server re-checks authoritatively.

## 6. API / contract (OpenAPI-first, additive)

- `ValidationResult` gains optional **`minDepthM`** (number, the shallowest surveyed depth across the swing
  circle; omitted when unknown) — so the web shows a real number. Reason codes gain `too_shallow`.
- `ValidateRequest` already carries `vesselId` (Slice 1); the server resolves the draft from it. (Anonymous
  preview with no vessel ⇒ no draft ⇒ no depth term.)
- New **`DepthSurvey`** schema (the upload summary + `GET` response). `POST /admin/depth-survey` is
  `multipart/form-data` (`file` + `name`); `GET`/`DELETE /admin/depth-survey`.
- `MapSettings` / `SettingsInput` gain **`depthSafetyMarginM`** (number; output always-present, input
  optional with the 0.5 default — exactly like `mooringSwingAllowanceM`). `GET /map` settings also expose
  **`hasDepthSurvey` (bool)** + the survey's coverage extent (so the web can hint where depth is known).
- sqlc note: a `raster` column never crosses the sqlc boundary as a Go type. All raster work is in raw
  SQL returning scalars (the `too_shallow` boolean, `min_depth_m`, summary numbers) or `bytea` in
  (`ST_FromGDALRaster($1)`), mirroring the geometry-as-GeoJSON house rule.

## 7. Web

- **Admin (`AdminHarbor`):** a **"Depth survey"** card — upload a GeoTIFF (with a name), see the returned
  summary (coverage, depth range min/max, pixel size, CRS), a "this replaces the current survey" confirm,
  and a remove button. Plus a **"Keel clearance (m)"** input round-tripping `depthSafetyMarginM` (mirrors
  the Slice-1 swing-allowance input). Upload progress + clear error states (bad CRS, too large, not a
  raster).
- **Boater (the Slice-1 swing circle):** the candidate circle now also recolors **red for `too_shallow`**,
  and the panel shows the depth readout from `minDepthM` (e.g. *"Shallowest in your swing: 1.9 m — your
  1.8 m draft + 0.5 m clearance needs 2.3 m"*). When the vessel has no draft, a nudge ("add your boat's
  draft to check depth"). The HM `ApplicationWorkspace` proposed pin shows the same. No bathy basemap layer
  in v1 (see §8).

## 8. Out of scope / future

- **Bathymetry basemap rendering** (showing the depth surface as a visible map layer) — needs a raster
  tile endpoint (`ST_AsPNG` tiles or an XYZ service); v1 surfaces depth as the live **number** + the
  red/too-shallow recolor only.
- **Tide-aware depth** — if the datum is confirmed MLLW, unnecessary (conservative already); a real-time
  tide offset is a future refinement.
- **Importing the 796 real mooring blocks** (`Mooring_field_rev0.shp`) and **eelgrass → restricted areas**
  — separate features using other layers from the same survey.
- **Multi-survey history / versioning** — v1 keeps one active survey per tenant (replace on upload).
- **Whole-circle-inside-coverage strictness** — v1 takes the min over whatever coverage the circle
  overlaps; partial coverage still yields a value (conservative — it samples the shallowest known pixel).

## 9. Data load for Provincetown (shipping step)

The Provincetown survey is loaded via the **same upload endpoint** once the feature ships: an operator (or
the HM) uploads `2025_PtownH_bathy_50cm_rev0.tif` through `POST /admin/depth-survey` on the Provincetown
host. (The 90 MB GeoTIFF stays out of git.) Dev: upload to the local DB; prod: upload once to the live
Provincetown tenant. **Confirm the MLLW datum with CCS as part of this step.**

## 10. Testing (convention #17)

- **Backend (Go, real PostGIS w/ `postgis_raster`):** the migration (extension + GUC + tables + down-
  reversibility); ingest via `ST_FromGDALRaster` on a **small fixture GeoTIFF** (a tiny committed test
  raster — a few KB, NOT the 90 MB survey — generated in-test or checked into `testdata/`); the
  `too_shallow` query — a point whose swing circle is over deep water → false, over a shallow fixture cell
  → true, no draft → false (gated), no survey → false, draft+margin boundary cases; the `min_depth_m`
  (shallowest = max-elevation) is correct; draft resolved from `field_values.draft_ft`; the `radius=0` /
  no-survey regression (bit-identical to Slice 1). RLS isolation stays green (a tenant can't read another's
  raster). Replace-on-upload (second upload supersedes the first).
- **Frontend (Vitest+RTL+MSW):** the admin upload card (mock the multipart POST → summary renders; error
  states); the boater panel reflects `too_shallow` + `minDepthM` (the validate round-trip recolors red and
  shows the depth readout). MapLibre drag stays the jsdom carve-out.
- **Gate:** `go test ./...` (incl. a `postgis_raster`-enabled test DB) + `pnpm --filter web test` +
  `pnpm --filter web build` + clean `make generate`. Test DB note: the dual-mode `internal/testutil`
  PostGIS must have `postgis_raster` available (the local pg17 + the Railway image both do).

## 11. Definition of done

A harbormaster uploads a bathymetric GeoTIFF and sees its coverage + depth-range summary; a boater dragging
a mooring candidate over water too shallow for their vessel's draft (+ keel clearance) sees the swing circle
turn red with a depth readout, and the shallowest depth across the **whole swing circle** governs (not just
the point); submit + grant re-check authoritatively; unknown depth (no survey coverage) or no draft never
blocks; the keel-clearance margin is tunable per harbor; the Provincetown CCS survey is loaded and the MLLW
datum confirmed; tests cover the migration (+ extension/GUC + down), ingest, the `too_shallow` query (incl.
shallowest-in-circle + the no-draft/no-survey/radius=0 regressions), draft resolution, and the web upload +
boater UX; the full gate passes; CLAUDE.md documents the depth model + the datum assumption + the upload
flow.

---

**Spike evidence (2026-06-10, local pg17 + PostGIS 3.6.3 / GDAL 3.13):** `postgis_raster` installs;
`raster2pgsql -s 6348` + `ST_FromGDALRaster(pg_read_binary_file(...))` (with `postgis.gdal_enabled_drivers='GTiff'`)
both ingest the CCS bathy (SRID 6348); `ST_Value` at the harbor center = −6.18 m; min-over-15 m-circle
`ST_SummaryStats(...).max` (shallowest) = −5.90 m; sampled center = `−70.182, 42.046` (central Provincetown
Harbor); ~6 m ≈ NOAA chart 13249 → datum assumed MLLW (to confirm with CCS).
