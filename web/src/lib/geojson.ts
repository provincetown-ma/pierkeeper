// Strict client-side GeoJSON geometry types. The OpenAPI contract types geometry loosely as
// {[k:string]:unknown}; geo() is the SINGLE sanctioned seam to that loose type at a request boundary.

export type Point = { type: "Point"; coordinates: [number, number] };
export type Polygon = { type: "Polygon"; coordinates: number[][][] };
export type MultiPolygon = { type: "MultiPolygon"; coordinates: number[][][][] };
export type Geometry = Point | Polygon | MultiPolygon;

/**
 * Cast a strict, source-typed geometry to the loose contract geometry type at a request boundary.
 * Use ONLY for request bodies whose geometry is strictly typed at source (e.g. ApplyPanel's point).
 */
export const geo = (g: Geometry): { [k: string]: unknown } =>
  g as unknown as { [k: string]: unknown };
