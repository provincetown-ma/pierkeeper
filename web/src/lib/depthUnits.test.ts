import { describe, it, expect } from "vitest";
import { depthUnitOf, metersToUnit, unitToMeters, formatDepth } from "./depthUnits";

describe("depthUnits", () => {
  it("coerces a settings value to a unit, defaulting to feet", () => {
    expect(depthUnitOf("m")).toBe("m");
    expect(depthUnitOf("ft")).toBe("ft");
    expect(depthUnitOf(null)).toBe("ft");
    expect(depthUnitOf(undefined)).toBe("ft");
    expect(depthUnitOf("bogus")).toBe("ft");
  });

  it("converts meters to feet (and identity for meters)", () => {
    expect(metersToUnit(1.5, "ft")).toBeCloseTo(4.92126, 4);
    expect(metersToUnit(1.5, "m")).toBe(1.5);
  });

  it("converts a unit value back to meters and round-trips", () => {
    expect(unitToMeters(4.92126, "ft")).toBeCloseTo(1.5, 4);
    expect(unitToMeters(1.5, "m")).toBe(1.5);
    expect(unitToMeters(metersToUnit(0.5, "ft"), "ft")).toBeCloseTo(0.5, 6);
  });

  it("formats a depth with its unit suffix", () => {
    expect(formatDepth(1.5, "ft")).toBe("4.9 ft");
    expect(formatDepth(1.5, "m")).toBe("1.5 m");
    expect(formatDepth(2, "ft", 0)).toBe("7 ft");
  });
});
