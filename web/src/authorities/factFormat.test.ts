import { describe, it, expect } from "vitest";
import {
  formatCheckedDate,
  formatConfidence,
  formatFactValue,
  formatPhoneDisplay,
  formatQualifiers,
  researchStatusBadge,
  safeHttpUrl,
  sourceKindBadge,
  valuesEqual,
} from "./factFormat";

describe("factFormat helpers", () => {
  it("formats research status and source kind badges", () => {
    expect(researchStatusBadge("needs_review", 3)).toMatchObject({
      label: "Needs review · 3",
      glyphState: "asked_for",
    });
    expect(researchStatusBadge("needs_review", 0)).toMatchObject({
      label: "Needs review",
      glyphState: "asked_for",
    });
    expect(researchStatusBadge("source_changed")).toMatchObject({
      label: "Source changed",
      glyphState: "lapses_soon",
    });
    expect(researchStatusBadge("queued")).toMatchObject({
      label: "Queued",
      glyphState: "in_grace",
    });
    expect(researchStatusBadge("up_to_date")).toMatchObject({
      label: "Up to date",
      glyphState: "held",
    });
    expect(researchStatusBadge("not_researched")).toMatchObject({
      label: "Not researched",
      glyphState: "open",
    });
    expect(researchStatusBadge(null)).toMatchObject({
      label: "Not researched",
      glyphState: "open",
    });

    expect(sourceKindBadge("official").label).toBe("Official");
    expect(sourceKindBadge("official").className).toContain("bg-tideline-shoal");
    expect(sourceKindBadge("state").label).toBe("State");
    expect(sourceKindBadge("state").className).toContain("bg-tideline-paper");
    expect(sourceKindBadge("vendor_portal").label).toBe("Vendor portal via official page");
    expect(sourceKindBadge("vendor_portal").className).toContain("bg-tideline-fog");
  });

  it("sanitizes http/https URLs and rejects unsafe protocols", () => {
    expect(safeHttpUrl("https://example.gov/harbor")).toBe("https://example.gov/harbor");
    expect(safeHttpUrl("http://example.gov")).toBe("http://example.gov/");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("not a url")).toBeNull();
    expect(safeHttpUrl("   ")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });

  it("formats phone numbers and typed fact values", () => {
    expect(formatPhoneDisplay("+15083490320")).toBe("(508) 349-0320");
    expect(formatPhoneDisplay("5083490320")).toBe("(508) 349-0320");
    expect(formatPhoneDisplay("12345")).toBe("12345");

    expect(formatFactValue("text", null)).toBe("—");
    expect(formatFactValue("boolean", true)).toBe("Yes");
    expect(formatFactValue("boolean", false)).toBe("No");
    expect(formatFactValue("number", 42, "ft")).toBe("42 ft");
    expect(formatFactValue("number", "not-num")).toBe("not-num");
    expect(formatFactValue("phone", "5083490320")).toBe("(508) 349-0320");
    expect(formatFactValue("date_range", { start: "05-01", end: "10-31" })).toContain("May 1");
    expect(formatFactValue("date_range", { start: "2026-05-01", end: "2026-10-31" })).toContain("2026");
    expect(formatFactValue("date_range", "raw")).toBe('"raw"');
    expect(
      formatFactValue("rate", {
        amount_cents: 4500,
        period: "night",
        basis: "per_foot",
        base_length_ft: 20,
        overage_cents_per_ft: 500,
        minimum_cents: 6000,
      }),
    ).toBe("$45.00 / night (per ft) · over 20 ft: +$5.00/ft · min $60.00");
    expect(formatFactValue("rate", { bad: true })).toBe('{"bad":true}');
  });

  it("formats qualifiers, confidence, checked dates, and compares values", () => {
    expect(formatQualifiers(null)).toEqual([]);
    expect(
      formatQualifiers({
        residency: "resident",
        vessel_type: "sailboat",
        use: "recreational",
        min_length_ft: 18,
        max_length_ft: 30,
        location: "Inner Harbor",
      }),
    ).toEqual(["Resident", "Sailboat", "Recreational", "18–30 ft", "Inner Harbor"]);
    expect(formatQualifiers({ min_length_ft: 20 })).toEqual([">= 20 ft"]);
    expect(formatQualifiers({ max_length_ft: 40 })).toEqual(["<= 40 ft"]);

    expect(valuesEqual({ a: 1, b: [2, 3] }, { b: [2, 3], a: 1 })).toBe(true);
    expect(valuesEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(valuesEqual([1, 2], [1])).toBe(false);
    expect(valuesEqual("x", null)).toBe(false);
    expect(valuesEqual("x", "y")).toBe(false);

    expect(formatConfidence(0.924)).toBe("92%");
    expect(formatConfidence(null)).toBeNull();
    expect(formatCheckedDate("2026-12-09T10:00:00Z")).toContain("Dec");
    expect(formatCheckedDate("invalid-date")).toBe("");
    expect(formatCheckedDate("")).toBe("");
  });
});
