import { useState } from "react";
import type { InventoryNode, InventoryTree } from "@harbor/core";
import { InventoryTreeList } from "./InventoryTreeList";
import { InventoryNodePanel } from "./InventoryNodePanel";

// InventoryTreeEditor is the editor of one location and everything in it: the tree on the
// left (expand, select, and each row's actions) and the selected node on the right. It is the
// ONE editor: the location page and the Locations tab of a permit both use it. The caller
// keeps the selected node (the URL on the location page) and reloads the tree.
export function InventoryTreeEditor({
  tree,
  selectedId,
  brand,
  onSelect,
  onReload,
  onDeleted,
}: {
  tree: InventoryTree;
  // The selected node; an unknown or missing id selects the root.
  selectedId: string | null;
  brand: string;
  onSelect: (id: string) => void;
  // Reads the tree again; selectId is a node to select after the read.
  onReload: (selectId?: string) => void;
  onDeleted: (node: InventoryNode) => void;
}) {
  // The last click on a "GPS missing" flag: the node, and a count that makes each click new.
  // The panel starts placing a point only when that node is the selected one.
  const [place, setPlace] = useState({ id: "", n: 0 });
  const selected = tree.nodes.find((n) => n.id === selectedId) ?? tree.root;
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <InventoryTreeList
        nodes={tree.nodes}
        rootId={tree.root.id}
        traitDefs={tree.traitDefs}
        selectedId={selected.id}
        brand={brand}
        onSelect={onSelect}
        onPlace={(id) => {
          onSelect(id);
          setPlace((p) => ({ id, n: p.n + 1 }));
        }}
        onChanged={onReload}
        onDeleted={onDeleted}
      />
      <InventoryNodePanel
        node={selected}
        tree={tree}
        brand={brand}
        onSelect={onSelect}
        onChanged={() => onReload()}
        placeToken={place.id === selected.id ? place.n : 0}
      />
    </div>
  );
}
