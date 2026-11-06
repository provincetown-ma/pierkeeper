import { describe, it, expect, beforeEach } from "vitest";
import { loadLayerPrefs, saveLayerPref, layerVisible, layerPrefsKey } from "./layerPrefs";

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
    localStorage.setItem("harbor.mapLayerVisibility:provincetown", "{not json");
    const prefs = loadLayerPrefs();
    expect(prefs).toEqual({});
    expect(layerVisible(prefs, "moorings")).toBe(true);
  });
  it("uses the fallback only when nothing is saved", () => {
    expect(layerVisible({}, "available", false)).toBe(false);
    expect(layerVisible({ available: true }, "available", false)).toBe(true);
    expect(layerVisible({ available: false }, "available", true)).toBe(false);
  });

  // Every town is a path on one host, so the key carries the town (this project runs in
  // /provincetown/).
  it("saves the choices of a town under a key with the town slug", () => {
    saveLayerPref("depth", false);
    expect(JSON.parse(localStorage.getItem("harbor.mapLayerVisibility:provincetown")!)).toEqual({ depth: false });
    expect(localStorage.getItem("harbor.mapLayerVisibility")).toBeNull();
    expect(layerPrefsKey("glou")).toBe("harbor.mapLayerVisibility:glou");
    expect(layerPrefsKey(null)).toBe("harbor.mapLayerVisibility");
  });

  it("does not show the choices of another town", () => {
    localStorage.setItem("harbor.mapLayerVisibility:glou", JSON.stringify({ depth: false }));
    expect(layerVisible(loadLayerPrefs(), "depth")).toBe(true);
  });

  it("reads the old key without a town when the town has no choices yet", () => {
    localStorage.setItem("harbor.mapLayerVisibility", JSON.stringify({ eelgrass: false }));
    expect(layerVisible(loadLayerPrefs(), "eelgrass")).toBe(false);
    // The next save keeps the old choices under the key of the town.
    saveLayerPref("depth", false);
    expect(JSON.parse(localStorage.getItem("harbor.mapLayerVisibility:provincetown")!)).toEqual({ eelgrass: false, depth: false });
    // The key of the town now wins over the old key.
    localStorage.setItem("harbor.mapLayerVisibility", JSON.stringify({ eelgrass: true, moorings: false }));
    expect(loadLayerPrefs()).toEqual({ eelgrass: false, depth: false });
  });
});
