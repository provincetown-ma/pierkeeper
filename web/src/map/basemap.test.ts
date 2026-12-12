import { describe, it, expect, vi } from "vitest";
import type { LayerSpecification, Map } from "maplibre-gl";
import {
  applyChartDepthUnit,
  buildChartStyle,
  chartStyle,
  NOAA_CHART_STYLE_CONSTANTS,
  noaaContourTextField,
  noaaDredgedTextField,
  noaaSeabedTextField,
  noaaSoundingTextField,
  TIDELINE_CHART_DEPTH_BANDS,
} from "./basemap";
import { TIDELINE_COLORS } from "../tideline/tokens";

function layerById(style: ReturnType<typeof buildChartStyle>, id: string): LayerSpecification {
  const found = style.layers.find((l) => l.id === id);
  if (!found) throw new Error(`missing layer ${id}`);
  return found;
}

describe("Tideline NOAA chart style (basemap.ts)", () => {
  it("defines the noaa vector source with non-navigation attribution", () => {
    expect(chartStyle.sources.noaa).toEqual({
      type: "vector",
      url: "pmtiles:///tiles/noaa-enc-new-england.pmtiles",
      attribution: "NOAA ENC (not for navigation)",
    });
  });

  it("caps shoals to z0-z9 and switches to 4-band DEPARE at z10+", () => {
    const shoals = layerById(chartStyle, "chart-shoals");
    expect(shoals).toMatchObject({
      type: "fill",
      source: "shoals",
      "source-layer": "shoals",
      maxzoom: 10,
      paint: { "fill-color": TIDELINE_COLORS.shoal },
    });

    const depare = layerById(chartStyle, "chart-noaa-depare");
    expect(depare).toMatchObject({
      type: "fill",
      source: "noaa",
      "source-layer": "depare",
      minzoom: 10,
    });
    expect(TIDELINE_CHART_DEPTH_BANDS).toEqual(["#D2E4EB", "#DFECF1", "#ECF4F6", "#F6F9F9"]);
    expect((depare as { paint: { "fill-color": unknown } }).paint["fill-color"]).toEqual([
      "step",
      ["coalesce", ["to-number", ["get", "DRVAL2"]], 999],
      "#D2E4EB",
      2.001,
      "#DFECF1",
      5.001,
      "#ECF4F6",
      10.001,
      "#F6F9F9",
    ]);
  });

  it("configures contours at z12+, soundings at z14+, seabed at z15+, DRGARE, and SNDWAV", () => {
    expect(layerById(chartStyle, "chart-noaa-depcnt-line")).toMatchObject({
      type: "line",
      source: "noaa",
      "source-layer": "depcnt",
      minzoom: 12,
      paint: { "line-color": NOAA_CHART_STYLE_CONSTANTS.contourLine },
    });
    expect(layerById(chartStyle, "chart-noaa-depcnt-labels")).toMatchObject({
      type: "symbol",
      source: "noaa",
      "source-layer": "depcnt",
      minzoom: 12,
      filter: ["has", "VALDCO"],
    });
    expect(layerById(chartStyle, "chart-noaa-soundings")).toMatchObject({
      type: "symbol",
      source: "noaa",
      "source-layer": "soundg",
      minzoom: 14,
      filter: ["has", "VALSOU"],
    });
    expect(layerById(chartStyle, "chart-noaa-seabed")).toMatchObject({
      type: "symbol",
      source: "noaa",
      "source-layer": "sbdare",
      minzoom: 15,
      filter: ["has", "NATSUR"],
    });
    expect(layerById(chartStyle, "chart-noaa-drgare-fill")).toMatchObject({
      type: "fill",
      source: "noaa",
      "source-layer": "drgare",
      minzoom: 10,
      paint: { "fill-color": NOAA_CHART_STYLE_CONSTANTS.dredgedFill },
    });
    expect(layerById(chartStyle, "chart-noaa-drgare-line")).toMatchObject({
      type: "line",
      source: "noaa",
      "source-layer": "drgare",
      minzoom: 12,
    });
    expect(layerById(chartStyle, "chart-noaa-drgare-labels")).toMatchObject({
      type: "symbol",
      source: "noaa",
      "source-layer": "drgare",
      minzoom: 13,
    });
    expect(layerById(chartStyle, "chart-noaa-sndwav-line")).toMatchObject({
      type: "line",
      source: "noaa",
      "source-layer": "sndwav",
      minzoom: 12,
      paint: { "line-color": NOAA_CHART_STYLE_CONSTANTS.sandWaveLine },
    });
  });

  it("orders NOAA water fills/lines under land and NOAA labels above graticule lines", () => {
    const ids = chartStyle.layers.map((l) => l.id);
    expect(ids.indexOf("chart-noaa-depare")).toBeLessThan(ids.indexOf("chart-land"));
    expect(ids.indexOf("chart-noaa-depcnt-line")).toBeLessThan(ids.indexOf("chart-land"));
    expect(ids.indexOf("chart-graticule-lines")).toBeLessThan(ids.indexOf("chart-noaa-depcnt-labels"));
    expect(ids.indexOf("chart-noaa-seabed")).toBeLessThan(ids.indexOf("chart-water-labels"));
  });

  it("switches contour, sounding, and dredged text-field expressions by town depthUnit", () => {
    const ftStyle = buildChartStyle("ft");
    const mStyle = buildChartStyle("m");

    const ftContour = (layerById(ftStyle, "chart-noaa-depcnt-labels") as { layout: Record<string, unknown> }).layout["text-field"];
    const mContour = (layerById(mStyle, "chart-noaa-depcnt-labels") as { layout: Record<string, unknown> }).layout["text-field"];
    expect(JSON.stringify(ftContour)).toContain("3.28084");
    expect(JSON.stringify(ftContour)).toContain('" ft"');
    expect(JSON.stringify(mContour)).not.toContain("3.28084");
    expect(JSON.stringify(mContour)).toContain('" m"');

    const ftSounding = (layerById(ftStyle, "chart-noaa-soundings") as { layout: Record<string, unknown> }).layout["text-field"];
    const mSounding = (layerById(mStyle, "chart-noaa-soundings") as { layout: Record<string, unknown> }).layout["text-field"];
    expect(JSON.stringify(ftSounding)).toContain("3.28084");
    expect(JSON.stringify(mSounding)).not.toContain("3.28084");

    const ftDredged = (layerById(ftStyle, "chart-noaa-drgare-labels") as { layout: Record<string, unknown> }).layout["text-field"];
    const mDredged = (layerById(mStyle, "chart-noaa-drgare-labels") as { layout: Record<string, unknown> }).layout["text-field"];
    expect(JSON.stringify(ftDredged)).toContain('" ft"');
    expect(JSON.stringify(mDredged)).toContain('" m"');
  });

  it("maps S-57 NATSUR codes to S, M, and R seabed labels", () => {
    const serialized = JSON.stringify(noaaSeabedTextField());
    expect(serialized).toContain('",4,"');
    expect(serialized).toContain('"S"');
    expect(serialized).toContain('",1,"');
    expect(serialized).toContain('"M"');
    expect(serialized).toContain('",9,"');
    expect(serialized).toContain('"R"');
  });

  it("updates active map text-field layout properties when applyChartDepthUnit is called", () => {
    const existing = new Set([
      "chart-noaa-depcnt-labels",
      "chart-noaa-soundings",
      "chart-noaa-drgare-labels",
    ]);
    const setLayoutProperty = vi.fn();
    const fakeMap = {
      getLayer: (id: string) => (existing.has(id) ? { id } : undefined),
      setLayoutProperty,
    } as unknown as Map;

    applyChartDepthUnit(fakeMap, "m");
    expect(setLayoutProperty).toHaveBeenCalledTimes(3);
    expect(setLayoutProperty).toHaveBeenCalledWith("chart-noaa-depcnt-labels", "text-field", noaaContourTextField("m"));
    expect(setLayoutProperty).toHaveBeenCalledWith("chart-noaa-soundings", "text-field", noaaSoundingTextField("m"));
    expect(setLayoutProperty).toHaveBeenCalledWith("chart-noaa-drgare-labels", "text-field", noaaDredgedTextField("m"));

    // Skips safely when NOAA layers are absent (e.g. OSM style).
    const emptyMap = {
      getLayer: () => undefined,
      setLayoutProperty: vi.fn(),
    } as unknown as Map;
    applyChartDepthUnit(emptyMap, "ft");
    expect(emptyMap.setLayoutProperty).not.toHaveBeenCalled();
  });
});
