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
  return nodes.filter((n) => ids.has(n.id) && n.kind === "unit" && n.holder);
}

// moveTargets returns the groups a node can move under: every group of the tree except the
// node itself, the groups under it, and its current parent.
export function moveTargets(nodes: InventoryNode[], node: InventoryNode): InventoryNode[] {
  const own = subtreeIds(nodes, node.id);
  return nodes.filter((n) => n.kind === "group" && !own.has(n.id) && n.id !== node.parentId);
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
// becomes a number, and an empty value is left out.
export function traitsForSave(defs: InventoryTraitDef[], values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of defs) {
    const v = values[d.key];
    if (v === undefined || v === null || v === "") continue;
    if (d.fieldType === "number") {
      const n = Number(v);
      if (!Number.isNaN(n)) out[d.key] = n;
    } else if (d.fieldType === "boolean") {
      out[d.key] = v === true || v === "true";
    } else {
      out[d.key] = String(v);
    }
  }
  return out;
}
