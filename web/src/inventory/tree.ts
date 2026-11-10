import type { InventoryNode, InventoryTraitDef } from "@harbor/core";

// Pure helpers for an inventory tree. The server sends a FLAT list of nodes (roots included);
// these helpers build the tree, find a path, and count open units under a trait filter.

export type TreeNode = InventoryNode & { children: TreeNode[] };

// byOrder sorts by position, then by name (numbers in names sort as numbers: "Slot 2" < "Slot 10").
function byOrder(a: InventoryNode, b: InventoryNode): number {
  return a.position - b.position || a.name.localeCompare(b.name, undefined, { numeric: true });
}

// childrenOf returns the direct children of a node, in order. parentId null gives the top
// level: the nodes with no parent, or whose parent is not in the list.
export function childrenOf(nodes: InventoryNode[], parentId: string | null): InventoryNode[] {
  if (parentId != null) return nodes.filter((n) => n.parentId === parentId).sort(byOrder);
  const ids = new Set(nodes.map((n) => n.id));
  return nodes.filter((n) => n.parentId == null || !ids.has(n.parentId)).sort(byOrder);
}

// buildTree returns the top-level nodes, each with its children nested.
export function buildTree(nodes: InventoryNode[]): TreeNode[] {
  const build = (n: InventoryNode): TreeNode => ({ ...n, children: childrenOf(nodes, n.id).map(build) });
  return childrenOf(nodes, null).map(build);
}

// pathTo returns the nodes from the top down to the node (for a breadcrumb). An unknown id
// gives an empty list.
export function pathTo(nodes: InventoryNode[], id: string): InventoryNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: InventoryNode[] = [];
  let cur = byId.get(id);
  while (cur && out.length <= nodes.length) {
    out.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}

// pathLabel names a node by its path: "Town Beach › Rack 3 › Slot 7". A unit with a code
// shows its code: "Town Beach › Rack 3 › 097".
export function pathLabel(nodes: InventoryNode[], id: string): string {
  return pathTo(nodes, id)
    .map(unitTitle)
    .join(" › ");
}

// unitTitle names a unit the way the town does: its code ("097") when it has one, else its
// name. A group has no code, so it gives the name.
export function unitTitle(n: Pick<InventoryNode, "name" | "code">): string {
  const code = (n.code ?? "").trim();
  return code !== "" ? code : n.name;
}

// unitOpen is THE rule for "this unit can be chosen": a unit, open (it has room for one more
// permit), and not retired.
export function unitOpen(n: InventoryNode): boolean {
  return n.kind === "unit" && n.status === "open" && n.active;
}

const permitsWord = (n: number) => `${n} permit${n === 1 ? "" : "s"}`;

// roomText says how much a node still sells, in the words of the admin lists. A place that
// holds one permit is "Open" or "Taken". A shared place says its room ("4 of 10 open"), or
// "No limit" with the permits it holds. A group sums its places.
export function roomText(n: Pick<InventoryNode, "kind" | "status" | "capacity" | "unlimited" | "heldCount" | "openCount" | "totalCount">): string {
  if (n.kind === "unit") {
    if (n.unlimited) return `No limit · ${permitsWord(n.heldCount)}`;
    if (n.capacity > 1) return `${Math.max(n.capacity - n.heldCount, 0)} of ${n.capacity} open`;
    return n.status === "taken" ? "Taken" : "Open";
  }
  if (!n.unlimited) return `${n.openCount} of ${n.totalCount} open`;
  if (n.totalCount === 0) return `No limit · ${permitsWord(n.heldCount)}`;
  return `${n.openCount} of ${n.totalCount} open, and a location with no limit`;
}

export type TraitFilter = Record<string, string | number | boolean>;

// unitMatches reports whether a unit's traits match every value in the filter. A number
// filter matches the same number, also when the stored value is a numeric string.
export function unitMatches(unit: InventoryNode, filter: TraitFilter): boolean {
  for (const [key, want] of Object.entries(filter)) {
    const have = unit.traits?.[key];
    if (have === undefined || have === null) return false;
    if (typeof want === "number") {
      if (Number(have) !== want) return false;
    } else if (typeof want === "boolean") {
      if (have !== want && String(have) !== String(want)) return false;
    } else if (String(have) !== want) {
      return false;
    }
  }
  return true;
}

// countsUnder counts, for every node, the ACTIVE units at or under it that match the filter:
// `open` (status open) and `total`. A retired group retires everything under it.
export function countsUnder(nodes: InventoryNode[], filter: TraitFilter): Map<string, { open: number; total: number }> {
  const counts = new Map<string, { open: number; total: number }>();
  for (const n of nodes) counts.set(n.id, { open: 0, total: 0 });
  for (const unit of nodes) {
    if (unit.kind !== "unit" || !unitMatches(unit, filter)) continue;
    const chain = pathTo(nodes, unit.id);
    if (chain.some((n) => !n.active)) continue;
    const open = unitOpen(unit);
    for (const n of chain) {
      const c = counts.get(n.id);
      if (!c) continue;
      c.total++;
      if (open) c.open++;
    }
  }
  return counts;
}

// filterableTraits returns the trait defs a filter row can offer for a set of roots. With one
// root, it is that root's defs. With more roots (the permit-type level), it is only the keys
// that EVERY root defines with the same type; select options are joined.
export function filterableTraits(defs: InventoryTraitDef[], rootIds: string[]): InventoryTraitDef[] {
  const roots = [...new Set(rootIds)];
  if (roots.length === 0) return [];
  const perRoot = roots.map((r) => defs.filter((d) => d.rootId === r));
  const out: InventoryTraitDef[] = [];
  for (const first of [...perRoot[0]].sort((a, b) => a.position - b.position)) {
    const matches = perRoot.map((list) => list.find((d) => d.key === first.key && d.fieldType === first.fieldType));
    if (matches.some((m) => !m)) continue;
    const options = [...new Set(matches.flatMap((m) => m!.options ?? []))];
    out.push({ ...first, options });
  }
  return out;
}

// heldUnder counts the units at or under a node that a permit holds now (the admin read
// sends `heldCount`, and `holder` on a taken unit that holds one permit), whatever permit type holds it. The permit-type builder uses it to warn before a type
// stops selling from a node.
export function heldUnder(nodes: InventoryNode[], nodeId: string): number {
  let n = 0;
  for (const unit of nodes) {
    if (unit.kind !== "unit" || !(unit.holder || unit.heldCount > 0)) continue;
    if (pathTo(nodes, unit.id).some((p) => p.id === nodeId)) n++;
  }
  return n;
}

// typesForUnit returns the permit types that sell a unit. A type sells every unit under one
// of its linked nodes, so it sells the unit when it links the unit or a group above it.
export function typesForUnit<T extends { nodeIds: string[] }>(nodes: InventoryNode[], types: T[], unitId: string): T[] {
  const path = new Set(pathTo(nodes, unitId).map((n) => n.id));
  return types.filter((t) => t.nodeIds.some((id) => path.has(id)));
}

// --- GPS: own point, inheritance, and the "missing" rule ---------------------------------
//
// A node's EFFECTIVE GPS is its own point, else the point of the nearest ancestor group that
// shares its location (sharesLocation) and has its own point. A place a map can draw is
// "located"; one with no effective GPS (and, for a group, no placed place beneath it) is
// "missing".

// ownPoint is the node's OWN map point [lng, lat], or null. markerPoint is the surface of the
// node's own shape when it has one; for a group with no own shape it is the centroid of the
// places within, which is NOT the node's own point — so an own point exists only with own geom.
export function ownPoint(n: Pick<InventoryNode, "geom" | "markerPoint">): [number, number] | null {
  if (!n.geom) return null;
  const mp = n.markerPoint;
  return mp && mp.length >= 2 ? [mp[0], mp[1]] : null;
}

// isAreaGeom tells whether a node's own shape is a polygon (an area) rather than a point.
export function isAreaGeom(geom: InventoryNode["geom"]): boolean {
  const t = (geom as { type?: string } | null | undefined)?.type ?? "";
  return /polygon/i.test(t);
}

export type EffectiveGps = { point: [number, number]; source: "own" | "inherited"; fromId?: string; fromName?: string };

// effectiveGps resolves a node's GPS: its own point, else the nearest ancestor that shares its
// location and has its own point. null when neither.
export function effectiveGps(node: InventoryNode, nodes: InventoryNode[]): EffectiveGps | null {
  const own = ownPoint(node);
  if (own) return { point: own, source: "own" };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let cur = node.parentId ? byId.get(node.parentId) : undefined;
  while (cur) {
    if (cur.sharesLocation) {
      const p = ownPoint(cur);
      if (p) return { point: p, source: "inherited", fromId: cur.id, fromName: cur.name };
    }
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return null;
}

// gpsMissing tells whether a node has no location to show on the map. A unit is missing when
// it has no effective GPS. A group is missing only when it has no marker of its own, no place
// beneath it is placed (markerPoint covers both), and it inherits none — so a dock whose slips
// are all placed never nags, but an empty kayak location does.
export function gpsMissing(node: InventoryNode, nodes: InventoryNode[]): boolean {
  if (node.kind === "unit") return effectiveGps(node, nodes) === null;
  if (node.markerPoint && node.markerPoint.length >= 2) return false;
  return effectiveGps(node, nodes) === null;
}

// canShareLocation tells whether a node may share its GPS with the places beneath it: a group
// that has its own point.
export function canShareLocation(node: Pick<InventoryNode, "kind" | "geom" | "markerPoint">): boolean {
  return node.kind === "group" && ownPoint(node) !== null;
}

// gpsText is the coordinate line the detail pane shows near the map. note explains an inherited
// or area or derived point. 42.0506, -70.1831 reads latitude, then longitude.
export function gpsText(node: InventoryNode, nodes: InventoryNode[]): { text: string; note?: string } {
  const fmt = ([lng, lat]: [number, number]) => `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  const eff = effectiveGps(node, nodes);
  if (eff) {
    if (eff.source === "inherited") return { text: fmt(eff.point), note: `inherited from ${eff.fromName}` };
    return { text: fmt(eff.point), note: isAreaGeom(node.geom) ? "area center" : undefined };
  }
  if (node.markerPoint && node.markerPoint.length >= 2) {
    return { text: fmt([node.markerPoint[0], node.markerPoint[1]]), note: "from the spots within" };
  }
  return { text: "No map point yet" };
}
