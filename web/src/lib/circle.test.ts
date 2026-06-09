import { describe, it, expect } from "vitest";
import { circlePolygon } from "./circle";

describe("circlePolygon", () => {
  it("returns a closed Polygon feature around the point", () => {
    const f = circlePolygon(-70.5, 42.3, 50);
    expect(f).not.toBeNull();
    expect(f!.geometry.type).toBe("Polygon");
    const ring = f!.geometry.coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]); // closed
    expect(ring.length).toBeGreaterThan(8);
  });

  it("returns null for a non-positive radius", () => {
    expect(circlePolygon(-70.5, 42.3, 0)).toBeNull();
    expect(circlePolygon(-70.5, 42.3, -5)).toBeNull();
  });
});
