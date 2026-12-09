// Pure geometry↔text helpers for the map editor. No React / MapLibre / Terra Draw deps,
// so they're unit-testable independent of the map. Lat/lng text is human order ("lat, lng").
import type { Point, Polygon } from "../lib/geojson";

type AnyGeom = { type: string; coordinates: unknown } | undefined | null;

// firstRing extracts the exterior ring [[lng,lat],…] of a (Multi)Polygon's first polygon.
export function firstRing(geom: AnyGeom): number[][] {
  if (!geom) return [];
  const c = geom.coordinates as number[][][] | number[][][][];
  if (geom.type === "MultiPolygon") return ((c as number[][][][])[0]?.[0]) ?? [];
  return ((c as number[][][])[0]) ?? []; // Polygon
}

// ringToText: drop the closing duplicate; one "lat, lng" per line (human-friendly order).
export function ringToText(ring: number[][]): string {
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const pts = closed ? ring.slice(0, -1) : ring;
  return pts.map(([lng, lat]) => `${lat}, ${lng}`).join("\n");
}

// parseRingText: "lat, lng" lines → a closed GeoJSON Polygon, or null if invalid.
export function parseRingText(text: string): Polygon | null {
  const ring: number[][] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const m = t.split(/[, \t]+/).map(Number);
    if (
      m.length < 2 ||
      !Number.isFinite(m[0]) ||
      !Number.isFinite(m[1]) ||
      m[0] < -90 ||
      m[0] > 90 ||
      m[1] < -180 ||
      m[1] > 180
    ) {
      return null;
    }
    ring.push([m[1], m[0]]); // input "lat, lng" → GeoJSON [lng, lat]
  }
  if (ring.length < 3) return null;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]); // close
  return { type: "Polygon", coordinates: [ring] };
}

// pointToText: a Point → a single "lat, lng" line.
export function pointToText(point: Point): string {
  const [lng, lat] = point.coordinates;
  return `${lat}, ${lng}`;
}

// parsePointText: a "lat, lng" line → a GeoJSON Point, or null if invalid.
export function parsePointText(text: string): Point | null {
  if (!text.trim()) return null;
  const m = text.trim().split(/[, \t]+/).map(Number);
  if (
    m.length < 2 ||
    !Number.isFinite(m[0]) ||
    !Number.isFinite(m[1]) ||
    m[0] < -90 ||
    m[0] > 90 ||
    m[1] < -180 ||
    m[1] > 180
  ) {
    return null;
  }
  return { type: "Point", coordinates: [m[1], m[0]] }; // "lat, lng" → [lng, lat]
}
