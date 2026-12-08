// Boxes around GeoJSON shapes, for the map view. A box is [west, south, east, north] in degrees.
export type Bbox = [number, number, number, number];

// bboxOf returns the box of a Point, a Polygon or a MultiPolygon, or null for another shape.
export function bboxOf(g: GeoJSON.Geometry | null | undefined): Bbox | null {
  const pts: GeoJSON.Position[] =
    g?.type === "Point" ? [g.coordinates]
    : g?.type === "Polygon" ? g.coordinates.flat()
    : g?.type === "MultiPolygon" ? g.coordinates.flat(2)
    : [];
  if (pts.length === 0) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) {
    w = Math.min(w, x);
    s = Math.min(s, y);
    e = Math.max(e, x);
    n = Math.max(n, y);
  }
  return [w, s, e, n];
}

// unionBbox returns the box that holds every box, or null when the list has no box.
export function unionBbox(boxes: (Bbox | null)[]): Bbox | null {
  let out: Bbox | null = null;
  for (const b of boxes) {
    if (!b) continue;
    out = out ? [Math.min(out[0], b[0]), Math.min(out[1], b[1]), Math.max(out[2], b[2]), Math.max(out[3], b[3])] : [...b];
  }
  return out;
}

// bboxIntersects is true when the two boxes overlap or touch.
export function bboxIntersects(a: Bbox, b: Bbox): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

// activityBounds returns the bounding box for towns where the person holds an admin grant or
// has Customer activity. It returns null when no matching town appears on the map.
export function activityBounds(
  towns: GeoJSON.FeatureCollection | null,
  memberships: { slug: string; hasActivity: boolean; role?: string }[],
): Bbox | null {
  const active = new Set(
    memberships.filter((m) => m.hasActivity || m.role === "admin").map((m) => m.slug),
  );
  if (!towns || active.size === 0) return null;
  return unionBbox(
    towns.features.filter((f) => active.has(String(f.properties?.slug ?? ""))).map((f) => bboxOf(f.geometry)),
  );
}
