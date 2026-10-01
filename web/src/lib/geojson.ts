// Strict client-side GeoJSON geometry types. The OpenAPI contract types geometry loosely as
// {[k:string]:unknown}; geo() is the SINGLE sanctioned seam to that loose type at a request boundary.

export type Point = { type: "Point"; coordinates: [number, number] };
export type Polygon = { type: "Polygon"; coordinates: number[][][] };
export type MultiPolygon = { type: "MultiPolygon"; coordinates: number[][][][] };
export type Geometry = Point | Polygon | MultiPolygon;

/**
 * Cast a strict, source-typed geometry to the loose contract geometry type at a request boundary.
 * Use ONLY for request bodies whose geometry is strictly typed at source (e.g. the apply form's new-mooring point).
 */
export const geo = (g: Geometry): { [k: string]: unknown } =>
  g as unknown as { [k: string]: unknown };

/**
 * Read counterpart to geo(): parse a stored GeoJSON Point string → {lng, lat}, or null if
 * absent / unparseable / not a Point. The single safe seam for reading the loosely-typed geometry
 * the API returns as a GeoJSON string (e.g. an application's requested point) — no scattered casts.
 */
export function parsePoint(geojson?: string | null): { lng: number; lat: number } | null {
  if (!geojson) return null;
  try {
    const g = JSON.parse(geojson);
    if (g && g.type === "Point" && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
      return { lng: Number(g.coordinates[0]), lat: Number(g.coordinates[1]) };
    }
  } catch {
    /* not JSON / not a point */
  }
  return null;
}
