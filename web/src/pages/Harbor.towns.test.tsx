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
import { townIsCached } from "../tenant/townCache";
import { switchContext } from "../tenant/context";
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
  return renderWithProviders(<Harbor />, { ...opts, town: "provincetown" });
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
    http.get("*/truro/api/v1/tenant", () => HttpResponse.json({ id: "t-truro", slug: "truro", name: "Truro", theme: { primaryColor: "#b91c1c" } })),
    http.get("*/truro/api/v1/auth/me", () => new HttpResponse(null, { status: 401 })),
    http.get("*/provincetown/api/v1/map", () => HttpResponse.json(harborOf("p-1"))),
  );
});

describe("a town's home map shows the other towns", () => {
  const drawn = () => waitFor(() => expect(mapMock.maps.at(-1)?.getLayer("t:truro:moorings-pt")).toBeTruthy());
  const clickAt = (hits: unknown[]) => {
    const map = mapMock.last();
    map.queryRenderedFeatures = (() => hits) as never;
    act(() => map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: -70.1, lat: 42.05 } }));
  };

  it("draws Truro's harbor faded, the own harbor bright, and never the own town as another town", async () => {
    mount();
    await drawn();
    await waitFor(() => expect(mapMock.last().getLayer("t:provincetown:moorings-pt")).toBeTruthy());
    const map = mapMock.last();
    const paint = (id: string) => map.getLayer(id)!.paint as Record<string, unknown>;
    expect(paint("t:truro:moorings-pt")["circle-opacity"]).toBe(OTHER_TOWN_FADE);
    expect(paint("t:truro:moorings-label")["text-opacity"]).toBe(OTHER_TOWN_FADE);
    expect(paint("t:provincetown:moorings-pt")["circle-opacity"]).toBeUndefined();
    // The own town is drawn once, from the page, not read again as another town.
    expect(mapMock.maps).toHaveLength(1);
    // The towns layer has the outlines, with no tint over the water.
    expect(map.getLayer("towns-fill")!.paint).toMatchObject({ "fill-opacity": 0.01 });
  });

  it("opens Truro on a click on its mooring through switchContext, and does nothing else", async () => {
    const { assign, replace } = stubLocation();
    mount();
    await drawn();
    const map = mapMock.last();
    const center = map.getCenter();
    const zoom = map.getZoom();
    clickAt([{ layer: { id: "t:truro:moorings-pt" }, properties: { id: "t-1" } }]);
    // The frame first reads Truro and the viewer in it, then changes the address.
    expect(switchContext).not.toHaveBeenCalled();
    await waitFor(() => expect(switchContext).toHaveBeenCalledTimes(1));
    expect(switchContext).toHaveBeenCalledWith("/truro/");
    expect(townIsCached("truro")).toBe(true);
    // The next click on Truro needs no read.
    clickAt([{ layer: { id: "t:truro:moorings-pt" }, properties: { id: "t-1" } }]);
    expect(switchContext).toHaveBeenCalledTimes(2);
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    // No card, and the camera stays.
    expect(mapMock.popups).toHaveLength(0);
    expect(map.fitted).toBeNull();
    expect(map.getCenter()).toEqual(center);
    expect(map.getZoom()).toBe(zoom);
  });

  it("opens Truro on a click anywhere in its boundary, and nothing inside the own town", async () => {
    mount();
    await drawn();
    const on = (slug: string) => clickAt([{ layer: { id: "towns-fill" }, properties: { slug, name: slug } }]);
    on("provincetown");
    expect(switchContext).not.toHaveBeenCalled();
    on("truro");
    await waitFor(() => expect(switchContext).toHaveBeenCalledWith("/truro/"));
  });

  it("opens Truro on a click on its inventory dot or water, with no card", async () => {
    mount();
    await drawn();
    clickAt([{ layer: { id: "t:truro:inventory-groups-pt" }, properties: { id: "g1", treeSlug: "racks" } }]);
    // A second click while the first one reads the town does nothing.
    clickAt([{ layer: { id: "t:truro:inventory-groups-pt" }, properties: { id: "g1", treeSlug: "racks" } }]);
    await waitFor(() => expect(switchContext).toHaveBeenCalledTimes(1));
    clickAt([{ layer: { id: "t:truro:approved-fill" }, properties: {} }]);
    await waitFor(() => expect(switchContext).toHaveBeenCalledTimes(2));
    expect(vi.mocked(switchContext).mock.calls).toEqual([["/truro/"], ["/truro/"]]);
    expect(mapMock.popups).toHaveLength(0);
  });

  it("still opens the card of a mooring of the own town", async () => {
    mount();
    await waitFor(() => expect(mapMock.maps.at(-1)?.getLayer("t:provincetown:moorings-pt")).toBeTruthy());
    clickAt([{ layer: { id: "t:provincetown:moorings-pt" }, properties: { id: "p-1", status: "available", label: "p-1" } }]);
    expect(mapMock.popups).toHaveLength(1);
    expect(switchContext).not.toHaveBeenCalled();
  });
});
