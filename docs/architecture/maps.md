# Maps

> Moved from `AGENTS.md` on October 26, 2026, without changes. `AGENTS.md` keeps
> the rules for every change and an index of these files. Update this file in the same
> change as the code it describes (convention #12).

## Geospatial / maps (built)

PostGIS spatial domain + interactive maps.

### One harbor map (built; spec `docs/superpowers/specs/2026-10-23-one-harbor-map-design.md`)

**ONE component, `HarborMap` (`web/src/map/HarborMap.tsx`), draws every map in the app**, so the
same harbor looks and behaves the same on every page: the harbor page, Apply, Issue a permit,
What's available, the inventory page, the record's placement map and its locator, the harbor
editor, the inventory shape editor, the area permit editor and the apex `LocationPicker`. A page
turns features on with props and never adds a source, a layer, a marker or a control itself.

- **Props:** `brand`, `size`, `height`, `layers` (`"none"` = no harbor data, with `start`),
  `data` (from `useMapData()`; the map waits for it), `focus`, `openMooring` (open the card of
  this mooring once, after the harbor is drawn), `admin`, `places` / `selectedId` /
  `onSelect` (choose an existing place), `onPick` (place something new; crosshair cursor),
  `pin` / `onPinMove`, `onInventoryGroupClick` / `onInventoryUnitClick`, `towns` /
  `onTownClick` / `others` / `currentTown` (the root map and a town's home map, below), `onViewChange`
  (`{ lng, lat, zoom, bounds }`, where `bounds` is `[west, south, east, north]`), `fit` (a box
  to frame once, below), `onReady`, `children` (overlays), `label`.
- **`fit`:** the map frames the box once, when it first arrives, with `FIT_PADDING` (48 px on
  each side) and `FIT_MAX_ZOOM` (12), and no animation. It never frames again, and it does not
  frame when the person already moved the map (a `dragstart`, or a `movestart` with an
  `originalEvent`: a wheel, a pinch, the zoom buttons). A move by code does not count.
- **Sizes:** `full` fills its positioned parent and the layer panel starts open (folded on a
  phone); `panel` is an embedded rounded box (320 px; `height` changes it) and the panel starts
  folded; `thumb` (240 px) cannot be moved or clicked and has no navigation control.
- **The raster rule:** a map that draws the depth or sonar raster also draws its switch (the layer
  panel), the depth legend and the depth readout. `thumb` has no panel, so it draws the vector
  layers only (`renderHarborLayers(…, {rasters: false})`).
- **One click order** (`clickTarget.ts`, pure, tested): an inventory unit dot, then a group marker
  (not while placing), then a place's area, then placing (`onPick`: a mooring, else the point; a
  survey block only shows its card), then the pop-up (a mooring, then a block; none on a drawing
  page), then another town's harbor on the root map (`others`), then a town of the region
  (`towns`), then the depth at that point (the touch way to read depth). A place's dot is a
  button.
- **Every map shows the attribution** (compact on `panel` and `thumb`); the OpenStreetMap license
  requires it.
- **The pieces** (each reads its callbacks through refs, so the map is never rebuilt):
  **`useBaseMap`** — the ONLY `new maplibregl.Map`; it creates the map once (the first time its
  start view is known), adds the navigation control (interactive maps only), the base map selector
  and the attribution, and removes the map on unmount; only `HarborMap` uses it. `ready` turns
  true on `style.load`, NOT `load`: `load` waits for every first basemap tile, and one stalled
  tile (OpenStreetMap throttling) kept the harbor from ever drawing. It also calls `map.resize()`
  then: MapLibre skips its first resize check, so a container with no size at creation (the
  400×300 fallback) that had its real size by that check never grew (the permit locator drew
  at 400 px in a 672 px box).
  It also calls `setWorkerUrl` once with the worker's built URL
  (`maplibre-gl/dist/maplibre-gl-worker.mjs?url`). MapLibre 6 otherwise loads
  `./maplibre-gl-worker.mjs` next to its own module, which Vite bundles away. The server then
  sent the SPA HTML, and no map drew its layers ("Worker failed to load"). `internal/webui`
  answers a missing `/assets/…` or `/fonts/…` file with 404, never the SPA HTML; the smoke
  test checks that the worker loads as JavaScript.
  **`basemap.ts`** — every map offers Streets (OpenStreetMap), Satellite (Esri), MassGIS 2025,
  MassGIS 2023 and US NAIP. The selector saves the choice in browser storage for the next map.
  MassGIS uses public cached tiles in Web Mercator, at zooms 7–20. NAIP uses the USGS image
  service with each tile's Web Mercator bounding box, capped at zoom 18. Deeper views enlarge existing tiles.
  On a phone (under 768 px) the selector folds into an icon button, like the layer panel, and a
  choice folds it again; the control corner sits at z-index 11, over the side box (z-10).
  OSM stays underneath imagery as the fallback outside coverage. Switching bases only changes visibility;
  harbor overlays, drawing state, pins and the view stay in place. Every provider supplies source attribution.
  **`startView(settings, focus?)`** (pure, tested) — the focus point, else the harbor's center,
  else `DEFAULT_CENTER`; zoom = `defaultZoom`, else `DEFAULT_ZOOM` (13), at least `FOCUS_ZOOM`
  (15) with a focus point. **`harborLayers.ts`** — `renderHarborLayers(map, data, brand,
  {rasters, prefix})`, `removeHarborLayers(map, prefix)` and the pop-up HTML helpers.
  **Layer ids (`layerIds.ts`, also exported from `harborLayers.ts`):** `layerId(prefix, name)`
  builds every harbor source and layer id. The name is typed (`HARBOR_SOURCE_NAMES`,
  `HARBOR_LAYER_NAMES`, and the raster names `depth-tiles`, `sonar-tiles`, `depth-raster`,
  `sonar-raster`), so a misspelled name does not compile. Prefix `""` (`OWN_PREFIX`) is the
  town's own harbor, and its ids are the plain names. Prefix `t:<slug>:` is another town on the
  root map: vector layers only (no rasters), and it ignores the saved layer choices of the
  current town. `removeHarborLayers` removes the layers, then the sources, of one prefix.
  `applyInventoryFilters` and `applyMooringStatusFilter` take the prefix too (default `""`).
  The layer panel works on prefix `""` only. The click order and the pointer also ask the
  click layers of each town in `others` (`REGION_CLICK_NAMES` in `map/regionClick.ts`).
  **The other towns on a town's home map (`pages/Harbor.tsx`):** the home map of a town also
  shows the harbors of the other linked towns. `Harbor` reads `GET /towns` (`useTowns`), keeps
  the view (`onViewChange`) and calls `useRegionTowns` with `exclude` = the town of the page, so
  the own town is never in `others`. The limits are the limits of the root map: zoom 11 or more,
  a town whose box meets the view, six towns at most, one `/map` and one `/inventory/available`
  read for each town and identity. `currentTown` tells `HarborMap` that it is a town's own map:
  it draws `others` with `renderHarborLayers(..., { faded: true })` (every fill, line, circle and
  label at `OTHER_TOWN_FADE` = 0.5 times its opacity, set when the layer is added), it reports
  its first view (a town's map has not moved yet), `useTownLayers` draws no tint (fill 1%, for
  clicks only), the outline of the current town is 3 px and opaque, the outline of another town
  is 1.5 px at 50%, and a click or hover on the own town's area does nothing. A click on another
  town's mooring, inventory dot or approved water, or on its area, moves with `switchContext`
  (no page load) to `/<slug>/?mooring=<id>`, the tree page, or `/<slug>/`. After the move the
  new page draws its own harbor bright and reads the old town as another town (faded). The map
  of the new town starts on its own start view, or on the mooring. Editors, pickers, thumbs and
  apply maps never pass `others` or `currentTown` (a guard in `map/oneMap.test.ts`).
  **The layer order of another town:** each of its layers goes below the same layer of the own
  town when the own town is on the map (`beforeId` = the own id), so the own harbor stays on
  top, type by type. Without the own town, a prefixed town keeps its own order (its swing
  circles below its moorings), and each new town draws over the towns before it. The lists in
  `layerToggles.ts` and `INVENTORY_CLICK_LAYERS` hold names, not ids. A guard test in
  `harborLayers.test.ts` fails when an app file gives a harbor name to MapLibre as a plain
  string. **`useLayerPanel`** — mounts `addLayerToggles` with
  `startOpen`, refreshes it on new data or a new viewer, reports Depth on/off for the legend.
  **`useMapPin`** — the ONE pin (`MapPin {lng, lat, radiusM?, valid?, draggable?}`, source
  `pin-circle`): green / red / brand (`recolorMarker` repaints the marker in place: MapLibre 5
  carries the color on a `<g fill>`, so the old `path[fill]` recolor never changed the pin);
  while dragged the circle redraws every frame and `onPinMove`
  is called throttled (120 ms), then once with the exact position on drop. **`usePlaces`** — the
  place dots, count pills and areas (the `Place` type). **`useDepthProbe`** — reads
  `GET /map/depth-at` itself (throttled, latest wins). **`DepthOverlays.tsx`** — `DepthReadout`,
  `DepthLegend`. **`useMapData()`** — the ONE source of map data: callers mounted at the same
  time share one `GET /map`, `refetch()` / `refetchMapData()` updates every caller, and the data
  is dropped when the last caller unmounts (the admin still gets the admin read: the server
  decides by the session).
- **Drawing:** `useMapEditor` is the ONE drawing controller (see "Reusable map editor" below). A
  drawing page renders `<HarborMap onReady={m.onReady} …/>` with `m = useEditorMap()`
  (`map/useEditorMap.ts`) and passes `m.mapRef` / `m.ready` to `useMapEditor`; `onReady` is the
  ONLY way out to MapLibre. `useMapEditor` has `clear()` and a per-feature `keepOnlyLatest` for
  a draft the page saves with its own form (a finished shape stays and removes every earlier
  shape; each drag of the edited shape reports at once through `onUpdate`) — the area permit
  editor uses it and draws the harbor under the area.
- **Tests:** `map/HarborMap.test.tsx` (sizes, the raster rule, the attribution, the fixed pin,
  the click order), `map/clickTarget.test.ts`, `map/startView.test.ts`, `map/useMapData.test.tsx`,
  `map/useMapPin.test.tsx`, `map/useMapEditor.test.tsx` (a fake Terra Draw).
  `test/maplibreMock.ts` is the ONE fake of maplibre-gl
  (`vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule)`);
  it records each map's options, controls, sources, layers and handlers, the markers and the
  pop-ups. **The guard `map/oneMap.test.ts`** reads every source file and fails on
  `new maplibregl.Map` outside `useBaseMap.ts`, `useBaseMap` used outside `HarborMap.tsx`, a
  runtime maplibre-gl import outside `map/` (`import type` is fine), or a terra-draw import
  outside `useMapEditor.ts`. The test server answers `/map` with 404 by default, so a page test
  that does not look at a map never mounts one. The MapLibre rendering itself stays the jsdom
  carve-out (convention #17).

- **Tables** (tenant-scoped, RLS forced, GiST-indexed, SRID 4326): `harbor_settings`
  (per-tenant: default reserved radius, **`mooring_swing_allowance_m`** [swing-circle allowance,
  default 5 — migration 0034], **`depth_safety_margin_m`** [under-keel margin, default 0.5 —
  migration 0035], `ownership_visibility`, map center/zoom), **depth survey** tables (migration 0035,
  `postgis_raster`): `depth_surveys` (one active per tenant: source_srid, vertical_datum,
  `low_water_offset_m`, depth range, extent), `depth_raster_tiles` (`rast raster`, tiled, native CRS,
  GiST on `ST_ConvexHull(rast)`), and `survey_vector_features` (kind-tagged eelgrass/mooring-block
  display layers, `geom geometry(Geometry,4326)` + `properties jsonb`),
  **`harbors`** (many per tenant: `name` + MultiPolygon — e.g. West Neck, Coecles, Deering;
  migration 0020 replaced the old single `harbor_boundary`), `restricted_areas` (Polygon),
  `moorings` (Point + reserved radius + status + optional `owner_user_id`; `status` is
  `available`/`applied_for`/`assigned`/`inactive` [0014] **plus** `expired_reserved`/`expired`/
  `removed`/`derelict` [migration 0042, the expiration engine — see Applications/lifecycle]),
  `mooring_fields` (Polygon — renamed from `claim_boxes` in migration 0030). Restricted/moorings/fields are
  tenant-wide (not per-harbor). The public `GET /map` hides `expired`/`removed`/`derelict` moorings
  (`ListPublicMoorings`, `expired_reserved` stays visible — a held spot); the admin harbor editor AND
  an **admin's `GET /map`** read all statuses (`ListMoorings`) — see the slice-3b map UI below.
- **Geometry never crosses the sqlc boundary as a Go type** — reads use
  `ST_AsGeoJSON(geom)::text`, writes use `ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(...)),4326)`.
  The API exchanges GeoJSON. No sqlc geometry override needed (no query selects a raw
  geometry column).
- **Authoritative validation** (`internal/spatial`, `ValidateMooringPoint`): a point is
  placeable iff inside **any** mooring field, outside every restricted area, and not within
  any existing mooring's reserved radius (meters, via `geography`). **The mooring field is the
  placement gate** — it replaced the harbor boundary (the boundary now only drives the rendered
  approved-waters layer). Reason codes: `outside_mooring_field`, `in_restricted_area`,
  `too_close_to_mooring`. The server also resolves which field contains the point (oldest wins
  on overlap, via the `FieldContainingPoint` query — sqlc mis-infers an inline subquery as
  NOT NULL, so it's a separate `:one` returning `pgx.ErrNoRows` when outside) and stores it on
  the application (`permit_applications.mooring_field_id`) at submit/grant. Server is the source
  of truth; the client only previews (`POST /api/v1/moorings/validate`). **Admin mooring CRUD
  (`spatial.CreateMooring`/`UpdateMooring`, the `/admin/moorings` path) is EXEMPT** — the HM may
  place a mooring anywhere; the field gate governs only the applicant/HM apply→grant flow.
- **Swing-circle placement (Slice 1, built):** a boat on a mooring swings in a circle of
  **radius** `R_m = LOA_m + swing_allowance_m` (`spatial.SwingRadiusM(loaFt, allowanceM)`, the
  pure server source of truth; `LOA_m = length_ft × 0.3048`, `swing_allowance_m` =
  `harbor_settings.mooring_swing_allowance_m`). Placement is **two-sided**: `ValidateMooringPoint`
  takes a `candidate_radius` param and a candidate at point P with radius R_c is placeable iff
  (1) the block P is inside a mooring field (`ST_Covers`, the gate — the circle may graze the
  edge), (2) P isn't in a restricted area **and**, when sized, its circle clears them
  (`ST_Intersects(r.geom,P) OR (R_c>0 AND ST_DWithin(r.geom::geography,P::geography,R_c))`), and
  (3) its circle doesn't overlap any existing mooring's circle
  (`ST_DWithin(m.geom,P, R_c + COALESCE(m.reserved_radius_m, default))`). **`candidate_radius=0`
  is bit-identical to the legacy point-only check** — the restricted term keeps the planar
  `ST_Intersects` gate and only OR-s the geography circle when `R_c>0` (NOT a blanket
  `ST_DWithin(…,0)`); reason codes are unchanged. R_c is resolved server-side: `Submit` reads the
  chosen vessel **holder-scoped** (`GetVesselForUser(id, user_id)` — NOT the unscoped `GetVessel`,
  so one user can't read another's LOA), snapshots its LOA + name onto the application, and stores
  `permit_applications.vessel_id` (nullable FK, ON DELETE SET NULL — the **seam for the Slice-2
  depth/draft check**, which will read the vessel's `draft_ft`). Submit/propose/grant all size R_c
  the same way (nil LOA → R_c 0, not the bare allowance) via the shared `tenantAllowanceM` helper +
  `spatial.DefaultSwingAllowanceM`. **Grant sets the mooring's `reserved_radius_m`** from the
  application's snapshotted LOA (`CreateAssignedMooring`/`AssignExistingMooring`; nil LOA → left
  NULL → renders at the tenant default). Migration 0034 **backfills** existing assigned moorings'
  `reserved_radius_m` from their snapshotted `vessel_loa_ft` at the default-5 allowance (the ALTER
  adds the column at default 5 before the in-migration backfill reads it, so the one-time backfill
  always uses 5; null-LOA moorings stay null). **Depth-aware swing** (`√(rode²−depth²)+LOA`) is the
  Slice-2 extension once a depth data source exists.
- **`POST /api/v1/moorings/validate`** (`ValidateRequest`) now takes an optional nullable
  `vesselId`; when present (and the caller is the authenticated owner) the server resolves the
  holder-scoped LOA → R_c and returns the computed `radiusM` on `ValidationResult` (optional —
  omitted when no vessel) plus the two-sided `valid`/`reasons`. Anonymous/no-vessel validate uses
  R_c=0 (today's point check); the client previews the circle from the typed LOA locally and the
  authoritative two-sided re-check runs at submit/grant once an LOA is in hand.
- **`GET /api/v1/map`** returns the whole harbor (settings + **`harbors`** FeatureCollection
  of named boundaries + approved-waters [`ST_Union(harbors) − ST_Union(restricted)`] +
  restricted + moorings + mooring fields [`mooringFields`] + the survey display layers
  [**`eelgrass`**, **`mooringBlocks`**]) as GeoJSON. The `settings` block
  also carries **`depthSafetyMarginM`** (under-keel margin, default 0.5), **`hasDepthSurvey`**
  (bool), **`hasSonarSurvey`** (bool — drives the display-only sonar imagery toggle; see the
  sonar-imagery section below), **`depthCoverage`** (the active survey's extent GeoJSON, null when
  none), and **`depthRange`** (`{minM,maxM}` MLLW-relative depths for the depth-tile legend, null
  when no survey).
  **Depth tiles (DB geospatial + Go compositing):** public **`GET /map/depth-tiles/{z}/{x}/{y}`**
  (tenant-required, no auth; `.png` suffix on `y` allowed) serves a 256×256 web-mercator
  color-by-depth PNG for a MapLibre raster layer. **The DB does geospatial work ONLY; Go composites
  all styling** (`spatial.RenderDepthTile` + `internal/spatial/depthrender.go`). The raw
  `depthElevationDumpSQL` (inline, not sqlc — `ST_DumpValues` returns a `double precision[][]` sqlc
  can't model, like `sridIsMetric`; run via the new **`store.WithTenantTxRaw`** so RLS still applies)
  clips the tenant's `depth_raster_tiles` to the tile envelope (transformed to the survey's native
  CRS), reprojects to 3857, `ST_Resample`s onto a **buffered 264×264 grid** (the 256 tile + 4 px each
  side, so the Go hillshade kernel has neighbours at tile edges), `ST_MapAlgebra`s onto a
  sentinel-filled reference (extenttype='FIRST'; uncovered cells = the `-1e6` sentinel, NOT nodata, so
  the dump is a clean `[][]float64`), and dumps band-1 NAVD88 elevations. Then **`compositeDepthTile`
  (pure Go)** turns the grid into RGBA: depth = `lowWaterOffset − elev`; a **non-linear color ramp**
  (palette B, 6 warm→cool stops) allocates the spectrum across FIXED physical depths — `≤1 ft` = the
  shallowest red, `1–5 ft` = first 10%, `5–25 ft` = 85% (the mooring band), `>25 ft` = final 5%
  (clamped at the survey max) — multiplied by a **GDAL/Horn hillshade** (azimuth 315°, altitude 45°,
  ×3 vertical exaggeration, 0.5 blend; cell size = the 3857 px size × cos(lat)); **drying cells
  (depth ≤ 0) render an intertidal tan + dark-brown 45°/−45° crosshatch** instead of a ramp color;
  nodata cells are transparent; the 264 grid is cropped to the centre 256×256 and `png.Encode`d.
  Styling params live as Go constants (no tenant config). A tile outside coverage → **204** (the cheap
  `DepthTileHasContent` intersect-EXISTS still guards it); apex/no-survey → 404/204. (Sonar tiles still
  render in PostGIS via `ST_AsPNG`, so **migration 0036**'s GDAL **PNG output driver**
  [`postgis.gdal_enabled_drivers='GTiff PNG'`, GUC-only, EXCLUDED from `sqlc.yaml`] is still required;
  depth tiles no longer use it.) Rendered PNGs are memoized in a shared
  **`tileCache`** keyed `tenantID|layer|z|x|y` (depth + sonar) — a **byte-budgeted LRU** (128 MB,
  evicts least-recently-used, NOT flush-all, so panning a heavy layer keeps the recent neighborhood
  hot instead of cold-re-rendering every tile), **cleared per-tenant on survey ingest/delete**
  (`clearDepthTileCache`/`clearSonarTileCache`). The HTTP response also sets
  `Cache-Control: public, max-age=3600` on **both** the 200 PNG **and** the 204 (off-coverage)
  so the browser doesn't re-fetch tiles — including empties — while panning. The endpoint is
  hand-mounted (binary `image/png`); the generated strict `GetDepthTile` is NOT wired (a stub
  satisfies the interface).
  **Point depth lookup (live hover readout):** public **`GET /map/depth-at?lng=&lat=`**
  (tenant-required, no auth; a NORMAL strict-gen JSON handler — unlike depth-tiles, which is
  hand-mounted only because it's binary PNG) → **`DepthAtResult {depthM}`** — the conservative
  low-water depth (meters, `low_water_offset − ST_Value(elevation)` in the survey's native CRS over
  the covering tile, same safety-critical convention as `ValidateMooringPoint`). `depthM` is
  **null** when there's no survey OR the point is off-coverage/NODATA; apex (no tenant) → 404.
  Backed by `spatial.DepthAtPoint` + the `DepthAtPoint` query (the `sv LEFT JOIN d` shape is
  deliberate — see the SQL comment: a flat `FROM sv, p LEFT JOIN tiles` puts sv/p out of scope in
  the ON clause AND makes sqlc infer the depth non-nullable). Drives the web depth-on-hover readout.
  **Mooring visibility (server-side):** for **assigned** moorings, the vessel
  (name/type/LOA), **permit-holder name, and permit number are public** to everyone
  (Slice 3 — clicking a mooring shows them; this overrides the `ownership_visibility`
  privacy setting for those fields). Admins additionally get owner email/id. The
  `ownership_visibility` policy still governs the legacy owner-account-name exposure.
  Public (tenant-required, no auth) so visitors can explore.
- **Admin editing** (`auth.RequireAdmin`): `PUT /admin/harbor/settings`, **CRUD
  `/admin/harbors`** (list/create/update[name+geom]/delete named harbors), CRUD
  `/admin/{restricted-areas,mooring-fields,moorings}`, `GET /admin/harbor/users` (owner picker).
  `PUT /admin/harbor/settings` now also threads **`depthSafetyMarginM`** (optional): the upsert
  is a full overwrite, so an omitted margin is **read-existing-first** (mirrors
  `platform.SetLocation`) via `spatial.GetDepthSafetyMargin` — a settings save never zeroes a
  tuned margin.
- **Depth surveys (bathymetry; `auth.RequireAdmin`):** `POST /admin/depth-survey` ingests a
  GeoTIFF (multipart `file`+`name`+`lowWaterOffsetM`+`verticalDatum`, ≤256 MB → 413, bad/
  geographic-CRS raster → 400; **hand-mounted plain chi handler** `handleDepthSurveyUpload` — the
  generated strict multipart handler is intentionally NOT mounted), `GET /admin/depth-survey`
  (the `DepthSurvey` summary or 404), `DELETE /admin/depth-survey` (204, cascades raster tiles).
  Backed by `spatial.IngestDepthSurvey`/`GetDepthSurvey`/`DeleteDepthSurvey` (migration 0035,
  `postgis_raster`). **In-DB GDAL ingest:** the distroless server has no GDAL — the handler shuttles
  the GeoTIFF bytes to the DB, which parses them with `ST_FromGDALRaster` (the `postgis/postgis`
  image bundles GDAL; migration 0035 enables the `GTiff` driver via a dynamic
  `ALTER DATABASE … SET postgis.gdal_enabled_drivers` so it works in prod + each throwaway test DB).
  The raster is stored tiled in its **native projected CRS** (`depth_raster_tiles`, `ST_Tile`); the
  query point is transformed to that CRS (no resampling). **One active survey per tenant** (re-upload
  replaces). **Datum (safety-critical):** survey elevations are referenced to a geodetic datum
  (Provincetown is **NAVD88**), NOT a tidal one, so depth-below-MLLW = **`low_water_offset_m −
  elevation`** where `low_water_offset_m` = MLLW's elevation in the survey datum (per-survey, from
  NOAA VDatum; Ptown ≈ −1.45 m NAVD88) — using `−elevation` directly would overestimate low-tide
  depth and could ground a boat. The survey drives the **`too_shallow`** placement reason + `minDepthM`
  on `POST /moorings/validate` (`ValidationResult.minDepthM`): `ValidateMooringPoint` takes a
  `candidate_draft_m` and computes the **shallowest** depth the boat sweeps over its swing circle
  (`min_depth_m = low_water_offset_m − MAX(elevation)` via `ST_SummaryStats(ST_Union(ST_Clip(rast,
  circle))).max`); `too_shallow` iff `draft_m + depth_safety_margin_m > min_depth_m`. **Gated** on
  `candidate_draft_m > 0 AND candidate_radius > 0 AND a survey exists` — so radius=0 / no-draft /
  no-survey is **bit-identical** to the pre-depth behavior (zero raster work, the other three
  placement booleans untouched). **Allow-on-unknown:** no draft / outside coverage ⇒ `too_shallow`
  false (never blocks; the HM still reviews at grant). Draft comes from the vessel's
  `field_values.draft_ft` (`DraftMetersFromFieldValues`, coerces number/string, absent→0); `Submit`
  snapshots it onto `permit_applications.vessel_draft_ft` (FEET, like `vessel_loa_ft`), and
  propose/grant size the check from that frozen value (no live vessel read).
- **Survey display layers (eelgrass + mooring blocks; `auth.RequireAdmin`):** the same survey
  package imports two **display-only** vector layers (NOT placement gates; distinct from the managed
  `moorings`): **eelgrass** beds (LineStrings) + **mooring blocks** (the survey's detected seafloor
  targets — Points carrying dimensions + a classification in `properties`). `survey_vector_features`
  (tenant-scoped, RLS, kind-tagged `eelgrass|mooring_block`, `geom geometry(Geometry,4326)`,
  `properties jsonb` — migration 0035). Endpoints `POST/GET/DELETE /admin/survey-layer/{kind}`
  (`spatial.IngestSurveyLayer`/`GetSurveyLayer`/`DeleteSurveyLayer`; JSON GeoJSON FeatureCollection
  body, replace-per-kind, empty FC clears, bad kind → 400). **CRS-safe ingest:** `ST_GeomFromGeoJSON`
  honors an embedded `crs` member (GIS exports often tag the native UTM), so the write branches on the
  parsed SRID — `0`→label 4326, `4326`→as-is, **else `ST_Transform(…,4326)`** (reproject, never
  relabel; verified a 6348 UTM point lands in-harbor, not at 0,0). `GET /map` exposes them as the
  **`eelgrass`** + **`mooringBlocks`** FeatureCollections; the web renders eelgrass as teal lines and
  blocks as slate markers (click → a dimensions/classification popup; blocks are never apply targets).
  **Upload feedback (`AdminHarbor` Survey data):** each uploader shows an in-flight affordance so
  the long POSTs never look frozen — the bathymetry GeoTIFF button reads "Uploading…" + disables
  (the `uploading` state; the ~90 MB POST), and each GeoJSON `SurveyLayerControl` tracks its own
  `busy` boolean → disables the file input + shows "Importing…" while parsing + POSTing, resetting
  on success/error (the existing flashes stay).
  *(Future: eelgrass as a placement restriction; promoting a surveyed block into a managed mooring.)*
- **Sonar imagery (side-scan backdrop; `auth.RequireAdmin` upload, public read):** a per-tenant
  uploaded **side-scan sonar RGB mosaic** rendered as a **display-only** map backdrop —
  **parallel to the depth survey but NOT a placement input** (no colormap, no datum/offset/depth-range;
  it never feeds `ValidateMooringPoint`). **Migration 0044**: `sonar_surveys` (one active per tenant:
  `name, source_srid, extent`) + `sonar_raster_tiles` (`rast raster`, tiled native-CRS, GiST on
  `ST_ConvexHull`), both tenant-scoped + RLS forced. The GTiff/PNG GDAL drivers are already enabled
  (0035/0036) so 0044 has **no GUC**. Render/read backed by `spatial.GetSonarSurvey`/
  `DeleteSonarSurvey`/`RenderSonarTile` (`internal/spatial/sonar.go`). **Ingest is ASYNC + windowed**
  (see "Async raster ingest" below — migration 0055): the synchronous in-memory `IngestSonarSurvey`
  was replaced, so a multi-hundred-MB mosaic never sits whole in server **or** DB memory. Endpoints:
  `POST /admin/sonar-survey` (hand-mounted multipart `file`+`name`, **512 MB cap** → 413; **streams**
  the upload to durable staging + enqueues a background ingest job, returns **202 + `IngestJob`**),
  `GET /admin/sonar-survey/job` (the latest sonar `IngestJob` for the upload progress poll, or 404),
  `GET /admin/sonar-survey` (the ACTIVE survey summary or 404 — an inactive one is mid-ingest),
  `DELETE /admin/sonar-survey` (204, cascades tiles), and public **`GET /map/sonar-tiles/{z}/{x}/{y}`**
  (tenant-required, no auth; `.png` suffix ok) → a 256×256 web-mercator **RGBA** PNG. **The render
  (`RenderSonarTile`) emits raw RGB + a coverage alpha (no colormap):** the depth clip→reproject→
  resample→FIRST-extent scaffolding, but `ST_MapAlgebra` onto an all-nodata reference uses
  **`nodata1expr='[rast2]'`** so COVERED cells pass through and a binary alpha band (255 covered /
  0 uncovered) makes no-data/black borders transparent; `ST_AsPNG` the RGBA. Outside coverage → 204
  (a `SonarTileHasContent` EXISTS guard); apex/no-survey → 404/204. Tiles are memoized in the shared
  **`tileCache`** (key generalized to **`tenantID|layer|z|x|y`** so depth + sonar coexist), cleared
  per-tenant on sonar ingest/delete. `GET /map` `settings` carries **`hasSonarSurvey`** (bool; drives
  the toggle). **Web:** `addSonarRaster` (`map/harborLayers.ts`) adds a MapLibre raster source `sonar-tiles` (tile URL from
  `apiUrl("/map/sonar-tiles/{z}/{x}/{y}.png")` in `lib/appBase.ts`) + layer
  `sonar-raster` at the **very bottom** (below `depth-raster` + all vectors, `raster-opacity 0.85`);
  a **"Sonar"** layer-toggle group (`layerToggles.ts`, present when `hasSonarSurvey`, persisted
  per-browser like the others, slate `fill` swatch — **off-able**, all-visible by default); the
  `AdminHarbor` "Survey data" panel gains a **Sonar** uploader (file + name) + **Remove sonar** (no
  datum/offset — it's imagery). The uploader is **async**: POST → 202 `IngestJob`, then the panel
  **polls `GET /admin/sonar-survey/job`** (`pollSonarJob`, every 2 s) showing an **"Ingesting… N of M
  windows"** progress bar, flashing success (reloads the now-active survey + map) or the job's error;
  the poll **resumes on mount** if an ingest is mid-flight (without re-announcing a stale finished
  one). Tests: migration 0044 up/down (`migrate_sonar_test.go`), the RGBA-render/delete service test
  (`spatial/sonar_test.go`, PNG-alpha-decoded: covered opaque + uncovered transparent), the
  **async** upload(202)→poll-job→tiles/`hasSonarSurvey`/404/403/delete-cascade e2e
  (`api/sonar_e2e_test.go`, driving a real `ingest.Worker`), the `layerToggles` Sonar-group unit
  test, and the web `AdminHarbor.sonar.test.tsx` (upload → "Ingesting…" → success summary; bad-CRS
  now fails the **job**, not the upload). The MapLibre raster layer itself is the jsdom carve-out.
  *(Future: LF mosaic; per-contact overlays; configurable opacity.)*
- **Async raster ingest (large uploads; migration 0055, `internal/ingest` + `internal/storage` +
  `internal/raster`):** the engine behind sonar's async upload — a generic, **memory-flat** path for
  ingesting a multi-hundred-MB (→ multi-GB) raster without the server or DB ever holding it whole.
  - **`ingest_jobs`** (tenant-scoped, RLS forced — migration 0055): `kind` (`'sonar'`), `status`
    (`pending|running|succeeded|failed`), `staging_key`, `windows_total`/`windows_done` (progress),
    `error_message`, `survey_id`. Migration 0055 also adds **`sonar_surveys.active`** (default true)
    for an **atomic swap-in**: the windowed ingest builds a survey **inactive**, tiles into it over
    minutes, then flips it active (dropping the prior) only on full success — so `GET /map` +
    tiles + `GetSonarSurveyForTenant`/`SonarTileHasContent`/`RenderSonarTile` (all gated on `active`)
    never show a half-rendered backdrop. (Down: drop column + table.)
  - **`storage.Store`** abstracts durable staging: a **filesystem** store (dev/tests/single-instance
    via `INGEST_STAGING_DIR`, default `$TMPDIR/harbor-ingest`) or an **S3-compatible** store
    (`minio-go`, the Railway bucket — used when a bucket is configured). Config reads **either** our
    `S3_*` names **or** Railway's native bucket vars (`BUCKET`/`ENDPOINT`/`ACCESS_KEY_ID`/
    `SECRET_ACCESS_KEY`/`REGION`), so connecting a Railway Storage Bucket needs no renaming;
    `internal/storage/s3.go` parses the full-URL `ENDPOINT` (scheme→`Secure`, host→endpoint) and forces
    **virtual-hosted (`BucketLookupDNS`)** lookup (Railway buckets are virtual-hosted; minio's "auto"
    would wrongly pick path-style), and `region` `auto`/empty → `us-east-1`. `storage.New(cfg)` picks
    one. The upload handler reads the body with **`MultipartReader`** (NOT `ParseMultipartForm`) and
    **streams the file part straight into the Store** (→ S3 streaming multipart), so a
    multi-hundred-MB upload never touches the container's small ephemeral disk OR server memory; the
    web sends the `name` field **before** the file so it's known when the stream starts.
    `ingest.Service.EnqueueSonar` stages + inserts a `pending` job (RLS) and returns the id (202).
  - **`raster`** wraps the **GDAL CLI** (`gdalinfo -json` + `gdal_translate -srcwin … /vsistdout/`):
    `IngestSonarWindowed` (`internal/ingest/sonar.go`) reads the staged GeoTIFF in **2048²-pixel
    windows** (`raster.Window`, streamed — ≈ one window in memory) and tiles each window into
    `sonar_raster_tiles` via the per-window `ST_FromGDALRaster`+`ST_Tile` (in-DB, one tx per window),
    so the DB never `ST_FromGDALRaster`s the whole file either. Metric/projected-CRS gate →
    `ErrBadRaster` (fails the job). **This needs the GDAL CLI on the server image** — see Deployment
    (the runtime is now `debian:13-slim` + `gdal-bin`, NOT distroless).
  - **Overview pyramid (migration 0056) — the render-scaling fix.** A full-res mosaic tiles into
    *tens of thousands* of 128px native tiles, so a single web-mercator tile render `ST_Union`'d
    hundreds-to-thousands of them live → minutes / OOM → **500s at every zoom** (measured: 93 s @ z14,
    1.6 s @ z18, all erroring). So ingest now also builds **downsampled overview levels**: for each
    factor in **{1, 4, 16, 64}** (1 = full res), `raster.Downsample` (`gdal_translate -outsize -r
    average`) writes a reduced copy, which is windowed + tiled into `sonar_raster_tiles` tagged with
    its **`overview`** factor (migration 0056 adds the column + a `(survey_id, overview)` index, and
    `sonar_surveys.base_pixel_size_m` = the full-res source pixel size). Progress (`windows_total`)
    spans all levels. **At render, `spatial.chooseSonarOverview(z, y, basePixel, availableLevels)`
    picks the coarsest available level whose effective resolution (`basePixel × factor`) still matches
    the tile's ground resolution at that zoom+latitude**, and `SonarTileHasContent`/`RenderSonarTile`
    filter `WHERE overview = $chosen` — so a low-zoom render unions a *handful* of coarse tiles, not
    thousands of full-res ones (sub-second at every zoom). Selection clamps to `ListSonarOverviews`
    (the levels actually ingested), so the legacy sync `IngestSonarSurvey` (full-res only, overview 1)
    and pre-0056 surveys still render (just without the speedup until re-ingested). **NB:
    `ST_Union` cannot combine different-resolution levels — only ever union within one `overview`.**
  - **`ingest.Worker`** is the background side: a single in-process goroutine (started in
    `cmd/server/main.go`, like the expiration sweep) that **claims per tenant** (`ClaimNextIngestJob`
    `FOR UPDATE SKIP LOCKED`, enumerate-tenants → `WithTenantTx` — the `SweepAllTenants` pattern),
    runs the windowed ingest updating `windows_done`, and on success calls `OnComplete` →
    `Server.ClearSonarTileCache`. It **resets stuck `running` jobs to failed on boot** (a crash/deploy
    can't resume), drains on startup + a 30 s poll tick + a **notifier** poke (`Service.SetNotifier(
    worker.Notify)` so an enqueue is picked up immediately). Jobs run **serially** (plenty for
    occasional uploads). Tests: migration 0055 up/down (`db/migrate_ingest_jobs_test.go`),
    `raster` (`gdal_test.go`, skips without GDAL), `ingest` (`sonar_test.go` windowed ingest +
    `worker_e2e_test.go` claim→run→succeed lifecycle), and `storage` (`fs_test.go`). *(Future: the
    same path for the depth GeoTIFF + other large rasters; multi-worker fan-out if volume grows.)*
- **Everything is named.** `restricted_areas.name`, `mooring_fields.name`, `moorings.label`
  (all existed since 0013–0015) are now exposed everywhere: create takes a name (the editor
  prefills the next sequential default — "Restricted area N" / "Mooring field N" / "Mooring N" —
  editable), and **assign-created moorings are auto-labeled** server-side (`CountMoorings`
  → "Mooring N") so nothing is ever blank. The **PUT update endpoints are partial**
  (`AreaUpdate`/`MooringUpdate` schemas → `COALESCE(sqlc.narg(x), x)`): omitted fields are
  left unchanged, so a **rename sends only `{name}`/`{label}`** without disturbing
  geometry/status/owner. (Existing pre-feature rows keep blank names until renamed by hand —
  no backfill.)
- **Web:** MapLibre GL JS + OSM raster basemap with a **satellite toggle** on every map
  (`addSatelliteToggle` in `map/basemap.ts` — Esri World Imagery; swap for a keyed provider
  in prod). The **tenant root** is the **full-bleed public map** (`pages/Harbor.tsx`).
  `/?lng=<lng>&lat=<lat>` starts the map at that point. `/?mooring=<id>` starts on that mooring
  and opens its card (the `HarborMap` prop `openMooring`, once, after the layers draw); the root
  map uses it. An unknown id is ignored. The
  **admin editor** (`pages/AdminHarbor.tsx`, `/admin/harbor`) manages multiple named harbors
  (add/rename/delete + draw each boundary) and draws restricted/mooring-fields/moorings.
- **Depth raster + survey layer toggles + legend (`map/harborLayers.ts`, `map/HarborMap.tsx`):** when
  `settings.hasDepthSurvey`, `renderHarborLayers` adds a MapLibre raster source `depth-tiles`
  (pointing at `apiUrl("/map/depth-tiles/{z}/{x}/{y}.png")`, `tileSize:256`; `lib/appBase.ts`
  builds the absolute URL under the town's path, `/<slug>/api/v1/...`) +
  layer `depth-raster` (`raster-opacity:0.6`) inserted **below** the lowest vector overlay
  via `beforeId` (`addDepthRaster`) so harbor/restricted/mooring markers stay on top;
  guarded so it's added once. A **layer-toggle control** (`map/layerToggles.ts`,
  `addLayerToggles`, mounted top-right like `addSatelliteToggle`) renders a checkbox per
  data-bearing group — **Depth** / **Eelgrass** / **Mooring blocks** (`presentToggleGroups`
  is the pure, unit-tested core: only groups with data render); toggling flips every layer
  in the group via `setLayoutProperty(id,"visibility",…)`, all visible by default. Each
  group's on/off choice is **persisted per-browser** in `localStorage` (`map/layerPrefs.ts` —
  `loadLayerPrefs`/`saveLayerPref`/`layerVisible`, pure + unit-tested; key
  `harbor.mapLayerVisibility:<slug>`, default-visible when unset; every town is a path on one
  host, so the key carries the town slug. A town with no saved choices reads the old key
  `harbor.mapLayerVisibility` once. The basemap choice stays one key for all towns): the control restores saved visibility at mount (applying it to the
  layers + seeding the depth legend via `onDepthToggle`, so a persisted "depth off" survives a
  refresh) and re-saves on every toggle. `HarborMap` mounts it through `useLayerPanel`. The
  **depth legend** (a `DepthLegend` React element, bottom-right) shows the warm→blue ramp
  (the 6 `DEPTH_RAMP` palette-B stops / `depthRampGradient` in `featureStyles.ts`, matching the Go
  compositor's `depthPalette`) with **band ticks** at the 10% / 95% spectrum boundaries labeled by
  the fixed mooring-band depths (`DEPTH_BAND_M` 1 / 5 / 25, in the municipality's display unit), a "most detail in the 5–25 ft mooring band" caption, a "Deepest surveyed: N" line from
  `depthRange.maxM` (not on the scale, where it overlapped the 25 tick), and an
  **intertidal crosshatch swatch** (`INTERTIDAL_CROSSHATCH`, matching the drying-area fill baked into
  tiles); shown only when a survey exists AND Depth is on — the imperative control bridges
  to React via an `onDepthToggle(visible)` callback. The MapLibre tile/source/layer
  rendering is the jsdom carve-out (the legend + toggle-checkbox rendering + toggle logic
  are RTL/unit-tested; tile loading is manual-smoke).
- **Measurement units (per-municipality):** all depth + spatial distances are stored/computed in
  METERS server-side (survey, too-shallow check, `depthRange`, `depthSafetyMarginM`,
  `mooringSwingAllowanceM`, `reserved_radius_m`); the **display unit is one per-municipality HM
  setting**, **feet by default**, switchable to meters, applied EVERYWHERE depths/distances show.
  `harbor_settings.depth_unit` (migration 0043, NOT NULL DEFAULT `'ft'` CHECK `ft|m`; the column name
  is historical — it's the general measurement unit) rides on `GET /map` as `settings.depthUnit` and is
  set via `PUT /admin/harbor/settings {depthUnit}` (read-existing-first when omitted, like
  `depthSafetyMarginM`; `spatial.GetDepthUnit`/`depthUnitOr`/`DefaultDepthUnit`; `platform.SetLocation`
  preserves it). The web reads it off the map settings (`web/src/lib/depthUnits.ts` — pure
  `depthUnitOf`/`metersToUnit`/`unitToMeters`/`formatDepth`, unit-tested; no per-browser state) and
  renders the **depth legend**, the apply-flow "shallowest in your swing" readout (`ApplyPanel` — via a
  `depthUnit` prop from `Harbor`), and the HM's **Swing allowance**, **Keel clearance**, and per-mooring
  **Reserved radius** inputs (`AdminHarbor`, converted m↔unit on load/save — a `unitRef` mirror feeds the
  Terra Draw save callbacks) in that unit. `AdminHarbor`'s **Measurement units** Feet/Meters selector
  saves it. (Vessel LOA/draft stay in feet — stored that way.) The Harbor admin nav item + page are
  labeled **"Harbor Settings"** (`/admin/harbor`; `webui` routeTable + `usePageTitle` updated).
- **Reusable map editor — one Terra Draw controller for every feature
  (`web/src/map/useMapEditor.ts`).** ALL draw/edit behavior lives in **one** hook so improving
  it improves every feature at once: the Terra Draw instance, the **per-geometry select-mode
  flags** (polygons drag vertices + pull-and-morph midpoints + right-click delete; **points**
  drag whole-feature — `selectModeFlags` in `featureStyles.ts`), the **"select-mode `finish`
  ignored / drawing-mode `finish` auto-saves"** rule, and the **live lat/long mirror**
  (`draw.on("change")` → text; ring for polygons, single `lat, lng` for points). It's
  parameterized per feature by an `EditableFeature` config (`{ kind, geometry: "polygon"|"point",
  onCreate, onUpdate }`) — the page passes closures that carry the feature-specific PUT/POST
  payload; the hook stays geometry-only. Exposed API: `startDraw(kind)`, `startEdit(kind, id,
  geom)`, `exitEdit()`, `clear()`, `saveDragged()`, `applyCoordText()`,
  `coordText`/`setCoordText`, and the current edit `target`; a feature with `keepOnlyLatest`
  is a draft (see "One harbor map"). It is the ONLY Terra Draw in the app (the guard test). **All four features edit through it:** harbors, restricted areas, and
  mooring fields are polygons (the full gesture set + a lat/long textarea Card); **moorings** edit
  as a **draggable point + a sidebar form** (status / reserved-radius / label, saved together in
  one `PUT /admin/moorings/{id}`; the holder is shown read-only — assigning a mooring to someone is
  done with **Issue a permit**, see that section). Admins are **exempt from placement re-validation**
  on a move (the edit PUTs don't re-validate). **Owner-clear is out of scope** — `UpdateMooring`
  COALESCEs `owner_user_id`, so "— none —" on an owned mooring is a no-op (the form says "to
  remove an owner, contact support"; clearing needs a future backend sentinel/explicit-null). The
  create/draw affordances hide while any feature is being edited (so the edit Card/form is the
  only active panel). Each Moorings / Restricted areas / Mooring fields list row keeps its
  **inline-editable name** (blur → name-only PUT) plus an **edit** button (→ `startEdit`).
- **Moorings are color-coded by status** (`map/featureStyles.ts` `MOORING_STATUS_COLORS`, the
  single source — `available` green `#22c55e`, `applied_for` amber `#f59e0b`, `assigned` blue
  `#2563eb`, `inactive` slate `#94a3b8`, **plus the expiration statuses (slice 3b)**:
  `expired_reserved` orange `#f97316` (held in the renewal grace — public), `expired` muted gray
  `#9ca3af`, `removed` darker gray `#6b7280`, `derelict` dark red/brown `#7c2d12`, and `default`
  slate `#64748b` for an absent status, e.g. under the `fully_hidden` ownership policy). `harborLayers`'s
  `moorings-pt` paints `circle-color` via
  a `["match", ["get","status"], …]` over those colors (white stroke; radius 7); the faint
  reserved-radius **swing circles stay brand-colored** (status-independent), but carry the
  mooring's `status` so the show-expired filter (below) hides them too. Each dot also carries
  a **two-line text label** (`moorings-label` symbol layer, `minzoom 13`, collision-managed +
  `text-optional`, white halo): line 1 = the mooring `label` (number/name) + the permit-holder
  name, line 2 = the boat name + length — holder/boat only for `assigned` moorings
  (`mooringMarkerText` in `featureStyles.ts` — pure + unit-tested — precomputes each feature's
  `markerText`). Text labels need font glyphs, **self-hosted** from `web/public/fonts/Noto Sans
  Regular/*.pbf` (OFL — `fonts/ATTRIBUTION.md`; ranges `0-255`/`256-511`/`8192-8447` = Latin +
  punctuation) — `osmStyle` (`map/basemap.ts`) sets `glyphs:"/fonts/{fontstack}/{range}.pbf"`
  (same-origin: Vite serves `public/` in dev, the embedded Go webui handler in prod; no external
  CDN). A missing `/fonts/` range **404s** (guard in `internal/webui/embed.go`, so MapLibre
  degrades gracefully instead of parsing the SPA HTML as a glyph PBF — tested in `webui_test.go`).
  Add ranges to `web/public/fonts/` if non-Latin labels become common.
  The label layer is part of the "Moorings" toggle group. The **click popup**
  (`mooringPopupHTML`, exported + unit-tested) renders for **every** mooring: a colored status
  **pill** (`MOORING_STATUS_LABELS`) + the `label` header, then — for `assigned` — vessel
  (name · type · LOA) · **Owner: {holderName}** · Permit # (+ admin-only `ownerEmail`). The
  **Harbor static legend** (bottom-left) is the matching status key (Available/Applied for/
  Assigned/Inactive + **Expired – reserved** swatches + Restricted area), driven by
  `MOORING_STATUS_COLORS`/`_LABELS`. Backend exposure is unchanged: `spatial.ownerProps` already
  surfaces the raw `status` for all moorings under `occupancy_only` (default) + `owner_names_public`;
  `fully_hidden` exposes none (→ the slate fallback).
- **Expired/derelict map UI (slice 3b — the final expiration slice).** Hidden statuses
  (`expired`/`removed`/`derelict`) are off the public map (`ListPublicMoorings`) and **hidden by
  default even for admins**; an **admin's `GET /map` reads `ListMoorings`** (all statuses) so they're
  available behind a toggle. `spatial.GetMap` branches the mooring read on `asAdmin` via
  `listMooringsForMap` (admin → `ListMoorings`, public → `ListPublicMoorings`; both normalized to a
  shared `mapMooring` shape). No contract change (the FeatureCollection already carries `status`).
  The **"Show expired & derelict"** map toggle (`layerToggles.ts`) is **data-driven** — it renders
  only when `hasHiddenStatusMoorings(data)` (≥1 expired/removed/derelict feature, effectively
  admin-only since the public read excludes them; mirrors `presentToggleGroups`'s pattern). It flips a
  MapLibre **filter** on the mooring layers (`MOORING_FILTER_LAYERS` = `moorings-pt`/`moorings-label`/
  the two `mooring-circles-*` layers) via `mooringStatusFilter(showHidden)` (`null` = show all, else
  `["!",["in",["get","status"],["literal",[expired,removed,derelict]]]]`) — `expired_reserved` is never
  filtered. `hasHiddenStatusMoorings` + `mooringStatusFilter` are pure + unit-tested; the MapLibre
  apply is the jsdom carve-out. The HM marks a mooring **Removed**/**Derelict** or re-lists it
  **Available** via the **harbor editor's status selector** (`AdminHarbor`), now offering the full set
  (`MOORING_STATUS_OPTIONS`) with friendly labels (`MOORING_STATUS_LABELS`) — `UpdateMooring`'s partial
  COALESCE `status` already accepts any valid status, so no backend change. This **completes the
  expiration feature** (slices 2a/2b/3a/3b).
- **Color/border live once** in `web/src/map/featureStyles.ts` (`FEATURE_STYLES` — restricted
  red, mooring-field green dashed, + the select-mode handle styling; `MOORING_STATUS_COLORS` for
  the status-coded mooring dots), shared by `useMapEditor` AND `harborLayers.renderHarborLayers` (the
  per-tenant `brand` for harbor/approved-waters stays a parameter, not in the config). Pure
  geom↔text helpers are `web/src/map/geomText.ts` (`firstRing`/`ringToText`/`parseRingText`/
  `pointToText`/`parsePointText`, **unit-tested**). The MapLibre/Terra Draw orchestration is
  **manually smoke-tested** (jsdom can't render a map — convention #17's documented carve-out).
  All edits go through the existing partial-COALESCE PUTs (`HarborUpdate`/`AreaUpdate`/
  `MooringUpdate`) — no backend change.

### Towns of New England (built; phase a of `docs/superpowers/specs/2026-11-06-town-map-and-landing-design.md`)

- **The data.** Table `towns` (migration 0108): every New England town from the Census
  TIGER/Line 2024 county subdivisions, 1,603 rows. Platform data like `tenants`: no
  `tenant_id`, no row-level security. Columns: `geoid` (10 digits, primary key), `name`,
  `state`, `geom` (the polygon, water included: the files are not clipped at the shore),
  `display_geom` (`ST_SimplifyPreserveTopology(geom, 0.001)`, for the region map), `website`
  (set in the console). Migration 0109 limits `harbor_app`: it can read the towns and update
  only `website` and `updated_at`.
- **The file.** `scripts/towns/build.sh` downloads the six states, drops the rows with
  `COUSUBFP = 00000`, simplifies to about 10 m with mapshaper (`pnpm dlx mapshaper@0.7.96`, not
  a project dependency) and writes `backend/internal/towns/new-england.geojson.gz` (1.7 MB; it
  must stay under 5 MB). Run it by hand for a new Census year, check the counts it prints, build
  the test fixture again (the recipe is in the header of the script), and commit both files.
- **The import.** `internal/towns` embeds the file. `/migrate` calls `towns.SyncURL` after the
  migrations and before the preview seed. It compares the file's SHA-256 with `towns_import`
  and, when they differ, upserts every town in one transaction. It never changes a website and
  never deletes a town. Tests call `towns.Sync(ctx, db, fsys, name)` with
  `internal/towns/testdata/three-towns.geojson.gz` (Provincetown, Truro, Wellfleet).
- **The link.** `tenants.town_geoid` (unique, `ON DELETE SET NULL`) points a municipality at its
  town. The console sets it (`docs/architecture/platform-console.md`). The demo seed links
  `provincetown` (2500155500) and `gloucester` (2500926150) when the towns are there.
- **`GET /api/v1/towns`** (public; the root and any town): a GeoJSON FeatureCollection of
  `display_geom`. Properties: `geoid`, `name`, `state`, `website` when set, and for a linked
  town `slug`, `municipality` and `color`. Hand-mounted (`api/towns_handlers.go`). Each process
  keeps the body (about 1 MB) and a gzip copy for up to one minute. Each replica has its own
  copy. The server sends gzip when the client accepts it (`gzip;q=0` is a refusal), adds
  `Vary: Accept-Encoding`, and sends `Cache-Control: private, max-age=300`. The value is
  `private` because a session cookie can come with the response. The console clears the copy on
  its own process when it links a town, sets a website, or changes the name or color of a
  municipality. Another replica shows the change within one minute, a browser within five.
- **The map of the towns at the root** (issue #263). A signed-in person at `/` sees
  `web/src/pages/Region.tsx`: a full `HarborMap` with `layers="none"`, a start view on New
  England (center `[-70.9, 43.2]`, zoom 6) and `towns` from `GET /api/v1/towns`, loaded once.
  When the request fails, the panel shows an inline message. The panel links to `/towns`.
  `Region` also reads `GET /auth/memberships` once. Then it frames the union of the boundaries
  of the towns where the person has `hasActivity` (a permit or an application of any status):
  `activityBounds` in `web/src/lib/geoBounds.ts`, passed as the `HarborMap` `fit` (max zoom 12,
  once, not after a drag). With no activity, or when no active municipality has a town on the
  map, the map stays on New England.
- **The towns layer.** `HarborMap` takes `towns` (a FeatureCollection) and `onTownClick`.
  `map/useTownLayers.ts` draws source `towns` with `towns-fill` and `towns-line`. A linked town
  (it has `slug`) is filled with its `color` and outlined in it (2 px). Its fill is 0.25 to zoom
  10 and fades to 0.06 at zoom 12, where its harbor draws, so the tint does not hide the
  approved waters (a zoom `interpolate` with a `case` in each stop). Every other town
  has a thin slate line and a fill at 0.01, so that it still takes clicks. The look is
  `TOWN_STYLES` in `map/featureStyles.ts`. The pointer shows over a linked town.
- **The click on a town.** `clickTarget` gives a town the click last, before the depth, and
  never while placing or on a drawing page. A linked town calls
  `onTownClick({ slug, name, path: "/" })`;
  `Region` then moves to `/<slug>/` with `switchContext` (no page load). Another town opens a card
  (`townPopupHTML`): the name and state, "This town does not use HarborMaster yet.", and
  "Visit the town's website" (a new tab, http or https only) when the town has a website. All
  values are escaped.
- **Other towns on the root map.** `HarborMap` `others` (`{ slug, brand, data }[]`) draws each
  town with the prefix `t:<slug>:` (`townPrefix` in `map/regionClick.ts`): vector layers only,
  the public mooring filter (expired and derelict hidden), no layer panel rows. A town that
  leaves the list loses its layers and sources (`removeHarborLayers`). The others draw after the
  towns layer in the same commit, so they sit over it. `regionDestination` (pure, tested) routes
  a click, in this order: an inventory dot → `/<slug>/inventory/<treeSlug>` (`/<slug>/available`
  when the tree has no slug), a mooring → `/<slug>/?mooring=<id>`, approved water →
  `/<slug>/?lng=…&lat=…` (six decimals). The rest of a linked town → `/<slug>/` (the town step).
  `HarborMap` calls `onTownClick({ slug, name: "", path })`. The pointer shows over those layers
  through the one pointer handler of `useTownLayers` (`pointerAt`).
- **Loading other towns.** `map/useRegionTowns.ts`: at zoom 11 or more, each linked town whose
  boundary box meets the view loads `/<slug>/api/v1/map` and `/<slug>/api/v1/inventory/available`
  (`clientFor(slug)`), merged with `withInventory`. The cache holds each read for the page
  session, by identity and town, so a new identity reads again. At most six towns are drawn; the
  least recently seen is dropped. Below zoom 11 the list does not change. The list keeps its
  identity while its content is the same, so `HarborMap` does not draw every town again on a
  pan. `Region` passes the view from `onViewChange`, the identity from `me.id`, and the list as
  `others`; a town click goes to `switchContext(contextHref(slug, path))`.
- **A town that fails to load.** A failed `/map` read (an error status or no network) is kept
  as `null` and is not asked again until the page loads again. That town draws no harbor. The
  other towns, the towns layer and the click on the town (to `/<slug>/`) work as before. The
  page shows no message. A failed inventory read gives the harbor without its inventory.
