import { describe, it, expect } from "vitest";
import { tenantSlugFromPath, basePathFor } from "./base";

describe("tenantSlugFromPath", () => {
  it("reads the first segment when it is a town", () => {
    expect(tenantSlugFromPath("/provincetown")).toBe("provincetown");
    expect(tenantSlugFromPath("/provincetown/")).toBe("provincetown");
    expect(tenantSlugFromPath("/provincetown/console/harbor")).toBe("provincetown");
    expect(tenantSlugFromPath("/provincetown/admin/harbor")).toBe("provincetown");
    expect(tenantSlugFromPath("/well-fleet/apply")).toBe("well-fleet");
  });
  it("is null at the root and on a reserved page", () => {
    for (const p of ["/", "", "/login", "/console/authorities", "/console/municipalities", "/admin/municipalities", "/api/v1/map", "/assets/x.js"]) {
      expect(tenantSlugFromPath(p)).toBeNull();
    }
  });
  it("is null when the segment is not a slug", () => {
    expect(tenantSlugFromPath("/Provincetown")).toBeNull();
    expect(tenantSlugFromPath("/a%20b")).toBeNull();
  });
  it("builds the base path", () => {
    expect(basePathFor("/provincetown/apply")).toBe("/provincetown");
    expect(basePathFor("/login")).toBe("");
  });
});
