import type { InventoryNode, InventoryTraitDef } from "@harbor/core";
import type { DynField } from "../ui/DynamicField";
import { pathTo } from "./tree";

// Pure helpers for the admin inventory builder.

// subtreeIds returns the ids of the node and every node under it.
export function subtreeIds(nodes: InventoryNode[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of nodes) {
      if (n.parentId && out.has(n.parentId) && !out.has(n.id)) {
        out.add(n.id);
        grew = true;
      }
    }
  }
  return out;
}

// retiredByAncestor reports whether a node is retired through a retired ancestor (the node
// itself may still be active).
export function retiredByAncestor(nodes: InventoryNode[], id: string): boolean {
  return pathTo(nodes, id)
    .slice(0, -1)
    .some((n) => !n.active);
}

// heldUnitsUnder returns the units at or under the node that hold a permit.
export function heldUnitsUnder(nodes: InventoryNode[], id: string): InventoryNode[] {
  const ids = subtreeIds(nodes, id);
  return nodes.filter((n) => ids.has(n.id) && n.kind === "unit" && (n.holder || n.heldCount > 0));
}

// moveTargets returns the groups a node can move under: every active group of the tree except
// the node itself, the groups under it, and its current parent. A retired group (or one under a
// retired group) is left out.
export function moveTargets(nodes: InventoryNode[], node: InventoryNode): InventoryNode[] {
  const own = subtreeIds(nodes, node.id);
  return nodes.filter(
    (n) => n.kind === "group" && !own.has(n.id) && n.id !== node.parentId && n.active && !retiredByAncestor(nodes, n.id),
  );
}

// traitKey makes a trait key from a label: lowercase letters, digits and "_".
export function traitKey(label: string): string {
  return label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// traitField turns a trait def into the field that DynamicField renders. No trait is required.
export function traitField(def: InventoryTraitDef): DynField {
  return { key: def.key, label: def.label, type: def.fieldType, options: def.options };
}

// traitsForSave turns the form values into the traits the server stores: a number field
// becomes a number, and an empty value is left out. A boolean that is false is left out when
// the saved value was unset, so ticking a box and clearing it again changes nothing.
export function traitsForSave(
  defs: InventoryTraitDef[],
  values: Record<string, unknown>,
  saved: Record<string, unknown> = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of defs) {
    const v = values[d.key];
    if (v === undefined || v === null || v === "") continue;
    if (d.fieldType === "number") {
      const n = Number(v);
      if (!Number.isNaN(n)) out[d.key] = n;
    } else if (d.fieldType === "boolean") {
      const on = v === true || v === "true";
      if (!on && (saved[d.key] === undefined || saved[d.key] === null)) continue;
      out[d.key] = on;
    } else {
      out[d.key] = String(v);
    }
  }
  return out;
}

export type ShapeKind = "point" | "area";

// shapeKind names a node's shape: a point, an area (a polygon or a multipolygon), or none.
export function shapeKind(geom: unknown): ShapeKind | null {
  const t = (geom as { type?: string } | null | undefined)?.type;
  if (t === "Point") return "point";
  if (t === "Polygon" || t === "MultiPolygon") return "area";
  return null;
}

// multiPart reports whether an area has more than one ring: several polygons, or a polygon
// with holes. The map editor drags only one outer ring, so it must not load such a shape (a
// save would drop the other parts).
export function multiPart(geom: unknown): boolean {
  const g = geom as { type?: string; coordinates?: unknown[] } | null | undefined;
  if (!g || !Array.isArray(g.coordinates)) return false;
  if (g.type === "Polygon") return g.coordinates.length > 1;
  if (g.type === "MultiPolygon") {
    return g.coordinates.length > 1 || g.coordinates.some((p) => Array.isArray(p) && p.length > 1);
  }
  return false;
}

// topRetiredAncestor returns the highest retired ancestor of a node, or undefined. That one
// must be restored first.
export function topRetiredAncestor(nodes: InventoryNode[], id: string): InventoryNode | undefined {
  return pathTo(nodes, id)
    .slice(0, -1)
    .find((n) => !n.active);
}

// nextCode returns the code after the highest numeric code in the list, with the same width:
// "240" → "241", "0097" → "0098". A code with a letter is not numeric. No numeric code → "".
export function nextCode(nodes: Pick<InventoryNode, "code">[]): string {
  let best: string | null = null;
  for (const n of nodes) {
    const c = (n.code ?? "").trim();
    if (!/^\d+$/.test(c)) continue;
    if (best === null || BigInt(c) > BigInt(best) || (BigInt(c) === BigInt(best) && c.length > best.length)) best = c;
  }
  return best === null ? "" : codeAfter(best, 1);
}

// codeAfter returns the code `steps` numbers after a digits-only code, with the same width
// ("0097", 3 → "0100"). A code that is not digits only gives "".
export function codeAfter(code: string, steps: number): string {
  const c = code.trim();
  if (!/^\d+$/.test(c) || !Number.isInteger(steps) || steps < 0) return "";
  return (BigInt(c) + BigInt(steps)).toString().padStart(c.length, "0");
}

// CodeRow is the part of an "Add units" row that sets its codes.
export type CodeRow = { codeStart: string; count: number };

// codeRange gives the first and last code number of a row, or null when the row has no
// digits-only first code or no valid count.
function codeRange(r: CodeRow): [bigint, bigint] | null {
  const c = r.codeStart.trim();
  if (!/^\d+$/.test(c) || !Number.isInteger(r.count) || r.count < 1) return null;
  const lo = BigInt(c);
  return [lo, lo + BigInt(r.count - 1)];
}

// rowForCode returns the index of the row whose codes include the code, or -1.
export function rowForCode(rows: CodeRow[], code: string): number {
  const c = code.trim();
  if (!/^\d+$/.test(c)) return -1;
  const n = BigInt(c);
  return rows.findIndex((r) => {
    const range = codeRange(r);
    return range !== null && n >= range[0] && n <= range[1];
  });
}

// overlappingRows returns, for each row whose codes overlap an EARLIER row's codes, the index
// of that earlier row. Two rows must not make the same code.
export function overlappingRows(rows: CodeRow[]): Map<number, number> {
  const out = new Map<number, number>();
  const ranges = rows.map(codeRange);
  ranges.forEach((b, i) => {
    if (!b) return;
    const j = ranges.findIndex((a, k) => k < i && a !== null && a[0] <= b[1] && b[0] <= a[1]);
    if (j >= 0) out.set(i, j);
  });
  return out;
}

// codePreview lists the codes a row makes: every code when there are 4 or fewer
// ("241 · 242 · 243"), else the first and the last ("241 … 250"). A row with no
// digits-only first code or no valid count gives "".
export function codePreview(codeStart: string, count: number): string {
  const first = codeAfter(codeStart, 0);
  if (first === "" || !Number.isInteger(count) || count < 1) return "";
  if (count <= 4) return Array.from({ length: count }, (_, i) => codeAfter(codeStart, i)).join(" · ");
  return `${first} … ${codeAfter(codeStart, count - 1)}`;
}

// ChainRow is the part of an "Add places" row that the code chain reads and writes.
// codeEdited is true when the person typed the first code of the row.
export type ChainRow = { codeStart: string; count: string; codeEdited: boolean };

// chainCodes makes each row whose first code the person did not type continue from the row
// above it ("241", 10 → "251"). The first row and the typed rows stay as they are. A row above
// with no digits-only code or no valid count leaves the row as it is.
export function chainCodes<T extends ChainRow>(rows: T[]): T[] {
  const out = rows.slice();
  for (let i = 1; i < out.length; i++) {
    if (out[i].codeEdited) continue;
    const prev = out[i - 1];
    const c = Number(prev.count);
    const next = Number.isInteger(c) && c >= 1 ? codeAfter(prev.codeStart, c) : "";
    if (next !== "" && next !== out[i].codeStart) out[i] = { ...out[i], codeStart: next };
  }
  return out;
}

// CapacityValue is the "permits this place holds" field as the person sets it.
export type CapacityValue = { mode: "one" | "number" | "unlimited"; count: string };

// capacityOf reads the field's value from a place.
export function capacityOf(n: Pick<InventoryNode, "capacity" | "unlimited">): CapacityValue {
  if (n.unlimited) return { mode: "unlimited", count: "" };
  return n.capacity > 1 ? { mode: "number", count: String(n.capacity) } : { mode: "one", count: "" };
}

// capacityBody is what the API takes for a quantity, or the words of what is wrong with it.
export function capacityBody(v: CapacityValue): { capacity?: number; unlimited?: boolean; error?: string } {
  if (v.mode === "unlimited") return { unlimited: true };
  if (v.mode === "one") return { capacity: 1, unlimited: false };
  const n = Number(v.count);
  if (v.count.trim() === "" || !Number.isInteger(n) || n < 1) return { error: "Enter a number of 1 or more, or choose No limit." };
  return { capacity: n, unlimited: false };
}

// sameCapacity reports whether two values give the same quantity.
export function sameCapacity(a: CapacityValue, b: CapacityValue): boolean {
  return JSON.stringify(capacityBody(a)) === JSON.stringify(capacityBody(b));
}
