import { describe, it, expect } from "vitest";
import { geo, type Point, type Polygon } from "./geojson";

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
