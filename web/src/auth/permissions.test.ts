import { describe, it, expect } from "vitest";
import { can, isTownAdmin } from "./permissions";
import { defaultMe } from "../test/server";

describe("isTownAdmin and can", () => {
  it("gives a super user with no admin grant nothing", () => {
    const sa = { ...defaultMe, role: "", isPlatformAdmin: true, permissions: [] };
    expect(isTownAdmin(sa)).toBe(false);
    expect(can(sa, "sales.record")).toBe(false);
  });

  it("is true only for the admin role", () => {
    expect(isTownAdmin({ ...defaultMe, role: "admin", isPlatformAdmin: false })).toBe(true);
    expect(isTownAdmin({ ...defaultMe, role: "user", isPlatformAdmin: true })).toBe(false);
    expect(isTownAdmin(null)).toBe(false);
    expect(isTownAdmin(undefined)).toBe(false);
  });

  it("gives an admin only the permissions the server lists", () => {
    const admin = { ...defaultMe, role: "admin", permissions: ["sales.record"] };
    expect(can(admin, "sales.record")).toBe(true);
    expect(can(admin, "messages.send")).toBe(false);
    expect(can({ ...admin, isPlatformAdmin: true, permissions: [] }, "sales.record")).toBe(false);
    expect(can(null, "sales.record")).toBe(false);
  });
});
