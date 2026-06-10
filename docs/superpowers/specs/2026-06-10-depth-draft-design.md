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

**The same upload UI also imports two display layers from the survey** (the survey package is more than
bathymetry): **eelgrass beds** (the `2025_Ptown_Eelgrass_rev0` boundaries — 9 LineStrings) as an
environmental overlay, and **mooring blocks** (the `Mooring_field_rev0` targets — 796 detected seafloor
objects with measured dimensions + a classification) as a reference layer. Both are **display-only in this
slice** (rendered on the map; not placement gates) and are **distinct from the app's managed `moorings`**
(which carry owners/permits/status). Vectors are uploaded as **GeoJSON** (`ST_GeomFromGeoJSON`, the house
pattern — no GDAL needed, unlike the raster). Making eelgrass a placement restriction, or promoting a
surveyed block into a managed mooring, are future follow-ups (§8).

## 2. The data (Provincetown, the first survey)

The CCS 2025 survey (`/Users/arelenglish/Downloads/2025 CCS Harbor Survey Full Data/QGIS/Raster/
2025_PtownH_bathy_50cm_rev0.tif`, ~90 MB, **not committed to git**): a 50 cm bathymetric surface,
**horizontal EPSG:6348** (NAD83(2011)/UTM 19N — projected, metric), **vertical datum NAVD88**
(confirmed by the data owner), Float32, **values are elevation in meters relative to NAVD88, negative
below the datum**, NoData `−99999`, ~47% valid (only surveyed water). A de-risk spike confirmed:
`postgis_raster` loads + tiles it; `ST_Value` at the harbor center reads −6.18 m NAVD88;
`ST_FromGDALRaster(pg_read_binary_file(...))` ingests it in-DB at SRID 6348; the min-over-circle query
works.

**Vertical datum matters for safety (this drove a design change).** NAVD88 is a *geodetic* datum, **not**
a tidal one — so the raw `−elevation` is NOT the low-tide depth. A grounding check must use depth at
**MLLW** (mean lower low water, the conservative worst case). In Provincetown MLLW sits well below NAVD88
(~1.4–1.5 m), so `−elevation` would **overestimate** low-water depth by that offset and could clear a boat
that grounds at low tide. The fix is a **single per-survey datum offset** — `low_water_offset_m` = the
elevation of MLLW in the survey's vertical datum (negative; e.g. Provincetown ≈ −1.45 m NAVD88, from NOAA
**VDatum** / tide station **8446121 Provincetown**, **confirm exact value at load**). Conservative
low-water depth is then `depth_below_MLLW = low_water_offset_m − elevation` (both NAVD88 meters). No
per-timestamp tide modeling — MLLW is the static worst case. (A survey already delivered *in* MLLW would
just use `low_water_offset_m = 0`.) Other survey assets (`Mooring_field_rev0.shp` = 796 real mooring
blocks, eelgrass boundaries) are **out of scope** here (future features).

## 3. Data model (tenant-scoped, RLS forced — the spatial spine)

- **`depth_surveys`** — one row per uploaded survey: `id, tenant_id, name, source_srid int,
  vertical_datum text (e.g. 'NAVD88'), low_water_offset_m double precision NOT NULL DEFAULT 0` (MLLW
  elevation in the survey's vertical datum — the §2 datum offset; 0 ⇒ the survey is already in MLLW),
  `pixel_size_m, min_depth_m, max_depth_m` (depths below MLLW, i.e. `low_water_offset_m − elevation`),
  `extent geometry(Polygon,4326), created_at`. **One active survey per tenant** (a new upload replaces the
  prior one — delete-then-insert in one tx). RLS `ENABLE`+`FORCE`, `tenant_isolation` policy (the standard
  `current_setting('app.current_tenant_id', true)::uuid` pattern).
- **`depth_raster_tiles`** — `id, tenant_id, survey_id uuid REFERENCES depth_surveys(id) ON DELETE CASCADE,
  rast raster`. Tiled (`ST_Tile`, e.g. 128×128) and **stored in the survey's native projected CRS**
  (6348 for CCS) — no resampling, exact values. GiST index on `ST_ConvexHull(rast)` + an index on
  `tenant_id`. RLS forced (same policy).
- **`harbor_settings.depth_safety_margin_m double precision NOT NULL DEFAULT 0.5`** — the keel-clearance
  margin (meters), tunable per harbor (mirrors `mooring_swing_allowance_m` from Slice 1).
- **`survey_vector_features`** (the two display layers — tenant-scoped, RLS forced): `id, tenant_id,
  kind text CHECK (kind IN ('eelgrass','mooring_block')), geom geometry(Geometry,4326)` (mixed
  line/point — eelgrass is LineString, blocks are Point), `properties jsonb` (the source attributes:
  eelgrass `name`; block `name`/dimensions/`uclass`/etc.), `created_at`. GiST index on `geom` + index on
  `(tenant_id, kind)`. **Replace-per-kind** on re-upload (delete the tenant's rows of that kind, insert
  the new set, in one tx). This is a pure-vector table — no raster, no GDAL — so it follows the existing
  `restricted_areas`/`mooring_fields` pattern exactly.
- **Extension + GUC (superuser migration):** `CREATE EXTENSION IF NOT EXISTS postgis_raster;` and set
  the GDAL driver GUC at the **database** level so `ST_FromGDALRaster` can read uploaded GeoTIFF bytes.
  Because `ALTER DATABASE` needs a literal db name (which differs per env — prod's `DATABASE_URL` db, and
  a uniquely-named throwaway db per integration test), the migration MUST resolve the name dynamically:
  ```sql
  DO $$ BEGIN
    EXECUTE format('ALTER DATABASE %I SET postgis.gdal_enabled_drivers = %L', current_database(), 'GTiff');
    EXECUTE format('ALTER DATABASE %I SET postgis.enable_outdb_rasters = %L', current_database(), 'false');
  END $$;
  ```
  The migrate step runs as the DATABASE_URL **superuser**, which can `ALTER DATABASE`; the GUC is
  **DB-level**, so it takes effect only on **sessions opened after** the migration — fine in prod
  (`preDeployCommand=/migrate` runs, then the server opens its `harbor_app` pool) and in tests (open the
  app pool AFTER `RunMigrations`; the existing test pattern already does — see `validate_radius_test.go`).
  **Empirically verified** (against the CI image `imresamu/postgis:16-3.4` and local pg17/PostGIS 3.6):
  a non-superuser NOBYPASSRLS role inherits the DB-level GUC and runs `ST_FromGDALRaster(...,'GTiff')`
  successfully — no superuser-only restriction remains. **Migration mechanics:** golang-migrate (v4,
  MultiStatement off, `&postgres.Config{}`) runs each migration file as a single implicit transaction;
  `CREATE EXTENSION` and `ALTER DATABASE … SET` are valid there (verified). `ALTER SYSTEM` /
  `CREATE INDEX CONCURRENTLY` are NOT valid in that mode and are not used.

## 4. Ingest — the HM upload flow (in-DB GDAL, server just shuttles bytes)

- **`POST /admin/depth-survey`** (`auth.RequireAdmin`, multipart `file` = GeoTIFF + `name` +
  `lowWaterOffsetM` + optional `verticalDatum`). **Implementation note (reviewer):** routes are hand-mounted
  onto chi (the router does NOT use `HandlerFromMux`), and oapi-codegen strict-server multipart/binary
  binding is clunky — so this endpoint is a **hand-written chi handler** (`r.ParseMultipartForm` /
  `r.FormFile("file")`) mounted under the existing `auth.RequireAdmin` group; the `DepthSurvey` response
  schema + the other JSON shapes still live in `openapi.yaml` (the multipart *request body* is the
  documented exception to the generated-contract rule). The **distroless server image is untouched** — it
  does NOT run GDAL/raster2pgsql. It reads the upload (capped at a configurable **max ~256 MB**; reject
  larger → 413) and, in **one `WithTenantTx`** (with `SET LOCAL statement_timeout` so a pathological raster
  can't hang a connection):
  1. `rast := ST_FromGDALRaster($bytes)` — GDAL (in the DB image) parses the GeoTIFF, embedded CRS + values.
  2. Validate: SRID must be set + **projected/metric** — concretely, the SRID must exist in
     `spatial_ref_sys` and **not** be geographic (reject when its `proj4text LIKE '%+proj=longlat%'`) → 400
     with a clear message; metric is required so `ST_Buffer(point, R_c_meters)` (done in the survey CRS) is
     a true circle. Single band, numeric.
  3. Compute summary: pixel size, **min/max depth below MLLW** (`low_water_offset_m − {max,min} elevation`
     over valid pixels via `ST_SummaryStats`), coverage extent (`ST_Envelope` → transform to 4326).
  4. Replace: delete the tenant's existing `depth_surveys` (+ cascade tiles), insert the new survey row
     (incl. `vertical_datum` + `low_water_offset_m`), then `INSERT … SELECT (ST_Tile(rast,128,128)) …` into
     `depth_raster_tiles` (native SRID).
  - Returns a **summary** (`DepthSurvey`: name, srid, verticalDatum, lowWaterOffsetM, pixelSizeM, minDepthM,
    maxDepthM, coverage extent, createdAt) the HM confirms. **`GET /admin/depth-survey`** returns the active
    survey (or 404/empty); **`DELETE /admin/depth-survey`** clears it.
  - **Memory note:** a ~90 MB upload is held briefly in the server then passed as one `bytea` param;
    acceptable on a standard instance (admin-only, rare — single-flight is fine, no streaming needed). The
    heavy raster work happens in the DB.
- **Vector layers — `POST /admin/survey-layer/{kind}`** (`auth.RequireAdmin`, `kind ∈ {eelgrass,
  mooring_block}`, JSON body = a **GeoJSON FeatureCollection**). No GDAL/multipart: a normal JSON handler.
  In one `WithTenantTx`: validate `kind`; for each feature ingest the geometry **CRS-safely** — a naive
  `ST_SetSRID(ST_GeomFromGeoJSON(geom),4326)` is WRONG here because the input is an operator-supplied GIS
  export: `ST_GeomFromGeoJSON` *honors a `crs` member* if present (QGIS shapefile→GeoJSON exports often
  emit the native `EPSG:6348`), and a blind `ST_SetSRID(…,4326)` would *relabel* UTM metres as degrees
  (silently dumping the features near 0,0). Instead branch on the parsed SRID:
  `g := ST_GeomFromGeoJSON(geom)` → if `ST_SRID(g) = 0` (no `crs` — the standard mandated case) use
  `ST_SetSRID(g,4326)`; if `= 4326` use as-is; **any other SRID ⇒ `ST_Transform(g,4326)`** (reproject, do
  NOT relabel). Store `properties` as jsonb; **replace** the tenant's existing rows of that `kind` (an
  empty FeatureCollection ⇒ delete-all-of-kind, `featureCount: 0` — not an error). Returns
  `{kind, featureCount}`. **`GET /admin/survey-layer/{kind}`** → the stored FeatureCollection (or empty),
  decoding the `properties` jsonb (`[]byte`) → `map[string]any` before `feat(geomJSON, props)`;
  **`DELETE /admin/survey-layer/{kind}`** clears it. (Distinct from the bathy raster endpoint; both live
  under the admin "Survey data" UI. The vector table is plain sqlc — geometry via GeoJSON, jsonb via
  `[]byte`, no raster/GDAL special-casing.)

## 5. The check (extends the Slice-1 two-sided validation)

`ValidateMooringPoint` gains a fourth independent term, `too_shallow boolean`, computed only when a
`candidate_draft_m > 0` is supplied (else `false` — no draft ⇒ check N/A):

- Build the swing circle in the **survey's CRS**: `circle := ST_Buffer(ST_Transform(P_4326, srid), R_c)`
  where `R_c = candidate_radius` (Slice-1 swing radius, meters) and `srid` = the active survey's
  `source_srid`. (Buffer in a metric CRS ⇒ true metric circle. If `R_c = 0`, fall back to the point.)
- **Shallowest depth-below-MLLW across the circle.** Let `shallow_elev :=
  (ST_SummaryStats(ST_Union(ST_Clip(t.rast, circle)))).max` over the tenant's tiles intersecting `circle`
  (the **least-negative NAVD88 elevation** the boat sweeps = the shallowest water; spike-confirmed `.max`
  is the right stat). Convert to depth below the conservative low-water datum (§2):
  `min_depth_m := low_water_offset_m − shallow_elev` (e.g. Ptown: `−1.45 − (−5.90) = 4.45 m` below MLLW).
  Compute the composite-field access in a CTE and **cast** (`SELECT (stats).max::float8 …`) for sqlc.
- `too_shallow := (shallow_elev IS NOT NULL) AND ((candidate_draft_m + margin) > min_depth_m)` where
  `margin = harbor_settings.depth_safety_margin_m`. (Intertidal cells where `elevation > low_water_offset`
  give a negative `min_depth_m` → correctly too-shallow for any boat.) **No survey, no coverage under the
  circle, or NULL stats ⇒ `too_shallow = false`** (allow-on-unknown, §1).
- **Reason code `too_shallow`** added to `ReasonsFor` as an independent fourth boolean. It does NOT touch
  `in_mooring_field`/`in_restricted`/`too_close`, and is gated on `candidate_draft_m > 0 AND an active
  survey exists` — so the `radius=0` / no-draft / no-survey paths are **bit-identical to today**, preserving
  the Slice-1 invariant (the existing `validate_radius_test.go` regression guard stays valid). The clip/min
  cost is paid only when a draft + survey are present.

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
- New **`DepthSurvey`** schema (the upload summary + `GET` response: name, srid, verticalDatum,
  lowWaterOffsetM, pixelSizeM, minDepthM, maxDepthM, coverage extent, createdAt). `POST /admin/depth-survey`
  is `multipart/form-data` (`file` + `name` + `lowWaterOffsetM` + optional `verticalDatum`) — a hand-mounted
  chi handler (§4), not strict-server-generated; `GET`/`DELETE /admin/depth-survey`.
- `MapSettings` / `SettingsInput` gain **`depthSafetyMarginM`** (number; output always-present, input
  optional with the 0.5 default — exactly like `mooringSwingAllowanceM`). `GET /map` settings also expose
  **`hasDepthSurvey` (bool)** + the survey's coverage extent (so the web can hint where depth is known).
- **`GET /map` gains two FeatureCollection layers** — **`eelgrass`** (LineStrings) and **`mooringBlocks`**
  (Points, with `properties` carrying dimensions + classification for a click popup) — assembled from
  `survey_vector_features` exactly like `restrictedAreas`/`mooringFields` (`ST_AsGeoJSON` per row). Public
  (tenant-required, no auth) so visitors see them too. The `SurveyLayerInput` (POST body) is a GeoJSON
  FeatureCollection; the per-kind GET returns one.
- **sqlc handling of the `raster` column (reviewer):** a `raster` column never crosses the sqlc boundary
  as a Go type — all raster work is raw SQL returning **scalars** (the `too_shallow` boolean, `min_depth_m`,
  summary numbers) or taking `bytea` in (`ST_FromGDALRaster($1)`), mirroring the geometry-as-GeoJSON house
  rule. Concretely: (1) **add the new migration to `sqlc.yaml`'s `schema:` list** in dependency order so
  sqlc knows the tables exist (`make generate` won't see them otherwise); sqlc tolerates the `raster`
  column as an opaque type the same way it already tolerates `geometry` (0012–0014). (2) **Every returned
  scalar must be explicitly cast** (`(…)::boolean AS too_shallow`, `(stats).max::float8 AS …`) — sqlc infers
  types only from casts on opaque-function results (the existing `ValidateMooringPoint` proves this). (3)
  **Fallback:** if sqlc's parser rejects the `raster` typmod or the `GiST ON ST_ConvexHull(rast)` index
  expression in the schema file, move that raster DDL into a migration file **excluded from `sqlc.yaml`'s
  schema list** (the existing `0005` exclusion is the precedent) and verify `make generate` is clean.

## 7. Web

- **Admin (`AdminHarbor`):** a **"Survey data"** section with three independent uploads:
  1. **Bathymetry** — upload a GeoTIFF (name + `verticalDatum` + `lowWaterOffsetM`), see the returned
     summary (coverage, depth range min/max, pixel size, CRS, datum), a "this replaces the current survey"
     confirm, and a remove button. Upload progress + clear error states (bad CRS, too large, not a raster).
  2. **Eelgrass beds** — upload a GeoJSON, see the feature count, replace/remove.
  3. **Mooring blocks** — upload a GeoJSON, see the feature count, replace/remove.
  Plus a **"Keel clearance (m)"** input round-tripping `depthSafetyMarginM` (mirrors the Slice-1
  swing-allowance input).
- **Boater (the Slice-1 swing circle):** the candidate circle now also recolors **red for `too_shallow`**,
  and the panel shows the depth readout from `minDepthM` (e.g. *"Shallowest in your swing: 1.9 m at low
  tide — your 1.8 m draft + 0.5 m clearance needs 2.3 m"*). When the vessel has no draft, a nudge ("add
  your boat's draft to check depth"); when the candidate is **outside the survey coverage** (`minDepthM`
  null but a survey exists), a neutral "depth unsurveyed here" note rather than implying it's been
  validated (reviewer: partial/zero coverage must not read as a pass). The HM `ApplicationWorkspace`
  proposed pin shows the same. No bathy basemap layer in v1 (see §8).
- **New map layers (everyone, public):** `MapView.applyData` renders **eelgrass** (a distinct green line
  layer, styled via `FEATURE_STYLES`) and **mooring blocks** (small reference markers; click → a popup of
  the block's dimensions + classification from `properties`), driven by the new `GET /map` `eelgrass` /
  `mooringBlocks` FeatureCollections — same upsert-source/add-layer pattern as restricted/mooring-fields.
  These are reference/display only (not clickable apply targets — the boater still places against mooring
  fields + depth + restricted, unchanged).

## 8. Out of scope / future

- **Bathymetry basemap rendering** (showing the depth surface as a visible map layer) — needs a raster
  tile endpoint (`ST_AsPNG` tiles or an XYZ service); v1 surfaces depth as the live **number** + the
  red/too-shallow recolor only.
- **Tide-aware depth** — if the datum is confirmed MLLW, unnecessary (conservative already); a real-time
  tide offset is a future refinement.
- **Eelgrass as a placement restriction** (gating moorings out of eelgrass, e.g. MA DEP rules) and
  **promoting a surveyed mooring block into a managed `moorings` row** (owner/permit workflow) — deeper
  uses of the two display layers this slice *imports*; here they are display-only.
- **Multi-survey history / versioning** — v1 keeps one active survey per tenant (replace on upload).
- **Whole-circle-inside-coverage strictness** — v1 takes the min over whatever coverage the circle
  overlaps; partial coverage still yields a value (conservative — it samples the shallowest known pixel).

## 9. Data load for Provincetown (shipping step)

The Provincetown survey is loaded via the **same upload endpoint** once the feature ships: an operator (or
the HM) uploads `2025_PtownH_bathy_50cm_rev0.tif` through `POST /admin/depth-survey` on the Provincetown
host, supplying `verticalDatum = NAVD88` and the **`lowWaterOffsetM`** = the MLLW elevation in NAVD88 for
Provincetown (from NOAA **VDatum** / tide station **8446121**, ≈ −1.45 m — **look up + confirm the exact
value at load**; it directly scales every depth, so it's the one number to get right). The 90 MB GeoTIFF
stays out of git. Dev: upload to the local DB; prod: upload once to the live Provincetown tenant.

## 10. Testing (convention #17)

- **Backend (Go, real PostGIS w/ `postgis_raster`):** the migration (extension + GUC + tables + down-
  reversibility); ingest via `ST_FromGDALRaster` on a **small fixture GeoTIFF** (a tiny committed test
  raster — a few KB, NOT the 90 MB survey — generated in-test or checked into `testdata/`); the
  `too_shallow` query — a point whose swing circle is over deep water → false, over a shallow fixture cell
  → true, no draft → false (gated), no survey → false, draft+margin boundary cases; the `min_depth_m`
  (shallowest = max-elevation) is correct; draft resolved from `field_values.draft_ft`; the `radius=0` /
  no-survey regression (bit-identical to Slice 1). RLS isolation stays green (a tenant can't read another's
  raster). Replace-on-upload (second upload supersedes the first).
- **Vector layers (Go, real PostGIS):** `POST /admin/survey-layer/{kind}` ingests a GeoJSON
  FeatureCollection (eelgrass LineStrings, block Points) → stored 4326 rows + properties; **a
  FeatureCollection whose geometry/`crs` declares a non-4326 SRID is reprojected to 4326** — assert the
  stored coordinates land in the harbor extent, NOT at ~0,0 (the latent relabel-vs-reproject bug);
  replace-per-kind (second upload supersedes); empty FeatureCollection clears the kind; `GET` round-trips
  the FeatureCollection (incl. block `properties` for the popup); bad `kind` → 400; RLS isolation (a tenant
  can't read another's layers); `GET /map` includes `eelgrass` + `mooringBlocks`. Admin-only (403 for
  non-admin).
- **Frontend (Vitest+RTL+MSW):** the admin "Survey data" uploads (mock the bathy multipart POST → summary
  renders + error states; the eelgrass/blocks GeoJSON POST → feature count); the boater panel reflects
  `too_shallow` + `minDepthM` (the validate round-trip recolors red and shows the depth readout). MapLibre
  drag + the new map layers stay the jsdom carve-out (manual smoke).
- **Datum/formula test (safety-critical):** assert `min_depth_m = low_water_offset_m − shallow_elev` with
  a non-zero offset (e.g. offset −1.45, a fixture cell at elevation −2.0 → depth 0.55 m → too-shallow for a
  2 m boat; a cell at −6.0 → depth 4.55 m → OK), so a future sign/offset regression is caught.
- **Gate:** `go test ./...` (incl. a `postgis_raster`-enabled test DB) + `pnpm --filter web test` +
  `pnpm --filter web build` + clean `make generate`. Test DB note: the dual-mode `internal/testutil`
  PostGIS must have `postgis_raster` available — **verified present in the CI testcontainer image
  `imresamu/postgis:16-3.4`** and local pg17/PostGIS 3.6 (incl. non-superuser `ST_FromGDALRaster` via the
  DB-level GUC); no pg17-specific dependency.

## 11. Definition of done

A harbormaster uploads a bathymetric GeoTIFF and sees its coverage + depth-range summary; a boater dragging
a mooring candidate over water too shallow for their vessel's draft (+ keel clearance) sees the swing circle
turn red with a depth readout, and the shallowest depth across the **whole swing circle** governs (not just
the point); submit + grant re-check authoritatively; depths are referenced to **MLLW via the survey's
NAVD88→MLLW `low_water_offset_m`** so the check is conservative at low tide; unknown depth (no survey
coverage) or no draft never blocks; the keel-clearance margin is tunable per harbor; the Provincetown CCS
survey is loaded with its confirmed `lowWaterOffsetM`; tests cover the migration (+ extension/GUC + down),
ingest, the `too_shallow` query (incl. the datum-offset formula, shallowest-in-circle, + the
no-draft/no-survey/radius=0 regressions), draft resolution, and the web upload + boater UX; the survey's
**eelgrass beds + mooring blocks** also import via the same "Survey data" UI and render as map layers
(display-only); the full gate passes; CLAUDE.md documents the depth model + the NAVD88→MLLW datum
conversion + the upload flow + the two display layers.

---

**Spike evidence (2026-06-10, local pg17 + PostGIS 3.6.3 / GDAL 3.13; ingest + non-superuser GUC also
verified on the CI image `imresamu/postgis:16-3.4`):** `postgis_raster` installs; `raster2pgsql -s 6348` +
`ST_FromGDALRaster(pg_read_binary_file(...))` (with `postgis.gdal_enabled_drivers='GTiff'`) both ingest the
CCS bathy (SRID 6348); `ST_Value` at the harbor center = −6.18 m NAVD88; min-over-15 m-circle
`ST_SummaryStats(...).max` (shallowest) = −5.90 m NAVD88; sampled center = `−70.182, 42.046` (central
Provincetown Harbor). **Vertical datum NAVD88** (data-owner confirmed) — depths converted to MLLW via the
per-survey `low_water_offset_m` (Ptown ≈ −1.45 m NAVD88, confirm via NOAA VDatum / station 8446121).
