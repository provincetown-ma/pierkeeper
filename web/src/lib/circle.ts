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

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;

// distanceMeters computes the great-circle distance in meters between two WGS84 points.
export function distanceMeters(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
