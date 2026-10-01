import { useState } from "react";
import type { InventoryNode, InventoryTraitDef } from "@harbor/core";
import { buildTree, unitTitle, type TreeNode } from "./tree";
import { retiredByAncestor } from "./admin";
import { InventoryNodeActions } from "./InventoryNodeActions";

// InventoryTreeList is the left half of the inventory builder: the whole tree, expandable,
// retired nodes included. A row click selects the node; the "⋯" button opens its actions.
export function InventoryTreeList({
  nodes,
  rootId,
  traitDefs,
  selectedId,
  brand,
  onSelect,
  onChanged,
  onDeleted,
}: {
  nodes: InventoryNode[];
  rootId: string;
  traitDefs?: InventoryTraitDef[];
  selectedId: string;
  brand: string;
  onSelect: (id: string) => void;
  onChanged: (selectId?: string) => void;
  onDeleted: (node: InventoryNode) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function row(n: TreeNode, depth: number) {
    const open = !collapsed.has(n.id);
    const retired = !n.active || retiredByAncestor(nodes, n.id);
    const selected = n.id === selectedId;
    let detail: string;
    if (n.kind === "group") detail = `${n.openCount} of ${n.totalCount} open`;
    else if (n.holder) detail = `Taken · ${n.holder.name}`;
    else detail = n.status === "taken" ? "Taken" : "Open";
    return (
      <li key={n.id}>
        <div
          className={`flex items-center gap-1 rounded px-1 py-0.5 ${selected ? "bg-slate-100" : "hover:bg-slate-50"}`}
          style={{ paddingLeft: `${depth * 1.25 + 0.25}rem` }}
        >
          {n.kind === "group" && n.children.length > 0 ? (
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? "Collapse" : "Expand"} ${n.name}`}
              onClick={() => toggle(n.id)}
              className="w-5 text-slate-400 hover:text-slate-700"
            >
              {open ? "▾" : "▸"}
            </button>
          ) : (
            <span className="w-5" aria-hidden="true" />
          )}
          <button
            type="button"
            aria-current={selected ? "true" : undefined}
            onClick={() => onSelect(n.id)}
            className="flex min-w-0 flex-1 items-baseline gap-2 text-left text-sm"
          >
            <span
              className={`truncate ${n.kind === "group" ? "font-medium" : ""} ${retired ? "text-slate-400 line-through" : "text-slate-800"}`}
              style={selected && !retired ? { color: brand } : undefined}
            >
              {unitTitle(n)}
            </span>
            {unitTitle(n) !== n.name && <span className="shrink-0 truncate text-xs text-slate-400">{n.name}</span>}
            <span className="shrink-0 text-xs text-slate-500">{detail}</span>
            {!n.active && <span className="shrink-0 rounded bg-slate-100 px-1 text-xs text-slate-500">Retired</span>}
          </button>
          <button
            type="button"
            aria-label={`Actions for ${n.name}`}
            aria-expanded={menuFor === n.id}
            onClick={() => setMenuFor(menuFor === n.id ? null : n.id)}
            className="rounded px-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          >
            ⋯
          </button>
        </div>
        {menuFor === n.id && (
          <div className="my-1" style={{ paddingLeft: `${depth * 1.25 + 1.5}rem` }}>
            <InventoryNodeActions
              node={n}
              nodes={nodes}
              isRoot={n.id === rootId}
              traitDefs={traitDefs}
              onClose={() => setMenuFor(null)}
              onChanged={onChanged}
              onDeleted={onDeleted}
            />
          </div>
        )}
        {n.kind === "group" && open && n.children.length > 0 && <ul>{n.children.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  }

  return (
    <ul aria-label="Inventory tree" className="rounded-xl border bg-white p-2">
      {buildTree(nodes).map((n) => row(n, 0))}
    </ul>
  );
}
