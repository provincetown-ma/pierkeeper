import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { act } from "@testing-library/react";

// MapLibre cannot run in jsdom (convention #17): the shared fake records what the map drew.
vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);

import Region from "./Region";
import { mapMock } from "../test/maplibreMock";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";
import { stubLocation } from "../test/stubLocation";

const towns = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", id: "2500155500", geometry: { type: "Point", coordinates: [-70.2, 42.05] }, properties: { geoid: "2500155500", name: "Provincetown", state: "MA", slug: "provincetown", municipality: "Provincetown Harbor", color: "#0369a1" } },
    { type: "Feature", id: "2500170605", geometry: { type: "Point", coordinates: [-70.05, 41.99] }, properties: { geoid: "2500170605", name: "Truro", state: "MA" } },
  ],
};

beforeEach(() => {
  mapMock.reset();
  localStorage.clear();
});

describe("Region (the map of the towns at the root)", () => {
  it("draws every town on a map that frames New England, and links the list of municipalities", async () => {
    server.use(http.get("*/api/v1/towns", () => HttpResponse.json(towns)));
    renderWithProviders(<Region />, { apex: true });
    expect(await screen.findByRole("heading", { name: "Towns of New England" })).toBeInTheDocument();
    expect(screen.getByText("Click a colored town to open it.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "List of municipalities" })).toHaveAttribute("href", "/towns");
    await waitFor(() => expect(mapMock.last().getSource("towns")?.data).toEqual(towns));
    expect(mapMock.last().options.center).toEqual([-70.9, 43.2]);
    expect(mapMock.last().options.zoom).toBe(6);
    expect(document.title).toMatch(/^Map/);
  });

  it("opens a town that uses HarborMaster with a document load", async () => {
    const { assign } = stubLocation();
    server.use(http.get("*/api/v1/towns", () => HttpResponse.json(towns)));
    renderWithProviders(<Region />, { apex: true });
    await waitFor(() => expect(mapMock.last().getSource("towns")?.data).toEqual(towns));
    const map = mapMock.last();
    map.queryRenderedFeatures = (() => [{ layer: { id: "towns-fill" }, properties: towns.features[0].properties }]) as never;
    act(() => map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: -70.2, lat: 42.05 } }));
    expect(assign).toHaveBeenCalledWith("/provincetown");
  });

  it("says so inline when the towns cannot be loaded", async () => {
    server.use(http.get("*/api/v1/towns", () => new HttpResponse(null, { status: 500 })));
    renderWithProviders(<Region />, { apex: true });
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the towns.");
    expect(mapMock.last().getLayer("towns-fill")).toBeUndefined();
  });
});
