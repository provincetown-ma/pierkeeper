import { describe, it, expect, beforeEach } from "vitest";
import { loadLayerPrefs, saveLayerPref, layerVisible } from "./layerPrefs";

describe("layerPrefs", () => {
  beforeEach(() => localStorage.clear());

  it("defaults every layer to visible when nothing is saved", () => {
    const prefs = loadLayerPrefs();
    expect(layerVisible(prefs, "mooring-blocks")).toBe(true);
    expect(layerVisible(prefs, "depth")).toBe(true);
  });

  it("persists a hidden choice and round-trips it", () => {
    saveLayerPref("mooring-blocks", false);
    const prefs = loadLayerPrefs();
    expect(layerVisible(prefs, "mooring-blocks")).toBe(false);
    // Other layers stay visible.
    expect(layerVisible(prefs, "depth")).toBe(true);
  });

  it("re-showing a layer overwrites the saved false", () => {
    saveLayerPref("depth", false);
    saveLayerPref("depth", true);
    expect(layerVisible(loadLayerPrefs(), "depth")).toBe(true);
  });

  it("tolerates corrupt storage by falling back to visible", () => {
    localStorage.setItem("harbor.mapLayerVisibility", "{not json");
    const prefs = loadLayerPrefs();
    expect(prefs).toEqual({});
    expect(layerVisible(prefs, "moorings")).toBe(true);
  });
  it("uses the fallback only when nothing is saved", () => {
    expect(layerVisible({}, "available", false)).toBe(false);
    expect(layerVisible({ available: true }, "available", false)).toBe(true);
    expect(layerVisible({ available: false }, "available", true)).toBe(false);
  });
});
