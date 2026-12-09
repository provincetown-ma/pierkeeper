import { describe, it, expect, vi, beforeEach } from "vitest";
import type * as maplibregl from "maplibre-gl";
import { saveLayerPref } from "./layerPrefs";
import {
  presentToggleGroups,
  groupDefaultVisible,
  LAYER_TOGGLE_GROUPS,
  newToggleGroups,
  addLayerToggles,
  hasHiddenStatusMoorings,
  mooringStatusFilter,
  MOORING_FILTER_LAYERS,
  inventoryTreeRows,
  hiddenInventoryRoots,
  inventoryLayerFilters,
  INVENTORY_GROUP_ZOOM_FILTER,
  applyMooringStatusFilter,
  applyInventoryFilters,
} from "./layerToggles";
import { FakeMap } from "../test/maplibreMock";
import { layerId } from "./layerIds";
import { HIDDEN_MOORING_STATUSES } from "./featureStyles";
import type { MapData } from "./useMapData";

const baseSettings: MapData["settings"] = {
  defaultZoom: 12,
  defaultReservedRadiusM: 15,
  ownershipVisibility: "occupancy_only",
};

function fc(n: number) {
  return { type: "FeatureCollection", features: Array.from({ length: n }, () => ({ type: "Feature", geometry: null, properties: {} })) };
}

describe("presentToggleGroups", () => {
  it("renders no rows when there's no survey data", () => {
    const data: MapData = { settings: baseSettings, restrictedAreas: {}, moorings: {}, mooringFields: {} };
    expect(presentToggleGroups(data)).toEqual([]);
  });

  it("includes the core harbor layers (harbor/restricted/mooring-fields/moorings) when present, in order", () => {
    const data: MapData = {
      settings: baseSettings,
      harbors: fc(2),
      restrictedAreas: fc(1),
      mooringFields: fc(1),
      moorings: fc(5),
    };
    expect(presentToggleGroups(data).map((g) => g.key)).toEqual(["harbor", "restricted", "mooring-fields", "moorings"]);
  });

  it("includes every layer group, in catalog order, when all have data", () => {
    const data: MapData = {
      settings: { ...baseSettings, hasDepthSurvey: true, hasSonarSurvey: true },
      harbors: fc(1), restrictedAreas: fc(1), mooringFields: fc(1), moorings: fc(1),
      patons: fc(1) as unknown as GeoJSON.FeatureCollection,
      structures: fc(1) as unknown as GeoJSON.FeatureCollection,
      eelgrass: fc(1), mooringBlocks: fc(1),
    };
    expect(presentToggleGroups(data).map((g) => g.key)).toEqual([
      "harbor", "restricted", "mooring-fields", "moorings", "patons", "structures", "depth", "sonar", "eelgrass", "mooring-blocks",
    ]);
  });

  it("includes PATONs only when patons is non-empty", () => {
    const empty: MapData = {
      settings: baseSettings, restrictedAreas: {}, moorings: {}, mooringFields: {},
      patons: fc(0) as unknown as GeoJSON.FeatureCollection,
    };
    expect(presentToggleGroups(empty)).toEqual([]);
    const present = presentToggleGroups({ ...empty, patons: fc(2) as unknown as GeoJSON.FeatureCollection });
    expect(present.map((g) => ({ key: g.key, label: g.label, layers: g.layers }))).toEqual([
      { key: "patons", label: "PATONs", layers: ["patons-pt", "patons-label"] },
    ]);
  });

  it("includes Structures only when structures is non-empty", () => {
    const empty: MapData = {
      settings: baseSettings, restrictedAreas: {}, moorings: {}, mooringFields: {},
      structures: fc(0) as unknown as GeoJSON.FeatureCollection,
    };
    expect(presentToggleGroups(empty)).toEqual([]);
    const present = presentToggleGroups({ ...empty, structures: fc(2) as unknown as GeoJSON.FeatureCollection });
    expect(present.map((g) => ({ key: g.key, label: g.label, layers: g.layers }))).toEqual([
      { key: "structures", label: "Structures", layers: ["structures-3d", "structures-line"] },
    ]);
  });

  it("includes Depth only when hasDepthSurvey", () => {
    const data: MapData = { settings: { ...baseSettings, hasDepthSurvey: true }, restrictedAreas: {}, moorings: {}, mooringFields: {} };
    expect(presentToggleGroups(data).map((g) => g.key)).toEqual(["depth"]);
    expect(presentToggleGroups(data)[0].layers).toContain("depth-raster");
  });

  it("includes Sonar only when hasSonarSurvey", () => {
    const data: MapData = { settings: { ...baseSettings, hasSonarSurvey: true }, restrictedAreas: {}, moorings: {}, mooringFields: {} };
    expect(presentToggleGroups(data).map((g) => g.key)).toEqual(["sonar"]);
    expect(presentToggleGroups(data)[0].layers).toContain("sonar-raster");
  });

  it("includes Eelgrass / Mooring blocks only when those feature collections are non-empty", () => {
    const data: MapData = {
      settings: baseSettings,
      restrictedAreas: {}, moorings: {}, mooringFields: {},
      eelgrass: fc(2),
      mooringBlocks: fc(0), // empty → excluded
    };
    const keys = presentToggleGroups(data).map((g) => g.key);
    expect(keys).toEqual(["eelgrass"]);
  });

  it("includes all three when every layer has data", () => {
    const data: MapData = {
      settings: { ...baseSettings, hasDepthSurvey: true },
      restrictedAreas: {}, moorings: {}, mooringFields: {},
      eelgrass: fc(1),
      mooringBlocks: fc(3),
    };
    expect(presentToggleGroups(data).map((g) => g.key)).toEqual(["depth", "eelgrass", "mooring-blocks"]);
  });
});

// A FeatureCollection of moorings with the given statuses.
function moorings(...statuses: string[]): MapData["moorings"] {
  return {
    type: "FeatureCollection",
    features: statuses.map((status) => ({ type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { status } })),
  } as MapData["moorings"];
}

describe("hasHiddenStatusMoorings", () => {
  const base = (m: MapData["moorings"]): MapData => ({ settings: baseSettings, restrictedAreas: {}, mooringFields: {}, moorings: m });

  it("is true iff ≥1 expired/removed/derelict mooring is present", () => {
    expect(hasHiddenStatusMoorings(base(moorings("expired")))).toBe(true);
    expect(hasHiddenStatusMoorings(base(moorings("removed")))).toBe(true);
    expect(hasHiddenStatusMoorings(base(moorings("derelict")))).toBe(true);
    expect(hasHiddenStatusMoorings(base(moorings("available", "assigned", "derelict")))).toBe(true);
  });

  it("is false for only visible statuses (incl. expired_reserved, which stays public)", () => {
    expect(hasHiddenStatusMoorings(base(moorings("available", "assigned", "applied_for", "inactive", "expired_reserved")))).toBe(false);
    expect(hasHiddenStatusMoorings(base(moorings()))).toBe(false);
    expect(hasHiddenStatusMoorings(base({} as MapData["moorings"]))).toBe(false);
  });
});

describe("mooringStatusFilter", () => {
  it("excludes the three hidden statuses by default (showHidden=false)", () => {
    const f = mooringStatusFilter(false);
    expect(f).toEqual(["!", ["in", ["get", "status"], ["literal", [...HIDDEN_MOORING_STATUSES]]]]);
    // the literal lists exactly expired/removed/derelict.
    const literal = (f as ["!", ["in", unknown, ["literal", string[]]]])[1][2][1];
    expect(literal).toEqual(["expired", "removed", "derelict"]);
  });

  it("returns null (show all) when showHidden=true", () => {
    expect(mooringStatusFilter(true)).toBeNull();
  });

  it("governs the dot, label, and swing-circle mooring layers", () => {
    expect([...MOORING_FILTER_LAYERS]).toEqual(["moorings-pt", "moorings-label", "mooring-circles-fill", "mooring-circles-line"]);
  });

  it("filters the layers of one prefix only (another town on the root map)", () => {
    const m = new FakeMap({});
    for (const p of ["", "t:glou:"]) for (const n of MOORING_FILTER_LAYERS) m.addLayer({ id: layerId(p, n) });
    applyMooringStatusFilter(m as unknown as maplibregl.Map, false, "t:glou:");
    expect([...m.filters.keys()].sort()).toEqual(MOORING_FILTER_LAYERS.map((n) => layerId("t:glou:", n)).sort());
    applyMooringStatusFilter(m as unknown as maplibregl.Map, false);
    expect(m.filters.get("moorings-pt")).toEqual(mooringStatusFilter(false));
  });
});

describe("inventory filters with a prefix", () => {
  it("sets the filters on the layers of that prefix only", () => {
    const m = new FakeMap({});
    for (const p of ["", "t:glou:"]) for (const n of ["inventory-groups-pt", "inventory-units-pt"] as const) m.addLayer({ id: layerId(p, n) });
    applyInventoryFilters(m as unknown as maplibregl.Map, ["racks"], "t:glou:");
    expect([...m.filters.keys()].sort()).toEqual(["t:glou:inventory-groups-pt", "t:glou:inventory-units-pt"]);
    expect(m.filters.get("t:glou:inventory-units-pt")).toEqual(inventoryLayerFilters(["racks"])["inventory-units-pt"]);
  });
});

describe("one row per inventory tree", () => {
  const trees = [
    { rootId: "racks", name: "Kayak racks" },
    { rootId: "dock", name: "Dinghy dock" },
  ];
  const data = (t = trees): MapData => ({ settings: baseSettings, restrictedAreas: {}, moorings: fc(1), mooringFields: {}, inventoryGroups: fc(1), inventoryTrees: t });

  it("makes a row per tree from the data, keyed inventory:<rootId>", () => {
    expect(inventoryTreeRows(data())).toEqual([
      { key: "inventory:racks", rootId: "racks", label: "Kayak racks" },
      { key: "inventory:dock", rootId: "dock", label: "Dinghy dock" },
    ]);
    expect(inventoryTreeRows({ ...data(), inventoryTrees: undefined })).toEqual([]);
  });

  it("no longer has a single Available group", () => {
    expect(LAYER_TOGGLE_GROUPS.map((g) => g.key)).not.toContain("available");
    expect(presentToggleGroups(data()).map((g) => g.key)).toEqual(["moorings"]);
    expect(LAYER_TOGGLE_GROUPS.every((g) => groupDefaultVisible(g, true) && groupDefaultVisible(g, false))).toBe(true);
  });

  it("hides only the trees with a saved choice to hide them", () => {
    expect(hiddenInventoryRoots(trees, {})).toEqual([]);
    expect(hiddenInventoryRoots(trees, { "inventory:dock": false, "inventory:racks": true })).toEqual(["dock"]);
    expect(hiddenInventoryRoots(undefined, { "inventory:dock": false })).toEqual([]);
  });

  it("filters the inventory layers by tree, and keeps the zoom rule on the group layers", () => {
    const none = inventoryLayerFilters([]);
    expect(none["inventory-groups-pt"]).toEqual(INVENTORY_GROUP_ZOOM_FILTER);
    expect(none["inventory-groups-label"]).toEqual(INVENTORY_GROUP_ZOOM_FILTER);
    expect(none["inventory-units-pt"]).toBeNull();
    expect(none["inventory-units-label"]).toBeNull();
    expect(none["inventory-unit-areas-fill"]).toBeNull();
    expect(none["inventory-unit-areas-line"]).toBeNull();
    expect(none["inventory-unit-areas-label"]).toBeNull();
    const tree = ["!", ["in", ["get", "rootId"], ["literal", ["dock"]]]];
    const some = inventoryLayerFilters(["dock"]);
    expect(some["inventory-groups-pt"]).toEqual(["all", INVENTORY_GROUP_ZOOM_FILTER, tree]);
    expect(some["inventory-units-pt"]).toEqual(tree);
    expect(some["inventory-units-label"]).toEqual(tree);
    expect(some["inventory-unit-areas-fill"]).toEqual(tree);
    expect(some["inventory-unit-areas-line"]).toEqual(tree);
    expect(some["inventory-unit-areas-label"]).toEqual(tree);
  });
});

describe("rows added after the map loads", () => {
  const trees = [
    { rootId: "racks", name: "Kayak racks" },
    { rootId: "dock", name: "Dinghy dock" },
  ];
  const data = (n: number): MapData => ({ settings: baseSettings, restrictedAreas: {}, moorings: fc(1), mooringFields: {} , inventoryGroups: fc(n) });

  it("newToggleGroups lists only groups with data and no row yet", () => {
    expect(newToggleGroups(data(0), new Set()).map((g) => g.key)).toEqual(["moorings"]);
    expect(newToggleGroups(data(2), new Set(["moorings"]))).toEqual([]);
  });

  function fakeMap() {
    const controls: HTMLElement[] = [];
    const setLayoutProperty = vi.fn();
    const setFilter = vi.fn();
    const map = {
      getLayer: () => ({}),
      setLayoutProperty,
      setFilter,
      addControl: vi.fn((c: { onAdd: () => HTMLElement }) => controls.push(c.onAdd())),
    } as unknown as maplibregl.Map;
    return { map, controls, setLayoutProperty, setFilter };
  }
  const labels = (root: HTMLElement) => Array.from(root.querySelectorAll("label")).map((l) => l.textContent);
  const box = (root: HTMLElement, label: string) =>
    Array.from(root.querySelectorAll("label")).find((l) => l.textContent === label)!.querySelector("input") as HTMLInputElement;
  const lastFilter = (setFilter: ReturnType<typeof vi.fn>, id: string) => setFilter.mock.calls.filter((c) => c[0] === id).at(-1)?.[1];

  beforeEach(() => localStorage.clear());

  it("refresh adds a row per tree in place of Available, on by default", () => {
    const { map, controls, setFilter } = fakeMap();
    const all = { ...data(0), harbors: fc(1), eelgrass: fc(1) };
    const toggles = addLayerToggles(map, { data: all, admin: true });
    expect(labels(controls[0])).toEqual(["Harbor", "Moorings", "Eelgrass"]);
    toggles.refresh({ ...all, inventoryGroups: fc(1), inventoryTrees: trees }, true);
    toggles.refresh({ ...all, inventoryGroups: fc(1), inventoryTrees: trees }, true); // a second refresh adds nothing
    expect(labels(controls[0])).toEqual(["Harbor", "Moorings", "Kayak racks", "Dinghy dock", "Eelgrass"]);
    expect(box(controls[0], "Kayak racks").checked).toBe(true);
    expect(box(controls[0], "Dinghy dock").checked).toBe(true);
    expect(lastFilter(setFilter, layerId("", "inventory-units-pt"))).toBeNull();
    expect(lastFilter(setFilter, layerId("", "inventory-groups-pt"))).toEqual(INVENTORY_GROUP_ZOOM_FILTER);
    expect(map.addControl).toHaveBeenCalledTimes(1);
  });

  it("turning a tree off filters out only that tree and saves the choice", () => {
    const { map, controls, setFilter } = fakeMap();
    addLayerToggles(map, { data: { ...data(1), inventoryTrees: trees } });
    const cb = box(controls[0], "Dinghy dock");
    cb.checked = false;
    cb.dispatchEvent(new Event("change"));
    const tree = ["!", ["in", ["get", "rootId"], ["literal", ["dock"]]]];
    expect(lastFilter(setFilter, layerId("", "inventory-units-pt"))).toEqual(tree);
    expect(lastFilter(setFilter, layerId("", "inventory-groups-pt"))).toEqual(["all", INVENTORY_GROUP_ZOOM_FILTER, tree]);
    expect(JSON.parse(localStorage.getItem("harbor.mapLayerVisibility:provincetown")!)).toEqual({ "inventory:dock": false });
  });

  it("a saved choice to hide a tree wins over the default", () => {
    saveLayerPref("inventory:racks", false);
    const { map, controls, setFilter } = fakeMap();
    addLayerToggles(map, { data: { ...data(1), inventoryTrees: trees }, admin: true });
    expect(box(controls[0], "Kayak racks").checked).toBe(false);
    expect(box(controls[0], "Dinghy dock").checked).toBe(true);
    expect(lastFilter(setFilter, layerId("", "inventory-units-pt"))).toEqual(["!", ["in", ["get", "rootId"], ["literal", ["racks"]]]]);
  });

  it("mounts the panel only once it has a row, and a tree row starts on for the public", () => {
    const { map, controls } = fakeMap();
    const empty: MapData = { settings: baseSettings, restrictedAreas: {}, moorings: {}, mooringFields: {} };
    const toggles = addLayerToggles(map, { data: empty });
    expect(map.addControl).not.toHaveBeenCalled();
    toggles.refresh({ ...empty, inventoryGroups: fc(1), inventoryTrees: [trees[0]] }, false);
    expect(map.addControl).toHaveBeenCalledTimes(1);
    expect(labels(controls[0])).toEqual(["Kayak racks"]);
    expect((controls[0].querySelector("input") as HTMLInputElement).checked).toBe(true);
  });

  it("keeps expired, removed, and derelict moorings visible by default and filters only when unchecked", () => {
    const { map, controls, setFilter } = fakeMap();
    const withExpired: MapData = {
      settings: baseSettings,
      restrictedAreas: {},
      mooringFields: {},
      moorings: moorings("available", "expired", "removed", "derelict"),
    };
    addLayerToggles(map, { data: withExpired });
    // Nothing hidden on mount.
    expect(setFilter).not.toHaveBeenCalled();
    const cb = box(controls[0], "Show expired & derelict");
    expect(cb.checked).toBe(true);

    cb.checked = false;
    cb.dispatchEvent(new Event("change"));
    expect(lastFilter(setFilter, layerId("", "moorings-pt"))).toEqual(mooringStatusFilter(false));

    cb.checked = true;
    cb.dispatchEvent(new Event("change"));
    expect(lastFilter(setFilter, layerId("", "moorings-pt"))).toBeNull();
  });
});
