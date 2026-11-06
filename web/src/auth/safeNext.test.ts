import { describe, it, expect } from "vitest";
import { leavesRootRouter, safeNext } from "./safeNext";

describe("safeNext", () => {
  it("keeps a same-app path and refuses others", () => {
    expect(safeNext("/permits/PV-1")).toBe("/permits/PV-1");
    expect(safeNext("//evil.com")).toBe("/");
    expect(safeNext("https://evil.com")).toBe("/");
    expect(safeNext(null)).toBe("/");
  });
});

describe("leavesRootRouter", () => {
  it("is true only for a path that names a town", () => {
    expect(leavesRootRouter("/provincetown/admin")).toBe(true);
    expect(leavesRootRouter("/admin/municipalities")).toBe(false);
    expect(leavesRootRouter("/")).toBe(false);
  });
});
