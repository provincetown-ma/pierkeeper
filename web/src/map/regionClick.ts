import type { HarborLayerName } from "./layerIds";
import { TOWN_FILL_LAYER } from "./useTownLayers";

// regionClick names the layers of the towns on the one map, and reads which town a click hit
// (whichTown). The one map draws each town with the prefix townPrefix(slug).

// townPrefix is the prefix of another town's sources and layers on the root map (see layerId).
export function townPrefix(slug: string): string {
  return `t:${slug}:`;
}

// prefixSlug reads the town slug from a prefixed id, or null for an id with no town prefix (the
// own town, the towns layer, a place). The slug rule is the rule of the server for a slug.
export function prefixSlug(id: string): string | null {
  const m = /^t:([a-z0-9]+(?:-[a-z0-9]+)*):/.exec(id);
  return m ? m[1] : null;
}

// The layers of another town that answer a click (they name the town that was hit).
export const REGION_CLICK_NAMES = ["inventory-units-pt", "inventory-unit-areas-fill", "inventory-groups-pt", "moorings-pt", "patons-pt", "structures-3d", "approved-fill"] as const satisfies readonly HarborLayerName[];

type Hit = { layer: { id: string }; properties?: Record<string, unknown> | null };

// whichTown reads what a click on the one map hit, for the gentle click: a click anywhere inside
// the boundary of another linked town opens that town, whatever is under the point (a mooring,
// an inventory dot, the water, the land). `current` is the slug of the town of the page, or
// null at the root.
//   inCurrent  the point is inside the boundary of the current town: the current town owns it.
//   switchTo   the linked town to open: the town whose boundary holds the point, else the town
//              of any of its harbor layers that was hit. Null inside the current town.
//   switchName the name of that town, when the towns layer gave it ("" otherwise).
//   card       the properties of a town that does not use PierKeeper (its card shows).
// A hit on the towns layer carries the slug of a linked town; a town without a slug is not linked.
// Pure, so tested.
export function whichTown(hits: Hit[], current: string | null): { inCurrent: boolean; switchTo: string | null; switchName: string; card: Record<string, unknown> | null } {
  const fills = hits.filter((h) => h.layer.id === TOWN_FILL_LAYER);
  const slugOf = (h: Hit) => (typeof h.properties?.slug === "string" && h.properties.slug ? h.properties.slug : "");
  const inCurrent = current !== null && fills.some((h) => slugOf(h) === current);
  if (inCurrent) return { inCurrent, switchTo: null, switchName: "", card: null };
  const filled = fills.find((h) => slugOf(h) !== "");
  if (filled) return { inCurrent, switchTo: slugOf(filled), switchName: String(filled.properties?.name ?? ""), card: null };
  const drawn = hits.map((h) => prefixSlug(h.layer.id)).find((s) => s !== null && s !== current);
  if (drawn) return { inCurrent, switchTo: drawn, switchName: "", card: null };
  const card = fills.find((h) => slugOf(h) === "");
  return { inCurrent, switchTo: null, switchName: "", card: card ? (card.properties ?? {}) : null };
}
