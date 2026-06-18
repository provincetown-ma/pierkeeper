import { describe, it, expect, beforeEach } from "vitest";
import { loadDepthUnit, saveDepthUnit, metersToUnit, unitToMeters, formatDepth } from "./depthUnits";

describe("depthUnits", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to feet when nothing is saved", () => {
    expect(loadDepthUnit()).toBe("ft");
  });

  it("persists and round-trips the chosen unit", () => {
    saveDepthUnit("m");
    expect(loadDepthUnit()).toBe("m");
    saveDepthUnit("ft");
    expect(loadDepthUnit()).toBe("ft");
  });

  it("converts meters to feet (and identity for meters)", () => {
    expect(metersToUnit(1.5, "ft")).toBeCloseTo(4.92126, 4);
    expect(metersToUnit(1.5, "m")).toBe(1.5);
  });

  it("converts a unit value back to meters", () => {
    expect(unitToMeters(4.92126, "ft")).toBeCloseTo(1.5, 4);
    expect(unitToMeters(1.5, "m")).toBe(1.5);
  });

  it("round-trips meters → ft → meters", () => {
    expect(unitToMeters(metersToUnit(0.5, "ft"), "ft")).toBeCloseTo(0.5, 6);
  });

  it("formats a depth with its unit suffix", () => {
    expect(formatDepth(1.5, "ft")).toBe("4.9 ft");
    expect(formatDepth(1.5, "m")).toBe("1.5 m");
    expect(formatDepth(2, "ft", 0)).toBe("7 ft");
  });
});
