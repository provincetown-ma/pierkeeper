import { describe, expect, it } from "vitest";
import type { InventoryNode, InventoryTraitDef } from "@harbor/core";
import { buildTree, childrenOf, countsUnder, filterableTraits, heldUnder, pathLabel, pathTo, unitMatches, unitOpen } from "./tree";

function node(p: Partial<InventoryNode> & { id: string }): InventoryNode {
  return {
    parentId: null, rootId: "beach", kind: "unit", name: p.id, code: "", slug: "", position: 0, active: true,
    traits: {}, openCount: 0, totalCount: 0, ...p,
  };
}

const nodes: InventoryNode[] = [
  node({ id: "beach", kind: "group", name: "Town Beach" }),
  node({ id: "r2", parentId: "beach", kind: "group", name: "Rack 2", position: 1 }),
  node({ id: "r1", parentId: "beach", kind: "group", name: "Rack 1", position: 0 }),
  node({ id: "s10", parentId: "r1", name: "Slot 10", status: "open", traits: { level: "ground" } }),
  node({ id: "s2", parentId: "r1", name: "Slot 2", status: "taken", traits: { level: "ground" } }),
  node({ id: "s3", parentId: "r1", name: "Slot 3", status: "open", traits: { level: "top" } }),
  node({ id: "s4", parentId: "r2", name: "Slot 4", status: "open", traits: { level: "ground", width: 2 } }),
  node({ id: "s5", parentId: "r2", name: "Slot 5", status: "open", active: false, traits: { level: "ground" } }),
];

describe("inventory tree helpers", () => {
  it("lists children by position then name, numbers as numbers", () => {
    expect(childrenOf(nodes, "beach").map((n) => n.id)).toEqual(["r1", "r2"]);
    expect(childrenOf(nodes, "r1").map((n) => n.name)).toEqual(["Slot 2", "Slot 3", "Slot 10"]);
    expect(childrenOf(nodes, null).map((n) => n.id)).toEqual(["beach"]);
  });

  it("treats a node whose parent is missing as top level", () => {
    expect(childrenOf(nodes.filter((n) => n.id !== "beach"), null).map((n) => n.id)).toEqual(["r1", "r2"]);
  });

  it("builds a nested tree", () => {
    const tree = buildTree(nodes);
    expect(tree).toHaveLength(1);
    expect(tree[0].children.map((c) => c.id)).toEqual(["r1", "r2"]);
    expect(tree[0].children[0].children).toHaveLength(3);
  });

  it("finds the path and its label", () => {
    expect(pathTo(nodes, "s3").map((n) => n.id)).toEqual(["beach", "r1", "s3"]);
    expect(pathLabel(nodes, "s3")).toBe("Town Beach › Rack 1 › Slot 3");
    expect(pathTo(nodes, "nope")).toEqual([]);
  });

  it("calls a unit open only when it is an open, active unit", () => {
    expect(unitOpen(nodes.find((n) => n.id === "s3")!)).toBe(true);
    expect(unitOpen(nodes.find((n) => n.id === "s2")!)).toBe(false); // taken
    expect(unitOpen(nodes.find((n) => n.id === "s5")!)).toBe(false); // retired
    expect(unitOpen(nodes.find((n) => n.id === "r1")!)).toBe(false); // a group
  });

  it("matches traits", () => {
    const s4 = nodes.find((n) => n.id === "s4")!;
    expect(unitMatches(s4, {})).toBe(true);
    expect(unitMatches(s4, { level: "ground" })).toBe(true);
    expect(unitMatches(s4, { level: "top" })).toBe(false);
    expect(unitMatches(s4, { width: 2 })).toBe(true);
    expect(unitMatches(s4, { color: "red" })).toBe(false);
    expect(unitMatches(node({ id: "x", traits: { covered: true } }), { covered: true })).toBe(true);
    expect(unitMatches(node({ id: "x", traits: { covered: false } }), { covered: true })).toBe(false);
  });

  it("counts open and total active units, under a filter", () => {
    const all = countsUnder(nodes, {});
    expect(all.get("beach")).toEqual({ open: 3, total: 4 });
    expect(all.get("r1")).toEqual({ open: 2, total: 3 });
    expect(all.get("r2")).toEqual({ open: 1, total: 1 }); // s5 is retired
    expect(all.get("s2")).toEqual({ open: 0, total: 1 });
    const ground = countsUnder(nodes, { level: "ground" });
    expect(ground.get("r1")).toEqual({ open: 1, total: 2 });
    expect(ground.get("beach")).toEqual({ open: 2, total: 3 });
  });

  it("does not count units under a retired group", () => {
    const retired = nodes.map((n) => (n.id === "r1" ? { ...n, active: false } : n));
    expect(countsUnder(retired, {}).get("beach")).toEqual({ open: 1, total: 1 });
  });

  it("offers only the traits every root defines with the same type", () => {
    const def = (rootId: string, key: string, fieldType: InventoryTraitDef["fieldType"], options: string[] = [], position = 0): InventoryTraitDef =>
      ({ rootId, key, label: key, fieldType, options, position });
    const defs = [
      def("a", "level", "select", ["ground", "top"], 0),
      def("a", "width", "number", [], 1),
      def("a", "covered", "boolean", [], 2),
      def("b", "level", "select", ["ground", "middle"]),
      def("b", "width", "text"),
    ];
    expect(filterableTraits(defs, ["a"]).map((d) => d.key)).toEqual(["level", "width", "covered"]);
    const both = filterableTraits(defs, ["a", "b"]);
    expect(both.map((d) => d.key)).toEqual(["level"]);
    expect(both[0].options).toEqual(["ground", "top", "middle"]);
    expect(filterableTraits(defs, [])).toEqual([]);
  });

  it("counts the held units at or under a node", () => {
    const holder = { permitId: "p1", permitNumber: "K-1", name: "Ann" };
    const held = nodes.map((n) => (n.id === "s2" ? { ...n, holder } : n));
    expect(heldUnder(held, "beach")).toBe(1);
    expect(heldUnder(held, "r1")).toBe(1);
    expect(heldUnder(held, "s2")).toBe(1);
    expect(heldUnder(held, "r2")).toBe(0);
  });
});
