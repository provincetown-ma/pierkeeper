# Reusable Map Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract the harbor draw/edit Terra Draw machinery into one reusable `useMapEditor` hook + a shared `FEATURE_STYLES` config, refactor harbor onto it, and reuse it to make mooring fields, restricted areas, and moorings editable.

**Architecture:** A pure-helper module (`geomText.ts`) and a style-config module (`featureStyles.ts`) carry the testable logic; a `useMapEditor` hook owns ALL Terra Draw orchestration (instance, select-mode flags per geometry, finish/change handlers, draw→create / edit→update / exit, the live lat/long mirror), parameterized by a per-kind `EditableFeature` config (geometry + onCreate/onUpdate closures). `AdminHarbor` creates the MapLibre map ONCE and drives every feature (harbor + the three new ones) through the hook. All frontend — no backend/OpenAPI/migration change.

**Tech Stack:** React + TS, MapLibre GL JS, Terra Draw 1.31, Vitest (pure-helper unit tests), openapi-fetch `@harbor/core`.

**Spec:** `docs/superpowers/specs/2026-06-07-reusable-map-editor-design.md`

---

## Context for the implementer (read before starting)

- **The target file** is `web/src/pages/AdminHarbor.tsx` (~586 lines). It already contains the entire harbor draw/edit implementation; this plan **extracts and generalizes** it, then reuses it. Read it once end-to-end before Task 3.
- **Map-created-once invariant (critical):** `AdminHarbor` creates the MapLibre map in a single effect keyed on `dataReady` (NOT `data`), and the map's event handlers read live values via refs. Recreating the map resets the view to the start position — never restructure this into a `data`-keyed effect. The hook must attach Terra Draw to the page-created map, not create its own map.
- **No backend change.** `PUT /admin/{harbors,restricted-areas,mooring-fields,moorings}/{id}` all exist and are partial-COALESCE: `HarborUpdate` (harbor name+geom, `ST_Multi`-wrapped server-side), `AreaUpdate` (restricted-area / mooring-field name+geom), `MooringUpdate` (geom+reservedRadiusM+status+ownerUserId+label). Do NOT run `make generate` expecting a diff — there is none.
- **Admins are exempt from placement re-validation** on a move (established rule) — the edit PUTs do not re-validate, by design.
- **Owner-clear is OUT OF SCOPE.** `UpdateMooring` COALESCEs `owner_user_id`, so sending null keeps the current owner. The mooring-edit form can set/change an owner but not clear it to none; add the form note, don't try to make null clear it (that's a future backend tweak).
- **Honest testing reality (convention #17):** the MapLibre/Terra Draw orchestration is NOT jsdom-testable (no WebGL/canvas in jsdom — `AdminHarbor` has no integration test today, and `web/src/test/setup.ts` only polyfills enough for modules to *import*). So: **pure helpers get real TDD unit tests (Tasks 1, 2); the hook + AdminHarbor refactor (Tasks 3–5) are gated by `tsc`/build + the pure-helper tests + a documented post-merge manual smoke.** This carve-out is the spec's §7 and is deliberate — do not fabricate jsdom map tests.
- **The gate for every task:** `pnpm --filter web test` + `pnpm --filter web build` both pass. Backend is untouched (no `go test` needed beyond a final sanity run). Each task ends with a commit.
- Reference skills: @superpowers:test-driven-development (Tasks 1–2), @superpowers:subagent-driven-development (execution).

---

## File Structure

| File | Responsibility | Task |
|------|----------------|------|
| `web/src/map/geomText.ts` (Create) | Pure geom↔text helpers: `firstRing`, `ringToText`, `parseRingText`, `pointToText`, `parsePointText`. Zero React/MapLibre deps. | 1 |
| `web/src/map/geomText.test.ts` (Create) | Unit tests for the above. | 1 |
| `web/src/map/featureStyles.ts` (Create) | `FeatureStyle` type + `FEATURE_STYLES` static per-kind constants + `selectModeStyles(brand)`/`selectModeFlags(geometry)` derivations. The one place color/border live. | 2 |
| `web/src/map/featureStyles.test.ts` (Create) | Unit tests for the config + derivations. | 2 |
| `web/src/map/MapView.tsx` (Modify) | Re-point the static restricted / mooring-field paints at `FEATURE_STYLES` (brand + mooring case-expr stay). | 2 |
| `web/src/map/useMapEditor.ts` (Create) | The hook: owns Terra Draw lifecycle + finish/change handlers + startDraw/startEdit/exitEdit/saveDragged/applyCoordText + coordText mirror + edit target, parameterized by per-kind `EditableFeature`. | 3 |
| `web/src/pages/AdminHarbor.tsx` (Modify) | Import the helpers; refactor harbor editing onto `useMapEditor`; add edit for mooring fields, restricted areas (polygons) and moorings (point + form); `FeatureList` gains `onEdit`. | 3, 4, 5 |
| `CLAUDE.md` (Modify) | Document the reusable editor in the geospatial section + the DRY note. | 6 |

---

## Task 1: Extract pure geom↔text helpers (`geomText.ts`)

**Files:**
- Create: `web/src/map/geomText.ts`
- Test: `web/src/map/geomText.test.ts`
- Modify: `web/src/pages/AdminHarbor.tsx:24-51` (remove the local copies, import instead)

Move the three existing pure functions out of `AdminHarbor` verbatim and add two point counterparts for mooring editing.

- [ ] **Step 1: Write the failing test** — `web/src/map/geomText.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { firstRing, ringToText, parseRingText, pointToText, parsePointText } from "./geomText";

describe("firstRing", () => {
  it("returns [] for missing geom", () => {
    expect(firstRing(undefined)).toEqual([]);
  });
  it("extracts the exterior ring of a Polygon", () => {
    const geom = { type: "Polygon", coordinates: [[[-70, 42], [-70.1, 42], [-70.1, 42.1], [-70, 42]]] };
    expect(firstRing(geom)).toEqual([[-70, 42], [-70.1, 42], [-70.1, 42.1], [-70, 42]]);
  });
  it("extracts the first polygon's exterior ring of a MultiPolygon", () => {
    const geom = { type: "MultiPolygon", coordinates: [[[[-70, 42], [-70.1, 42], [-70.1, 42.1], [-70, 42]]]] };
    expect(firstRing(geom)).toEqual([[-70, 42], [-70.1, 42], [-70.1, 42.1], [-70, 42]]);
  });
});

describe("ringToText", () => {
  it("drops the closing duplicate and emits 'lat, lng' per line", () => {
    const ring = [[-70, 42], [-70.1, 42], [-70.1, 42.1], [-70, 42]];
    expect(ringToText(ring)).toBe("42, -70\n42, -70.1\n42.1, -70.1");
  });
});

describe("parseRingText", () => {
  it("parses 'lat, lng' lines into a closed Polygon", () => {
    const poly = parseRingText("42, -70\n42, -70.1\n42.1, -70.1");
    expect(poly).toEqual({ type: "Polygon", coordinates: [[[-70, 42], [-70.1, 42], [-70.1, 42.1], [-70, 42]]] });
  });
  it("returns null for fewer than 3 points", () => {
    expect(parseRingText("42, -70\n42, -70.1")).toBeNull();
  });
  it("returns null for a non-numeric line", () => {
    expect(parseRingText("42, -70\nfoo\n42.1, -70.1")).toBeNull();
  });
  it("ignores blank lines", () => {
    expect(parseRingText("42, -70\n\n42, -70.1\n42.1, -70.1")).not.toBeNull();
  });
});

describe("pointToText / parsePointText", () => {
  it("pointToText emits 'lat, lng'", () => {
    expect(pointToText({ type: "Point", coordinates: [-70.5, 42.3] })).toBe("42.3, -70.5");
  });
  it("parsePointText round-trips a 'lat, lng' line into a Point", () => {
    expect(parsePointText("42.3, -70.5")).toEqual({ type: "Point", coordinates: [-70.5, 42.3] });
  });
  it("parsePointText returns null for invalid input", () => {
    expect(parsePointText("")).toBeNull();
    expect(parsePointText("42.3")).toBeNull();
    expect(parsePointText("foo, bar")).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web test -- geomText`
Expected: FAIL — `Cannot find module './geomText'`.

- [ ] **Step 3: Create `web/src/map/geomText.ts`**

```ts
// Pure geometry↔text helpers for the map editor. No React / MapLibre / Terra Draw deps,
// so they're unit-testable independent of the map. Lat/lng text is human order ("lat, lng").
import type { Point, Polygon } from "../lib/geojson";

type AnyGeom = { type: string; coordinates: unknown } | undefined | null;

// firstRing extracts the exterior ring [[lng,lat],…] of a (Multi)Polygon's first polygon.
export function firstRing(geom: AnyGeom): number[][] {
  if (!geom) return [];
  const c = geom.coordinates as number[][][] | number[][][][];
  if (geom.type === "MultiPolygon") return ((c as number[][][][])[0]?.[0]) ?? [];
  return ((c as number[][][])[0]) ?? []; // Polygon
}

// ringToText: drop the closing duplicate; one "lat, lng" per line (human-friendly order).
export function ringToText(ring: number[][]): string {
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const pts = closed ? ring.slice(0, -1) : ring;
  return pts.map(([lng, lat]) => `${lat}, ${lng}`).join("\n");
}

// parseRingText: "lat, lng" lines → a closed GeoJSON Polygon, or null if invalid.
export function parseRingText(text: string): Polygon | null {
  const ring: number[][] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const m = t.split(/[, \t]+/).map(Number);
    if (m.length < 2 || m.some(Number.isNaN)) return null;
    ring.push([m[1], m[0]]); // input "lat, lng" → GeoJSON [lng, lat]
  }
  if (ring.length < 3) return null;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]); // close
  return { type: "Polygon", coordinates: [ring] };
}

// pointToText: a Point → a single "lat, lng" line.
export function pointToText(point: Point): string {
  const [lng, lat] = point.coordinates;
  return `${lat}, ${lng}`;
}

// parsePointText: a "lat, lng" line → a GeoJSON Point, or null if invalid.
export function parsePointText(text: string): Point | null {
  const m = text.trim().split(/[, \t]+/).map(Number);
  if (m.length < 2 || m.some(Number.isNaN)) return null;
  return { type: "Point", coordinates: [m[1], m[0]] }; // "lat, lng" → [lng, lat]
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web test -- geomText`
Expected: PASS (all cases).

- [ ] **Step 5: Re-point `AdminHarbor` at the shared helpers**

In `web/src/pages/AdminHarbor.tsx`: **delete** the local `firstRing`/`ringToText`/`parseRingText` definitions (lines ~24–51) and the now-unused `Polygon` import from `../lib/geojson` if it becomes unused (keep `geo` — still used by `applyCoordText`). Add:

```ts
import { firstRing, ringToText, parseRingText } from "../map/geomText";
```

(Keep `import { geo, type Polygon } from "../lib/geojson";` only if `Polygon` is still referenced; after this task it is not directly — change to `import { geo } from "../lib/geojson";`.)

- [ ] **Step 6: Verify build + full web test suite**

Run: `pnpm --filter web build && pnpm --filter web test`
Expected: build PASS; all tests PASS (no behavior change — pure move).

- [ ] **Step 7: Commit**

```bash
git add web/src/map/geomText.ts web/src/map/geomText.test.ts web/src/pages/AdminHarbor.tsx
git commit -m "refactor(web): extract pure geom↔text helpers to map/geomText with tests"
```

---

## Task 2: Shared style config (`featureStyles.ts`) + re-point static rendering

**Files:**
- Create: `web/src/map/featureStyles.ts`
- Test: `web/src/map/featureStyles.test.ts`
- Modify: `web/src/map/MapView.tsx:130-141` (restricted + mooring-field paints read the config)

The config holds the **static** per-kind constants (the colors/dashes/opacities that are NOT runtime values). Harbor + approved-waters + the occupied-mooring color come from the per-tenant `brand` prop (stay a parameter); the moorings fill is a data-driven `["case", …]` expression (stays local). So the config covers: restricted, mooring-field (static), plus the select-mode handle styling shared with the editor.

- [ ] **Step 1: Write the failing test** — `web/src/map/featureStyles.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { FEATURE_STYLES, selectModeFlags } from "./featureStyles";

describe("FEATURE_STYLES", () => {
  it("restricted is red with a translucent fill", () => {
    expect(FEATURE_STYLES.restricted.color).toBe("#dc2626");
    expect(FEATURE_STYLES.restricted.fillOpacity).toBe(0.3);
  });
  it("mooring-field is green, dashed, thin fill", () => {
    expect(FEATURE_STYLES["mooring-field"].color).toBe("#16a34a");
    expect(FEATURE_STYLES["mooring-field"].lineDash).toEqual([2, 2]);
    expect(FEATURE_STYLES["mooring-field"].fillOpacity).toBe(0.08);
  });
});

describe("selectModeFlags", () => {
  it("polygon flags allow vertex drag, draggable midpoints, and vertex delete", () => {
    const f = selectModeFlags("polygon");
    expect(f.polygon?.feature?.draggable).toBe(true);
    expect(f.polygon?.feature?.coordinates?.midpoints?.draggable).toBe(true);
    expect(f.polygon?.feature?.coordinates?.deletable).toBe(true);
  });
  it("point flags allow whole-feature drag (keyed under 'point')", () => {
    const f = selectModeFlags("point");
    expect(f.point?.feature?.draggable).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web test -- featureStyles`
Expected: FAIL — `Cannot find module './featureStyles'`.

- [ ] **Step 3: Create `web/src/map/featureStyles.ts`**

```ts
// The ONE place per-feature color/border live. Used by both useMapEditor (Terra Draw
// draw/edit styling) and MapView.renderHarborLayers (the static layers), so a feature
// looks the same edited or displayed. Only the STATIC per-kind constants live here;
// the per-tenant brand color (harbor/approved-waters/occupied moorings) and the
// data-driven moorings case-expression stay parameters in their call sites.

export type FeatureStyle = {
  color: string;
  fillOpacity: number;
  lineWidth: number;
  lineDash?: [number, number];
};

export const FEATURE_STYLES = {
  restricted: { color: "#dc2626", fillOpacity: 0.3, lineWidth: 1 },
  "mooring-field": { color: "#16a34a", fillOpacity: 0.08, lineWidth: 2, lineDash: [2, 2] },
} as const satisfies Record<string, FeatureStyle>;

export type StyledKind = keyof typeof FEATURE_STYLES;

// Terra Draw select-mode handle styling (shared look for every edited polygon). The
// polygon fill/outline color is the per-tenant brand, passed in.
export function selectModeStyles(brand: string) {
  return {
    selectedPolygonColor: brand,
    selectedPolygonFillOpacity: 0.08,
    selectedPolygonOutlineColor: brand,
    selectedPolygonOutlineWidth: 2,
    selectionPointColor: "#ffffff",
    selectionPointOutlineColor: brand,
    selectionPointOutlineWidth: 2,
    selectionPointWidth: 7,
    midPointColor: "#f97316",
    midPointOutlineColor: "#ffffff",
    midPointOutlineWidth: 1,
    midPointWidth: 5,
  };
}

// Terra Draw select-mode flags, keyed by feature `mode` (Terra Draw 1.x reads
// this.flags[feature.mode]). Polygons get vertex drag + pull-and-morph midpoints +
// vertex delete; points get whole-feature drag (midpoints are inert for a point).
export function selectModeFlags(geometry: "polygon" | "point") {
  if (geometry === "point") {
    return { point: { feature: { draggable: true } } };
  }
  return {
    polygon: {
      feature: {
        draggable: true,
        coordinates: { midpoints: { draggable: true }, draggable: true, deletable: true },
      },
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web test -- featureStyles`
Expected: PASS.

- [ ] **Step 5: Re-point the static rendering in `MapView.tsx`**

In `web/src/map/MapView.tsx`, add `import { FEATURE_STYLES } from "./featureStyles";` and replace the **restricted** and **mooring-field** literals in `applyData` (lines ~130–141) with the config — harbor (`brand`), approved-waters (`brand`), and the moorings `["case", …]` paint are UNCHANGED:

```ts
  // Restricted areas (red)
  upsertSource(map, "restricted", asFC(data.restrictedAreas));
  if (!map.getLayer("restricted-fill"))
    map.addLayer({ id: "restricted-fill", type: "fill", source: "restricted", paint: { "fill-color": FEATURE_STYLES.restricted.color, "fill-opacity": FEATURE_STYLES.restricted.fillOpacity } });
  if (!map.getLayer("restricted-line"))
    map.addLayer({ id: "restricted-line", type: "line", source: "restricted", paint: { "line-color": FEATURE_STYLES.restricted.color, "line-width": FEATURE_STYLES.restricted.lineWidth } });
  // Mooring fields (dashed green)
  upsertSource(map, "mooring-field", asFC(data.mooringFields));
  if (!map.getLayer("mooring-field-fill"))
    map.addLayer({ id: "mooring-field-fill", type: "fill", source: "mooring-field", paint: { "fill-color": FEATURE_STYLES["mooring-field"].color, "fill-opacity": FEATURE_STYLES["mooring-field"].fillOpacity } });
  if (!map.getLayer("mooring-field-line"))
    map.addLayer({ id: "mooring-field-line", type: "line", source: "mooring-field", paint: { "line-color": FEATURE_STYLES["mooring-field"].color, "line-width": FEATURE_STYLES["mooring-field"].lineWidth, "line-dasharray": FEATURE_STYLES["mooring-field"].lineDash! } });
```

- [ ] **Step 6: Verify build + full web test suite**

Run: `pnpm --filter web build && pnpm --filter web test`
Expected: build PASS; all tests PASS. (Colors are byte-identical to before — the static layers look unchanged.)

- [ ] **Step 7: Commit**

```bash
git add web/src/map/featureStyles.ts web/src/map/featureStyles.test.ts web/src/map/MapView.tsx
git commit -m "refactor(web): add FEATURE_STYLES config; static layers read shared colors"
```

---

## Task 3: `useMapEditor` hook + refactor harbor editing onto it

**Files:**
- Create: `web/src/map/useMapEditor.ts`
- Modify: `web/src/pages/AdminHarbor.tsx` (replace the inline Terra Draw construction, the finish/change handlers, and the harbor edit functions with the hook; harbor behavior identical)

This is the core extraction — the abstraction IS the harbor logic, lifted out and parameterized. **Verification is `tsc`/build + the pure-helper tests + a post-merge manual smoke** (jsdom can't render the map). Preserve the exact harbor code path.

**The hook's contract:**
- Inputs: `{ mapRef, ready, brand, features }` — `mapRef` is the page-created map (the map is created ONCE by the page, unchanged); `ready` flips true in the page's `map.on("load")`; `features` is `Record<kind, EditableFeature>`.
- It builds Terra Draw on `mapRef.current` once (effect keyed on `ready`), registers the `finish` (drawing auto-saves via the active kind's `onCreate`; select ignored) and `change` (mirror to `coordText`) handlers, and owns `drawRef` / `editFeatureIdRef` / the active draw kind / the edit `target`.
- Returns: `{ startDraw(kind), startEdit(kind, id, geom), exitEdit(), saveDragged(), applyCoordText(), draggedGeometry(), coordText, setCoordText, target }`.
- The per-kind `onCreate(geom)` / `onUpdate(id, geom)` closures (built in the page) carry all feature-specific payload (name, mooring options, the mooring-edit form). The hook stays geometry-only.

- [ ] **Step 1: Create `web/src/map/useMapEditor.ts`**

```ts
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type maplibregl from "maplibre-gl";
import { TerraDraw, TerraDrawPolygonMode, TerraDrawPointMode, TerraDrawSelectMode } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import type { Geometry, Point, Polygon } from "../lib/geojson";
import { firstRing, ringToText, parseRingText, pointToText, parsePointText } from "./geomText";
import { selectModeStyles, selectModeFlags } from "./featureStyles";

export type EditableFeature = {
  kind: string;
  geometry: "polygon" | "point";
  onCreate: (geom: Geometry) => Promise<void>; // draw-finish → POST
  onUpdate: (id: string, geom: Geometry) => Promise<void>; // edit → PUT
};

export type EditTarget = { kind: string; id: string } | null;

// useMapEditor owns ALL Terra Draw behavior in one place (instance, per-geometry select
// flags, gestures, the "select-finish ignored / draw-finish auto-saves" rule, the live
// lat/long mirror, and the draw→create / edit→update / exit flow). Per-feature code is
// just the `features` config (geometry + onCreate/onUpdate closures). The page owns map
// creation (ONCE) and passes the map ref + a `ready` flag (set in map.on("load")).
export function useMapEditor(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  brand: string;
  features: Record<string, EditableFeature>;
}) {
  const { mapRef, ready, brand } = opts;
  const drawRef = useRef<TerraDraw | null>(null);
  const editFeatureIdRef = useRef<string | null>(null);
  const activeKindRef = useRef<string | null>(null); // the kind being DRAWN (draw-finish dispatch)

  const [coordText, setCoordText] = useState("");
  const [target, setTarget] = useState<EditTarget>(null);

  // Live config + brand for the map handlers (map built once; handlers read via refs).
  const featuresRef = useRef(opts.features);
  featuresRef.current = opts.features;
  const brandRef = useRef(brand);
  brandRef.current = brand;

  // Build Terra Draw once the page's map is ready. Keyed on `ready` so it isn't rebuilt.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || drawRef.current) return;
    const draw = new TerraDraw({
      adapter: new TerraDrawMapLibreGLAdapter({ map }),
      modes: [
        new TerraDrawPolygonMode(),
        new TerraDrawPointMode(),
        new TerraDrawSelectMode({
          styles: selectModeStyles(brandRef.current),
          // Both geometries declared so a point feature (mode:"point") is draggable too.
          flags: { ...selectModeFlags("polygon"), ...selectModeFlags("point") },
        }),
      ],
    });
    draw.start();
    draw.setMode("point");
    // `finish` fires for (1) a NEW shape completed in a drawing mode → auto-save via the
    // active kind's onCreate, then clear; (2) EVERY select-mode edit → ignored (commit is
    // explicit via saveDragged). Clearing on a select finish would wipe the in-progress edit.
    draw.on("finish", (id, context) => {
      if (context.mode === "select") return;
      const f = draw.getSnapshot().find((x) => x.id === id);
      const kind = activeKindRef.current;
      if (f && kind && featuresRef.current[kind]) {
        void featuresRef.current[kind].onCreate(f.geometry as unknown as Geometry);
      }
      draw.clear();
    });
    // Mirror live select-mode edits into coordText so "Apply lat/long" never reverts a drag.
    draw.on("change", (ids) => {
      if (draw.getMode() !== "select") return;
      const fid = editFeatureIdRef.current;
      if (!fid || !ids.map(String).includes(fid)) return;
      const f = draw.getSnapshot().find((x) => String(x.id) === fid);
      if (!f) return;
      if (f.geometry.type === "Polygon") {
        setCoordText(ringToText(firstRing(f.geometry as unknown as { type: string; coordinates: unknown })));
      } else if (f.geometry.type === "Point") {
        setCoordText(pointToText(f.geometry as unknown as Point));
      }
    });
    drawRef.current = draw;
    return () => {
      draw.stop();
      drawRef.current = null;
    };
  }, [ready, mapRef]);

  // Start drawing a new feature of `kind` (clears any active edit first).
  const startDraw = useCallback((kind: string) => {
    const draw = drawRef.current;
    if (editFeatureIdRef.current) {
      draw?.clear();
      editFeatureIdRef.current = null;
      setTarget(null);
      setCoordText("");
    }
    activeKindRef.current = kind;
    const geometry = featuresRef.current[kind]?.geometry ?? "polygon";
    draw?.setMode(geometry === "point" ? "point" : "polygon");
  }, []);

  // Load an existing feature into select mode for editing + mirror it to coordText.
  const startEdit = useCallback((kind: string, id: string, geom: Geometry) => {
    const draw = drawRef.current;
    const feat = featuresRef.current[kind];
    if (!draw || !feat) return;
    draw.clear();
    setTarget({ kind, id });
    if (feat.geometry === "point") {
      const pt = geom as Point;
      setCoordText(pointToText(pt));
      draw.setMode("select");
      draw.addFeatures([{ type: "Feature", geometry: { type: "Point", coordinates: pt.coordinates }, properties: { mode: "point" } } as never]);
    } else {
      const ring = firstRing(geom as unknown as { type: string; coordinates: unknown });
      setCoordText(ringToText(ring));
      if (ring.length < 3) { editFeatureIdRef.current = null; return; }
      draw.setMode("select");
      draw.addFeatures([{ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: { mode: "polygon" } } as never]);
    }
    const snap = draw.getSnapshot();
    const fid = snap.length ? String(snap[snap.length - 1].id) : null;
    editFeatureIdRef.current = fid;
    if (fid) draw.selectFeature(fid);
  }, []);

  // Exit editing: clear the scratch feature, reset to point-draw mode.
  const exitEdit = useCallback(() => {
    const draw = drawRef.current;
    if (draw) { draw.clear(); draw.setMode("point"); }
    editFeatureIdRef.current = null;
    setTarget(null);
    setCoordText("");
    activeKindRef.current = null;
  }, []);

  // The live geometry of the feature currently being edited (the dragged shape), or null.
  const draggedGeometry = useCallback((): Geometry | null => {
    const fid = editFeatureIdRef.current;
    const f = drawRef.current?.getSnapshot().find((x) => String(x.id) === fid);
    return f ? (f.geometry as unknown as Geometry) : null;
  }, []);

  // Save the edit as dragged on the map (calls the kind's onUpdate), then exit.
  const saveDragged = useCallback(async (): Promise<boolean> => {
    const t = target;
    const geom = draggedGeometry();
    if (!t || !geom) return false;
    await featuresRef.current[t.kind].onUpdate(t.id, geom);
    exitEdit();
    return true;
  }, [target, draggedGeometry, exitEdit]);

  // Save the edit from the coordText box (parse → onUpdate), then exit. Returns false if
  // the text is invalid (caller flashes) — polygons parse a ring, points parse one coord.
  const applyCoordText = useCallback(async (): Promise<boolean> => {
    const t = target;
    if (!t) return false;
    const feat = featuresRef.current[t.kind];
    const geom: Geometry | null = feat.geometry === "point" ? parsePointText(coordText) : parseRingText(coordText);
    if (!geom) return false;
    await feat.onUpdate(t.id, geom);
    exitEdit();
    return true;
  }, [target, coordText, exitEdit]);

  return { startDraw, startEdit, exitEdit, saveDragged, applyCoordText, draggedGeometry, coordText, setCoordText, target };
}
```

- [ ] **Step 2: Refactor `AdminHarbor` harbor editing onto the hook**

In `web/src/pages/AdminHarbor.tsx`:

0. **Fix the imports** (a fresh subagent works from this task's text alone):
   - Add `import { useMapEditor } from "../map/useMapEditor";`
   - Change the geojson import to `import { geo, type Geometry } from "../lib/geojson";` (Task 1 narrowed it to `{ geo }`; `Geometry` is now needed by the closures).
   - **Remove** the now-unused `import { apiCall } from "../lib/apiCall";` (the old `applyCoordText` used it; the hook replaces that path) and the Terra Draw imports (`TerraDraw`, `TerraDrawPolygonMode`, `TerraDrawPointMode`, `TerraDrawSelectMode`, `TerraDrawMapLibreGLAdapter`) — they move into the hook.

1. **Add a `mapReady` state** and set it in the map's `load` handler; pass the map ref + `mapReady` to the hook. After `renderHarborLayers(map, dataRef.current!, brandRef.current);` inside `map.on("load")`, **remove the entire inline `TerraDraw` construction + `draw.start()` + `draw.setMode` + the `draw.on("finish")` + `draw.on("change")` + `drawRef.current = draw` block** (lines ~179–242) and replace with `setMapReady(true);`. Remove the `drawRef`/`targetRef`/`editFeatureIdRef` refs, the `saveGeomRef`, and the local `saveGeom` (the hook owns them). Keep `mapRef`, `dataRef`, `brandRef` (the map is still created here).

2. **Instantiate the hook** with the four-feature config (the closures carry today's payloads — read name/options via the existing `effectiveDrawNameRef` / `mooringOptsRef` refs and the new mooring-edit form from Task 5):

```ts
const [mapReady, setMapReady] = useState(false);
// The mooring-edit form state + its ref mirror are declared HERE (not Task 5) so the
// mooring onUpdate closure below compiles in this task. Task 5 wires the form UI to it;
// until then it holds harmless defaults.
const [mooringEdit, setMooringEdit] = useState({ status: "available", ownerUserId: "", reservedRadiusM: "", label: "" });
const mooringEditRef = useRef(mooringEdit);
useEffect(() => { mooringEditRef.current = mooringEdit; }, [mooringEdit]);

const createHarbor = useCallback(async (geom: Geometry) => {
  const name = newHarborNameRef.current.trim() || "Harbor";
  await api.POST("/admin/harbors", { body: { name, geom: geo(geom) } as never });
  setNewHarborName("");
  flash.success("Saved harbor.");
  await refetch();
}, [flash, refetch]);

// One mooring-create path, reused by the mooring `onCreate` (draw-finish) AND the
// lat/lng "Add" button (DRY — replaces today's saveGeom-direct call).
const createMooringAt = useCallback(async (geom: Geometry) => {
  const o = mooringOptsRef.current;
  await api.POST("/admin/moorings", { body: { geom: geo(geom), status: o.status, ownerUserId: o.ownerUserId || undefined, reservedRadiusM: o.reservedRadiusM ? Number(o.reservedRadiusM) : undefined, label: effectiveDrawNameRef.current } as never });
  setDrawNameOverride(null);
  flash.success("Saved mooring.");
  await refetch();
}, [flash, refetch]);

const editor = useMapEditor({
  mapRef,
  ready: mapReady,
  brand,
  features: {
    harbor: {
      kind: "harbor", geometry: "polygon",
      onCreate: createHarbor,
      onUpdate: async (id, geom) => {
        await api.PUT("/admin/harbors/{id}", { params: { path: { id } }, body: { geom: geo(geom) } as never });
        flash.success("Boundary saved.");
        await refetch();
      },
    },
    restricted: {
      kind: "restricted", geometry: "polygon",
      onCreate: async (geom) => { await api.POST("/admin/restricted-areas", { body: { geom: geo(geom), name: effectiveDrawNameRef.current } as never }); setDrawNameOverride(null); flash.success("Saved restricted area."); await refetch(); },
      onUpdate: async (id, geom) => { await api.PUT("/admin/restricted-areas/{id}", { params: { path: { id } }, body: { geom: geo(geom) } as never }); flash.success("Saved restricted area."); await refetch(); },
    },
    "mooring-field": {
      kind: "mooring-field", geometry: "polygon",
      onCreate: async (geom) => { await api.POST("/admin/mooring-fields", { body: { geom: geo(geom), name: effectiveDrawNameRef.current } as never }); setDrawNameOverride(null); flash.success("Saved mooring field."); await refetch(); },
      onUpdate: async (id, geom) => { await api.PUT("/admin/mooring-fields/{id}", { params: { path: { id } }, body: { geom: geo(geom) } as never }); flash.success("Saved mooring field."); await refetch(); },
    },
    mooring: {
      kind: "mooring", geometry: "point",
      onCreate: createMooringAt,
      onUpdate: async (id, geom) => { const m = mooringEditRef.current; await api.PUT("/admin/moorings/{id}", { params: { path: { id } }, body: { geom: geo(geom), status: m.status, ownerUserId: m.ownerUserId || undefined, reservedRadiusM: m.reservedRadiusM ? Number(m.reservedRadiusM) : undefined, label: m.label || undefined } as never }); flash.success("Saved mooring."); await refetch(); },
    },
  },
});
```

> **Payloads stay inline trivial literals** (the `"" → undefined` / `Number()` coercions), covered by build + manual smoke rather than a separate payload-builder unit test — a deliberate, noted deviation from spec §7's optional "payload builder" test (the literals are too trivial to warrant extraction). The one shared create path (`createMooringAt`) is extracted for DRY, not for testability.

3. **Rewire the harbor UI** to the editor: `chooseTarget(t)` → `editor.startDraw(t); setActive(t); setDrawNameOverride(null);` (drop the manual `drawRef`/clear — the hook does it). `startNewHarbor()` → `setEditHarborId(null); editor.startDraw("harbor"); setHint(...)`. `startEdit(h)` → `editor.startEdit("harbor", h.id, h.geom as Geometry); setEditHarborId(h.id); setActive("harbor"); setHint(...)`. `exitEdit()` → `editor.exitEdit(); setEditHarborId(null); setActive("mooring"); setHint("");`. `saveDraggedBoundary()` → `if (!(await editor.saveDragged())) flash.error("Nothing to save — drag the boundary first, or use the lat/long box."); else { setEditHarborId(null); setHint(""); }`. `applyCoordText()` → `if (!(await editor.applyCoordText())) flash.error("Invalid coordinates — one 'lat, lng' per line, at least 3 points."); else { setEditHarborId(null); setHint(""); }`. The textarea binds to `editor.coordText` / `editor.setCoordText`. `addMooringByLatLng()` → drop the `targetRef`/`saveGeom` lines and call the shared create path: `await createMooringAt({ type: "Point", coordinates: [lng, lat] }); setLatLng({ lat: "", lng: "" });` (keep the NaN guard).

> Keep `editHarborId`/`active`/`hint` as page state (they drive page-specific UI text + which list row is "editing"); the hook's `target` is the source of truth for *what* is being edited. Where the old code read `editHarborIdRef`, use `editor.target`.

- [ ] **Step 3: Verify build + full web test suite**

Run: `pnpm --filter web build && pnpm --filter web test`
Expected: build PASS (types line up); all existing tests PASS (no jsdom map test exists — unchanged).

- [ ] **Step 4: Post-merge manual smoke (document in the commit body; the human runs it after deploy)**

On a tenant host's `/admin/harbor`: (a) draw a NEW harbor boundary → saves; (b) click **edit** on a harbor → drag a vertex, pull an orange midpoint out, right-click delete a vertex, drag the body → **Save boundary** persists the dragged shape; (c) edit the lat/long box → **Apply lat/long** persists; (d) **Cancel** exits cleanly; (e) draw a restricted area / mooring field / mooring → each still saves. The map view must NOT jump to the start position on any refetch.

- [ ] **Step 5: Commit**

```bash
git add web/src/map/useMapEditor.ts web/src/pages/AdminHarbor.tsx
git commit -m "refactor(web): own Terra Draw in useMapEditor; harbor editing flows through it

Behavior identical; manual smoke: draw/edit/lat-long/cancel a harbor + draw the other three."
```

---

## Task 4: Edit mooring fields + restricted areas (polygons)

**Files:**
- Modify: `web/src/pages/AdminHarbor.tsx` (`FeatureList` gains `onEdit`; the two polygon lists wire it to `editor.startEdit`)

Both are polygons — they reuse the harbor edit flow through the hook. The `onUpdate` closures (Task 3) already PUT `{ geom }`. The geometry to edit comes from the `/map` payload features (each carries `properties.id` + `geometry`).

- [ ] **Step 1: Add `onEdit` to `FeatureList`**

In the `FeatureList` component (lines ~548–585) add an optional prop and render an **edit** button (sibling of delete, doesn't trigger rename):

```tsx
function FeatureList({ title, items, nameKey, noun, onRename, onEdit, onDelete }: {
  title: string; items: Feat[]; nameKey?: "name" | "label"; noun?: string;
  onRename?: (id: string, name: string) => void;
  onEdit?: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  // …inside the <li>, before the delete button:
  // {id && onEdit && <button onClick={() => onEdit(id)} className="text-xs hover:underline shrink-0">edit</button>}
}
```

(The `<Feat>` type is `{ properties?: …; geometry?: unknown }` — extend it to expose `geometry` so the page can pass it to `startEdit`; `featuresOf` already returns the raw features, which include `geometry`.)

- [ ] **Step 2: Wire the two polygon lists**

Extend `type Feat` to `{ properties?: Record<string, unknown>; geometry?: { type: string; coordinates: unknown } }`. Add a page helper:

```ts
function startEditFeature(kind: string, f: Feat, label: string) {
  const id = String(f.properties?.id ?? "");
  if (!id || !f.geometry) return;
  editor.startEdit(kind, id, f.geometry as Geometry);
  setActive(kind as Target);
  setHint(`Editing "${label}" — drag a vertex, pull a midpoint to add a point, drag the shape, or edit lat/long below.`);
}
```

On the restricted + mooring-field `FeatureList`s, pass:

```tsx
onEdit={(id) => { const f = restricted.find((x) => String(x.properties?.id) === id); if (f) startEditFeature("restricted", f, String(f.properties?.name ?? "restricted area")); }}
// and analogously for mooringFields → startEditFeature("mooring-field", …)
```

Show the existing edit Card (lat/long box + Save boundary / Apply lat/long / Cancel) **whenever `editor.target` is set** (not only for harbor) — change the `{editHarborId && (…)}` guard to `{editor.target && (…)}`, and make **Save boundary** call `editor.saveDragged()` and **Apply lat/long** call `editor.applyCoordText()` generically (they already dispatch by `editor.target.kind`). Keep the harbor-specific copy generic ("Drag vertices / midpoints, then Save — or edit the points below and Apply.").

- [ ] **Step 3: Verify build + tests**

Run: `pnpm --filter web build && pnpm --filter web test`
Expected: build PASS; tests PASS.

- [ ] **Step 4: Post-merge manual smoke (commit body)**

Edit a mooring field and a restricted area: **edit** → drag/morph the polygon → **Save boundary** persists; **Apply lat/long** persists; **Cancel** exits; inline rename (blur) still works.

- [ ] **Step 5: Commit**

```bash
git add web/src/pages/AdminHarbor.tsx
git commit -m "feat(web): edit mooring fields & restricted areas via the shared map editor"
```

---

## Task 5: Edit moorings (point drag + properties form)

**Files:**
- Modify: `web/src/pages/AdminHarbor.tsx` (mooring `onEdit` → `startEdit` point + a mooring-edit form; a `mooringEditRef` mirror)

A mooring edits as a draggable **point** in select mode (the hook handles the point geometry via the `point` flags from Task 2) plus a sidebar form for reserved radius / status / owner / label, saved together via the mooring `onUpdate` (Task 3). Reuse the existing status/owner/radius inputs. **Owner can be set/changed but not cleared to none** (COALESCE) — add the form note.

- [ ] **Step 1: Confirm the mooring-edit state + ref exist (from Task 3)**

`mooringEdit` state + `mooringEditRef` + its sync `useEffect` were already declared in Task 3 Step 2 (so the mooring `onUpdate` closure compiled). No new state to add here — this task only wires the form UI to them. Verify they're present before proceeding.

- [ ] **Step 2: Wire the mooring list's `onEdit`**

On the moorings `FeatureList`, pass `onEdit={(id) => startEditMooring(id)}` and add:

```ts
function startEditMooring(id: string) {
  const f = moorings.find((x) => String(x.properties?.id) === id);
  if (!f || !f.geometry) return;
  const p = f.properties ?? {};
  setMooringEdit({
    status: String(p.status ?? "available"),
    ownerUserId: String(p.ownerUserId ?? ""),
    reservedRadiusM: p.reservedRadiusM != null ? String(p.reservedRadiusM) : "",
    label: String(p.label ?? ""),
  });
  editor.startEdit("mooring", id, f.geometry as Geometry);
  setActive("mooring");
  setHint(`Editing mooring "${String(p.label ?? id.slice(0, 8))}" — drag the point on the map, set its details, then Save.`);
}
```

(Confirm the admin `/map` mooring features carry `status`, `ownerUserId`, `reservedRadiusM`, `label` in `properties` — they do per the spec's admin branch. If a field is absent on a row it defaults cleanly above.)

- [ ] **Step 3: Render the mooring-edit form (only while editing a mooring)**

When `editor.target?.kind === "mooring"`, render a form (reuse the existing status `<select>`, owner `<select>` from `users`, reserved-radius input, plus a label input) bound to `mooringEdit`/`setMooringEdit`, with **Save** → `editor.saveDragged()` (PUTs geom + the form), **Apply lat/long** → `editor.applyCoordText()` (the point box), **Cancel** → `editor.exitEdit()`. Add the note: *"To remove an owner, contact support"* under the owner select (owner-clear is out of scope). The polygon edit Card from Task 4 stays for the polygon kinds; gate the mooring form vs. the polygon Card on `editor.target?.kind`.

- [ ] **Step 4: Verify build + tests**

Run: `pnpm --filter web build && pnpm --filter web test`
Expected: build PASS; tests PASS.

- [ ] **Step 5: Post-merge manual smoke (commit body)**

Edit a mooring: **edit** → drag the point → change status/owner/radius/label → **Save** persists all; **Apply lat/long** moves it by coords; selecting a new owner persists; **Cancel** exits. (Owner "— none —" on an already-owned mooring is a documented no-op.)

- [ ] **Step 6: Commit**

```bash
git add web/src/pages/AdminHarbor.tsx
git commit -m "feat(web): edit moorings (point drag + status/owner/radius/label) via shared editor"
```

---

## Task 6: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md` (geospatial "Web" subsection + the DRY convention #15 reference)

- [ ] **Step 1: Document the reusable editor**

In the **Geospatial / maps (built)** → **Web** paragraph, add a sentence: the admin editor's draw/edit behavior is owned by **`web/src/map/useMapEditor.ts`** (one reusable Terra Draw controller — per-geometry select flags, pull-and-morph gestures, the select-finish-ignored/draw-finish-saves rule, the live lat/long mirror), parameterized per feature via an `EditableFeature` config (geometry + `onCreate`/`onUpdate`); **harbors, mooring fields, restricted areas, and moorings all edit through it** (polygons with the full gesture set; moorings as a draggable point + a status/owner/radius/label form). Color/border live once in **`web/src/map/featureStyles.ts`** (`FEATURE_STYLES`), shared by the editor and `renderHarborLayers`. Pure geom↔text helpers are `web/src/map/geomText.ts` (unit-tested); the map orchestration is manually smoke-tested (jsdom can't render a map). Note the carve-out: clearing a mooring's owner needs a future backend tweak (COALESCE keeps the current owner).

- [ ] **Step 2: Verify the doc matches reality** (no code change) — re-read the edited paragraph; confirm file paths exist.

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: document the reusable map editor (useMapEditor + FEATURE_STYLES)"
```

---

## Final verification (before finishing the branch)

- [ ] `pnpm --filter web test` — all unit/integration tests pass (geomText, featureStyles, + existing).
- [ ] `pnpm --filter web build` — clean tsc + Vite build.
- [ ] `cd backend && go test ./... -timeout 300s` — untouched, still green (sanity).
- [ ] `make generate` produces NO diff (no contract change) — sanity that nothing drifted.
- [ ] Manual smoke checklist (Tasks 3–5) run post-deploy on a tenant host.

Then: @superpowers:finishing-a-development-branch (merge to master → push → Railway auto-deploys → verify on the **harbormaster.boats** custom domains, never the unrouted `web-production-*.up.railway.app`).
