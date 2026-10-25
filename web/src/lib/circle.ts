import { circle } from "@turf/circle";

// The return type of turf.circle — a GeoJSON Feature<Polygon>.
type CircleFeature = ReturnType<typeof circle>;

// circlePolygon builds a GeoJSON Polygon approximating a swing circle of radiusM
// meters around (lng, lat), for rendering on MapLibre. Returns null for a
// non-positive radius (nothing to draw). The server is the source of truth for the
// radius value; this only draws it.
export function circlePolygon(
  lng: number,
  lat: number,
  radiusM: number,
): CircleFeature | null {
  if (!(radiusM > 0)) return null;
  return circle([lng, lat], radiusM / 1000, { units: "kilometers", steps: 48 });
}
