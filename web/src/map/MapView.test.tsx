import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { MapData } from "./useMapData";

// MapLibre can't render in jsdom (convention #17 carve-out). Stub it to a fake map that
// fires the "load" handler synchronously and records layer-toggle controls, so we can
// exercise the React legend + the toggle-control mounting (the DOM-testable surface). The
// actual tile/source/layer rendering is the carve-out.
const toggleControls: HTMLElement[] = [];
vi.mock("maplibre-gl", () => {
  class FakeMap {
    on(ev: string, cb: () => void) { if (ev === "load") cb(); }
    addControl(ctrl: { onAdd: () => HTMLElement }) {
      const el = ctrl.onAdd?.();
      if (el) toggleControls.push(el);
    }
    addSource() {}
    addLayer() {}
    getSource() { return undefined; }
    getLayer() { return undefined; }
    getCanvas() { return { style: {} }; }
    getCenter() { return { lng: 0, lat: 0 }; }
    setLayoutProperty() {}
    setPaintProperty() {}
    queryRenderedFeatures() { return []; }
    remove() {}
  }
  return { default: { Map: FakeMap, NavigationControl: class {}, Marker: class {}, Popup: class {} } };
});
vi.mock("./basemap", () => ({ osmStyle: {}, addSatelliteToggle: () => {} }));

import { MapView, DepthReadout } from "./MapView";

const baseSettings: MapData["settings"] = {
  defaultZoom: 12,
  defaultReservedRadiusM: 15,
  ownershipVisibility: "occupancy_only",
};

const emptyFC = { type: "FeatureCollection", features: [] };
function withSurvey(extra?: Partial<MapData["settings"]>): MapData {
  return {
    settings: { ...baseSettings, hasDepthSurvey: true, depthRange: { minM: 0.8, maxM: 12.3 }, ...extra },
    restrictedAreas: emptyFC, moorings: emptyFC, mooringFields: emptyFC,
  };
}

describe("MapView depth legend + layer toggles", () => {
  beforeEach(() => { toggleControls.length = 0; });

  it("renders the depth legend (range labels) when a survey exists and Depth is on", async () => {
    render(<MapView data={withSurvey()} brand="#0f172a" />);
    // The legend is identified by its unique range labels (the "Depth at low tide" phrase is
    // now shared with the always-on depth-on-hover readout, so it can't disambiguate).
    await waitFor(() => expect(screen.getByText(/2\.6 ft shallow/)).toBeInTheDocument());
    // Feet by default (0.8 m → 2.6 ft, 12.3 m → 40.4 ft); a ft/m toggle switches to meters.
    expect(screen.getByText(/40\.4 ft deep/)).toBeInTheDocument();
  });

  it("renders no depth legend when there's no survey", () => {
    render(<MapView data={{ settings: baseSettings, restrictedAreas: emptyFC, moorings: emptyFC, mooringFields: emptyFC }} brand="#0f172a" />);
    expect(screen.queryByText(/Depth at low tide/i)).not.toBeInTheDocument();
  });

  it("mounts a layer-toggle control with a Depth checkbox when a survey exists", () => {
    render(<MapView data={withSurvey()} brand="#0f172a" />);
    const ctrl = toggleControls.find((el) => el.textContent?.includes("Depth"));
    expect(ctrl).toBeTruthy();
    const checkboxes = ctrl!.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes.length).toBe(1); // only Depth has data here
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(true);
  });

  it("hides the legend when the Depth checkbox is unchecked", async () => {
    render(<MapView data={withSurvey()} brand="#0f172a" />);
    // Target the legend's unique range labels (the "Depth at low tide" phrase is now shared
    // with the always-on depth-on-hover readout, which stays mounted when Depth is toggled off).
    await waitFor(() => expect(screen.getByText(/2\.6 ft shallow/)).toBeInTheDocument());
    const ctrl = toggleControls.find((el) => el.textContent?.includes("Depth"))!;
    const cb = ctrl.querySelector('input[type="checkbox"]') as HTMLInputElement;
    cb.checked = false;
    cb.dispatchEvent(new Event("change"));
    await waitFor(() => expect(screen.queryByText(/2\.6 ft shallow/)).not.toBeInTheDocument());
  });
});

describe("DepthReadout", () => {
  it("shows a placeholder before the first probe (undefined)", () => {
    render(<DepthReadout depthM={undefined} unit="ft" />);
    expect(screen.getByText(/Move over the water to read depth/i)).toBeInTheDocument();
  });

  it("shows 'No depth data' off-coverage (null)", () => {
    render(<DepthReadout depthM={null} unit="ft" />);
    expect(screen.getByText(/No depth data/i)).toBeInTheDocument();
  });

  it("formats the depth in the given unit (feet)", () => {
    render(<DepthReadout depthM={1.5} unit="ft" />);
    // 1.5 m → 4.9 ft
    expect(screen.getByText(/4\.9 ft/)).toBeInTheDocument();
  });

  it("formats the depth in meters when unit is m", () => {
    render(<DepthReadout depthM={1.5} unit="m" />);
    expect(screen.getByText(/1\.5 m/)).toBeInTheDocument();
  });
});
