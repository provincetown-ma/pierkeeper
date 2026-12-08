import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import Municipalities from "./Municipalities";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import { appHost } from "../lib/appBase";

// LocationPicker creates a real MapLibre map, which can't initialize WebGL under
// jsdom (the map UI isn't under test here). Stub it with a placeholder; vi.mock is
// hoisted above the page import, so the page picks up the mock.
vi.mock("../map/LocationPicker", () => ({
  DEFAULT_LOCATION: { centerLng: -70.5, centerLat: 42.3, zoom: 8 },
  LocationPicker: () => <div data-testid="location-picker" />,
}));

// A minimal Municipality (server list shape) for the list fixture.
const aMunicipality = {
  id: "m1",
  slug: "ptown",
  name: "Provincetown Harbor",
  primaryColor: "#0ea5e9",
  createdAt: "2026-01-01T00:00:00Z",
};

describe("Municipalities", () => {
  it("creates a municipality and flashes success", async () => {
    server.use(http.get("*/api/v1/admin/tenants", () => HttpResponse.json([aMunicipality])));

    const { user } = renderWithProviders(<Municipalities />, {
      route: "/console/municipalities",
      path: "/console/municipalities",
      apex: true,
    });

    await screen.findByText("Provincetown Harbor");

    // The POST returns a new tenant detail; re-stub the GET to include it so the
    // refreshed list reflects the create.
    const created = { ...aMunicipality, id: "m2", slug: "gloucester", name: "Gloucester Harbor" };
    server.use(
      http.get("*/api/v1/admin/tenants", () => HttpResponse.json([aMunicipality, created])),
    );

    let posted: Record<string, unknown> | null = null;
    server.use(
      http.post("*/api/v1/admin/tenants", async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(created, { status: 200 });
      }),
    );

    await user.type(document.getElementById("muni-name") as HTMLInputElement, "Gloucester Harbor");
    await user.type(document.getElementById("muni-slug") as HTMLInputElement, "gloucester");
    await user.click(screen.getByRole("button", { name: /create municipality/i }));

    expect(await screen.findByText("Municipality created.")).toBeInTheDocument();
    expect(posted).not.toBeNull();
    expect(posted).not.toHaveProperty("hostname");
    expect(posted).toMatchObject({ name: "Gloucester Harbor", slug: "gloucester" });
    expect(await screen.findByText("Gloucester Harbor")).toBeInTheDocument();
  });

  it("shows inline validation for a bad slug and blocks the call", async () => {
    server.use(http.get("*/api/v1/admin/tenants", () => HttpResponse.json([aMunicipality])));

    const { user } = renderWithProviders(<Municipalities />, {
      route: "/console/municipalities",
      path: "/console/municipalities",
      apex: true,
    });

    await screen.findByText("Provincetown Harbor");

    await user.type(document.getElementById("muni-name") as HTMLInputElement, "Bad Town");
    await user.type(document.getElementById("muni-slug") as HTMLInputElement, "Bad Slug!");
    await user.click(screen.getByRole("button", { name: /create municipality/i }));

    expect(
      await screen.findByText("Use lowercase letters, numbers, and hyphens."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Please fix the highlighted fields.")).toBeInTheDocument();
  });

  it("municipality row is a link to the detail page", async () => {
    server.use(http.get("*/api/v1/admin/tenants", () => HttpResponse.json([aMunicipality])));

    renderWithProviders(<Municipalities />, {
      route: "/console/municipalities",
      path: "/console/municipalities",
      apex: true,
    });

    const nameEl = await screen.findByText("Provincetown Harbor");
    // RowLink wraps children in a React Router <Link> which renders as <a>.
    // The closest <a> from the name text should point to the detail path.
    expect(nameEl.closest("a")).toHaveAttribute("href", `/console/municipalities/${aMunicipality.slug}`);
  });

  it("flashes a duplicate error on a 409 conflict", async () => {
    server.use(http.get("*/api/v1/admin/tenants", () => HttpResponse.json([aMunicipality])));

    const { user } = renderWithProviders(<Municipalities />, {
      route: "/console/municipalities",
      path: "/console/municipalities",
      apex: true,
    });

    await screen.findByText("Provincetown Harbor");

    server.use(http.post("*/api/v1/admin/tenants", () => new HttpResponse(null, { status: 409 })));

    await user.type(document.getElementById("muni-name") as HTMLInputElement, "Provincetown Harbor");
    await user.type(document.getElementById("muni-slug") as HTMLInputElement, "ptown");
    await user.click(screen.getByRole("button", { name: /create municipality/i }));

    expect(
      await screen.findByText("That slug is already in use."),
    ).toBeInTheDocument();
  });

  it("shows the server's message as the slug error on a 400 with field slug", async () => {
    server.use(http.get("*/api/v1/admin/tenants", () => HttpResponse.json([aMunicipality])));

    const { user } = renderWithProviders(<Municipalities />, {
      route: "/console/municipalities",
      path: "/console/municipalities",
      apex: true,
    });

    await screen.findByText("Provincetown Harbor");

    server.use(
      http.post("*/api/v1/admin/tenants", () =>
        HttpResponse.json({ message: "That slug is reserved.", field: "slug" }, { status: 400 }),
      ),
    );

    await user.type(document.getElementById("muni-name") as HTMLInputElement, "Admin Town");
    await user.type(document.getElementById("muni-slug") as HTMLInputElement, "admin");
    await user.click(screen.getByRole("button", { name: /create municipality/i }));

    // The message sits in the slug field, and it is the only place the page shows it (no flash).
    const slugLabel = document.getElementById("muni-slug")!.closest("label")!;
    expect(await within(slugLabel).findByText("That slug is reserved.")).toBeInTheDocument();
    expect(screen.getAllByText("That slug is reserved.")).toHaveLength(1);
  });

  it("shows each town's address as a link to its path", async () => {
    server.use(http.get("*/api/v1/admin/tenants", () => HttpResponse.json([aMunicipality])));

    renderWithProviders(<Municipalities />, {
      route: "/console/municipalities",
      path: "/console/municipalities",
      apex: true,
    });

    const link = await screen.findByRole("link", { name: `${appHost()}/ptown` });
    expect(link).toHaveAttribute("href", "/ptown");
  });

  it("shows quick links to the admin queue of each town where the super user has a grant", async () => {
    server.use(
      http.get("*/api/v1/admin/tenants", () => HttpResponse.json([aMunicipality])),
      http.get("*/api/v1/auth/memberships", () =>
        HttpResponse.json({
          identity: { displayName: "Ada", email: "ada@x.test" },
          isPlatformAdmin: true,
          municipalities: [
            { tenantId: "t1", slug: "ptown", name: "Provincetown Harbor", role: "admin", hasActivity: false },
            { tenantId: "t2", slug: "truro", name: "Truro Harbor", role: "user", hasActivity: true },
          ],
        }),
      ),
    );

    renderWithProviders(<Municipalities />, { route: "/console/municipalities", path: "/console/municipalities", apex: true });

    const link = await screen.findByRole("link", { name: "Provincetown Harbor admin queue" });
    expect(link).toHaveAttribute("href", "/ptown/console/permits?tab=queue");
    expect(screen.queryByRole("link", { name: /Truro Harbor/ })).toBeNull();
  });
});
