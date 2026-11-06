import { describe, it, expect } from "vitest";
import { landingFor } from "./landing";
import type { MembershipList } from "./AuthProvider";

const identity = { displayName: "Sam", email: "sam@x.test" };
const town = (slug: string, role: "admin" | "user") => ({ tenantId: `id-${slug}`, slug, name: slug, role, hasActivity: false });
const list = (municipalities: MembershipList["municipalities"], isPlatformAdmin = false): MembershipList => ({ identity, municipalities, isPlatformAdmin });

describe("landingFor (the landing at sign-in)", () => {
  it("sends a super admin to the platform console, also when the super admin is a member", () => {
    expect(landingFor(list([], true))).toBe("/admin/municipalities");
    expect(landingFor(list([town("provincetown", "admin")], true))).toBe("/admin/municipalities");
  });

  it("sends an admin of exactly one town to the queue of that town", () => {
    expect(landingFor(list([town("provincetown", "admin"), town("truro", "user")]))).toBe("/provincetown/admin/permits?tab=queue");
  });

  it("sends an admin of two or more towns to the list of municipalities", () => {
    expect(landingFor(list([town("provincetown", "admin"), town("gloucester", "admin")]))).toBe("/towns");
  });

  it("sends a person with exactly one town to that town", () => {
    expect(landingFor(list([town("provincetown", "user")]))).toBe("/provincetown");
  });

  it("sends everyone else to the map at the root", () => {
    expect(landingFor(list([]))).toBe("/");
    expect(landingFor(list([town("provincetown", "user"), town("truro", "user")]))).toBe("/");
  });
});
