import { describe, it, expect, vi, beforeEach } from "vitest";
import type maplibregl from "maplibre-gl";
import { saveLayerPref } from "./layerPrefs";
import { presentToggleGroups, groupDefaultVisible, LAYER_TOGGLE_GROUPS, newToggleGroups, addLayerToggles, hasHiddenStatusMoorings, mooringStatusFilter, MOORING_FILTER_LAYERS } from "./layerToggles";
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
      eelgrass: fc(1), mooringBlocks: fc(1),
    };
    expect(presentToggleGroups(data).map((g) => g.key)).toEqual([
      "harbor", "restricted", "mooring-fields", "moorings", "depth", "sonar", "eelgrass", "mooring-blocks",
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
});

describe("the Available layer group", () => {
  const data = (n: number): MapData => ({ settings: baseSettings, restrictedAreas: {}, moorings: fc(1), mooringFields: {}, inventoryGroups: fc(n) });
  it("is present only when the page has inventory points, after Moorings", () => {
    expect(presentToggleGroups(data(0)).map((g) => g.key)).toEqual(["moorings"]);
    expect(presentToggleGroups(data(2)).map((g) => g.key)).toEqual(["moorings", "available"]);
  });
  it("starts on for everyone, admins included; other groups start on", () => {
    const available = LAYER_TOGGLE_GROUPS.find((g) => g.key === "available")!;
    const moorings = LAYER_TOGGLE_GROUPS.find((g) => g.key === "moorings")!;
    expect(groupDefaultVisible(available, false)).toBe(true);
    expect(groupDefaultVisible(available, true)).toBe(true);
    expect(groupDefaultVisible(moorings, true)).toBe(true);
  });
});

describe("rows added after the map loads", () => {
  const data = (n: number): MapData => ({ settings: baseSettings, restrictedAreas: {}, moorings: fc(1), mooringFields: {}, inventoryGroups: fc(n) });

  it("newToggleGroups lists only groups with data and no row yet", () => {
    expect(newToggleGroups(data(0), new Set()).map((g) => g.key)).toEqual(["moorings"]);
    expect(newToggleGroups(data(2), new Set(["moorings"])).map((g) => g.key)).toEqual(["available"]);
    expect(newToggleGroups(data(2), new Set(["moorings", "available"]))).toEqual([]);
  });

  function fakeMap() {
    const controls: HTMLElement[] = [];
    const setLayoutProperty = vi.fn();
    const map = {
      getLayer: () => ({}),
      setLayoutProperty,
      setFilter: vi.fn(),
      addControl: vi.fn((c: { onAdd: () => HTMLElement }) => controls.push(c.onAdd())),
    } as unknown as maplibregl.Map;
    return { map, controls, setLayoutProperty };
  }
  const labels = (root: HTMLElement) => Array.from(root.querySelectorAll("label")).map((l) => l.textContent);

  beforeEach(() => localStorage.clear());

  it("refresh adds the Available row in catalog order, on for an admin", () => {
    const { map, controls, setLayoutProperty } = fakeMap();
    const all = { ...data(0), harbors: fc(1), eelgrass: fc(1) };
    const toggles = addLayerToggles(map, { data: all, admin: true });
    expect(labels(controls[0])).toEqual(["Harbor", "Moorings", "Eelgrass"]);
    toggles.refresh({ ...all, inventoryGroups: fc(1) }, true);
    toggles.refresh({ ...all, inventoryGroups: fc(1) }, true); // a second refresh adds nothing
    expect(labels(controls[0])).toEqual(["Harbor", "Moorings", "Available", "Eelgrass"]);
    const box = controls[0].querySelectorAll("input")[2] as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(setLayoutProperty).toHaveBeenCalledWith("inventory-groups-pt", "visibility", "visible");
    expect(map.addControl).toHaveBeenCalledTimes(1);
  });

  it("a saved choice to hide Available wins over the default", () => {
    saveLayerPref("available", false);
    const { map, controls, setLayoutProperty } = fakeMap();
    addLayerToggles(map, { data: data(1), admin: true });
    const box = controls[0].querySelectorAll("input")[1] as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(setLayoutProperty).toHaveBeenCalledWith("inventory-groups-pt", "visibility", "none");
  });

  it("mounts the panel only once it has a row, and the row starts on for the public", () => {
    const { map, controls } = fakeMap();
    const empty: MapData = { settings: baseSettings, restrictedAreas: {}, moorings: {}, mooringFields: {} };
    const toggles = addLayerToggles(map, { data: empty });
    expect(map.addControl).not.toHaveBeenCalled();
    toggles.refresh({ ...empty, inventoryGroups: fc(1) }, false);
    expect(map.addControl).toHaveBeenCalledTimes(1);
    expect(labels(controls[0])).toEqual(["Available"]);
    expect((controls[0].querySelector("input") as HTMLInputElement).checked).toBe(true);
  });
});
