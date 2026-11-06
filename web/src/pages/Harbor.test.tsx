import { describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import Harbor from "./Harbor";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";
import { FOCUS_ZOOM } from "../map/startView";

// The tests of ?mooring= mount the real HarborMap on the fake MapLibre (convention #17).
vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);
import { mapMock } from "../test/maplibreMock";

// The side box renders independently of the map; /map is failed so HarborMap (a MapLibre map
// jsdom can't render) never mounts, and we assert on the box.
const kayak = {
  id: "t1",
  name: "Kayak rack",
  slug: "kayak-rack",
  priceCents: 5000,
  billingPeriod: "seasonal",
  spatialMode: "none",
  waitlistMode: "none",
  capacityMode: "unlimited",
  soldOut: false,
  state: "open",
  requiresVessel: false,
  pricingMode: "flat",
  fields: [],
  inventory: null,
};

beforeEach(() => {
  server.use(
    http.get("*/api/v1/map", () => new HttpResponse(null, { status: 500 })),
    http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak])),
    http.get("*/api/v1/vessel-types", () => HttpResponse.json([])),
    http.get("*/api/v1/me/profile", () => HttpResponse.json({ fields: [], values: {} })),
    http.get("*/api/v1/profile-fields", () => HttpResponse.json({ fields: [], builtInFields: [] })),
    http.get("*/api/v1/apply/permit-types/:id/quote", () => HttpResponse.json({ feeCents: 5000 })),
  );
});

describe("Harbor map page", () => {
  it("holds the apply quick form in its side box (the navigation lives in the top bar)", async () => {
    const { user } = renderWithProviders(<Harbor />);
    await user.click(await screen.findByRole("radio", { name: /Kayak rack/ }));
    expect(screen.getByRole("button", { name: "Submit application" })).toBeEnabled();
    expect(await screen.findByText("$50.00")).toBeInTheDocument();
    // No admin or account links in the box.
    expect(screen.queryByRole("link", { name: "Users" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "My vessels" })).not.toBeInTheDocument();
  });

  it("keeps the side box clear of the map's control column on a phone", async () => {
    renderWithProviders(<Harbor />);
    const box = (await screen.findByRole("radio", { name: /Kayak rack/ })).closest(".absolute")!;
    // calc(100vw - 2rem) reached the zoom, base map and layers buttons on a 390 px screen, and
    // none of them could be tapped.
    expect(box.className).toContain("max-w-[calc(100vw-4.5rem)]");
  });

  it("lists the products sold online beside the permits in the side box", async () => {
    server.use(http.get("*/api/v1/shop/products", () => HttpResponse.json([{ id: "p-ice", name: "Ice", unit: "bag", priceCents: 500, buyers: "anyone" }])));
    const { user } = renderWithProviders(<Harbor />);
    const row = await screen.findByRole("radiogroup", { name: "Products" });
    await user.click(screen.getByRole("radio", { name: "Ice · $5.00 / bag" }));
    expect(screen.getByLabelText("Total")).toHaveTextContent("$5.00");
    expect(screen.getByRole("button", { name: "Pay $5.00" })).toBeInTheDocument();
    expect(row).toBeInTheDocument();
  });

  it("renders the public status legend incl. the 'Expired – reserved' swatch (slice 3b)", async () => {
    renderWithProviders(<Harbor />);
    expect(await screen.findByText("Expired – reserved")).toBeInTheDocument();
    expect(screen.getByText("Available")).toBeInTheDocument();
    expect(screen.getByText("Restricted area")).toBeInTheDocument();
    expect(screen.queryByText("Derelict")).not.toBeInTheDocument();
    expect(screen.queryByText("Removed")).not.toBeInTheDocument();
  });

  it("asks a visitor to sign in", async () => {
    server.use(loggedOutMeHandler);
    renderWithProviders(<Harbor />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });
});

// ?mooring=<id>: the root map opens a town home on one mooring (map/regionClick.ts).
describe("Harbor map page, ?mooring=", () => {
  const harbor = {
    settings: { defaultZoom: 12, defaultReservedRadiusM: 15, ownershipVisibility: "occupancy_only", centerLng: -70.2, centerLat: 42.0 },
    harbors: { type: "FeatureCollection", features: [] },
    restrictedAreas: null,
    mooringFields: null,
    moorings: {
      type: "FeatureCollection",
      features: [
        { type: "Feature", geometry: { type: "Point", coordinates: [-70.3, 42.1] }, properties: { id: "m-1", label: "A-1", status: "available" } },
        { type: "Feature", geometry: { type: "Point", coordinates: [-70.18, 42.05] }, properties: { id: "m-7", label: "A-7", status: "assigned" } },
      ],
    },
  };
  beforeEach(() => {
    mapMock.reset();
    server.use(http.get("*/api/v1/map", () => HttpResponse.json(harbor)));
  });

  it("starts on the mooring and opens its card", async () => {
    renderWithProviders(<Harbor />, { route: "/?mooring=m-7" });
    await waitFor(() => expect(mapMock.maps).toHaveLength(1));
    const map = mapMock.last();
    expect(map.options.center).toEqual([-70.18, 42.05]);
    expect(map.options.zoom as number).toBeGreaterThanOrEqual(FOCUS_ZOOM);
    await waitFor(() => expect(mapMock.popups).toHaveLength(1));
    expect(mapMock.popups[0].html).toContain("A-7");
    expect(mapMock.popups[0].html).not.toContain("A-1");
  });

  it("an unknown mooring starts on the harbor's start view and opens no card", async () => {
    renderWithProviders(<Harbor />, { route: "/?mooring=m-404" });
    await waitFor(() => expect(mapMock.maps).toHaveLength(1));
    expect(mapMock.last().options.center).toEqual([-70.2, 42.0]);
    expect(mapMock.last().options.zoom).toBe(12);
    // The Kayak rack radio shows that the page has settled; no card opened meanwhile.
    expect(await screen.findByRole("radio", { name: /Kayak rack/ })).toBeInTheDocument();
    expect(mapMock.popups).toHaveLength(0);
  });
});
