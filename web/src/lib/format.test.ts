import { describe, it, expect } from "vitest";
import { money, dollarsToCents, centsToDollars, periodLabel, PERIODS } from "./format";

describe("money", () => {
  it("formats a positive cent amount with two decimal places", () => {
    expect(money(12345)).toBe("$123.45");
  });

  it("formats zero as $0.00", () => {
    expect(money(0)).toBe("$0.00");
  });
});

describe("dollarsToCents", () => {
  it("converts a dollar string to integer cents", () => {
    expect(dollarsToCents("123.45")).toBe(12345);
  });

  it("converts zero", () => {
    expect(dollarsToCents("0")).toBe(0);
  });
});

describe("centsToDollars", () => {
  it("converts integer cents to a dollar string", () => {
    expect(centsToDollars(12345)).toBe("123.45");
  });
});

describe("periodLabel", () => {
  it("returns the label for a known period", () => {
    const label = PERIODS.find(([v]) => v === "seasonal")?.[1];
    expect(periodLabel("seasonal")).toBe(label);
  });

  it("falls back to the raw value for an unknown period", () => {
    expect(periodLabel("bogus")).toBe("bogus");
  });
});
