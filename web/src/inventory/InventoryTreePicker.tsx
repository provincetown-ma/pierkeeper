import { useState } from "react";
import type { InventoryNode, InventoryTree } from "@harbor/core";
import { buildTree, heldUnder, pathTo, type TreeNode } from "./tree";
import { fieldBorder } from "../lib/formErrors";

// InventoryTreePicker is the "Sells from" checkbox tree of the permit-type builder. A
// checked node sells every unit at or under it, so a node under a checked node shows as
// checked and locked. `savedIds` are the nodes the type sold from when the page loaded:
// when one of them is unchecked and permits hold units under it, the picker says that
// those permits stay valid and this type stops selling the rest. The admin tree does not
// say which permit type holds a unit, so the count covers permits of every type.
export function InventoryTreePicker({
  id,
  trees,
  selected,
  savedIds,
  error,
  onChange,
}: {
  id: string;
  trees: InventoryTree[];
  selected: string[];
  savedIds: string[];
  error?: string;
  onChange: (ids: string[]) => void;
}) {
  const nodes: InventoryNode[] = trees.flatMap((t) => t.nodes);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const chosen = new Set(selected);
  // A root starts open; every other group starts closed.
  const [open, setOpen] = useState<Set<string>>(() => new Set(trees.map((t) => t.root.id)));

  // coveredBy returns the checked ancestor that already sells this node, if any.
  const coveredBy = (nodeId: string): InventoryNode | undefined =>
    pathTo(nodes, nodeId).slice(0, -1).find((a) => chosen.has(a.id));

  function toggle(nodeId: string, checked: boolean) {
    if (!checked) {
      onChange(selected.filter((s) => s !== nodeId));
      return;
    }
    // Checking a node replaces the checked nodes under it: the node sells them already.
    const keep = selected.filter((s) => !pathTo(nodes, s).some((a) => a.id === nodeId));
    onChange([...keep, nodeId]);
  }

  function toggleOpen(nodeId: string) {
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  // The saved nodes that are no longer sold and that permits still hold units under.
  const stopped = savedIds
    .filter((s) => !chosen.has(s) && byId.has(s) && !coveredBy(s))
    .map((s) => ({ node: byId.get(s)!, held: heldUnder(nodes, s) }))
    .filter((x) => x.held > 0);

  function row(n: TreeNode, depth: number) {
    const cover = coveredBy(n.id);
    const isOpen = open.has(n.id);
    const detail =
      n.kind === "group" ? `${n.openCount} of ${n.totalCount} open` : n.holder ? `Taken · ${n.holder.name}` : n.status === "taken" ? "Taken" : "Open";
    return (
      <li key={n.id}>
        <div className="flex items-center gap-1 py-0.5" style={{ paddingLeft: `${depth * 1.25}rem` }}>
          {n.children.length > 0 ? (
            <button
              type="button"
              aria-expanded={isOpen}
              aria-label={`${isOpen ? "Collapse" : "Expand"} ${n.name}`}
              onClick={() => toggleOpen(n.id)}
              className="w-5 text-slate-400 hover:text-slate-700"
            >
              {isOpen ? "▾" : "▸"}
            </button>
          ) : (
            <span className="w-5" aria-hidden="true" />
          )}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={chosen.has(n.id) || !!cover}
              disabled={!!cover}
              onChange={(e) => toggle(n.id, e.target.checked)}
            />
            <span className={`${n.kind === "group" ? "font-medium" : ""} ${n.active ? "text-slate-800" : "text-slate-400 line-through"}`}>
              {n.name}
            </span>
          </label>
          <span className="text-xs text-slate-500">{detail}</span>
          {!n.active && <span className="rounded-sm bg-slate-100 px-1 text-xs text-slate-500">Retired</span>}
          {cover && <span className="text-xs text-slate-400">Included with {cover.name}</span>}
        </div>
        {n.children.length > 0 && isOpen && <ul>{n.children.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  }

  // Saved ids that no tree holds any more (the node was deleted). Each gets a row so the
  // admin can remove it; the picker never sends an id it cannot show.
  const missing = selected.filter((s) => !byId.has(s));

  return (
    <div id={id} tabIndex={-1} className={`rounded-lg border p-3 ${fieldBorder(error)}`}>
      <span className="block text-sm text-slate-600 mb-2">Sells from</span>
      {trees.length === 0 ? (
        <p className="text-sm text-slate-500">
          There is no inventory yet. Add places under Setup → Inventory first.
        </p>
      ) : (
        <ul>{trees.flatMap((t) => buildTree(t.nodes)).map((n) => row(n, 0))}</ul>
      )}
      {missing.length > 0 && (
        <ul className="mt-2 space-y-1">
          {missing.map((m) => (
            <li key={m} className="flex items-center gap-2 text-sm text-amber-700">
              <span>A place that no longer exists</span>
              <button
                type="button"
                onClick={() => onChange(selected.filter((s) => s !== m))}
                className="text-xs text-red-600 hover:underline"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {stopped.map(({ node, held }) => (
        <p key={node.id} role="status" className="mt-2 text-xs text-amber-700">
          {held === 1
            ? `1 place under ${node.name} is held by an active permit. It stays valid; this permit type stops selling the rest.`
            : `${held} places under ${node.name} are held by active permits. They stay valid; this permit type stops selling the rest.`}
        </p>
      ))}
    </div>
  );
}
