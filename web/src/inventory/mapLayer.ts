import type { AvailableInventory, InventoryNode } from "@harbor/core";
import { childrenOf, unitOpen, unitTitle } from "./tree";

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

// unitPoint returns a unit's own map point ([lng, lat]): its geom when that is a GeoJSON Point.
// A unit without its own point gives null.
export function unitPoint(n: InventoryNode): [number, number] | null {
  const g = n.geom as { type?: string; coordinates?: unknown } | null | undefined;
  if (g?.type !== "Point" || !Array.isArray(g.coordinates) || g.coordinates.length < 2) return null;
  const [lng, lat] = g.coordinates as unknown[];
  return typeof lng === "number" && typeof lat === "number" ? [lng, lat] : null;
}

// typeIdsProp and parseTypeIds carry the permit types that sell a map feature. MapLibre gives
// array properties back as text, so the list is stored as one comma-separated string.
export function typeIdsProp(ids: string[]): string {
  return ids.join(",");
}
export function parseTypeIds(v: unknown): string[] {
  return typeof v === "string" && v !== "" ? v.split(",") : [];
}

// pointedNodes returns the ids of the nodes whose units ALL have their own map point (a node
// with no unit at or under it is not in the set). Then the map shows the unit dots close up,
// and the group marker only from further out. It indexes the nodes once and walks each unit's
// parents, so the cost grows with units × depth, not units × nodes.
export function pointedNodes(nodes: InventoryNode[]): Set<string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hasUnit = new Set<string>();
  const unpointed = new Set<string>();
  for (const unit of nodes) {
    if (unit.kind !== "unit") continue;
    const pointed = unitPoint(unit) !== null;
    let cur: InventoryNode | undefined = unit;
    for (let steps = 0; cur && steps <= nodes.length; steps++) {
      hasUnit.add(cur.id);
      if (!pointed) unpointed.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  }
  return new Set([...hasUnit].filter((id) => !unpointed.has(id)));
}

// inventoryGroupFeatures builds the harbor map's "Available" layer: one point per top-level
// group that has a marker point, labeled "Rack 1 · 3 open". When two permit types sell from the
// same group, the label names each type: "Town Beach · Kayak rack 3 open · Dinghy 2 open".
// A group with no marker point (no shaped node under it) gets no point. Each point carries the
// group's id, the permit types that sell it (`typeIds`), and `pointed` (all its units have
// their own point, so the marker hides close up where the unit dots show).
export function inventoryGroupFeatures(list: AvailableInventory[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const byNode = new Map<string, { node: InventoryNode; counts: { type: string; open: number }[]; typeIds: string[]; pointed: boolean }>();
  for (const t of list) {
    const pointedIds = pointedNodes(t.nodes);
    for (const g of topGroups(t.nodes)) {
      const mp = g.markerPoint;
      if (!mp || mp.length < 2) continue;
      const entry = byNode.get(g.id) ?? { node: g, counts: [], typeIds: [], pointed: true };
      entry.counts.push({ type: t.permitTypeName, open: g.openCount });
      entry.typeIds.push(t.permitTypeId);
      entry.pointed = entry.pointed && pointedIds.has(g.id);
      byNode.set(g.id, entry);
    }
  }
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const { node, counts, typeIds, pointed } of byNode.values()) {
    const open = counts.reduce((s, c) => s + c.open, 0);
    const label =
      counts.length === 1
        ? `${node.name} · ${counts[0].open} open`
        : [node.name, ...counts.map((c) => `${c.type} ${c.open} open`)].join(" · ");
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [node.markerPoint![0], node.markerPoint![1]] },
      properties: { id: node.id, label, open, typeIds: typeIdsProp(typeIds), pointed },
    });
  }
  return { type: "FeatureCollection", features };
}

// inventoryUnitFeatures builds the unit dots: one point per active unit that has its own point,
// with its title (the code, else the name), "open" or "taken", and the permit types that sell
// it. The same unit sold by two types gives one dot. Never a holder: the map is public.
export function inventoryUnitFeatures(list: AvailableInventory[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const byUnit = new Map<string, { unit: InventoryNode; at: [number, number]; typeIds: string[] }>();
  for (const t of list) {
    for (const n of t.nodes) {
      if (n.kind !== "unit" || !n.active) continue;
      const at = unitPoint(n);
      if (!at) continue;
      const entry = byUnit.get(n.id) ?? { unit: n, at, typeIds: [] };
      entry.typeIds.push(t.permitTypeId);
      byUnit.set(n.id, entry);
    }
  }
  return {
    type: "FeatureCollection",
    features: [...byUnit.values()].map(({ unit, at, typeIds }) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: at },
      properties: { id: unit.id, code: unitTitle(unit), status: unitOpen(unit) ? "open" : "taken", typeIds: typeIdsProp(typeIds) },
    })),
  };
}
