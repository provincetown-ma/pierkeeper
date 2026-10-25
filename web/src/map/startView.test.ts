import { describe, it, expect } from "vitest";
import { startView, DEFAULT_CENTER, DEFAULT_ZOOM, FOCUS_ZOOM } from "./startView";

describe("startView", () => {
  it("uses the harbor's center and zoom", () => {
    expect(startView({ centerLng: -70.18, centerLat: 42.05, defaultZoom: 14 })).toEqual({ center: [-70.18, 42.05], zoom: 14 });
  });

  it("falls back to the default center and zoom", () => {
    expect(startView(null)).toEqual({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM });
    expect(startView({ centerLng: null, centerLat: 42 })).toEqual({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM });
  });

  it("starts at the focus point, at least at FOCUS_ZOOM", () => {
    expect(startView({ centerLng: -70, centerLat: 42, defaultZoom: 12 }, { lng: -70.1, lat: 42.1 })).toEqual({ center: [-70.1, 42.1], zoom: FOCUS_ZOOM });
    // A harbor that already starts closer keeps its zoom.
    expect(startView({ defaultZoom: 17 }, { lng: -70.1, lat: 42.1 }).zoom).toBe(17);
  });
});
