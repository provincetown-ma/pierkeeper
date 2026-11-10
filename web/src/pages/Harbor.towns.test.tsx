import { describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { act } from "@testing-library/react";

// The town home draws the other towns' harbors, faded, and opens them without a page load.
vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);
vi.mock("../tenant/context", async (importOriginal) => ({ ...(await importOriginal<typeof import("../tenant/context")>()), switchContext: vi.fn() }));

import Harbor from "./Harbor";
import { mapMock } from "../test/maplibreMock";
import { renderWithProviders, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";
import { stubLocation } from "../test/stubLocation";
import { ContextSlugCtx, switchContext } from "../tenant/context";
import { resetRegionCache } from "../map/useRegionTowns";
import { OTHER_TOWN_FADE } from "../map/featureStyles";

const square = (lng: number, lat: number): GeoJSON.Polygon => ({
  type: "Polygon",
  coordinates: [[[lng - 0.1, lat - 0.1], [lng + 0.1, lat - 0.1], [lng + 0.1, lat + 0.1], [lng - 0.1, lat + 0.1], [lng - 0.1, lat - 0.1]]],
});
const town = (slug: string, lng: number, lat: number, color: string): GeoJSON.Feature => ({
  type: "Feature",
  geometry: square(lng, lat),
  properties: { name: slug, slug, color },
});
// Provincetown (the page) and Truro, side by side. The map starts on Provincetown at zoom 12, and
// its box meets Truro's box.
const towns = { type: "FeatureCollection", features: [town("provincetown", -70.2, 42.05, "#0369a1"), town("truro", -70.1, 42.05, "#b91c1c")] };
const harborOf = (id: string) => ({
  settings: { defaultZoom: 12, defaultReservedRadiusM: 15, ownershipVisibility: "occupancy_only", centerLng: -70.2, centerLat: 42.05 },
  harbors: { type: "FeatureCollection", features: [] },
  restrictedAreas: null,
  mooringFields: null,
  moorings: { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-70.1, 42.05] }, properties: { id, label: id, status: "available" } }] },
});

function mount(opts: { route?: string } = {}) {
  return renderWithProviders(
    <ContextSlugCtx.Provider value="provincetown">
      <Harbor />
    </ContextSlugCtx.Provider>,
    opts,
  );
}

beforeEach(() => {
  mapMock.reset();
  resetRegionCache();
  vi.mocked(switchContext).mockClear();
  server.use(
    http.get("*/api/v1/towns", () => HttpResponse.json(towns)),
    http.get("*/api/v1/map", () => HttpResponse.json(harborOf("p-1"))),
    http.get("*/truro/api/v1/map", () => HttpResponse.json(harborOf("t-1"))),
    http.get("*/truro/api/v1/inventory/available", () => HttpResponse.json([])),
    http.get("*/provincetown/api/v1/map", () => HttpResponse.json(harborOf("p-1"))),
  );
});

describe("a town's home map shows the other towns", () => {
  it("draws Truro's harbor faded, the own harbor bright, and never the own town as another town", async () => {
    mount();
    await waitFor(() => expect(mapMock.maps.at(-1)?.getLayer("t:truro:moorings-pt")).toBeTruthy());
    const map = mapMock.last();
    const paint = (id: string) => map.getLayer(id)!.paint as Record<string, unknown>;
    expect(paint("t:truro:moorings-pt")["circle-opacity"]).toBe(OTHER_TOWN_FADE);
    expect(paint("t:truro:moorings-label")["text-opacity"]).toBe(OTHER_TOWN_FADE);
    expect(paint("moorings-pt")["circle-opacity"]).toBeUndefined();
    expect([...map.layers.keys()].some((id) => id.startsWith("t:provincetown:"))).toBe(false);
    // The towns layer has the outlines, with no tint over the water.
    expect(map.getLayer("towns-fill")!.paint).toMatchObject({ "fill-opacity": 0.01 });
  });

  it("opens Truro at its mooring through switchContext, with no document load", async () => {
    const { assign, replace } = stubLocation();
    mount();
    await waitFor(() => expect(mapMock.maps.at(-1)?.getLayer("t:truro:moorings-pt")).toBeTruthy());
    const map = mapMock.last();
    map.queryRenderedFeatures = (() => [{ layer: { id: "t:truro:moorings-pt" }, properties: { id: "t-1" } }]) as never;
    act(() => map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: -70.1, lat: 42.05 } }));
    expect(switchContext).toHaveBeenCalledWith("/truro/?mooring=t-1");
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("opens the home of Truro on a click in its area, and nothing on the own town", async () => {
    mount();
    await waitFor(() => expect(mapMock.maps.at(-1)?.getLayer("t:truro:moorings-pt")).toBeTruthy());
    const map = mapMock.last();
    const on = (slug: string) => {
      map.queryRenderedFeatures = (() => [{ layer: { id: "towns-fill" }, properties: { slug, name: slug } }]) as never;
      act(() => map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: -70.2, lat: 42.05 } }));
    };
    on("provincetown");
    expect(switchContext).not.toHaveBeenCalled();
    on("truro");
    expect(switchContext).toHaveBeenCalledWith("/truro/");
  });
});
