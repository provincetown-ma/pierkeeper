import { describe, it, expect } from "vitest";
import { FEATURE_STYLES, selectModeFlags, DEPTH_RAMP, depthRampGradient } from "./featureStyles";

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

describe("depth ramp", () => {
  it("runs warm (shallow) → blue (deep)", () => {
    expect(DEPTH_RAMP[0]).toBe("#d73027"); // shallow = warm red (server RdYlBu stop 1)
    expect(DEPTH_RAMP[DEPTH_RAMP.length - 1]).toBe("#313695"); // deep = dark blue (server stop 5)
  });
  it("builds a left-to-right CSS gradient from the ramp stops", () => {
    const g = depthRampGradient();
    expect(g).toMatch(/^linear-gradient\(to right,/);
    for (const stop of DEPTH_RAMP) expect(g).toContain(stop);
  });
});
