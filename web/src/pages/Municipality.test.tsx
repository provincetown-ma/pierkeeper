import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import Municipality from "./Municipality";
import { appHost } from "../lib/appBase";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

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
  it("shows the Authority address, max-w-none layout, back link, and no Remove the link or Domains section", async () => {
    server.use(http.get("*/api/v1/admin/tenants/by-slug/ptown", () => HttpResponse.json({ ...detail, town: { geoid: "2500155500", name: "Provincetown", state: "MA", suggestedSlug: "provincetown-ma", municipalitySlug: "ptown" } })));

    renderWithProviders(<Municipality />, {
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
      apex: true,
    });

    expect(await screen.findByText(/Address:/)).toBeInTheDocument();
    expect(document.title).toContain("Authority");
    const back = screen.getByRole("link", { name: "← Authority" });
    expect(back).toHaveAttribute("href", "/console/authorities");
    expect(back.parentElement).toHaveClass("max-w-none");
    const link = screen.getByRole("link", { name: `${appHost()}/ptown` });
    expect(link).toHaveAttribute("href", "/ptown");
    expect(screen.queryByRole("heading", { name: "Domains" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove the link" })).not.toBeInTheDocument();
  });

  const ptown = { geoid: "2500155500", name: "Provincetown", state: "MA", suggestedSlug: "provincetown-ma" };

  it("links the Authority to its town and saves the town website", async () => {
    let current: Record<string, unknown> = { ...detail };
    const bodies: unknown[] = [];
    let searched = "";
    server.use(
      http.get("*/api/v1/admin/tenants/by-slug/ptown", () => HttpResponse.json(current)),
      http.get("*/api/v1/admin/towns", ({ request }) => {
        searched = new URL(request.url).searchParams.get("q") ?? "";
        return HttpResponse.json([
          ptown,
          { geoid: "2500170605", name: "Truro", state: "MA", suggestedSlug: "truro-ma", municipalitySlug: "truro" },
        ]);
      }),
      http.put("*/api/v1/admin/tenants/m1/town", async ({ request }) => {
        const body = (await request.json()) as { townGeoid: string; website?: string };
        bodies.push(body);
        current = { ...detail, town: { ...ptown, website: body.website || null, municipalitySlug: "ptown" } };
        return HttpResponse.json(current);
      }),
    );

    const { user } = renderWithProviders(<Municipality />, {
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
      apex: true,
    });

    expect(await screen.findByText("No town is linked.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Town name"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Truro, MA")).toBeInTheDocument();
    expect(searched).toBe("provincetown");
    // Another Authority uses Truro: no link button for it.
    expect(screen.getByText("Used by /truro")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link Truro, MA" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Link Provincetown, MA" }));
    expect(await screen.findByText("Provincetown, MA", { selector: "strong" })).toBeInTheDocument();
    expect(bodies[0]).toEqual({ townGeoid: "2500155500" });

    await user.type(screen.getByLabelText("Town website"), "https://www.provincetown-ma.gov");
    await user.click(screen.getByRole("button", { name: "Save website" }));
    expect(await screen.findByRole("button", { name: "Saved ✓" })).toBeInTheDocument();
    expect(bodies[1]).toEqual({ townGeoid: "2500155500", website: "https://www.provincetown-ma.gov" });
    expect(screen.queryByRole("button", { name: "Remove the link" })).not.toBeInTheDocument();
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
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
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
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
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
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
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
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
      apex: true,
    });
    await user.type(await screen.findByLabelText("Town name"), ", ,");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Type at least 2 letters of the town's name.")).toBeInTheDocument();
  });

  describe("admins", () => {
    const superMe = { ...defaultMe, id: "s1", email: "ops@harbor.app", role: undefined, realm: "platform", isPlatformAdmin: true };
    const boss = { id: "a1", email: "boss@ptown.example", role: "admin", status: "active", emailVerified: true };
    const mount = () =>
      renderWithProviders(<Municipality />, {
        route: "/console/authorities/ptown",
        path: "/console/authorities/:slug",
        apex: true,
      });

    it("lets a super user add himself as admin, then shows him in the list", async () => {
      let admins: unknown[] = [boss];
      const bodies: unknown[] = [];
      server.use(
        http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
        http.get("*/api/v1/admin/tenants/by-slug/ptown", () => HttpResponse.json({ ...detail, admins })),
        http.post("*/api/v1/admin/users", async ({ request }) => {
          const body = (await request.json()) as { email: string };
          bodies.push(body);
          const added = { id: "a2", email: body.email, role: "admin", status: "active", emailVerified: true };
          admins = [...admins, added];
          return HttpResponse.json(added);
        }),
      );
      const { user } = mount();
      expect(await screen.findByText("boss@ptown.example")).toBeInTheDocument();
      await user.click(await screen.findByRole("button", { name: "Add me as admin" }));
      expect(await screen.findByText("ops@harbor.app")).toBeInTheDocument();
      expect(bodies).toEqual([{ email: "ops@harbor.app", tenantSlug: "ptown" }]);
      expect(screen.queryByRole("button", { name: "Add me as admin" })).not.toBeInTheDocument();
      expect(screen.getByLabelText("Give admin access (email)")).toBeInTheDocument();
    });

    it("hides the button when the super user is already an admin of the town", async () => {
      server.use(
        http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
        http.get("*/api/v1/admin/tenants/by-slug/ptown", () =>
          HttpResponse.json({ ...detail, admins: [boss, { ...boss, id: "a2", email: "OPS@harbor.app" }] }),
        ),
      );
      mount();
      expect(await screen.findByText("OPS@harbor.app")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add me as admin" })).not.toBeInTheDocument();
    });

    it("shows the button again when the super user's admin record is deactivated", async () => {
      server.use(
        http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
        http.get("*/api/v1/admin/tenants/by-slug/ptown", () =>
          HttpResponse.json({ ...detail, admins: [{ ...boss, email: "ops@harbor.app", status: "deactivated" }] }),
        ),
      );
      mount();
      expect(await screen.findByRole("button", { name: "Add me as admin" })).toBeInTheDocument();
    });
  });
});
