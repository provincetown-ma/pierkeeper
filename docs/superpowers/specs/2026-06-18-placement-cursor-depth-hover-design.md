# Mooring placement: crosshair cursor, live depth-on-hover, drag-to-place

**Date:** 2026-06-18
**Status:** Design — approved, pre-implementation

## Problem

Placing a mooring on the public map (`Harbor.tsx` "Get a mooring" flow) reads like panning,
not placing: the map shows MapLibre's default grab/hand cursor, and the user must
click-to-place then drag. Boaters also have no way to read the surveyed water depth at a
spot while choosing one — the depth survey only surfaces as a color raster + the
shallowest-over-swing `minDepthM` returned at validate time.

Three changes make placement feel deliberate and informed:

1. **Crosshair cursor** in apply mode so it reads as "placing something."
2. **Live depth readout** that follows the cursor (always on when a survey exists).
3. **Drag-to-place** — auto-drop a draggable pin and update everything live as it moves.

## Non-goals

- No change to the authoritative placement validation (`ValidateMooringPoint` stays the
  source of truth for `valid`/`reasons`/`radiusM`/`minDepthM`).
- No mobile/touch hover affordance (hover is a pointer-device interaction; the readout
  simply won't appear on touch — graceful, not special-cased).
- No change to the admin harbor editor's placement (admins are exempt from re-validation;
  this work is the boater apply flow on `Harbor.tsx`).

## Part 1 — Crosshair cursor in apply mode

While "Get a mooring" is active (`MapView`'s `onPick` prop is set), set the MapLibre canvas
cursor to `crosshair`; restore the default when apply mode ends.

- `MapView`: a `useEffect` keyed on `applyMode = !!onPick` that sets
  `map.getCanvas().style.cursor = applyMode ? "crosshair" : ""`, guarded on `readyRef`.
  Cleanup resets to `""`.
- No backend, no contract change. MapLibre may briefly show `grabbing` during an active
  pan-drag — that is correct (the user is panning) and acceptable; the idle cursor is the
  crosshair.

## Part 2 — Live depth-on-hover readout

A small UI element on the map shows the surveyed depth-below-MLLW under the cursor, updating
as the pointer moves. Shown whenever the tenant has a depth survey (browse **and** apply
mode). Over uncovered water it shows a muted **"No depth data"**.

### Backend — point-depth lookup (OpenAPI-first, convention #1)

- **Contract:** add `GET /api/v1/map/depth-at` to `openapi/openapi.yaml` (tenant-required, no
  auth — mirrors the public `GET /map/depth-tiles/...` and `GET /map`), query params
  `lng`, `lat` (numbers, required), response `DepthAtResult { depthM: number | null }` in
  meters (`null` = no survey / off-coverage / NODATA). Regenerate both ends (`make generate`).
- **SQL** `DepthAtPoint` (`backend/queries/spatial.sql`): transform the 4326 lng/lat into the
  survey's native CRS, find the covering raster tile (`ST_Intersects(t.rast, point_native)`),
  `ST_Value(t.rast, point_native)` → elevation, return `low_water_offset_m − elevation` (the
  same safety-critical depth-below-MLLW convention used by `ValidateMooringPoint`). Returns
  no row / NULL when there's no survey or the point is off-coverage / NODATA.
- **Service** `spatial.DepthAtPoint(ctx, tenantID, lng, lat) (*float64, error)` — `WithTenantTx`
  (RLS), `pgx.ErrNoRows` / NULL → `(nil, nil)`.
- **Handler** in `internal/api`: a **normal strict generated handler** (wired like
  `GET /map` → `si.GetMap` under the `RequireTenant` group in `router.go`), NOT hand-mounted.
  The depth-tiles / sonar-tiles endpoints are hand-mounted *only* because they emit binary
  `image/png` (the strict response model can't carry an arbitrary binary body); `/map/depth-at`
  returns JSON, so it goes through the strict gen path. Maps `*float64` → `{ depthM }` (null
  when nil). Apex / no tenant → 404 (tenancy middleware), consistent with the other map reads.
- **Test** (`internal/api`, e2e): ingest the test survey, probe a point over coverage → a
  finite depth in a sane range; probe off-coverage → `depthM: null`; no-survey tenant →
  `null`; apex → 404.

### Frontend — readout element

- **`MapView`** gains an optional prop `depthProbe?: (lng, lat) => Promise<number | null>` and
  owns a small **`DepthReadout`** element rendered **top-center** (clear of the left action
  overlay, the bottom-left status legend, and the bottom-right depth ramp).
  - A throttled (~120 ms trailing) `map.on("mousemove")` handler calls `depthProbe(lng,lat)`
    and stores the latest `{ depthM }`. Stale-response guard: ignore a resolved probe if a
    newer mousemove has fired (sequence counter / latest-wins).
  - Renders `formatDepth(depthM, unit)` (existing `lib/depthUnits.ts`) using
    `depthUnitOf(data.settings.depthUnit)`; `depthM == null` → muted "No depth data".
  - Rendered only when `data.settings.hasDepthSurvey === true` (no survey → no element).
- **`Harbor`** passes `depthProbe` = an
  `api.GET("/map/depth-at", { params: { query: { lng, lat } } })` call (openapi-fetch shape,
  matching the rest of the app) returning `data?.depthM ?? null`. Always passed (the visibility
  gate is the survey existing, per the approved scope).
- Reuses `depthUnitOf` / `formatDepth` — no new display/conversion logic.

## Part 3 — Drag-to-place (auto-drop pin + live updates)

Replace pick-and-place with a draggable pin that updates the swing circle, validity color,
and depth live as it moves.

- **Auto-drop on entering apply mode (in `MapView`, where the live center is known):**
  `Harbor` can't read the live map center (`data.settings.centerLng/Lat` are nullable and
  `MapView` owns the map instance), so the auto-drop lives in `MapView`. A `useEffect` keyed on
  `applyMode = !!onPick`: when apply mode becomes active and there's no candidate yet, call the
  existing `onPick({ kind: "point", lng, lat })` with `map.getCenter()`. This flows through the
  current `Harbor.onPick` → `validatePoint` → `candidate` path unchanged — a draggable pin
  appears immediately, no discrete click step. Clicking elsewhere still jumps the pin there
  (existing `onPick` path).
- **Live drag in `MapView`:** the candidate marker is already draggable (`dragend`-only today).
  Add a continuous `drag` handler and a **`draggingRef` guard** to resolve the
  React-state-vs-marker conflict (the candidate effect calls `m.setLngLat(candidate)` on every
  `candidate` change; a throttled `onCandidateMove` during a drag would otherwise feed a stale
  position back and snap the marker under the pointer). Specifically:
  - `dragstart` sets `draggingRef = true`; `dragend` clears it. While `draggingRef` is true, the
    candidate effect **skips `m.setLngLat(...)`** (the marker is pointer-owned during the drag);
    it still updates color.
  - On each `drag`, **locally** recompute the swing circle (`circlePolygon` at the live marker
    position using the last known `radiusM`) and update the `candidate-circle` source every
    frame — smooth, no server round-trip, so the circle tracks the pin in real time.
  - Emit `onCandidateMove(lng, lat)` **throttled** (~120 ms trailing) so `Harbor` re-validates
    (server `valid`/`radiusM`/`minDepthM`) and the depth readout updates without flooding the
    server. (The validate response updates `candidate.valid`/`radiusM`; the effect's `setLngLat`
    stays suppressed mid-drag, so the marker doesn't fight the pointer — only the color/circle
    radius catch up.)
  - On `dragend`, clear `draggingRef` and emit a final exact `onCandidateMove` so the committed
    position re-validates precisely.
  - Marker/circle **color** (green/red/brand) catches up on each throttled validate response —
    the local circle moves smoothly; validity recolors at the throttle cadence. The existing
    `candidateColor` logic is unchanged.
- The `ApplyPanel` `minDepthM` (shallowest over the swing) already re-renders from the
  validate response, so it updates as the pin is dragged — no panel change needed.

## Components & boundaries

| Unit | Responsibility | Depends on |
|------|----------------|------------|
| `GET /map/depth-at` + `DepthAtPoint` + `spatial.DepthAtPoint` | Authoritative depth-below-MLLW at one point | depth survey tables, RLS |
| `MapView.DepthReadout` + mousemove probe | Render the live readout; throttle + latest-wins | `depthProbe` prop, `depthUnits` |
| `MapView` cursor effect | Crosshair while placing | `onPick` presence |
| `MapView` live-drag handler | Smooth local circle + throttled emit + draggingRef guard | `circlePolygon`, `onCandidateMove` |
| `MapView` auto-drop effect | On apply-mode start, `onPick(map.getCenter())` if no candidate | `onPick`, map instance |
| `Harbor` | Wire `depthProbe`, own validate (auto-drop flows via `onPick`) | `api`, map settings |

## Testing

- **Backend (gate):** `internal/api` e2e for `/map/depth-at` (coverage / off-coverage /
  no-survey / apex), per convention #17.
- **Frontend:** the MapLibre hover/drag/cursor wiring is the documented jsdom carve-out
  (convention #17) — manual smoke. Pure pieces stay testable: `formatDepth` (already tested)
  and a small throttle helper if extracted. `Harbor`/`ApplyPanel` MSW tests continue to pass
  (the new `depthProbe` is optional; MapView is the carve-out).
- **Gate:** `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build`.

## CLAUDE.md updates (convention #12, same change)

- Geospatial/maps section: document `GET /map/depth-at` + the live depth readout (always on
  when a survey exists), the crosshair apply cursor, and the auto-dropped draggable
  placement pin with live drag updates.
