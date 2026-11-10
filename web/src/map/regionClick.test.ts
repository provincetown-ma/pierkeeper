import { describe, it, expect } from "vitest";
import { townPrefix, prefixSlug, whichTown, REGION_CLICK_NAMES } from "./regionClick";
import { layerId } from "./harborLayers";

// whichTown: a click on the one map names the town that was hit. Pure, so tested here;
// HarborMap.test.tsx checks the wiring.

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

const fill = (slug?: string) => ({ layer: { id: "towns-fill" }, properties: slug ? { slug, name: slug } : { name: "Wellfleet" } });

describe("whichTown", () => {
  it("opens the linked town whose boundary holds the click, whatever else is under it", () => {
    expect(whichTown([fill("truro")], "provincetown")).toEqual({ inCurrent: false, switchTo: "truro", switchName: "truro", card: null });
    // A mooring, an inventory dot and approved water of Truro under the click change nothing.
    for (const name of REGION_CLICK_NAMES) {
      expect(whichTown([hit("truro", name, { id: "x" }), fill("truro")], "provincetown").switchTo).toBe("truro");
    }
  });

  it("opens the town of a harbor layer when no boundary is in the hits", () => {
    expect(whichTown([hit("truro", "moorings-pt", { id: "m" })], "provincetown").switchTo).toBe("truro");
    expect(whichTown([hit("provincetown", "moorings-pt")], "provincetown").switchTo).toBeNull();
  });

  it("leaves the click to the current town inside its boundary", () => {
    expect(whichTown([fill("provincetown"), fill("truro")], "provincetown")).toEqual({ inCurrent: true, switchTo: null, switchName: "", card: null });
    expect(whichTown([fill("provincetown"), hit("truro", "moorings-pt")], "provincetown").switchTo).toBeNull();
  });

  it("opens the town on the root map, where there is no current town", () => {
    expect(whichTown([fill("truro")], null).switchTo).toBe("truro");
  });

  it("gives the card of a town that does not use HarborMaster", () => {
    expect(whichTown([fill()], "provincetown")).toEqual({ inCurrent: false, switchTo: null, switchName: "", card: { name: "Wellfleet" } });
    expect(whichTown([], "provincetown")).toEqual({ inCurrent: false, switchTo: null, switchName: "", card: null });
  });
});
