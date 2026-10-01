import { describe, expect, it } from "vitest";
import type { AvailableInventory, InventoryNode } from "@harbor/core";
import { inventoryGroupFeatures, topGroups } from "./mapLayer";

function node(p: Partial<InventoryNode> & { id: string }): InventoryNode {
  return { parentId: null, rootId: "beach", kind: "group", name: p.id, position: 0, active: true, traits: {}, openCount: 0, totalCount: 0, ...p };
}
function type(name: string, nodes: InventoryNode[]): AvailableInventory {
  return { permitTypeId: name, permitTypeName: name, slug: name.toLowerCase(), traitDefs: [], nodes };
}

describe("inventory map layer", () => {
  it("uses the root, or the top of a single linked branch", () => {
    const full = [node({ id: "beach" }), node({ id: "r1", parentId: "beach" }), node({ id: "r2", parentId: "beach" })];
    expect(topGroups(full).map((n) => n.id)).toEqual(["beach"]);
    const pruned = [node({ id: "beach" }), node({ id: "r1", parentId: "beach" }), node({ id: "u", parentId: "r1", kind: "unit" })];
    expect(topGroups(pruned).map((n) => n.id)).toEqual(["r1"]);
  });

  it("makes one labeled point per top group with a marker point", () => {
    const fc = inventoryGroupFeatures([
      type("Kayak rack", [node({ id: "beach", name: "Town Beach", markerPoint: [-70, 42], openCount: 3 })]),
      type("Shed", [node({ id: "yard", name: "Yard", openCount: 1 })]), // no marker point
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].geometry.coordinates).toEqual([-70, 42]);
    expect(fc.features[0].properties).toMatchObject({ id: "beach", label: "Town Beach · 3 open", open: 3 });
  });

  it("names each type when two types share a group", () => {
    const fc = inventoryGroupFeatures([
      type("Kayak rack", [node({ id: "beach", name: "Town Beach", markerPoint: [-70, 42], openCount: 3 })]),
      type("Dinghy", [node({ id: "beach", name: "Town Beach", markerPoint: [-70, 42], openCount: 2 })]),
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].properties?.label).toBe("Town Beach · Kayak rack 3 open · Dinghy 2 open");
  });
});
