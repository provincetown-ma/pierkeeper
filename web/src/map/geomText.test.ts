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
    expect(parsePointText("1e500, -70.5")).toBeNull();
    expect(parsePointText("95, -70.5")).toBeNull();
    expect(parsePointText("42.3, -190")).toBeNull();
  });
});
