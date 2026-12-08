# Research spec: Nautical chart base map (#342)

**Date:** Dec 7, 2026
**Issue:** #342 (refinement research)
**Direction:** `docs/design-system/brief.md` (Tideline)

## 1. Current map architecture (`web/src/map/`)

One MapLibre GL JS v6 (`maplibre-gl` `^6.21.0`) map powers the application through `HarborMap.tsx` and `FrameMapProvider` (`MapFrame.tsx`).

- **Map creation (`useBaseMap.ts`):** `useBaseMap` is the only file that calls `new maplibregl.Map(...)`. It sets the worker URL, loads `osmStyle`, and waits for `style.load`. On `style.load`, it calls `map.resize()`, runs `addBaseMapSelector(map)`, and sets `ready = true`.
- **Base map selector (`basemap.ts`):** `osmStyle` defines one raster source (`osm`) and one raster layer (`osm`), plus `transition: { duration: TOWN_FADE_MS, delay: 0 }` (`300` ms) and same-origin font glyphs (`/fonts/{fontstack}/{range}.pbf`). `addBaseMapSelector` adds four raster imagery layers (`satellite`, `massgis-2025`, `massgis-2023`, `us-naip`) with `visibility: "none"` above `osm`. Switching base maps toggles `layout.visibility` only and saves the choice in `localStorage` (`harbor-basemap`).
- **Town and harbor overlays (`useTownLayers.ts`, `useOneMapLayers.ts`, `harborLayers.ts`):** After `ready` becomes `true`, `useTownLayers` adds `towns-fill` and `towns-line` (`TOWN_STYLES`). Next, `renderHarborLayers` adds per-town layers (`sonar-raster`, `depth-raster`, `approved-fill`, `harbor-line`, `restricted-*`, `mooring-field-*`, `mooring-circles-*`, `moorings-pt`, `moorings-label`, `eelgrass-line`, `mooring-blocks-pt`, `inventory-*`).
- **Depth overlays (`DepthOverlays.tsx`, `featureStyles.ts`):** `depth-raster` shows a server-rendered hillshade with the 6-stop `DEPTH_RAMP` (`#d73027` to `#313695`) and `INTERTIDAL_CROSSHATCH`.
- **Font glyphs (`web/public/fonts/`, `backend/internal/webui/embed.go`):** Only `Noto Sans Regular` (`0-255.pbf`, `256-511.pbf`, `8192-8447.pbf`) exists today. The Go server returns `404` for missing `/fonts/` files.
- **Test guards (`oneMap.test.ts`, `test/maplibreMock.ts`):** `oneMap.test.ts` limits runtime `maplibre-gl` imports to `web/src/map/`. Vitest uses `test/maplibreMock.ts` instead of WebGL.

## 2. Comparison of base map options

| Criterion | Option A: Self-hosted Protomaps PMTiles + NOAA ENC + Graticule | Option B: Free Hosted Vector Tiles (OpenFreeMap / VersaTiles) + NOAA + Graticule | Option C: Commercial Providers (MapTiler / Stadia Maps / Mapbox) |
|---|---|---|---|
| **Data sources** | Protomaps basemap (OSM + Natural Earth) + NOAA ENC `DEPARE` + Natural Earth 10 m bathymetry + client GeoJSON graticule | OpenFreeMap or VersaTiles (OSM) + self-built NOAA ENC `DEPARE` + GeoJSON graticule | **MapTiler:** OSM + MapTiler Ocean (`0`, `-10`, `-50` m). **Stadia:** OSM + Natural Earth bathymetry (z0–z8). **Mapbox:** OSM/proprietary + Bathymetry v2. |
| **Shoal / depth tint (`#D2E4EB` vs `#F6F9F9`)** | **Exact harbor-scale match.** NOAA ENC `DEPARE` (`DRVAL2 <= 5.5` m or `6` m) gives accurate 18 ft / 6 m harbor shoals. Natural Earth 10 m fills z0–z7 shelves. | **Not in base tiles.** Neither OpenFreeMap nor VersaTiles `osm` includes `DEPARE` shoals. You must still build and host NOAA ENC shoal tiles. | **Coarse or absent in harbors.** MapTiler Ocean (`0` to `-10` m) misses 18 ft harbor shoals. Stadia stops at z8. Mapbox Bathymetry v2 is low/mid zoom GEBCO. |
| **Visual fit for Tideline** | **Full control.** Style sets `#E8EAE4` land, `#D2E4EB` shoal, `#F6F9F9` deep, muted roads, italic water labels, and exact graticule. | **Incomplete without custom shoals.** Land and deep water restyle cleanly, but shoals and graticules still require custom layers. | **Partial.** Coarse offshore contours look wrong inside tight New England harbors without custom NOAA data. |
| **Hosting & maintenance** | **Low–medium one-time setup, low upkeep.** Run `pmtiles extract` + `tippecanoe` script once; upload 2 `.pmtiles` files to Cloudflare R2; update quarterly or yearly. | **Low for base tiles, same NOAA setup.** Still requires building and hosting NOAA shoal tiles and tracking upstream schema changes. | **Low setup for base tiles.** Managed CDN and API keys. Adding NOAA harbor shoals still requires custom tiles or engine fees. |
| **Monthly cost (launch & scale)** | **Launch: \$0/mo** on Cloudflare R2 (10 GB storage, 10M Class B reads/mo free, **\$0 egress**). **Scale (20M reads/mo):** ~\$3.60/mo. | **\$0/mo** for hosted endpoints. Self-hosting VersaTiles on Railway adds ~\$5–\$20/mo container and volume cost. | **MapTiler Flex:** \$30/mo (free tier is non-commercial). **Stadia Starter:** \$20/mo (free tier is non-commercial). **Mapbox:** free to 50k loads/mo or 200k vector tiles, then \$5/1k loads or \$0.25/1k tiles. |
| **Attribution & licensing** | BSD-3-Clause code/spec. OSM ODbL (`© OpenStreetMap contributors`). NOAA ENC & Natural Earth are US public domain. Add non-navigation notice. | Allows commercial SaaS. Requires `© OpenStreetMap contributors` (plus schema credit where specified). | **MapTiler Flex:** `© MapTiler © OpenStreetMap contributors`. **Stadia:** `© Stadia Maps © OpenStreetMap contributors`. **Mapbox:** mandatory Mapbox wordmark + `© Mapbox © OpenStreetMap`. |
| **Reliability & risks** | **High reliability.** Cloudflare R2 + custom domain gives global CDN edge caching and zero third-party rate limits. | **High risk for SaaS.** OpenFreeMap and `tiles.versatiles.org` give **no SLA or uptime guarantee** and throttle heavy traffic. | **High SLA on paid tiers.** Main risks: vendor lock-in, mandatory Mapbox branding, and per-tile cost spikes on mobile apps. |

### Hosting detail for Option A

Extracting New England (`--bbox=-74.0,40.5,-66.5,47.6`, `--maxzoom=14`) from Protomaps produces about **300–600 MB**, which is too large for `go:embed` in `internal/webui/embed.go`. Hosting the `.pmtiles` files in **Cloudflare R2** behind a custom domain (for example `tiles.pierkeeper.com`) gives native HTTP `Range` (`206 Partial Content`) support, built-in CORS configuration, \$0 egress, and \$0/month cost under the free tier.

## 3. Compatibility with MassGIS, depth hillshade, sonar, and town layers

1. **Keep one persistent MapLibre style (`basemap.ts`).** Never call `map.setStyle()` to switch base maps, because that strips `towns-fill`, `sonar-raster`, `depth-raster`, mooring layers, and Terra Draw overlays. Put the chart vector layers at the bottom of `chartStyle`, and keep `addBaseMapSelector(map)` toggling `layout.visibility` on raster layers above them.
2. **Base map selector (`basemap.ts`).** Set `"Nautical chart"` (`id: "chart"`) as the default base map, and move `"Streets · OpenStreetMap"` (`id: "osm"`) into the toggleable `imagery` array alongside `satellite`, `massgis-2025`, `massgis-2023`, and `us-naip`. When a user selects `massgis-2025`, Massachusetts orthoimagery covers the chart's land, shoals, and graticule while staying below `towns-fill`, `sonar-raster`, `depth-raster`, and mooring layers. Outside Massachusetts, the nautical chart stays visible underneath.
3. **Depth hillshade and sonar (`DepthOverlays.tsx`, `harborLayers.ts`).** `sonar-raster` (`0.85` opacity) and `depth-raster` (`0.6` opacity) sit above all base map layers and below `approved-fill`. The pale `#F6F9F9` and `#D2E4EB` chart fills improve legibility of the translucent depth hillshade compared with OSM street tiles. No change to `DepthOverlays.tsx`, `addDepthRaster`, or `addSonarRaster` is needed.
4. **Town transitions (`useTownLayers.ts`, `featureStyles.ts`).** Keeping `transition: { duration: TOWN_FADE_MS, delay: 0 }` preserves the `300` ms `setHarborStrength` fade.
5. **Same-origin map font glyphs (`web/public/fonts/`).** Pre-render `.pbf` glyph ranges (`0-255`, `256-511`, `8192-8447`) for `Newsreader Italic` (OFL, matching `Chart.dc.html`) or `Noto Sans Italic` under `web/public/fonts/` so water labels stay same-origin.

## 4. Recommended option and implementation plan for #342

**Recommendation:** **Option A — Self-hosted Protomaps PMTiles + NOAA ENC `DEPARE` shoal PMTiles + programmatic client GeoJSON graticule, served from Cloudflare R2.**

Option A is the only choice that delivers exact Tideline colors (`#E8EAE4` land, `#D2E4EB` shoal, `#F6F9F9` deep), accurate harbor-scale NOAA shoals, zero upstream SLA risk, clean reuse in future iOS and Android native apps, and \$0/month launch cost.

### Implementation steps when approved

1. Build `scripts/chart/build.sh` (not run in app CI) to extract `protomaps-new-england.pmtiles` and convert dissolved NOAA ENC `DEPARE` (`DRVAL2 <= 5.5` m / 6 m) plus Natural Earth `ne_10m_bathymetry_L_0` into `shoals-new-england.pmtiles`.
2. Upload both `.pmtiles` files to a public Cloudflare R2 bucket with `Range` CORS headers and a configurable base URL.
3. Add self-hosted italic serif `.pbf` glyph ranges (`Newsreader Italic` or `Noto Sans Italic`) in `web/public/fonts/` with attribution.
4. Create `web/src/map/graticule.ts` to generate zoom-adaptive GeoJSON meridian/parallel lines and degree labels.
5. Add `pmtiles` to `web/package.json`, register the `pmtiles` protocol in `basemap.ts`, replace `osmStyle` with `chartStyle` (`#F6F9F9` deep, `#D2E4EB` shoal, `#E8EAE4` land, graticule, italic water labels), and make `"chart"` the default in `addBaseMapSelector`.
6. Add `addProtocol` to `web/src/test/maplibreMock.ts`, add `graticule.ts` tests, update `HarborMap.test.tsx` for the 6-item base map selector, and verify visually on `https://staging.pierkeeper.com`.
