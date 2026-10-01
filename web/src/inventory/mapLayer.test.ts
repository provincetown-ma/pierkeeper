import { describe, expect, it } from "vitest";
import type { AvailableInventory, InventoryNode } from "@harbor/core";
import { inventoryGroupFeatures, inventoryUnitFeatures, parseTypeIds, pointedNodes, topGroups, unitPoint } from "./mapLayer";
import { unitTitle } from "./tree";

function node(p: Partial<InventoryNode> & { id: string }): InventoryNode {
  return { parentId: null, rootId: "beach", kind: "group", name: p.id, code: "", position: 0, active: true, traits: {}, openCount: 0, totalCount: 0, ...p };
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

  it("carries the selling types and whether every unit has its own point", () => {
    const pt = (lng: number) => ({ type: "Point", coordinates: [lng, 42] });
    const pointed = [
      node({ id: "beach", name: "Town Beach", markerPoint: [-70, 42] }),
      node({ id: "u1", parentId: "beach", kind: "unit", geom: pt(-70.1) }),
      node({ id: "u2", parentId: "beach", kind: "unit", geom: pt(-70.2) }),
    ];
    const half = [...pointed.slice(0, 2), node({ id: "u2", parentId: "beach", kind: "unit" })];
    let fc = inventoryGroupFeatures([type("Kayak", pointed), type("Dinghy", pointed)]);
    expect(parseTypeIds(fc.features[0].properties?.typeIds)).toEqual(["Kayak", "Dinghy"]);
    expect(fc.features[0].properties?.pointed).toBe(true);
    fc = inventoryGroupFeatures([type("Kayak", half)]);
    expect(fc.features[0].properties?.pointed).toBe(false);
  });

  it("makes one dot per active unit with its own point, titled by its code", () => {
    const nodes = [
      node({ id: "beach" }),
      node({ id: "u1", parentId: "beach", kind: "unit", name: "Slot 1", code: "097", status: "open", geom: { type: "Point", coordinates: [-70.1, 42] } }),
      node({ id: "u2", parentId: "beach", kind: "unit", name: "Slot 2", code: "", status: "taken", geom: { type: "Point", coordinates: [-70.2, 42] } }),
      node({ id: "u3", parentId: "beach", kind: "unit", name: "Slot 3", status: "open" }), // no point
      node({ id: "u4", parentId: "beach", kind: "unit", name: "Slot 4", status: "open", active: false, geom: { type: "Point", coordinates: [-70.3, 42] } }),
      node({ id: "u5", parentId: "beach", kind: "unit", name: "Slot 5", geom: { type: "Polygon", coordinates: [] } }),
    ];
    const fc = inventoryUnitFeatures([type("Kayak", nodes), type("Dinghy", nodes.slice(0, 2))]);
    expect(fc.features.map((f) => f.properties)).toEqual([
      { id: "u1", code: "097", status: "open", typeIds: "Kayak,Dinghy" },
      { id: "u2", code: "Slot 2", status: "taken", typeIds: "Kayak" },
    ]);
    expect(fc.features[0].geometry.coordinates).toEqual([-70.1, 42]);
  });

  it("reads a unit's point, its title and the type list", () => {
    expect(unitPoint(node({ id: "u", geom: { type: "Point", coordinates: [1, 2] } }))).toEqual([1, 2]);
    expect(unitPoint(node({ id: "u", geom: null }))).toBeNull();
    expect(unitTitle({ name: "Slot 7", code: " 007 " })).toBe("007");
    expect(unitTitle({ name: "Slot 7", code: "" })).toBe("Slot 7");
    expect(parseTypeIds("")).toEqual([]);
    expect(parseTypeIds(undefined)).toEqual([]);
  });

  it("handles a 5000-unit tree in one pass", () => {
    // 50 racks of 100 units, all with a point, except one unit in rack 7.
    const nodes: InventoryNode[] = [node({ id: "beach", markerPoint: [-70, 42] })];
    for (let r = 0; r < 50; r++) {
      nodes.push(node({ id: `r${r}`, parentId: "beach" }));
      for (let u = 0; u < 100; u++) {
        const geom = r === 7 && u === 50 ? null : { type: "Point", coordinates: [-70 + u * 1e-5, 42 + r * 1e-5] };
        nodes.push(node({ id: `r${r}u${u}`, parentId: `r${r}`, kind: "unit", geom }));
      }
    }
    const ids = pointedNodes(nodes);
    expect(ids.has("r0")).toBe(true);
    expect(ids.has("r7")).toBe(false);
    expect(ids.has("beach")).toBe(false);
    expect(ids.has("r0u0")).toBe(true);
    const fc = inventoryGroupFeatures([type("Kayak rack", nodes)]);
    expect(fc.features[0].properties?.pointed).toBe(false);
    expect(inventoryUnitFeatures([type("Kayak rack", nodes)]).features).toHaveLength(4999);
  });
});
