import { describe, expect, it } from "vitest";
import { suggestTownSlug } from "./townSlug";

describe("suggestTownSlug", () => {
  it("converts town names to lowercase hyphenated slugs", () => {
    expect(suggestTownSlug("Provincetown", "MA")).toBe("provincetown");
    expect(suggestTownSlug("Oak Bluffs", "MA")).toBe("oak-bluffs");
    expect(suggestTownSlug("St. Albans", "VT")).toBe("st-albans");
  });

  it("appends the state code when the town name matches a reserved path segment", () => {
    expect(suggestTownSlug("New", "NH")).toBe("new-nh");
    expect(suggestTownSlug("Harbor", "ME")).toBe("harbor-me");
    expect(suggestTownSlug("About", undefined)).toBe("about-town");
  });

  it("handles empty or punctuation-only names and enforces the 80-character limit", () => {
    expect(suggestTownSlug("---", "RI")).toBe("ri");
    expect(suggestTownSlug("---")).toBe("town");
    expect(suggestTownSlug("a".repeat(90), "MA")).toHaveLength(80);
  });
});
