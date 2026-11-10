import { useState } from "react";
import type { InventoryNode, InventoryTraitDef } from "@harbor/core";
import { buildTree, gpsMissing, unitTitle, type TreeNode } from "./tree";
import { retiredByAncestor } from "./admin";
import { InventoryNodeActions, type ActionStep } from "./InventoryNodeActions";

// InventoryTreeList is the left half of the inventory builder: the whole tree, expandable,
// retired nodes included. A row click selects the node. The "GPS missing" flag selects the
// node and starts placing its point. A group row shows "+ Add places"
// (the root shows "+ Add location"), and an empty group says so with the same action. The
// "⋯" button opens the rarer actions.
export function InventoryTreeList({
  nodes,
  rootId,
  traitDefs,
  selectedId,
  brand,
  onSelect,
  onPlace,
  onChanged,
  onDeleted,
}: {
  nodes: InventoryNode[];
  rootId: string;
  traitDefs?: InventoryTraitDef[];
  selectedId: string;
  brand: string;
  onSelect: (id: string) => void;
  // The "GPS missing" flag: select the node and start placing its point on the map.
  onPlace: (id: string) => void;
  onChanged: (selectId?: string) => void;
  onDeleted: (node: InventoryNode) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // panel is the open action panel: the node and the step it opened on.
  const [panel, setPanel] = useState<{ id: string; step: ActionStep } | null>(null);
  const open = (id: string, step: ActionStep) =>
    setPanel((p) => (p && p.id === id && p.step === step ? null : { id, step }));

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function row(n: TreeNode, depth: number) {
    const expanded = !collapsed.has(n.id);
    const isRoot = n.id === rootId;
    // The visible add action: a location under the root, places under any other group.
    const add: { step: ActionStep; text: string; label: string } | null =
      n.kind !== "group"
        ? null
        : isRoot
          ? { step: "addGroup", text: "+ Add location", label: `Add location to ${n.name}` }
          : { step: "addUnits", text: "+ Add places", label: `Add places to ${n.name}` };
    const panelOpen = panel?.id === n.id;
    const retired = !n.active || retiredByAncestor(nodes, n.id);
    const selected = n.id === selectedId;
    let detail: string;
    if (n.kind === "group") detail = `${n.openCount} of ${n.totalCount} open`;
    else if (n.holder) detail = `Taken · ${n.holder.name}`;
    else detail = n.status === "taken" ? "Taken" : "Open";
    return (
      <li key={n.id}>
        <div
          className={`flex items-center gap-1 rounded-sm px-1 py-0.5 ${selected ? "bg-slate-100" : "hover:bg-slate-50"}`}
          style={{ paddingLeft: `${depth * 1.25 + 0.25}rem` }}
        >
          {n.kind === "group" && n.children.length > 0 ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={`${expanded ? "Collapse" : "Expand"} ${n.name}`}
              onClick={() => toggle(n.id)}
              className="w-5 text-slate-400 hover:text-slate-700"
            >
              {expanded ? "▾" : "▸"}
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
            {!n.active && <span className="shrink-0 rounded-sm bg-slate-100 px-1 text-xs text-slate-500">Retired</span>}
          </button>
          {gpsMissing(n, nodes) && (
            <button
              type="button"
              aria-label={`GPS missing for ${n.name}. Click, then click the map to place it.`}
              title="No GPS location. Click, then click the map to place it."
              onClick={() => onPlace(n.id)}
              className="shrink-0 whitespace-nowrap rounded-sm bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800 hover:bg-amber-200"
            >
              ⚑ GPS missing
            </button>
          )}
          {add && (
            <button
              type="button"
              aria-label={add.label}
              aria-expanded={panelOpen && panel?.step === add.step}
              onClick={() => open(n.id, add.step)}
              className="shrink-0 whitespace-nowrap rounded-sm border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              {add.text}
            </button>
          )}
          <button
            type="button"
            aria-label={`More actions for ${n.name}`}
            title={`More actions for ${n.name}`}
            aria-expanded={panelOpen && panel?.step === "menu"}
            onClick={() => open(n.id, "menu")}
            className="shrink-0 rounded-sm border border-slate-200 bg-white px-1.5 leading-5 text-slate-500 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-800"
          >
            ⋯
          </button>
        </div>
        {panelOpen && panel && (
          <div className="my-1" style={{ paddingLeft: `${depth * 0.5 + 0.25}rem` }}>
            <InventoryNodeActions
              key={panel.step}
              node={n}
              nodes={nodes}
              isRoot={isRoot}
              traitDefs={traitDefs}
              initialStep={panel.step}
              onClose={() => setPanel(null)}
              onChanged={onChanged}
              onDeleted={onDeleted}
            />
          </div>
        )}
        {add && n.children.length === 0 && !panelOpen && (
          <p className="py-0.5 text-xs text-slate-500" style={{ paddingLeft: `${(depth + 1) * 1.25 + 1.5}rem` }}>
            {isRoot ? "No locations yet" : "No places yet"} ·{" "}
            <button type="button" onClick={() => open(n.id, add.step)} className="font-medium text-slate-700 underline hover:text-slate-900">
              {add.text}
            </button>
          </p>
        )}
        {n.kind === "group" && expanded && n.children.length > 0 && <ul>{n.children.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  }

  return (
    <ul aria-label="Inventory tree" className="rounded-xl border bg-white p-2">
      {buildTree(nodes).map((n) => row(n, 0))}
    </ul>
  );
}
