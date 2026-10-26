import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import Harbor from "./Harbor";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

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
