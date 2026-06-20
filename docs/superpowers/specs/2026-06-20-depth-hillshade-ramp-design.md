# Depth layer: non-linear color ramp + hillshade + intertidal crosshatch

**Date:** 2026-06-20
**Status:** Approved (design)

## Goal

Make the server-rendered bathymetry depth layer more useful for someone placing a
mooring, QGIS-style:

1. **Non-linear color ramp** weighted toward mooring-relevant depths.
2. **Hillshade** baked into the depth tiles for seafloor relief.
3. **Intertidal crosshatch** marking drying areas.
4. **Refined palette** (spectral warm→cool).

## Decisions

- **Palette:** spectral warm→cool, 6 stops — `#d73027 #fc8d59 #fee090 #91bfdb #4575b4 #313695`.
- **Spectrum allocation by depth (fixed physical depths, not survey-relative):**
  - `≤ 1 ft` → shallowest color (red), clamped
  - `1–5 ft` → first **10%** of the spectrum
  - `5–25 ft` → **85%** of the spectrum (the mooring band)
  - `> 25 ft` → final **5%** (clamped at the survey's max depth)
  - (The user's literal 10/90/5 summed to 105%; normalized to 10/85/5.)
- **Intertidal:** crosshatch only **drying areas** — low-tide depth `≤ 0` (terrain at/above
  MLLW). The `0–1 ft` sliver renders as the shallowest ramp color.
- **Hillshade:** baked into each depth PNG, always on when Depth is shown.
- **Architecture:** the DB does *geospatial only* (clip / reproject / resample); **Go does all
  styling** (color + hillshade + crosshatch) in-process. Chosen as the best long-term boundary:
  styling code churns and is far more testable/tunable in Go than in SQL, and it keeps raster
  image math off the DB CPU. Both options share the identical clip/reproject/resample CTEs, so
  the boundary is cheap to move.

## Backend

`backend/internal/spatial/`, `backend/internal/db/`.

### DB: geospatial-only elevation dump

A raw pgx query (inline in the service, like `sridIsMetric`, because sqlc can't model a
`double precision[][]` raster dump) reusing the existing `RenderDepthTile` CTEs but ending in
`ST_DumpValues` instead of `ST_ColorMap + ST_AsPNG`:

- Resample onto a **buffered 264×264 grid** (the 256 tile + 4 px each side) so the Go hillshade
  3×3 kernel has neighbours at tile edges (cropped back to 256 after compositing → no seams).
- The reference raster is initialised to a **sentinel** (`-1e6`) with **no nodata value**, and
  the map-algebra `nodata2expr` writes the sentinel for uncovered cells, so `ST_DumpValues(rast,
  1, false)` returns a clean `[][]float64` (264×264) with sentinel = nodata. Go treats values
  `≤ -1e5` as nodata → transparent.
- `DepthTileHasContent` (existing) still guards the 204 case before the dump runs.
- `Store.WithTenantTxRaw(ctx, tenantID, func(ctx, pgx.Tx) error)` is added so the raw read runs
  inside the RLS tenant transaction (the existing `WithTenantTx` only exposes `*gen.Queries`).

The old sqlc `RenderDepthTile` query and the Go `depthColorMap` builder are removed.

### Go compositing — `depthrender.go`

Pure, unit-testable functions:

- `spectrumFraction(depthM, maxDepthM) float64` — the piecewise depth→[0,1] map (10/85/5).
- `depthColor(depthM, maxDepthM) (r,g,b)` — palette-B interpolation at that fraction.
- `hillshade(elev, valid, cellM, zFactor, azDeg, altDeg) [][]float64` — GDAL/Horn hillshade,
  shade in `[0,1]`; `cellM` = 3857 pixel size × `cos(lat)` (ground metres).
- `compositeDepthTile(vals, offset, maxDepth, latRad) (image.Image, hasContent)` — per cell:
  `depth = offset − elev`; nodata → transparent; `depth ≤ 0` → tan intertidal fill + 45°/−45°
  crosshatch (drawn from cropped pixel coords); else ramp color; then multiply RGB by the
  blended hillshade; crop the 264 grid to centre 256×256; return RGBA.

Constants (Go, no tenant config): thresholds `0.3048 / 1.524 / 7.62` m; allocation `0.10 / 0.85`;
hillshade azimuth `315°`, altitude `45°`, vertical exaggeration `3`, blend strength `0.5`;
crosshatch fill `#cbb994`, line `#4a3418`, spacing `6 px`, width `2 px`.

`RenderDepthTile` (service) keeps its signature, the `DepthTileHasContent` guard, the
`tileCache`, the 204 semantics, and `Cache-Control`. Tile-center latitude is derived in Go
from `z/x/y`.

## Web — `web/src/map/`

- `featureStyles.ts`: `DEPTH_RAMP` → the 6 palette-B colors; `depthRampGradient()` unchanged.
- `MapView.tsx` `DepthLegend`: redrawn to mirror the approved mockup — full-spectrum gradient
  bar; depth ticks **1 / 5 / 25 ft** (at the 10% and 95% boundary positions) + the deep label
  (`depthRange.maxM`), all formatted in the municipality's display unit; plus a small
  **crosshatch swatch** labeled "Intertidal — dries at low tide."
- No contract change — `settings.depthRange.maxM` already rides on `GET /map`.

## Tests

- **Go unit (`depthrender_test.go`):** `spectrumFraction` boundaries (`d1`→0, `d5`→0.10,
  `d25`→0.95); `depthColor` shallow-warm / deep-cool; Horn hillshade on a synthetic slope (NW
  face brighter); `compositeDepthTile` (drying cell hatched-tan, mid cell on-ramp, nodata
  transparent). Replaces `depth_colormap_test.go`.
- **Go service (`depth_tile_test.go`):** decode the rendered PNG — covering tile is a valid
  256×256 PNG with opaque content; far/no-survey → 204.
- **Web:** `DepthLegend` RTL test (ticks in the right unit + crosshatch swatch present).

## Out of scope

No migration (no schema change), no OpenAPI change. Hillshade/hatch params stay Go constants
(no admin UI). CLAUDE.md updated per convention #12.
