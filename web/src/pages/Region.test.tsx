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
import type { MembershipList } from "../auth/AuthProvider";

const towns = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", id: "2500155500", geometry: { type: "Point", coordinates: [-70.2, 42.05] }, properties: { geoid: "2500155500", name: "Provincetown", state: "MA", slug: "provincetown", municipality: "Provincetown Harbor", color: "#0369a1" } },
    { type: "Feature", id: "2500170605", geometry: { type: "Point", coordinates: [-70.05, 41.99] }, properties: { geoid: "2500170605", name: "Truro", state: "MA" } },
  ],
};

// GET /auth/memberships: the towns of the person, each with hasActivity (a permit or an
// application there).
const list = (active: Record<string, boolean>): MembershipList => ({
  identity: { displayName: "Sam Boater", email: "sam@x.test" },
  isPlatformAdmin: false,
  municipalities: Object.entries(active).map(([slug, hasActivity], i) => ({
    tenantId: `0000000${i}-0000-0000-0000-000000000000`,
    slug,
    name: slug,
    role: "user",
    hasActivity,
  })),
});
const memberships = (active: Record<string, boolean>) => http.get("*/api/v1/auth/memberships", () => HttpResponse.json(list(active)));

beforeEach(() => {
  mapMock.reset();
  localStorage.clear();
  server.use(memberships({}));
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

  it("frames the towns where the person is active", async () => {
    server.use(http.get("*/api/v1/towns", () => HttpResponse.json(towns)), memberships({ provincetown: true, truro: false }));
    renderWithProviders(<Region />, { apex: true });
    await waitFor(() => expect(mapMock.last().fitted).not.toBeNull());
    const map = mapMock.last();
    // The map starts on New England, then frames the box of Provincetown only.
    expect(map.options.center).toEqual([-70.9, 43.2]);
    expect(map.fitted!.bounds).toEqual([[-70.2, 42.05], [-70.2, 42.05]]);
    expect(map.fitted!.options).toMatchObject({ maxZoom: 12 });
  });

  it("stays on New England with no activity", async () => {
    let answered = false;
    server.use(
      http.get("*/api/v1/towns", () => HttpResponse.json(towns)),
      http.get("*/api/v1/auth/memberships", () => {
        answered = true;
        return HttpResponse.json(list({ provincetown: false, truro: false }));
      }),
    );
    renderWithProviders(<Region />, { apex: true });
    await waitFor(() => expect(mapMock.last().getSource("towns")?.data).toEqual(towns));
    await waitFor(() => expect(answered).toBe(true));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const map = mapMock.last();
    expect(map.fitted).toBeNull();
    expect(map.getCenter()).toEqual({ lng: -70.9, lat: 43.2 });
    expect(map.getZoom()).toBe(6);
  });

  it("does not move a map the person already dragged", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let answered = false;
    server.use(
      http.get("*/api/v1/towns", () => HttpResponse.json(towns)),
      http.get("*/api/v1/auth/memberships", async () => {
        await gate;
        answered = true;
        return HttpResponse.json(list({ provincetown: true }));
      }),
    );
    renderWithProviders(<Region />, { apex: true });
    await waitFor(() => expect(mapMock.last().getSource("towns")?.data).toEqual(towns));
    const map = mapMock.last();
    act(() => map.fire("dragstart", {}));
    release();
    await waitFor(() => expect(answered).toBe(true));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(map.fitted).toBeNull();
  });
});
