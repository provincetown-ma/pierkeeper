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

  const ptown = { geoid: "2500155500", name: "Provincetown", state: "MA" };

  it("links the municipality to its town, saves the town's website and removes the link", async () => {
    let current: Record<string, unknown> = { ...detail };
    const bodies: unknown[] = [];
    let searched = "";
    server.use(
      http.get("*/api/v1/admin/tenants/by-slug/ptown", () => HttpResponse.json(current)),
      http.get("*/api/v1/admin/towns", ({ request }) => {
        searched = new URL(request.url).searchParams.get("q") ?? "";
        return HttpResponse.json([
          ptown,
          { geoid: "2500170605", name: "Truro", state: "MA", municipalitySlug: "truro" },
        ]);
      }),
      http.put("*/api/v1/admin/tenants/m1/town", async ({ request }) => {
        const body = (await request.json()) as { townGeoid: string | null; website?: string };
        bodies.push(body);
        current = body.townGeoid
          ? { ...detail, town: { ...ptown, website: body.website || null, municipalitySlug: "ptown" } }
          : { ...detail };
        return HttpResponse.json(current);
      }),
    );

    const { user } = renderWithProviders(<Municipality />, {
      route: "/admin/municipalities/ptown",
      path: "/admin/municipalities/:slug",
      apex: true,
    });

    expect(await screen.findByText("No town is linked.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Town name"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Truro, MA")).toBeInTheDocument();
    expect(searched).toBe("provincetown");
    // Another municipality uses Truro: no link button for it.
    expect(screen.getByText("Used by /truro")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link Truro, MA" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Link Provincetown, MA" }));
    expect(await screen.findByText("Provincetown, MA", { selector: "strong" })).toBeInTheDocument();
    expect(bodies[0]).toEqual({ townGeoid: "2500155500" });

    await user.type(screen.getByLabelText("Town website"), "https://www.provincetown-ma.gov");
    await user.click(screen.getByRole("button", { name: "Save website" }));
    expect(await screen.findByRole("button", { name: "Saved ✓" })).toBeInTheDocument();
    expect(bodies[1]).toEqual({ townGeoid: "2500155500", website: "https://www.provincetown-ma.gov" });

    await user.click(screen.getByRole("button", { name: "Remove the link" }));
    expect(await screen.findByText("No town is linked.")).toBeInTheDocument();
    expect(bodies[2]).toEqual({ townGeoid: null });
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("shows the server's reason under the website field, and asks for 2 letters before a search", async () => {
    server.use(
      http.get("*/api/v1/admin/tenants/by-slug/ptown", () =>
        HttpResponse.json({ ...detail, town: { ...ptown, municipalitySlug: "ptown" } }),
      ),
      http.put("*/api/v1/admin/tenants/m1/town", () =>
        HttpResponse.json(
          { message: "Enter the full address of the website, for example https://www.provincetown-ma.gov.", field: "website" },
          { status: 400 },
        ),
      ),
    );

    const { user } = renderWithProviders(<Municipality />, {
      route: "/admin/municipalities/ptown",
      path: "/admin/municipalities/:slug",
      apex: true,
    });

    await user.type(await screen.findByLabelText("Town name"), "p");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Type at least 2 letters of the town's name.")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Town website"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Save website" }));
    expect(
      await screen.findByText("Enter the full address of the website, for example https://www.provincetown-ma.gov."),
    ).toBeInTheDocument();
  });

  it("shows the server's message on a 409 and then marks the town as used", async () => {
    let taken = false;
    server.use(
      http.get("*/api/v1/admin/tenants/by-slug/ptown", () => HttpResponse.json(detail)),
      http.get("*/api/v1/admin/towns", () =>
        HttpResponse.json([taken ? { ...ptown, municipalitySlug: "other" } : ptown]),
      ),
      http.put("*/api/v1/admin/tenants/m1/town", () => {
        taken = true;
        return HttpResponse.json({ message: "That town is used by another municipality." }, { status: 409 });
      }),
    );
    const { user } = renderWithProviders(<Municipality />, {
      route: "/admin/municipalities/ptown",
      path: "/admin/municipalities/:slug",
      apex: true,
    });
    await user.type(await screen.findByLabelText("Town name"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: "Link Provincetown, MA" }));
    expect(await screen.findByText("That town is used by another municipality.")).toBeInTheDocument();
    expect(await screen.findByText("Used by /other")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link Provincetown, MA" })).not.toBeInTheDocument();
  });

  it("enables the Link button again after a network error", async () => {
    server.use(
      http.get("*/api/v1/admin/tenants/by-slug/ptown", () => HttpResponse.json(detail)),
      http.get("*/api/v1/admin/towns", () => HttpResponse.json([ptown])),
      http.put("*/api/v1/admin/tenants/m1/town", () => HttpResponse.error()),
    );
    const { user } = renderWithProviders(<Municipality />, {
      route: "/admin/municipalities/ptown",
      path: "/admin/municipalities/:slug",
      apex: true,
    });
    await user.type(await screen.findByLabelText("Town name"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Search" }));
    const link = await screen.findByRole("button", { name: "Link Provincetown, MA" });
    await user.click(link);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Link Provincetown, MA" })).toBeEnabled());
  });

  it("does not count commas in the 2-letter check", async () => {
    server.use(http.get("*/api/v1/admin/tenants/by-slug/ptown", () => HttpResponse.json(detail)));
    const { user } = renderWithProviders(<Municipality />, {
      route: "/admin/municipalities/ptown",
      path: "/admin/municipalities/:slug",
      apex: true,
    });
    await user.type(await screen.findByLabelText("Town name"), ", ,");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Type at least 2 letters of the town's name.")).toBeInTheDocument();
  });
});
