import type { AvailableInventory, InventoryNode } from "@harbor/core";
import { childrenOf, ownPoint, unitOpen, unitTitle } from "./tree";
import type { MapData } from "../map/useMapData";

// unitPoint returns a unit's own map point ([lng, lat]): its geom when that is a GeoJSON Point.
// A unit without its own point gives null.
export function unitPoint(n: InventoryNode): [number, number] | null {
  const g = n.geom as { type?: string; coordinates?: unknown } | null | undefined;
  if (g?.type !== "Point" || !Array.isArray(g.coordinates) || g.coordinates.length < 2) return null;
  const [lng, lat] = g.coordinates as unknown[];
  return typeof lng === "number" && typeof lat === "number" ? [lng, lat] : null;
}

// unitPolygon returns a unit's own polygon or multipolygon geometry, or null when it has none.
export function unitPolygon(n: InventoryNode): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  const g = n.geom as { type?: string; coordinates?: unknown } | null | undefined;
  if (!g || (g.type !== "Polygon" && g.type !== "MultiPolygon")) return null;
  if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) return null;
  return g as GeoJSON.Polygon | GeoJSON.MultiPolygon;
}

// unitHasShape reports whether a unit has its own map point or area polygon.
export function unitHasShape(n: InventoryNode): boolean {
  return unitPoint(n) !== null || unitPolygon(n) !== null;
}

// typeIdsProp and parseTypeIds carry the permit types that sell a map feature. MapLibre gives
// array properties back as text, so the list is stored as one comma-separated string.
export function typeIdsProp(ids: string[]): string {
  return ids.join(",");
}
export function parseTypeIds(v: unknown): string[] {
  return typeof v === "string" && v !== "" ? v.split(",") : [];
}

// pointedNodes returns the ids of the nodes whose units ALL have their own map shape (point or
// polygon; a node with no unit at or under it is not in the set). Then the map shows the unit
// shapes close up, and the group marker only from further out. It indexes the nodes once and walks
// each unit's parents, so the cost grows with units × depth, not units × nodes.
export function pointedNodes(nodes: InventoryNode[]): Set<string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hasUnit = new Set<string>();
  const unpointed = new Set<string>();
  for (const unit of nodes) {
    if (unit.kind !== "unit") continue;
    const pointed = unitHasShape(unit);
    let cur: InventoryNode | undefined = unit;
    for (let steps = 0; cur && steps <= nodes.length; steps++) {
      hasUnit.add(cur.id);
      if (!pointed) unpointed.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  }
  return new Set([...hasUnit].filter((id) => !unpointed.has(id)));
}

// groupMarkerAt returns where a group's own map marker goes ([lng, lat]), or null when it has
// none. A group gets a marker when:
//   - it has its own geom: a Point gives that point; a Polygon or MultiPolygon gives its
//     markerPoint (the server puts it on the surface of the group's own shape); or
//   - it has no own geom, but at least one DIRECT unit child has its own shape (point or polygon):
//     then the marker goes at its markerPoint.
// Every other group gets no marker. A root with no own geom gets none, so each location in a
// tree shows on its own and not as one marker for the whole tree.
export function groupMarkerAt(g: InventoryNode, nodes: InventoryNode[]): [number, number] | null {
  if (g.kind !== "group") return null;
  const own = unitPoint(g);
  if (own) return own;
  const mp = g.markerPoint && g.markerPoint.length >= 2 ? ([g.markerPoint[0], g.markerPoint[1]] as [number, number]) : null;
  const geomType = (g.geom as { type?: string } | null | undefined)?.type;
  if (geomType === "Polygon" || geomType === "MultiPolygon") return mp;
  if (geomType) return null; // another shape: no marker
  const placedUnit = childrenOf(nodes, g.id).some((c) => c.kind === "unit" && (unitHasShape(c) || ownPoint(c) !== null));
  return placedUnit ? mp : null;
}

// rootSlugs maps the id of each root node in the list to its slug.
function rootSlugs(nodes: InventoryNode[]): Map<string, string> {
  return new Map(nodes.filter((n) => n.id === n.rootId).map((n) => [n.id, n.slug]));
}

// inventoryGroupFeatures builds the harbor map's inventory layer: one point per group that
// has its own marker (see groupMarkerAt), labeled "Washington Ave · 11 open". When two permit
// types sell from the same group, the label names each type: "Town Beach · Kayak rack 3 open ·
// Dinghy 2 open". Each point carries the group's id, the permit types that sell it (`typeIds`),
// `pointed` (all its units have their own point, so the marker hides close up where the unit
// dots show), `rootId` (its tree, which the layer panel turns on and off) and `treeSlug` (the
// slug of its tree's root node; the root map opens that tree's page).
export function inventoryGroupFeatures(list: AvailableInventory[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const byNode = new Map<string, { node: InventoryNode; at: [number, number]; counts: { type: string; open: number; unlimited: boolean }[]; typeIds: string[]; pointed: boolean; treeSlug: string }>();
  for (const t of list) {
    const pointedIds = pointedNodes(t.nodes);
    const slugs = rootSlugs(t.nodes);
    const unitParents = new Set(t.nodes.filter((n) => n.kind === "unit" && (unitHasShape(n) || ownPoint(n) !== null)).map((n) => n.parentId));
    for (const g of t.nodes) {
      if (g.kind !== "group") continue;
      // A cheap check first, so a large tree does not scan its children for every group.
      if (!g.geom && !unitParents.has(g.id)) continue;
      const at = groupMarkerAt(g, t.nodes);
      if (!at) continue;
      const entry = byNode.get(g.id) ?? { node: g, at, counts: [], typeIds: [], pointed: true, treeSlug: slugs.get(g.rootId) ?? "" };
      // A place with no limit under the group always has room: it counts as open, with no number.
      entry.counts.push({ type: t.permitTypeName, open: g.openCount, unlimited: g.unlimited });
      entry.typeIds.push(t.permitTypeId);
      entry.pointed = entry.pointed && pointedIds.has(g.id);
      byNode.set(g.id, entry);
    }
  }
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const { node, at, counts, typeIds, pointed, treeSlug } of byNode.values()) {
    // `open` colors the marker (green over 0). A place with no limit keeps it green.
    const open = counts.reduce((s, c) => s + c.open + (c.unlimited ? 1 : 0), 0);
    const words = (c: { open: number; unlimited: boolean }) => (c.unlimited ? "open" : `${c.open} open`);
    const label =
      counts.length === 1
        ? `${node.name} · ${words(counts[0])}`
        : [node.name, ...counts.map((c) => `${c.type} ${words(c)}`)].join(" · ");
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: at },
      properties: { id: node.id, label, open, typeIds: typeIdsProp(typeIds), pointed, rootId: node.rootId, treeSlug },
    });
  }
  return { type: "FeatureCollection", features };
}

function unitProps(unit: InventoryNode, typeIds: string[], treeSlug: string) {
  return {
    id: unit.id,
    code: unitTitle(unit),
    status: unitOpen(unit) ? "open" : "taken",
    typeIds: typeIdsProp(typeIds),
    rootId: unit.rootId,
    treeSlug,
  };
}

function collectUnits<G>(list: AvailableInventory[], shapeOf: (n: InventoryNode) => G | null) {
  const byUnit = new Map<string, { unit: InventoryNode; shape: G; typeIds: string[]; treeSlug: string }>();
  for (const t of list) {
    const slugs = rootSlugs(t.nodes);
    for (const n of t.nodes) {
      if (n.kind !== "unit" || !n.active) continue;
      const shape = shapeOf(n);
      if (shape === null) continue;
      const entry = byUnit.get(n.id) ?? { unit: n, shape, typeIds: [], treeSlug: slugs.get(n.rootId) ?? "" };
      entry.typeIds.push(t.permitTypeId);
      byUnit.set(n.id, entry);
    }
  }
  return [...byUnit.values()];
}

// inventoryUnitFeatures builds the unit dots: one point per active unit that has its own point,
// with its title (the code, else the name), "open" or "taken", and the permit types that sell
// it, and its tree (`rootId`, and `treeSlug`, the slug of the tree's root node). The same unit
// sold by two types gives one dot. Never a holder: the map is public.
export function inventoryUnitFeatures(list: AvailableInventory[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: collectUnits(list, unitPoint).map(({ unit, shape, typeIds, treeSlug }) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: shape },
      properties: unitProps(unit, typeIds, treeSlug),
    })),
  };
}

// inventoryUnitAreaFeatures builds the unit polygons: one polygon or multipolygon per active unit
// that has its own area shape. The same unit sold by two types gives one feature.
export function inventoryUnitAreaFeatures(list: AvailableInventory[]): GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
  return {
    type: "FeatureCollection",
    features: collectUnits(list, unitPolygon).map(({ unit, shape, typeIds, treeSlug }) => ({
      type: "Feature",
      geometry: shape,
      properties: unitProps(unit, typeIds, treeSlug),
    })),
  };
}

// inventoryUnitAreaLabelFeatures builds centered Point labels at each polygon unit's markerPoint.
export function inventoryUnitAreaLabelFeatures(list: AvailableInventory[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: collectUnits(list, (n) => (unitPolygon(n) ? ownPoint(n) : null)).map(({ unit, shape, typeIds, treeSlug }) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: shape },
      properties: unitProps(unit, typeIds, treeSlug),
    })),
  };
}

// InventoryTree names one inventory tree: the id of its root node and the root's name.
export type InventoryTree = { rootId: string; name: string };

// inventoryTrees lists each tree once, in the order it first appears, named by its root node
// ("Kayak racks"). The layer panel gives each tree its own row. A tree that two permit types sell
// is listed once.
export function inventoryTrees(list: AvailableInventory[]): InventoryTree[] {
  const out = new Map<string, InventoryTree>();
  for (const t of list) {
    for (const n of t.nodes) {
      if (out.has(n.rootId)) continue;
      const root = n.id === n.rootId ? n : t.nodes.find((x) => x.id === n.rootId);
      if (root) out.set(n.rootId, { rootId: n.rootId, name: root.name });
    }
  }
  return [...out.values()];
}

// withInventory adds the inventory layers of GET /inventory/available to a town's GET /map data,
// the way the harbor page draws them. The root map uses it for the other towns. With no inventory
// it gives the data back unchanged.
export function withInventory(data: MapData, list: AvailableInventory[] | null | undefined): MapData {
  if (!list || list.length === 0) return data;
  return {
    ...data,
    inventoryGroups: inventoryGroupFeatures(list),
    inventoryUnits: inventoryUnitFeatures(list),
    inventoryUnitAreas: inventoryUnitAreaFeatures(list),
    inventoryUnitAreaLabels: inventoryUnitAreaLabelFeatures(list),
    inventoryTrees: inventoryTrees(list),
  };
}
