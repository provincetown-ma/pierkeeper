import type { AvailableInventory, InventoryNode } from "@harbor/core";
import { childrenOf } from "./tree";

// topGroups returns the node a map marker stands for, in one permit type's list: the root, or
// — when the type sells only one branch of a tree — the top node of that branch. The server
// keeps the ancestors of a linked node, so a root with ONE child group leads down to it.
export function topGroups(nodes: InventoryNode[]): InventoryNode[] {
  return childrenOf(nodes, null).map((root) => {
    let top = root;
    for (;;) {
      const kids = childrenOf(nodes, top.id);
      if (kids.length !== 1 || kids[0].kind !== "group") return top;
      top = kids[0];
    }
  });
}

// inventoryGroupFeatures builds the harbor map's "Available" layer: one point per top-level
// group that has a marker point, labeled "Rack 1 · 3 open". When two permit types sell from the
// same group, the label names each type: "Town Beach · Kayak rack 3 open · Dinghy 2 open".
// A group with no marker point (no shaped node under it) gets no point.
export function inventoryGroupFeatures(list: AvailableInventory[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const byNode = new Map<string, { node: InventoryNode; counts: { type: string; open: number }[] }>();
  for (const t of list) {
    for (const g of topGroups(t.nodes)) {
      const mp = g.markerPoint;
      if (!mp || mp.length < 2) continue;
      const entry = byNode.get(g.id) ?? { node: g, counts: [] };
      entry.counts.push({ type: t.permitTypeName, open: g.openCount });
      byNode.set(g.id, entry);
    }
  }
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const { node, counts } of byNode.values()) {
    const open = counts.reduce((s, c) => s + c.open, 0);
    const label =
      counts.length === 1
        ? `${node.name} · ${counts[0].open} open`
        : [node.name, ...counts.map((c) => `${c.type} ${c.open} open`)].join(" · ");
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [node.markerPoint![0], node.markerPoint![1]] },
      properties: { id: node.id, label, open },
    });
  }
  return { type: "FeatureCollection", features };
}
