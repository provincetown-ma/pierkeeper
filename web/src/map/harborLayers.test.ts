import { describe, it, expect, beforeEach } from "vitest";
import type * as maplibregl from "maplibre-gl";
import { FakeMap, mapMock } from "../test/maplibreMock";
import {
  renderHarborLayers,
  removeHarborLayers,
  layerId,
  HARBOR_LAYER_NAMES,
  HARBOR_SOURCE_NAMES,
  HARBOR_RASTER_LAYER_NAMES,
  HARBOR_RASTER_SOURCE_NAMES,
} from "./harborLayers";
import { INVENTORY_GROUP_ZOOM_FILTER } from "./layerToggles";
import { layerPrefsKey } from "./layerPrefs";
import type { MapData } from "./useMapData";

// renderHarborLayers with a prefix (layerId): the root map draws other towns next to each other
// on one map, so the ids of one town never touch the ids of another town. The fake map records
// each source and layer by id.

const pt = (lng: number, lat: number, properties: Record<string, unknown> = {}) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lng, lat] },
  properties,
});
const fc = (...features: unknown[]) => ({ type: "FeatureCollection", features });
const square = { type: "Polygon", coordinates: [[[-70, 42], [-70.01, 42], [-70.01, 42.01], [-70, 42]]] };

// A harbor with every vector layer, the inventory, and both surveys.
function harbor(mooringId: string): MapData {
  return {
    settings: { defaultZoom: 12, defaultReservedRadiusM: 15, ownershipVisibility: "occupancy_only", hasDepthSurvey: true, hasSonarSurvey: true },
    approvedWaters: square,
    harbors: fc({ type: "Feature", geometry: square, properties: {} }),
    restrictedAreas: fc(),
    mooringFields: fc(),
    moorings: fc(pt(-70, 42, { id: mooringId, status: "available" })),
    eelgrass: fc(),
    mooringBlocks: fc(),
    inventoryGroups: fc(pt(-70, 42, { id: "g1", rootId: "racks", treeSlug: "kayak-racks" })),
    inventoryUnits: fc(pt(-70, 42, { id: "u1", rootId: "racks", treeSlug: "kayak-racks" })),
    inventoryTrees: [{ rootId: "racks", name: "Kayak racks" }],
  } as MapData;
}

const asMap = (m: FakeMap) => m as unknown as maplibregl.Map;
const ids = (m: FakeMap) => [...m.sources.keys(), ...m.layers.keys()];

beforeEach(() => {
  mapMock.reset();
  localStorage.clear();
});

describe("harbor layer ids", () => {
  it("with a prefix, creates only ids that start with the prefix, and no rasters", () => {
    const m = new FakeMap({});
    renderHarborLayers(asMap(m), harbor("m1"), "#000", { prefix: "t:glou:", rasters: false });
    expect(ids(m).length).toBeGreaterThan(0);
    expect(ids(m).filter((id) => !id.startsWith("t:glou:"))).toEqual([]);
    expect([...m.layers.keys()].sort()).toEqual(HARBOR_LAYER_NAMES.map((n) => layerId("t:glou:", n)).sort());
    expect([...m.sources.keys()].sort()).toEqual(HARBOR_SOURCE_NAMES.map((n) => layerId("t:glou:", n)).sort());
  });

  it("with a prefix, never draws the rasters, even when rasters is not set", () => {
    const m = new FakeMap({});
    renderHarborLayers(asMap(m), harbor("m1"), "#000", { prefix: "t:glou:" });
    for (const n of [...HARBOR_RASTER_LAYER_NAMES, ...HARBOR_RASTER_SOURCE_NAMES]) {
      expect(ids(m).some((id) => id.endsWith(n))).toBe(false);
    }
  });

  it("draws two towns on one map, each with its own moorings", () => {
    const m = new FakeMap({});
    renderHarborLayers(asMap(m), harbor("glou-1"), "#000", { prefix: "t:glou:", rasters: false });
    renderHarborLayers(asMap(m), harbor("ptown-1"), "#111", { prefix: "t:ptown:", rasters: false });
    expect(m.getLayer("t:glou:moorings-pt")?.source).toBe("t:glou:moorings");
    expect(m.getLayer("t:ptown:moorings-pt")?.source).toBe("t:ptown:moorings");
    const mooringIds = (src: string) => (m.getSource(src)?.data as GeoJSON.FeatureCollection).features.map((f) => f.properties?.id);
    expect(mooringIds("t:glou:moorings")).toEqual(["glou-1"]);
    expect(mooringIds("t:ptown:moorings")).toEqual(["ptown-1"]);
    // A new render of one town leaves the other town's data as it was.
    renderHarborLayers(asMap(m), harbor("glou-2"), "#000", { prefix: "t:glou:", rasters: false });
    expect(mooringIds("t:glou:moorings")).toEqual(["glou-2"]);
    expect(mooringIds("t:ptown:moorings")).toEqual(["ptown-1"]);
  });

  it("with the prefix \"\" keeps the ids the town's own map always had", () => {
    const m = new FakeMap({});
    renderHarborLayers(asMap(m), harbor("m1"), "#000");
    // The literal list: a change to any of these ids is a change to every existing map.
    expect([...m.layers.keys()].sort()).toEqual(
      [
        "approved-fill", "harbor-line", "restricted-fill", "restricted-line", "mooring-field-fill", "mooring-field-line",
        "moorings-pt", "moorings-label", "mooring-circles-fill", "mooring-circles-line", "eelgrass-line", "mooring-blocks-pt",
        "inventory-groups-pt", "inventory-groups-label", "inventory-units-pt", "inventory-units-label", "depth-raster", "sonar-raster",
      ].sort(),
    );
    expect([...m.sources.keys()].sort()).toEqual(
      [
        "approved", "harbors", "restricted", "mooring-field", "moorings", "mooring-circles", "eelgrass", "mooring-blocks",
        "inventory-groups", "inventory-units", "depth-tiles", "sonar-tiles",
      ].sort(),
    );
    expect([...HARBOR_LAYER_NAMES].map((n) => layerId("", n))).toEqual([...HARBOR_LAYER_NAMES]);
  });

  it("removeHarborLayers removes one town and keeps the other", () => {
    const m = new FakeMap({});
    renderHarborLayers(asMap(m), harbor("glou-1"), "#000", { prefix: "t:glou:", rasters: false });
    renderHarborLayers(asMap(m), harbor("ptown-1"), "#111", { prefix: "t:ptown:", rasters: false });
    removeHarborLayers(asMap(m), "t:glou:");
    expect(ids(m).filter((id) => id.startsWith("t:glou:"))).toEqual([]);
    expect([...m.layers.keys()].sort()).toEqual(HARBOR_LAYER_NAMES.map((n) => layerId("t:ptown:", n)).sort());
    expect([...m.sources.keys()].sort()).toEqual(HARBOR_SOURCE_NAMES.map((n) => layerId("t:ptown:", n)).sort());
    // A second call, with nothing left of that town, does nothing.
    removeHarborLayers(asMap(m), "t:glou:");
    expect(m.layers.size).toBe(HARBOR_LAYER_NAMES.length);
  });

  it("removeHarborLayers with the prefix \"\" also removes the rasters", () => {
    const m = new FakeMap({});
    renderHarborLayers(asMap(m), harbor("m1"), "#000");
    removeHarborLayers(asMap(m), "");
    expect(ids(m)).toEqual([]);
  });

  // The fake map ignores beforeId, so these tests record the second argument of addLayer.
  const recordBefore = (m: FakeMap) => {
    const calls = new Map<string, string | undefined>();
    const add = m.addLayer.bind(m);
    m.addLayer = ((layer: Record<string, unknown>, before?: string) => {
      calls.set(String(layer.id), before);
      add(layer);
    }) as typeof m.addLayer;
    return calls;
  };

  it("puts each layer of another town below the same layer of the own town", () => {
    const m = new FakeMap({});
    renderHarborLayers(asMap(m), harbor("m1"), "#000");
    const before = recordBefore(m);
    renderHarborLayers(asMap(m), harbor("glou-1"), "#000", { prefix: "t:glou:", rasters: false });
    for (const n of HARBOR_LAYER_NAMES) expect([n, before.get(layerId("t:glou:", n))]).toEqual([n, layerId("", n)]);
  });

  it("without the own town, keeps the order inside the other town (its swing circles under its moorings)", () => {
    const m = new FakeMap({});
    const before = recordBefore(m);
    renderHarborLayers(asMap(m), harbor("glou-1"), "#000", { prefix: "t:glou:", rasters: false });
    expect(before.get("t:glou:mooring-circles-fill")).toBe("t:glou:moorings-pt");
    expect(before.get("t:glou:mooring-circles-line")).toBe("t:glou:moorings-pt");
    expect(before.get("t:glou:approved-fill")).toBeUndefined();
    expect(before.get("t:glou:moorings-pt")).toBeUndefined();
  });

  it("the own town keeps its order (no beforeId from another town)", () => {
    const m = new FakeMap({});
    renderHarborLayers(asMap(m), harbor("glou-1"), "#000", { prefix: "t:glou:", rasters: false });
    const before = recordBefore(m);
    renderHarborLayers(asMap(m), harbor("m1"), "#000", { rasters: false });
    expect(before.get("approved-fill")).toBeUndefined();
    expect(before.get("moorings-pt")).toBeUndefined();
    expect(before.get("mooring-circles-fill")).toBe("moorings-pt");
  });

  it("a prefixed town gets the zoom rule but not the current town's saved tree choices", () => {
    // The person hid the tree "racks" in the current town.
    localStorage.setItem(layerPrefsKey(), JSON.stringify({ "inventory:racks": false }));
    const m = new FakeMap({});
    renderHarborLayers(asMap(m), harbor("m1"), "#000");
    renderHarborLayers(asMap(m), harbor("glou-1"), "#000", { prefix: "t:glou:", rasters: false });
    const tree = ["!", ["in", ["get", "rootId"], ["literal", ["racks"]]]];
    // The current town hides the tree.
    expect(m.filters.get("inventory-groups-pt")).toEqual(["all", INVENTORY_GROUP_ZOOM_FILTER, tree]);
    expect(m.filters.get("inventory-units-pt")).toEqual(tree);
    // The other town keeps the tree on, with the zoom rule on its group markers.
    expect(m.filters.get("t:glou:inventory-groups-pt")).toEqual(INVENTORY_GROUP_ZOOM_FILTER);
    expect(m.filters.get("t:glou:inventory-groups-label")).toEqual(INVENTORY_GROUP_ZOOM_FILTER);
    expect(m.filters.get("t:glou:inventory-units-pt")).toBeNull();
  });
});

// The guard: an app file never gives a harbor source or layer name straight to MapLibre. It goes
// through layerId (map/layerIds.ts), so a town drawn with a prefix cannot clash with another.
const sources = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const NAMES = [...HARBOR_LAYER_NAMES, ...HARBOR_SOURCE_NAMES, ...HARBOR_RASTER_LAYER_NAMES, ...HARBOR_RASTER_SOURCE_NAMES]
  .map((n) => n.replace(/-/g, "\\-"))
  .join("|");
const Q = `["'\`](?:${NAMES})["'\`]`;
const RAW_ID = new RegExp(
  [
    // map.getLayer("moorings-pt"), map.setFilter("moorings-pt", …), upsertSource(map, "moorings", …)
    `\\.(?:getLayer|getSource|addSource|removeLayer|removeSource|setFilter|setLayoutProperty|setPaintProperty|moveLayer)\\(\\s*${Q}`,
    `upsertSource\\(\\s*\\w+\\s*,\\s*${Q}`,
    // map.on("mouseenter", "inventory-units-pt", …)
    `\\.(?:on|off|once)\\(\\s*["'][a-z]+["']\\s*,\\s*${Q}`,
    // { id: "moorings-pt", source: "moorings" }
    `\\b(?:id|source)\\s*:\\s*${Q}`,
    // a hit's layer id compared with a name
    `layer\\.id\\s*===?\\s*${Q}`,
    // a click: presentLayers(map, ["moorings-pt"]), find("moorings-pt")
    `presentLayers\\([^)]*${Q}`,
    `\\bfind\\(\\s*${Q}`,
  ].join("|"),
);

describe("harbor layer ids go through layerId", () => {
  it("no app file gives a harbor name to MapLibre as a plain string", () => {
    const app = Object.entries(sources).filter(([p]) => !/\.test\.tsx?$/.test(p) && !p.startsWith("/src/test/"));
    expect(app.length).toBeGreaterThan(10);
    const bad = app.filter(([, text]) => RAW_ID.test(text)).map(([p]) => p);
    expect(bad).toEqual([]);
  });

  it("the guard finds a plain id", () => {
    expect(RAW_ID.test(`map.getLayer("moorings-pt")`)).toBe(true);
    expect(RAW_ID.test(`map.addLayer({ id: "approved-fill", type: "fill" })`)).toBe(true);
    expect(RAW_ID.test(`upsertSource(map, "moorings", fc)`)).toBe(true);
    expect(RAW_ID.test(`map.on("mouseenter", "inventory-units-pt", enter)`)).toBe(true);
    expect(RAW_ID.test(`presentLayers(map, [PLACE_AREA_LAYER, "moorings-pt"])`)).toBe(true);
    expect(RAW_ID.test(`const mooring = find("moorings-pt");`)).toBe(true);
    expect(RAW_ID.test(`hits.find((h) => h.layer.id === "moorings-pt")`)).toBe(true);
    expect(RAW_ID.test(`map.getLayer(id("moorings-pt"))`)).toBe(false);
    expect(RAW_ID.test(`map.getLayer(TOWN_FILL_LAYER)`)).toBe(false);
  });
});
