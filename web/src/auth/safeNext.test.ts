import { describe, it, expect } from "vitest";
import { authPageHref, leavesRootRouter, rootAuthHref, safeNext } from "./safeNext";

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

describe("rootAuthHref", () => {
  it("sends a town page to the root with the town in next", () => {
    expect(rootAuthHref("login", "", "/provincetown")).toBe("/login?next=%2Fprovincetown%2F");
    expect(rootAuthHref("login", "?next=%2Finvoices%2Finv-9", "/provincetown")).toBe("/login?next=%2Fprovincetown%2Finvoices%2Finv-9");
    expect(rootAuthHref("login", "?next=%2Fgloucester%2Fapply", "/provincetown")).toBe("/login?next=%2Fgloucester%2Fapply");
    expect(rootAuthHref("login", "?next=%2F%2Fevil.com", "/provincetown")).toBe("/login?next=%2Fprovincetown%2F");
    expect(rootAuthHref("login", "?next=https%3A%2F%2Fevil.com", "/provincetown")).toBe("/login?next=%2Fprovincetown%2F");
    expect(rootAuthHref("set-password", "?token=abc", "/provincetown")).toBe("/set-password?token=abc&next=%2Fprovincetown%2F");
  });
});

describe("authPageHref", () => {
  it("is the root sign-in page with the page of the town in next", () => {
    expect(authPageHref("login", "/provincetown/permits/PV-1?tab=docs")).toBe("/login?next=%2Fprovincetown%2Fpermits%2FPV-1%3Ftab%3Ddocs");
    expect(authPageHref("register", "/provincetown/")).toBe("/register?next=%2Fprovincetown%2F");
  });
});
