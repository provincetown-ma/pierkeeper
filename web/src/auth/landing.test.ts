import { describe, it, expect } from "vitest";
import { landingFor } from "./landing";
import type { MembershipList } from "./AuthProvider";

const identity = { displayName: "Sam", email: "sam@x.test" };
const town = (slug: string, role: "admin" | "user", hasActivity = false) => ({ tenantId: `id-${slug}`, slug, name: slug, role, hasActivity });
const list = (municipalities: MembershipList["municipalities"], isPlatformAdmin = false): MembershipList => ({ identity, municipalities, isPlatformAdmin });

describe("landingFor (the landing at sign-in)", () => {
  it("sends a super admin to the platform console, also with town admin grants", () => {
    expect(landingFor(list([], true))).toBe("/console/authorities");
    expect(landingFor(list([town("provincetown", "admin")], true))).toBe("/console/authorities");
    expect(landingFor(list([town("provincetown", "admin"), town("truro", "admin")], true))).toBe("/console/authorities");
  });

  it("sends an admin of exactly one town to the queue of that town", () => {
    expect(landingFor(list([town("provincetown", "admin"), town("truro", "user")]))).toBe("/provincetown/console/permits?tab=queue");
  });

  it("sends an admin of two or more towns to the root chart, even with activity in one town", () => {
    expect(landingFor(list([town("provincetown", "admin"), town("gloucester", "admin")]))).toBe("/");
    expect(landingFor(list([town("provincetown", "admin", true), town("gloucester", "admin")]))).toBe("/");
  });

  it("sends a person with activity in exactly one town to that town", () => {
    expect(landingFor(list([town("provincetown", "user", true), town("truro", "user")]))).toBe("/provincetown");
  });

  it("does not count a town with no activity and no grant", () => {
    expect(landingFor(list([town("provincetown", "user")]))).toBe("/");
  });

  it("sends everyone else to the map at the root", () => {
    expect(landingFor(list([]))).toBe("/");
    expect(landingFor(list([town("provincetown", "user", true), town("truro", "user", true)]))).toBe("/");
  });
});
