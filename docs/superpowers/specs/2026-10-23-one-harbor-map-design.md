# One harbor map component (design)

Date: 2026-10-23. Status: built (2026-10-24, five commits on `staging`). Web only: no migration, no API change, no OpenAPI change.

## Why

The web app creates a MapLibre map in eight places. Each place copies the same setup with
small differences, so the same harbor looks and behaves differently from page to page:

| Where | Harbor layers | Layer panel + depth legend | Pin + swing circle | Drawing |
|---|---|---|---|---|
| `map/MapView.tsx` (the harbor page) | yes | yes | its own (redraws while dragged) | — |
| `map/PlacePicker.tsx` (Apply, Issue a permit, Available, inventory page) | yes | no | its own (redraws on drop only) | — |
| `record/AdminReview.tsx` (placement on a record) | yes | no | its own (a third copy) | — |
| `pages/AdminHarbor.tsx` | yes | no | — | `useMapEditor` |
| `inventory/InventoryShapeEditor.tsx` | yes | no | — | `useMapEditor` |
| `map/PermitMapEditor.tsx` (an area permit type) | no | no | — | its own Terra Draw |
| `LocationMap` in `record/RecordCost.tsx` | no (no satellite either) | no | a plain marker | — |
| `map/LocationPicker.tsx` (apex, no municipality) | none (correct) | no | a fixed center pin | — |

The defects this causes:

1. **Eight copies of the setup.** Each copy has the create-once effect, the refs, the
   navigation control, the satellite toggle and the cleanup. The fallback zoom is 12, 14 or 15.
2. **Depth and sonar show with no legend and no switch.** `applyData` adds the depth and sonar
   rasters to every map that draws the harbor. Only `MapView` adds the layer panel and the
   legend. On the embedded maps the water is colored, and a person cannot read it or turn it off.
3. **Three pins and three swing circles**, each with its own source ids and drag behavior.
4. **Two Terra Draw controllers.** `PermitMapEditor` breaks the rule that `useMapEditor` is the
   only one, and it draws a permit area with no harbor under it.
5. **The map data loads in four ways:** `useMapData()`, a direct `GET /map` in `PermitRecord`,
   `AdminHarbor`, `AdminPermitTypes` and `usePermitChoice`, and a `mapData` prop.
6. **The locator map hides the OpenStreetMap attribution** (`attributionControl: false`). The
   OpenStreetMap license requires it.

## Decisions

1. **ONE component, `HarborMap`** (`web/src/map/HarborMap.tsx`), draws every map in the app.
   It grows out of `MapView`. A page turns features on with props. A page never adds a source,
   a layer, a marker or a control itself.
2. **ONE place creates a map:** the hook `useBaseMap`. A guard test fails when any other file
   calls `new maplibregl.Map`.
3. **Three sizes**, chosen by the `size` prop:
   - `full` — fills its parent (the harbor page). The layer panel starts open (folded on a phone).
   - `panel` — an embedded map in a form or a record, default height 320 px, rounded border.
     The layer panel starts folded (the icon button).
   - `thumb` — the small locator on a permit page, 240 px high, cannot be moved or clicked.
4. **The raster rule:** a map that draws the depth or sonar raster also draws its switch in the
   layer panel, the depth legend, and the depth readout. `full` and `panel` draw the rasters;
   `thumb` does not (it has no panel), so it draws the vector layers only.
5. **Answer to open question 1 — embedded maps show the layer panel, folded.** They also show
   the depth legend (when Depth is on) and the depth readout, the same as the harbor page.
6. **Answer to open question 2 — the record's locator map shows the harbor.** It draws the
   harbor boundaries, the mooring fields, the restricted areas and the moorings, at `thumb`
   size, and the person cannot move it. The record's own location is the pin.
7. **ONE pin** (`pin` prop): a point, an optional swing circle (`radiusM`), a color from `valid`
   (green / red / brand when unknown), and `draggable`. While dragged, the circle redraws every
   frame and `onPinMove` is called throttled (120 ms), then once more with the exact position
   on drop. This is the `MapView` behavior today; the other two pins get it.
8. **ONE drawing controller:** `useMapEditor`. `PermitMapEditor` moves onto it.
9. **ONE source of map data:** `useMapData()`. Callers mounted at the same time share one
   request. The data is dropped when the last caller unmounts, so the next page reads it fresh.
10. **Every map shows the attribution** (compact on `panel` and `thumb`).
11. **One click order** on every map: an inventory dot or group marker, then a place
    (`places`), then placing (`onPick`), then the information pop-up (a mooring or a mooring
    block), then the depth at that point (touch). The first that wants the click takes it.

## The pieces (`web/src/map/`)

`HarborMap` composes small hooks. Each hook does one thing and reads its callbacks through
refs, so the map is created once and never rebuilt by a prop change.

- **`startView.ts`** (pure, unit-tested): `startView(settings, focus?)` →
  `{center, zoom}`. Center = the focus point, else the harbor's center, else
  `DEFAULT_CENTER` (-70.5, 42.3). Zoom = the harbor's `defaultZoom`, else `DEFAULT_ZOOM` (13);
  with a focus point, at least `FOCUS_ZOOM` (15).
- **`useBaseMap.ts`**: `useBaseMap({containerRef, start, interactive, compact})` →
  `{mapRef, ready}`. The ONLY `new maplibregl.Map`. It creates the map once, when `start` is
  first non-null. It adds the navigation control (interactive maps only), the satellite toggle,
  the attribution (compact when `compact`), and the cleanup. `ready` turns true on `load`.
- **`harborLayers.ts`**: `renderHarborLayers(map, data, brand, {rasters})`, moved out of
  `MapView.tsx` with `applyData`, `addDepthRaster`, `addSonarRaster`, `upsertSource`,
  `presentLayers` and the pop-up HTML helpers. `rasters: false` skips depth and sonar (thumb).
  Safe to call again when the data changes.
- **`useLayerPanel.ts`**: mounts `addLayerToggles` with `startOpen` (full) or folded (panel),
  refreshes it when the data changes, and reports whether Depth is on (for the legend).
- **`useMapPin.ts`**: the one pin and swing circle (decision 7). Source id `pin-circle`.
- **`usePlaces.ts`**: the places from `PlacePicker` (dots, count pills, area polygons, chosen
  and taken colors), moved as they are.
- **`useDepthProbe.ts`**: the depth readout. It calls `GET /map/depth-at` itself when the
  harbor has a depth survey, latest wins, throttled. `Harbor.tsx` no longer passes a probe.
- **`useMapData.ts`**: the shared data (decision 9). Returns `{data, loading, refetch}`;
  `refetch()` updates every caller.
- **`useMapEditor.ts`**: unchanged API, plus `clear()` (remove every drawn shape) and a
  per-feature `keepOnlyLatest` (a new shape of that kind removes the earlier one), which is
  what `PermitMapEditor` needs.

### The `HarborMap` props

```ts
type HarborMapProps = {
  brand: string;
  size: "full" | "panel" | "thumb";
  height?: number;                 // panel and thumb only
  layers?: "harbor" | "none";      // "none": no harbor data (the apex LocationPicker)
  data?: MapData | null;           // required for "harbor"; the map waits for it
  focus?: { lng: number; lat: number } | null; // where it starts (startView)
  admin?: boolean;                 // which layer groups start off; admin map reads
  // Choose an existing place (PlacePicker today):
  places?: Place[]; selectedId?: string; onSelect?: (id: string) => void;
  // Place something new: a mooring click, or a point in the water:
  onPick?: (p: MapPick) => void;   // also sets the crosshair cursor
  pin?: MapPin | null; onPinMove?: (lng: number, lat: number) => void;
  // The inventory layers (the harbor page adds their data):
  onInventoryGroupClick?: (nodeId: string, typeIds: string[]) => void;
  onInventoryUnitClick?: (unitId: string, typeIds: string[], status: "open" | "taken") => void;
  onViewChange?: (v: { lng: number; lat: number; zoom: number }) => void; // LocationPicker
  // The ONLY way out to MapLibre, and only to connect useMapEditor:
  onReady?: (map: maplibregl.Map) => void;
  children?: React.ReactNode;      // overlays drawn over the map (LocationPicker's center pin)
};
type MapPin = { lng: number; lat: number; radiusM?: number | null; valid?: boolean | null; draggable?: boolean };
```

`thumb` ignores every interaction prop. `MapPick` and `Place` keep their current shapes.

## Where each map goes

| Today | After |
|---|---|
| `MapView` on `Harbor.tsx` | `<HarborMap size="full" … onPick pin onPinMove …>` (`candidate` → `pin`) |
| `PlacePicker` (PermitChoice, InventoryBrowser) | `<HarborMap size="panel" places onSelect onPick pin>`; `PlacePicker` is deleted |
| `AdminReview` placement | `<HarborMap size="panel" height={420} focus pin onPinMove>`; it validates while dragged |
| `AdminHarbor`, `InventoryShapeEditor` | `<HarborMap size="full"/"panel" onReady>` + `useMapEditor` |
| `PermitMapEditor` | `<HarborMap size="panel" onReady>` + `useMapEditor` (`keepOnlyLatest`); `AdminPermitTypes` reads `useMapData()` |
| `LocationMap` | `<HarborMap size="thumb" focus pin={{…, draggable: false}}>` |
| `LocationPicker` | `<HarborMap size="panel" layers="none" onViewChange>` + its center pin as a child |

## Behavior that changes (on purpose)

- Embedded maps get the folded layer panel, the depth legend, the depth readout and the
  mooring pop-ups.
- The pin on a record (AdminReview) and in Apply/Issue validates while it is dragged, not
  only on drop.
- The area permit editor shows the harbor under the area.
- The permit page's locator shows the harbor and the attribution.
- Every map starts at the same zoom rule (`startView`).

Nothing changes on the server. The admin still gets the admin `GET /map` (all mooring
statuses), because the server decides by the session.

## Tests

- **Guard test** `map/oneMap.test.ts`: reads every source file
  (`import.meta.glob(…, {query: "?raw", eager: true})`) and fails when
  `new maplibregl.Map` appears outside `map/useBaseMap.ts`, when a runtime
  `import … from "maplibre-gl"` appears outside `map/` (`import type` is allowed), or when
  `terra-draw` is imported outside `map/useMapEditor.ts`. Until step 5 it carries an
  allow-list of the files not moved yet; each step removes its files from the list, and step 5
  empties it.
- **One maplibre mock** `test/maplibreMock.ts` replaces the seven copies of `vi.mock("maplibre-gl")`.
  It records the controls, sources, layers and markers, so a test can assert what a map drew.
- **`HarborMap.test.tsx`** (with the mock): a `panel` map with a depth survey has the layer
  panel button and the legend; a `thumb` map has neither, draws no raster, and adds no
  navigation control; a `pin` with `draggable: false` makes a fixed marker; every size adds
  the attribution.
- Pure unit tests: `startView`, the click order, the shared `useMapData` (two callers, one
  request; `refetch` updates both).
- The existing page tests keep passing. The MapLibre rendering itself stays the jsdom carve-out
  (convention #17): each step ends with a hand check in the browser of every page it touched.
- The gate for every step: `pnpm --filter web test` + `pnpm --filter web build`.

## Steps (each one commit on `staging`, with its CLAUDE.md update)

1. **The base.** `startView`, `useBaseMap`, `harborLayers.ts`, the shared `useMapData`, the one
   maplibre mock and the guard test (with its allow-list). All eight call sites create their
   map through `useBaseMap`. What each map draws does not change yet.
2. **One pin.** `useMapPin` replaces the candidate pin (`MapView`), the new-point pin
   (`PlacePicker`) and the proposed pin (`AdminReview`).
3. **One drawing controller.** `useMapEditor` gains `clear()` and `keepOnlyLatest`;
   `PermitMapEditor` uses it and draws the harbor.
4. **One component.** `HarborMap` with the sizes, `useLayerPanel`, `usePlaces`,
   `useDepthProbe`, the click order and the pop-ups. `MapView` and `PlacePicker` are replaced
   and deleted; every page uses `HarborMap`.
5. **The rest.** `LocationMap` and `LocationPicker` use `HarborMap`; the guard's allow-list is
   empty; the CLAUDE.md map sections ("Geospatial / maps", "Issue a permit in person",
   "Inventory") name `HarborMap` as the one map and drop the old component names.

## Out of scope

A nautical or keyed basemap (the OpenStreetMap and Esri sources stay), new layers, and any
server change.

## Built notes (2026-10-24)

The build follows this design. These points differ from the text above:

- **`start` prop.** A map with `layers="none"` (the apex `LocationPicker`) has no harbor
  settings, and `startView` with a focus point forces zoom 15. `HarborMap` therefore takes an
  explicit `start` view for that case.
- **`label` prop.** Each map is a `role="region"` with a name for screen readers.
- **No pop-ups on a drawing page.** A page that uses `onReady` draws shapes with its clicks, so
  `clickTarget` takes a `drawing` flag and skips the mooring and block pop-ups there.
- **`keepOnlyLatest` removes every earlier shape**, not only shapes of the same kind. The area
  permit editor has two kinds (marker and zone), and a new marker must replace an old zone. A
  drag of the edited draft shape also reports at once through `onUpdate`.
- **`useEditorMap()`** (`map/useEditorMap.ts`) holds the map that `onReady` hands to a drawing
  page, in the shape `useMapEditor` takes. Three pages use it.
- **The guard also checks that only `HarborMap` uses `useBaseMap`.**
- **Test setup.** Node 26 hides jsdom's `localStorage`; `src/test/setup.ts` puts it back. Two
  map test files failed before this work because of it.

