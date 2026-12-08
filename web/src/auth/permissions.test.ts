import { describe, it, expect } from "vitest";
import { can, isTownAdmin } from "./permissions";
import { defaultMe } from "../test/server";

describe("isTownAdmin and can", () => {
  it("gives a superuser standing town-admin access inside a town, and nothing at apex", () => {
    const saInTown = { ...defaultMe, role: "", isPlatformAdmin: true, permissions: [] };
    expect(isTownAdmin(saInTown)).toBe(true);
    expect(can(saInTown, "sales.record")).toBe(true);

    const saAtApex = { ...defaultMe, realm: "platform" as const, role: "", isPlatformAdmin: true, permissions: [] };
    expect(isTownAdmin(saAtApex)).toBe(false);
    expect(can(saAtApex, "sales.record")).toBe(false);
  });

  it("is true for the admin role or a superuser in a town", () => {
    expect(isTownAdmin({ ...defaultMe, role: "admin", isPlatformAdmin: false })).toBe(true);
    expect(isTownAdmin({ ...defaultMe, role: "user", isPlatformAdmin: true })).toBe(true);
    expect(isTownAdmin({ ...defaultMe, role: "user", isPlatformAdmin: false })).toBe(false);
    expect(isTownAdmin(null)).toBe(false);
    expect(isTownAdmin(undefined)).toBe(false);
  });

  it("gives a town admin only the permissions the server lists, and grants superusers all permissions in a town", () => {
    const admin = { ...defaultMe, role: "admin", permissions: ["sales.record"] };
    expect(can(admin, "sales.record")).toBe(true);
    expect(can(admin, "messages.send")).toBe(false);
    expect(can({ ...admin, isPlatformAdmin: true, permissions: [] }, "sales.record")).toBe(true);
    expect(can(null, "sales.record")).toBe(false);
  });
});
