import { describe, expect, it } from "vitest";
import { suggestTownSlug } from "./townSlug";

describe("suggestTownSlug", () => {
  it("prefers the server suggestedSlug when present", () => {
    expect(suggestTownSlug("Rutland", "VT", "rutland-city-vt")).toBe("rutland-city-vt");
    expect(suggestTownSlug("Provincetown", "MA", "provincetown-ma")).toBe("provincetown-ma");
    expect(suggestTownSlug("Truro", "MA", "  ")).toBe("truro-ma");
  });

  it("falls back to town-st and strips apostrophes and punctuation", () => {
    expect(suggestTownSlug("Provincetown", "MA")).toBe("provincetown-ma");
    expect(suggestTownSlug("Oak Bluffs", "MA")).toBe("oak-bluffs-ma");
    expect(suggestTownSlug("St. Albans", "VT")).toBe("st-albans-vt");
    expect(suggestTownSlug("Hart's Location", "NH")).toBe("harts-location-nh");
    expect(suggestTownSlug("Hale\u2019s", "ME")).toBe("hales-me");
  });

  it("handles reserved segments without state and avoids double state suffixes", () => {
    expect(suggestTownSlug("New", "NH")).toBe("new-nh");
    expect(suggestTownSlug("Harbor", "ME")).toBe("harbor-me");
    expect(suggestTownSlug("About", undefined)).toBe("about-town");
  });

  it("handles empty or punctuation-only names and enforces the 80-character limit", () => {
    expect(suggestTownSlug("---", "RI")).toBe("ri");
    expect(suggestTownSlug("---")).toBe("town");
    const longSlug = suggestTownSlug("a".repeat(90), "MA");
    expect(longSlug).toHaveLength(80);
    expect(longSlug.endsWith("-ma")).toBe(true);
  });
});
