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
