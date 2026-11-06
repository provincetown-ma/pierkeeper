import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import Municipality from "./Municipality";
import { appHost } from "../lib/appBase";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

// MapLibre cannot start under jsdom. Stub the picker, as Municipalities.test.tsx does.
vi.mock("../map/LocationPicker", () => ({
  DEFAULT_LOCATION: { centerLng: -70.5, centerLat: 42.3, zoom: 8 },
  LocationPicker: () => <div data-testid="location-picker" />,
}));

const detail = {
  id: "m1",
  slug: "ptown",
  name: "Provincetown Harbor",
  primaryColor: "#0ea5e9",
  createdAt: "2026-01-01T00:00:00Z",
  admins: [],
};

describe("Municipality", () => {
  it("shows the town's address and no domains section", async () => {
    server.use(http.get("*/api/v1/admin/tenants/by-slug/ptown", () => HttpResponse.json(detail)));

    renderWithProviders(<Municipality />, {
      route: "/admin/municipalities/ptown",
      path: "/admin/municipalities/:slug",
      apex: true,
    });

    expect(await screen.findByText(/Address:/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: `${appHost()}/ptown` });
    expect(link).toHaveAttribute("href", "/ptown");
    expect(screen.queryByRole("heading", { name: "Domains" })).not.toBeInTheDocument();
  });
});
