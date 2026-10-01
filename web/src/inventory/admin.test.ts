import { describe, it, expect } from "vitest";
import type { InventoryNode, InventoryTraitDef } from "@harbor/core";
import { heldUnitsUnder, moveTargets, retiredByAncestor, subtreeIds, traitKey, traitsForSave } from "./admin";

const n = (id: string, parentId: string | null, kind: "group" | "unit", o: Partial<InventoryNode> = {}): InventoryNode => ({
  id,
  parentId,
  rootId: "r",
  kind,
  name: id,
  position: 0,
  active: true,
  traits: {},
  openCount: 0,
  totalCount: 0,
  ...o,
});

const nodes = [
  n("r", null, "group"),
  n("a", "r", "group", { active: false }),
  n("a1", "a", "unit", { holder: { permitId: "p", permitNumber: "1", name: "Jo" } }),
  n("b", "r", "group"),
  n("b1", "b", "group"),
];

describe("inventory admin helpers", () => {
  it("finds a subtree, held units and retirement through an ancestor", () => {
    expect([...subtreeIds(nodes, "a")].sort()).toEqual(["a", "a1"]);
    expect(heldUnitsUnder(nodes, "r").map((x) => x.id)).toEqual(["a1"]);
    expect(retiredByAncestor(nodes, "a1")).toBe(true);
    expect(retiredByAncestor(nodes, "a")).toBe(false);
  });

  it("offers move targets outside the node's own subtree and not its current parent", () => {
    expect(moveTargets(nodes, nodes[3]).map((x) => x.id)).toEqual(["a"]);
    expect(moveTargets(nodes, nodes[4]).map((x) => x.id)).toEqual(["r", "a"]);
  });

  it("makes trait keys and the traits to save", () => {
    expect(traitKey(" Max boat length (ft) ")).toBe("max_boat_length_ft");
    const defs: InventoryTraitDef[] = [
      { rootId: "r", key: "len", label: "Len", fieldType: "number", options: [], position: 0 },
      { rootId: "r", key: "roof", label: "Roof", fieldType: "boolean", options: [], position: 1 },
      { rootId: "r", key: "note", label: "Note", fieldType: "text", options: [], position: 2 },
    ];
    expect(traitsForSave(defs, { len: "14", roof: false, note: "", extra: "x" })).toEqual({ len: 14, roof: false });
  });
});
