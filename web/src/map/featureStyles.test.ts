import { describe, it, expect } from "vitest";
import { FEATURE_STYLES, selectModeFlags } from "./featureStyles";

describe("FEATURE_STYLES", () => {
  it("restricted is red with a translucent fill", () => {
    expect(FEATURE_STYLES.restricted.color).toBe("#dc2626");
    expect(FEATURE_STYLES.restricted.fillOpacity).toBe(0.3);
  });
  it("mooring-field is green, dashed, thin fill", () => {
    expect(FEATURE_STYLES["mooring-field"].color).toBe("#16a34a");
    expect(FEATURE_STYLES["mooring-field"].lineDash).toEqual([2, 2]);
    expect(FEATURE_STYLES["mooring-field"].fillOpacity).toBe(0.08);
  });
});

describe("selectModeFlags", () => {
  it("polygon flags allow vertex drag, draggable midpoints, and vertex delete", () => {
    const f = selectModeFlags("polygon");
    expect(f.polygon?.feature?.draggable).toBe(true);
    expect(f.polygon?.feature?.coordinates?.midpoints?.draggable).toBe(true);
    expect(f.polygon?.feature?.coordinates?.deletable).toBe(true);
  });
  it("point flags allow whole-feature drag (keyed under 'point')", () => {
    const f = selectModeFlags("point");
    expect(f.point?.feature?.draggable).toBe(true);
  });
});
