import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import Harbor from "./Harbor";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

// The overlay nav renders independently of the map; /map is failed so MapView
// (a MapLibre map jsdom can't render) never mounts, and we assert on the menu.
beforeEach(() => {
  server.use(
    http.get("*/api/v1/map", () => new HttpResponse(null, { status: 500 })),
    http.get("*/api/v1/admin/applications/open-count", () => HttpResponse.json({ count: 3 })),
    http.get("*/api/v1/admin/permits/pending-count", () => HttpResponse.json({ count: 2 })),
  );
});

describe("Harbor map page", () => {
  it("keeps only the map actions in its panel (the navigation lives in the top bar)", async () => {
    renderWithProviders(<Harbor />);
    expect(await screen.findByRole("button", { name: "Get a mooring" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Apply for a permit" })).toHaveAttribute("href", "/apply");
    // No admin or account links in the panel any more.
    expect(screen.queryByRole("link", { name: "Users" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "My vessels" })).not.toBeInTheDocument();
  });

  it("renders the public status legend incl. the 'Expired – reserved' swatch (slice 3b)", async () => {
    renderWithProviders(<Harbor />);
    // The legend is always rendered (independent of the map). expired_reserved is public
    // (a held spot); the fully-hidden expired/removed/derelict statuses are NOT in the legend.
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
