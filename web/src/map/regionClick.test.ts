import { describe, it, expect } from "vitest";
import { townPrefix, prefixSlug, regionDestination, REGION_CLICK_NAMES } from "./regionClick";
import { layerId } from "./harborLayers";

// regionDestination: a click on another town's harbor on the root map names the page to open in
// that town. Pure, so tested here; HarborMap.test.tsx checks the wiring.

const at = { lng: -70.66, lat: 42.61 };
const hit = (slug: string, name: (typeof REGION_CLICK_NAMES)[number] | "harbor-line", properties: Record<string, unknown> = {}) => ({
  layer: { id: layerId(townPrefix(slug), name) },
  properties,
});

describe("townPrefix and prefixSlug", () => {
  it("builds and reads the prefix of another town", () => {
    expect(townPrefix("gloucester")).toBe("t:gloucester:");
    expect(prefixSlug("t:gloucester:moorings-pt")).toBe("gloucester");
    expect(prefixSlug("t:new-bedford:approved-fill")).toBe("new-bedford");
  });

  it("gives null for an id with no town prefix", () => {
    expect(prefixSlug("moorings-pt")).toBeNull();
    expect(prefixSlug("towns-fill")).toBeNull();
    expect(prefixSlug("t::moorings-pt")).toBeNull();
    expect(prefixSlug("t:Glou:moorings-pt")).toBeNull();
  });
});

describe("regionDestination", () => {
  it("opens the tree's page for a unit dot or a group marker", () => {
    expect(regionDestination([hit("glou", "inventory-units-pt", { id: "u1", treeSlug: "kayak-racks" })], at)).toEqual({ slug: "glou", path: "/inventory/kayak-racks" });
    expect(regionDestination([hit("glou", "inventory-groups-pt", { id: "g1", treeSlug: "kayak-racks" })], at)).toEqual({ slug: "glou", path: "/inventory/kayak-racks" });
  });

  it("opens What's available for a group with no tree slug", () => {
    expect(regionDestination([hit("glou", "inventory-groups-pt", { id: "g1", treeSlug: "" })], at)).toEqual({ slug: "glou", path: "/available" });
  });

  it("opens the town home on a mooring", () => {
    expect(regionDestination([hit("glou", "moorings-pt", { id: "m-7" })], at)).toEqual({ slug: "glou", path: "/?mooring=m-7" });
  });

  it("opens the town home at the point for approved water, with six decimals", () => {
    expect(regionDestination([hit("glou", "approved-fill")], { lng: -70.123456789, lat: 42.1 })).toEqual({
      slug: "glou",
      path: "/?lng=-70.123457&lat=42.100000",
    });
  });

  it("gives null for only a town fill, a layer of the own town, or a layer that does not answer", () => {
    expect(regionDestination([{ layer: { id: "towns-fill" }, properties: { slug: "glou" } }], at)).toBeNull();
    expect(regionDestination([{ layer: { id: layerId("", "moorings-pt") }, properties: { id: "m-1" } }], at)).toBeNull();
    expect(regionDestination([hit("glou", "harbor-line")], at)).toBeNull();
    expect(regionDestination([], at)).toBeNull();
  });

  it("takes a unit dot before a mooring, and a mooring before approved water", () => {
    const water = hit("glou", "approved-fill");
    const mooring = hit("glou", "moorings-pt", { id: "m-7" });
    const unit = hit("glou", "inventory-units-pt", { id: "u1", treeSlug: "kayak-racks" });
    expect(regionDestination([water, mooring, unit], at)).toEqual({ slug: "glou", path: "/inventory/kayak-racks" });
    expect(regionDestination([water, mooring], at)).toEqual({ slug: "glou", path: "/?mooring=m-7" });
  });

  it("encodes the mooring id and the tree slug", () => {
    expect(regionDestination([hit("glou", "moorings-pt", { id: "a b&c" })], at)).toEqual({ slug: "glou", path: "/?mooring=a%20b%26c" });
    expect(regionDestination([hit("glou", "inventory-units-pt", { treeSlug: "a/b" })], at)).toEqual({ slug: "glou", path: "/inventory/a%2Fb" });
  });
});
