import { describe, it, expect } from "vitest";
import { bboxOf, unionBbox, bboxIntersects, activityBounds, type Bbox } from "./geoBounds";

const square = (w: number, s: number, e: number, n: number): GeoJSON.Polygon => ({
  type: "Polygon",
  coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]],
});

describe("bboxOf", () => {
  it("gives the box of a Polygon", () => {
    expect(bboxOf(square(-70.3, 41.9, -70.1, 42.1))).toEqual([-70.3, 41.9, -70.1, 42.1]);
  });

  it("gives the box of every part of a MultiPolygon", () => {
    const g: GeoJSON.MultiPolygon = {
      type: "MultiPolygon",
      coordinates: [square(-70.3, 41.9, -70.2, 42.0).coordinates, square(-70.0, 42.0, -69.9, 42.2).coordinates],
    };
    expect(bboxOf(g)).toEqual([-70.3, 41.9, -69.9, 42.2]);
  });

  it("gives a zero-size box for a Point", () => {
    expect(bboxOf({ type: "Point", coordinates: [-70.2, 42.05] })).toEqual([-70.2, 42.05, -70.2, 42.05]);
  });

  it("gives null for no geometry, another shape or an empty shape", () => {
    expect(bboxOf(null)).toBeNull();
    expect(bboxOf(undefined)).toBeNull();
    expect(bboxOf({ type: "LineString", coordinates: [[0, 0], [1, 1]] })).toBeNull();
    expect(bboxOf({ type: "Polygon", coordinates: [] })).toBeNull();
  });
});

describe("unionBbox", () => {
  it("gives the box that holds both boxes, and skips a null", () => {
    expect(unionBbox([[-70.3, 41.9, -70.1, 42.1], null, [-70.0, 41.8, -69.9, 42.0]])).toEqual([-70.3, 41.8, -69.9, 42.1]);
  });

  it("gives null for an empty list or only nulls", () => {
    expect(unionBbox([])).toBeNull();
    expect(unionBbox([null])).toBeNull();
  });
});

describe("bboxIntersects", () => {
  const a: Bbox = [0, 0, 2, 2];
  it("is true for an overlap", () => {
    expect(bboxIntersects(a, [1, 1, 3, 3])).toBe(true);
  });
  it("is true for a touch", () => {
    expect(bboxIntersects(a, [2, 0, 3, 2])).toBe(true);
    expect(bboxIntersects(a, [2, 2, 3, 3])).toBe(true);
  });
  it("is false for boxes apart", () => {
    expect(bboxIntersects(a, [2.1, 0, 3, 2])).toBe(false);
    expect(bboxIntersects(a, [0, 3, 2, 4])).toBe(false);
  });
});

describe("activityBounds", () => {
  const towns: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: [
      { type: "Feature", geometry: square(-70.25, 42.0, -70.15, 42.1), properties: { name: "Provincetown", slug: "provincetown" } },
      { type: "Feature", geometry: square(-70.1, 41.9, -70.0, 42.0), properties: { name: "Truro", slug: "truro" } },
      { type: "Feature", geometry: square(-70.6, 41.5, -70.5, 41.6), properties: { name: "Falmouth" } },
    ],
  };

  it("frames only the towns where a membership has activity", () => {
    expect(activityBounds(towns, [{ slug: "provincetown", hasActivity: true }, { slug: "truro", hasActivity: false }])).toEqual([-70.25, 42.0, -70.15, 42.1]);
  });

  it("frames the union of every active town", () => {
    expect(activityBounds(towns, [{ slug: "provincetown", hasActivity: true }, { slug: "truro", hasActivity: true }])).toEqual([-70.25, 41.9, -70.0, 42.1]);
  });

  it("frames admin towns even when hasActivity is false, and unions them with active towns", () => {
    expect(
      activityBounds(towns, [
        { slug: "provincetown", hasActivity: false, role: "admin" },
        { slug: "truro", hasActivity: false, role: "user" },
      ]),
    ).toEqual([-70.25, 42.0, -70.15, 42.1]);
    expect(
      activityBounds(towns, [
        { slug: "provincetown", hasActivity: false, role: "admin" },
        { slug: "truro", hasActivity: true, role: "user" },
      ]),
    ).toEqual([-70.25, 41.9, -70.0, 42.1]);
  });

  it("gives null when no membership has activity", () => {
    expect(activityBounds(towns, [{ slug: "provincetown", hasActivity: false }])).toBeNull();
    expect(activityBounds(towns, [])).toBeNull();
  });

  it("gives null when the active municipality has no town on the map", () => {
    expect(activityBounds(towns, [{ slug: "nantucket", hasActivity: true }])).toBeNull();
  });

  it("gives null before the towns load", () => {
    expect(activityBounds(null, [{ slug: "provincetown", hasActivity: true }])).toBeNull();
  });
});
