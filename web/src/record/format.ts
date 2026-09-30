// Date formatters for the permit record.
export const fmtDate = (s?: string | null): string =>
  s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—";

export const fmtDateTime = (s?: string | null): string =>
  s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";

// parsePointText extracts [lng, lat] from a GeoJSON Point string, or null.
export function parsePointText(geojson: string | undefined | null): [number, number] | null {
  if (!geojson) return null;
  try {
    const g = JSON.parse(geojson);
    if (g?.type === "Point" && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
      return [Number(g.coordinates[0]), Number(g.coordinates[1])];
    }
  } catch {
    /* not a point */
  }
  return null;
}
