import { describe, it, expect } from "vitest";
import { presentToggleGroups } from "./layerToggles";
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
      settings: { ...baseSettings, hasDepthSurvey: true },
      harbors: fc(1), restrictedAreas: fc(1), mooringFields: fc(1), moorings: fc(1),
      eelgrass: fc(1), mooringBlocks: fc(1),
    };
    expect(presentToggleGroups(data).map((g) => g.key)).toEqual([
      "harbor", "restricted", "mooring-fields", "moorings", "depth", "eelgrass", "mooring-blocks",
    ]);
  });

  it("includes Depth only when hasDepthSurvey", () => {
    const data: MapData = { settings: { ...baseSettings, hasDepthSurvey: true }, restrictedAreas: {}, moorings: {}, mooringFields: {} };
    expect(presentToggleGroups(data).map((g) => g.key)).toEqual(["depth"]);
    expect(presentToggleGroups(data)[0].layers).toContain("depth-raster");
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
