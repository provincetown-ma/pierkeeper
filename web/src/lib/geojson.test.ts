import { describe, it, expect } from "vitest";
import { geo, parsePoint, type Point, type Polygon } from "./geojson";

describe("geo", () => {
  it("passes a Point through structurally unchanged", () => {
    const pt: Point = { type: "Point", coordinates: [-70.123, 42.456] };
    expect(geo(pt)).toEqual(pt);
  });

  it("passes a Polygon through structurally unchanged", () => {
    const poly: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [-70.0, 42.0],
          [-70.1, 42.0],
          [-70.1, 42.1],
          [-70.0, 42.1],
          [-70.0, 42.0],
        ],
      ],
    };
    expect(geo(poly)).toEqual(poly);
  });
});

describe("parsePoint", () => {
  it("parses a GeoJSON Point string → {lng, lat}", () => {
    expect(parsePoint(JSON.stringify({ type: "Point", coordinates: [-70.123, 42.456] }))).toEqual({
      lng: -70.123,
      lat: 42.456,
    });
  });

  it("returns null for empty/undefined/null input", () => {
    expect(parsePoint("")).toBeNull();
    expect(parsePoint(undefined)).toBeNull();
    expect(parsePoint(null)).toBeNull();
  });

  it("returns null for non-JSON or a non-Point geometry", () => {
    expect(parsePoint("not json")).toBeNull();
    expect(parsePoint(JSON.stringify({ type: "Polygon", coordinates: [[[0, 0]]] }))).toBeNull();
    expect(parsePoint(JSON.stringify({ type: "Point" }))).toBeNull();
  });
});
