import { describe, it, expect } from "vitest";
import type { InventoryNode, InventoryTraitDef } from "@harbor/core";
import { chainCodes, codeAfter, codePreview, heldUnitsUnder, nextCode, overlappingRows, rowForCode, moveTargets, multiPart, retiredByAncestor, shapeKind, subtreeIds, topRetiredAncestor, traitKey, traitsForSave } from "./admin";

const n = (id: string, parentId: string | null, kind: "group" | "unit", o: Partial<InventoryNode> = {}): InventoryNode => ({
  id,
  parentId,
  rootId: "r",
  kind,
  name: id,
  code: "",
  slug: "",
  position: 0,
  active: true,
  traits: {},
  openCount: 0,
  totalCount: 0,
  sharesLocation: false,
  capacity: 1,
  unlimited: false,
  heldCount: 0,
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

  it("offers move targets outside the node's own subtree, not its current parent, and not retired", () => {
    expect(moveTargets(nodes, nodes[3]).map((x) => x.id)).toEqual([]);
    expect(moveTargets(nodes, nodes[4]).map((x) => x.id)).toEqual(["r"]);
    expect(moveTargets(nodes, nodes[2]).map((x) => x.id)).toEqual(["r", "b", "b1"]);
  });

  it("finds the top retired ancestor", () => {
    expect(topRetiredAncestor(nodes, "a1")?.id).toBe("a");
    expect(topRetiredAncestor(nodes, "b1")).toBeUndefined();
  });

  it("names shapes and spots areas with several parts", () => {
    const ring = [[0, 0], [1, 0], [1, 1], [0, 0]];
    expect(shapeKind({ type: "Point", coordinates: [0, 0] })).toBe("point");
    expect(shapeKind({ type: "MultiPolygon", coordinates: [[ring]] })).toBe("area");
    expect(shapeKind(null)).toBeNull();
    expect(multiPart({ type: "Polygon", coordinates: [ring] })).toBe(false);
    expect(multiPart({ type: "Polygon", coordinates: [ring, ring] })).toBe(true);
    expect(multiPart({ type: "MultiPolygon", coordinates: [[ring]] })).toBe(false);
    expect(multiPart({ type: "MultiPolygon", coordinates: [[ring], [ring]] })).toBe(true);
    expect(multiPart({ type: "MultiPolygon", coordinates: [[ring, ring]] })).toBe(true);
  });

  it("makes trait keys and the traits to save", () => {
    expect(traitKey(" Max boat length (ft) ")).toBe("max_boat_length_ft");
    const defs: InventoryTraitDef[] = [
      { rootId: "r", key: "len", label: "Len", fieldType: "number", options: [], position: 0 },
      { rootId: "r", key: "roof", label: "Roof", fieldType: "boolean", options: [], position: 1 },
      { rootId: "r", key: "note", label: "Note", fieldType: "text", options: [], position: 2 },
    ];
    expect(traitsForSave(defs, { len: "14", roof: false, note: "", extra: "x" }, { roof: false })).toEqual({ len: 14, roof: false });
    // A false box whose saved value was unset is left out, so ticking and clearing it is no change.
    expect(traitsForSave(defs, { len: 14, roof: false }, { len: 14 })).toEqual({ len: 14 });
    expect(traitsForSave(defs, { roof: true }, {})).toEqual({ roof: true });
  });
});

describe("nextCode / codeAfter", () => {
  it("gives the code after the highest numeric code and keeps the width", () => {
    expect(nextCode([{ code: "240" }, { code: "7" }, { code: "A12" }, { code: "" }])).toBe("241");
    expect(nextCode([{ code: "0097" }, { code: "0012" }])).toBe("0098");
    expect(nextCode([{ code: "N. Floating 3" }, { code: "" }])).toBe("");
    expect(nextCode([])).toBe("");
  });
  it("steps a code forward", () => {
    expect(codeAfter("0097", 3)).toBe("0100");
    expect(codeAfter("99", 1)).toBe("100");
    expect(codeAfter("A1", 1)).toBe("");
  });
});

describe("rowForCode / overlappingRows", () => {
  const rows = [
    { codeStart: "0240", count: 4 }, // 0240–0243
    { codeStart: "", count: 3 },
    { codeStart: "0250", count: 2 }, // 0250–0251
  ];
  it("finds the row that makes a code", () => {
    expect(rowForCode(rows, "0242")).toBe(0);
    expect(rowForCode(rows, "0251")).toBe(2);
    expect(rowForCode(rows, "0245")).toBe(-1);
    expect(rowForCode(rows, "A1")).toBe(-1);
  });
  it("names the earlier row a row overlaps", () => {
    expect(overlappingRows(rows).size).toBe(0);
    expect([...overlappingRows([...rows, { codeStart: "243", count: 1 }])]).toEqual([[3, 0]]);
  });

  it("previews the codes of a row", () => {
    expect(codePreview("241", 3)).toBe("241 · 242 · 243");
    expect(codePreview("241", 4)).toBe("241 · 242 · 243 · 244");
    expect(codePreview("0241", 10)).toBe("0241 … 0250");
    expect(codePreview("", 3)).toBe("");
    expect(codePreview("24a", 3)).toBe("");
    expect(codePreview("241", 0)).toBe("");
  });

  it("chains the codes of the rows the person did not type", () => {
    const rows = chainCodes([
      { codeStart: "241", count: "5", codeEdited: false },
      { codeStart: "251", count: "3", codeEdited: false },
      { codeStart: "300", count: "2", codeEdited: true },
      { codeStart: "", count: "1", codeEdited: false },
    ]);
    expect(rows.map((r) => r.codeStart)).toEqual(["241", "246", "300", "302"]);
    // A row above with no code leaves the next row as it is.
    expect(chainCodes([{ codeStart: "", count: "5", codeEdited: false }, { codeStart: "9", count: "1", codeEdited: false }])[1].codeStart).toBe("9");
  });
});

describe("the quantity of a place", () => {
  it("reads, sends and compares the quantity", async () => {
    const { capacityBody, capacityOf, sameCapacity } = await import("./admin");
    expect(capacityOf({ capacity: 1, unlimited: false })).toEqual({ mode: "one", count: "" });
    expect(capacityOf({ capacity: 12, unlimited: false })).toEqual({ mode: "number", count: "12" });
    expect(capacityOf({ capacity: 0, unlimited: true })).toEqual({ mode: "unlimited", count: "" });
    expect(capacityBody({ mode: "one", count: "9" })).toEqual({ capacity: 1, unlimited: false });
    expect(capacityBody({ mode: "number", count: "12" })).toEqual({ capacity: 12, unlimited: false });
    expect(capacityBody({ mode: "unlimited", count: "12" })).toEqual({ unlimited: true });
    for (const bad of ["", "0", "1.5", "x"]) expect(capacityBody({ mode: "number", count: bad }).error).toMatch(/1 or more/);
    expect(sameCapacity({ mode: "number", count: "1" }, { mode: "one", count: "" })).toBe(true);
    expect(sameCapacity({ mode: "number", count: "2" }, { mode: "one", count: "" })).toBe(false);
  });

  it("heldUnitsUnder lists a shared place that holds permits", () => {
    const nodes = [n("g", null, "group"), n("s", "g", "unit", { heldCount: 3, unlimited: true }), n("free", "g", "unit")];
    expect(heldUnitsUnder(nodes, "g").map((x) => x.id)).toEqual(["s"]);
  });
});
