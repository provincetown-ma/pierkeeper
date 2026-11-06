import { layerId, type HarborLayerName } from "./layerIds";

// regionClick names the layers of another town on the root map, and the page that a click on
// them opens. HarborMap draws each town of its `others` prop with the prefix townPrefix(slug).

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

// The layers of another town that answer a click, in click order.
export const REGION_CLICK_NAMES = ["inventory-units-pt", "inventory-groups-pt", "moorings-pt", "approved-fill"] as const satisfies readonly HarborLayerName[];

type Hit = { layer: { id: string }; properties?: Record<string, unknown> | null };

// regionDestination names the page that a click on another town opens: an inventory dot opens
// its tree's page (What's available when the tree has no slug), a mooring opens the town home on
// that mooring, approved water opens the town home at that point (its apply action takes it from
// there). Any other hit gives null: the click goes on to the town step. Pure, so tested.
export function regionDestination(hits: Hit[], at: { lng: number; lat: number }): { slug: string; path: string } | null {
  for (const name of REGION_CLICK_NAMES) {
    const h = hits.find((x) => {
      const s = prefixSlug(x.layer.id);
      return s !== null && x.layer.id === layerId(townPrefix(s), name);
    });
    if (!h) continue;
    const slug = prefixSlug(h.layer.id)!;
    const p = h.properties ?? {};
    if (name === "moorings-pt") return { slug, path: `/?mooring=${encodeURIComponent(String(p.id ?? ""))}` };
    if (name === "approved-fill") return { slug, path: `/?lng=${at.lng.toFixed(6)}&lat=${at.lat.toFixed(6)}` };
    const tree = typeof p.treeSlug === "string" ? p.treeSlug : "";
    return { slug, path: tree ? `/inventory/${encodeURIComponent(tree)}` : "/available" };
  }
  return null;
}
