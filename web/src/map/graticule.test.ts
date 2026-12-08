import { describe, it, expect } from "vitest";
import { buildGraticule } from "./graticule";

describe("buildGraticule", () => {
  it("builds 1-degree New England meridians, parallels, and labels by default", () => {
    const fc = buildGraticule();
    expect(fc.type).toBe("FeatureCollection");

    const lines = fc.features.filter((f) => f.properties?.kind === "line");
    const labels = fc.features.filter((f) => f.properties?.kind === "label");
    expect(lines.length).toBe(15); // 8 meridians (-74..-67) + 7 parallels (41..47)
    expect(labels.length).toBe(15);

    const meridianLabels = labels
      .filter((f) => f.properties?.axis === "meridian")
      .map((f) => f.properties?.label);
    const parallelLabels = labels
      .filter((f) => f.properties?.axis === "parallel")
      .map((f) => f.properties?.label);

    expect(meridianLabels).toEqual(["74°W", "73°W", "72°W", "71°W", "70°W", "69°W", "68°W", "67°W"]);
    expect(parallelLabels).toEqual(["41°N", "42°N", "43°N", "44°N", "45°N", "46°N", "47°N"]);

    for (const line of lines) {
      expect(line.geometry.type).toBe("LineString");
    }
    for (const label of labels) {
      expect(label.geometry.type).toBe("Point");
      const [lng, lat] = (label.geometry as GeoJSON.Point).coordinates;
      expect(lng).toBeGreaterThanOrEqual(-74.5);
      expect(lng).toBeLessThanOrEqual(-66.5);
      expect(lat).toBeGreaterThanOrEqual(40.5);
      expect(lat).toBeLessThanOrEqual(47.6);
    }
  });

  it("uses 15-minute intervals when zoom is between 9 and 12", () => {
    const fc = buildGraticule({ west: -70.6, south: 42.0, east: -70.0, north: 42.6 }, 10);
    const labels = fc.features
      .filter((f) => f.properties?.kind === "label")
      .map((f) => f.properties?.label);

    expect(labels).toContain("70°30′W");
    expect(labels).toContain("70°15′W");
    expect(labels).toContain("70°W");
    expect(labels).toContain("42°N");
    expect(labels).toContain("42°15′N");
    expect(labels).toContain("42°30′N");
  });

  it("uses 5-minute intervals when zoom is 12 or greater", () => {
    const fc = buildGraticule({ west: -70.2, south: 42.0, east: -70.0, north: 42.2 }, 12);
    const labels = fc.features
      .filter((f) => f.properties?.kind === "label")
      .map((f) => f.properties?.label);

    expect(labels).toContain("70°10′W");
    expect(labels).toContain("70°05′W");
    expect(labels).toContain("70°W");
    expect(labels).toContain("42°N");
    expect(labels).toContain("42°05′N");
    expect(labels).toContain("42°10′N");
  });

  it("formats eastern, southern, and zero coordinates correctly", () => {
    const fc = buildGraticule({ west: -0.5, south: -0.5, east: 1.5, north: 0.5 }, 8);
    const labels = fc.features
      .filter((f) => f.properties?.kind === "label")
      .map((f) => f.properties?.label);

    expect(labels).toContain("0°");
    expect(labels).toContain("1°E");

    const southFc = buildGraticule({ west: 10.0, south: -34.0, east: 12.0, north: -32.0 }, 8);
    const southLabels = southFc.features
      .filter((f) => f.properties?.kind === "label")
      .map((f) => f.properties?.label);
    expect(southLabels).toContain("33°S");
    expect(southLabels).toContain("11°E");
  });

  it("keeps the feature count bounded for wide bounds at high zoom", () => {
    const fc = buildGraticule({ west: -180, south: -85, east: 180, north: 85 }, 16);
    expect(fc.features.length).toBeGreaterThan(0);
    expect(fc.features.length).toBeLessThanOrEqual(500);
  });

  it("returns an empty collection for invalid or inverted bounds", () => {
    expect(buildGraticule({ west: -70, south: 42, east: -71, north: 43 }, 8).features).toEqual([]);
    expect(buildGraticule({ west: -71, south: 43, east: -70, north: 42 }, 8).features).toEqual([]);
    expect(buildGraticule({ west: Number.NaN, south: 41, east: -70, north: 42 }, 8).features).toEqual([]);
  });
});
