import { describe, it, expect } from "vitest";
import {
  formatDecimalDegrees,
  formatDegreesDecimalMinutes,
  formatPointerCoords,
  normalizeLat,
  normalizeLng,
} from "./coordsFormat";

describe("coordsFormat", () => {
  it("formats Provincetown coordinates in decimal degrees and degrees with decimal minutes", () => {
    expect(formatDecimalDegrees(42.05123, -70.18456)).toBe("42.05123, -70.18456");
    expect(formatDegreesDecimalMinutes(42.05123, -70.18456)).toBe("42° 03.074' N, 70° 11.074' W");
    expect(formatPointerCoords(42.05123, -70.18456)).toEqual({
      dd: "42.05123, -70.18456",
      ddm: "42° 03.074' N, 70° 11.074' W",
      clipboard: "42.05123, -70.18456\n42° 03.074' N, 70° 11.074' W",
    });
  });

  it("formats southern and eastern hemispheres", () => {
    expect(formatDecimalDegrees(-33.86882, 151.20929)).toBe("-33.86882, 151.20929");
    expect(formatDegreesDecimalMinutes(-33.86882, 151.20929)).toBe("33° 52.129' S, 151° 12.557' E");
  });

  it("carries 59.9999' rounding cleanly to degree + 1 and 00.000'", () => {
    // 41.999995° = 41° 59.9997' -> rounds to 42° 00.000' N (never 41° 60.000' N)
    expect(formatDegreesDecimalMinutes(41.999995, -70.999995)).toBe("42° 00.000' N, 71° 00.000' W");
    expect(formatDegreesDecimalMinutes(0.999999, 0.999999)).toBe("1° 00.000' N, 1° 00.000' E");
  });

  it("normalizes zero and tiny negative values without -0.00000 or S/W sign", () => {
    expect(formatDecimalDegrees(0, -0)).toBe("0.00000, 0.00000");
    expect(formatDecimalDegrees(-0.000001, -0.000001)).toBe("0.00000, 0.00000");
    expect(formatDegreesDecimalMinutes(-0.000001, -0.000001)).toBe("0° 00.000' N, 0° 00.000' E");
  });

  it("clamps latitude and wraps out-of-range longitude", () => {
    expect(normalizeLat(95)).toBe(90);
    expect(normalizeLat(-95)).toBe(-90);
    expect(normalizeLng(180)).toBe(180);
    expect(normalizeLng(-180)).toBe(-180);
    expect(normalizeLng(190)).toBe(-170);
    expect(normalizeLng(-190)).toBe(170);
    expect(normalizeLng(360)).toBe(0);
    expect(normalizeLng(540)).toBe(180);
    expect(normalizeLng(-540)).toBe(-180);
    expect(formatDecimalDegrees(92, 190)).toBe("90.00000, -170.00000");
  });

  it("returns null for non-finite coordinates", () => {
    expect(formatPointerCoords(Number.NaN, -70)).toBeNull();
    expect(formatPointerCoords(42, Number.POSITIVE_INFINITY)).toBeNull();
  });
});
