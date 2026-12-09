import { describe, it, expect, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import Municipality from "./Municipality";
import { appHost } from "../lib/appBase";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

// MapLibre cannot start under jsdom. Stub the picker with a move button so tests can exercise location autosave.
vi.mock("../map/LocationPicker", () => ({
  DEFAULT_LOCATION: { centerLng: -70.5, centerLat: 42.3, zoom: 8 },
  LocationPicker: ({ onChange }: { onChange: (v: { centerLng: number; centerLat: number; zoom: number }) => void }) => (
    <div data-testid="location-picker">
      <button type="button" onClick={() => onChange({ centerLng: -70.18, centerLat: 42.05, zoom: 13 })}>
        Move harbor pin
      </button>
    </div>
  ),
}));

const detail = {
  id: "m1",
  slug: "ptown",
  name: "Provincetown Harbor",
  primaryColor: "#0ea5e9",
  createdAt: "2026-01-01T00:00:00Z",
  admins: [],
};

function workspaceFor(m: typeof detail & { town?: Record<string, unknown> }) {
  const town = m.town as { geoid?: string; name?: string; state?: string; website?: string | null } | undefined;
  return {
    authority: {
      name: m.name,
      slug: m.slug,
      active: true,
      isCustomer: true,
      tenantId: m.id,
      primaryColor: m.primaryColor,
      logoUrl: null,
      townGeoid: town?.geoid ?? null,
      townName: town?.name ?? null,
      state: town?.state ?? null,
      coastal: true,
      hidden: false,
      website: town?.website ?? null,
      researchStatus: "not_researched",
      needsReviewCount: 0,
      researchState: town?.geoid ? { townGeoid: town.geoid, slug: m.slug } : undefined,
    },
    municipality: m,
    approvedFacts: [],
    proposedFacts: [],
    fields: [],
    proposedFields: [],
    settings: {
      autoApproveEnabled: false,
      autoApproveThreshold: 0.9,
      updatedAt: "2026-12-09T00:00:00Z",
    },
    auditLog: [],
  };
}

describe("Municipality", () => {
  it("shows the Authority address, max-w-none layout, back link, and no Remove the link or Domains section", async () => {
    const m = {
      ...detail,
      town: { geoid: "2500155500", name: "Provincetown", state: "MA", suggestedSlug: "provincetown-ma", municipalitySlug: "ptown" },
    };
    server.use(http.get("*/api/v1/admin/authorities/ptown/research", () => HttpResponse.json(workspaceFor(m))));

    renderWithProviders(<Municipality />, {
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
      apex: true,
    });

    expect(await screen.findByText(/Address:/)).toBeInTheDocument();
    expect(document.title).toContain("Authority");
    const back = screen.getByRole("link", { name: "← Authorities" });
    expect(back).toHaveAttribute("href", "/console/authorities");
    expect(back.parentElement).toHaveClass("max-w-none");
    const link = screen.getByRole("link", { name: `${appHost()}/ptown` });
    expect(link).toHaveAttribute("href", "/ptown");
    expect(screen.queryByRole("heading", { name: "Domains" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove the link" })).not.toBeInTheDocument();
  });

  const ptown = { geoid: "2500155500", name: "Provincetown", state: "MA", suggestedSlug: "provincetown-ma" };

  it("links the Authority to its town and saves the town website", async () => {
    let current: typeof detail & { town?: Record<string, unknown> } = { ...detail };
    const bodies: unknown[] = [];
    let searched = "";
    server.use(
      http.get("*/api/v1/admin/authorities/ptown/research", () => HttpResponse.json(workspaceFor(current))),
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

    await user.click(await screen.findByRole("button", { name: /Authority details/ }));
    expect(await screen.findByText("No town is linked.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Town name"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Truro, MA")).toBeInTheDocument();
    expect(searched).toBe("provincetown");
    expect(screen.getByText("Used by /truro")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link Truro, MA" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Link Provincetown, MA" }));
    expect(await screen.findByText("Provincetown, MA", { selector: "strong" })).toBeInTheDocument();
    expect(bodies[0]).toEqual({ townGeoid: "2500155500" });

    await user.type(screen.getByLabelText("Town website"), "https://www.provincetown-ma.gov");
    fireEvent.blur(screen.getByLabelText("Town website"));
    const websiteForm = screen.getByRole("form", { name: "Edit town website" });
    expect(await within(websiteForm).findByText("Saved ✓")).toBeInTheDocument();
    expect(bodies[1]).toEqual({ townGeoid: "2500155500", website: "https://www.provincetown-ma.gov" });
    expect(screen.queryByRole("button", { name: "Save website" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove the link" })).not.toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("blocks invalid town website format without losing the draft, shows server errors with Retry, and asks for 2 letters before a search", async () => {
    let putCalls = 0;
    let failNext = true;
    server.use(
      http.get("*/api/v1/admin/authorities/ptown/research", () =>
        HttpResponse.json(workspaceFor({ ...detail, town: { ...ptown, municipalitySlug: "ptown" } })),
      ),
      http.put("*/api/v1/admin/tenants/m1/town", async ({ request }) => {
        putCalls += 1;
        const body = (await request.json()) as { townGeoid: string; website?: string };
        if (failNext) {
          return HttpResponse.json(
            { message: "Enter the full address of the website, for example https://www.provincetown-ma.gov.", field: "website" },
            { status: 400 },
          );
        }
        return HttpResponse.json({ ...detail, town: { ...ptown, website: body.website || null, municipalitySlug: "ptown" } });
      }),
    );

    const { user } = renderWithProviders(<Municipality />, {
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
      apex: true,
    });

    await user.click(await screen.findByRole("button", { name: /Authority details/ }));
    await user.type(await screen.findByLabelText("Town name"), "p");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Type at least 2 letters of the town's name.")).toBeInTheDocument();

    const websiteInput = screen.getByLabelText("Town website");
    await user.type(websiteInput, "provincetown");
    fireEvent.blur(websiteInput);
    expect(
      await screen.findByText("Enter the full address of the website, for example https://www.provincetown-ma.gov."),
    ).toBeInTheDocument();
    expect(websiteInput).toHaveValue("provincetown");
    expect(putCalls).toBe(0);

    await user.clear(websiteInput);
    await user.type(websiteInput, "https://www.provincetown-ma.gov");
    fireEvent.blur(websiteInput);
    const websiteForm = screen.getByRole("form", { name: "Edit town website" });
    expect(await within(websiteForm).findByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(putCalls).toBe(1);

    failNext = false;
    await user.click(within(websiteForm).getByRole("button", { name: "Retry" }));
    expect(await within(websiteForm).findByText("Saved ✓")).toBeInTheDocument();
    expect(putCalls).toBe(2);
  });

  it("autosaves branding fields, color picker, and harbor location with validation and retry", async () => {
    const patches: unknown[] = [];
    const locs: unknown[] = [];
    let failPatch = false;
    let failLoc = true;
    server.use(
      http.get("*/api/v1/admin/authorities/ptown/research", () => HttpResponse.json(workspaceFor(detail))),
      http.patch("*/api/v1/admin/tenants/m1", async ({ request }) => {
        const body = (await request.json()) as { name?: string; primaryColor?: string; logoUrl?: string };
        patches.push(body);
        if (failPatch) return HttpResponse.json({ message: "Server busy." }, { status: 500 });
        return HttpResponse.json({
          ...detail,
          name: body.name ?? detail.name,
          primaryColor: body.primaryColor ?? detail.primaryColor,
          ...(body.logoUrl ? { logoUrl: body.logoUrl } : {}),
        });
      }),
      http.put("*/api/v1/admin/tenants/m1/location", async ({ request }) => {
        const body = await request.json();
        locs.push(body);
        if (failLoc) return HttpResponse.json({ message: "Location error." }, { status: 500 });
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = renderWithProviders(<Municipality />, {
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
      apex: true,
    });

    await user.click(await screen.findByRole("button", { name: /Authority details/ }));
    const brandingForm = await screen.findByRole("form", { name: "Branding" });
    expect(screen.queryByRole("button", { name: "Save branding" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save location" })).not.toBeInTheDocument();

    const nameInput = within(brandingForm).getByLabelText("Name");
    await user.clear(nameInput);
    fireEvent.blur(nameInput);
    expect(within(brandingForm).getByText("Name is required.")).toBeInTheDocument();
    expect(patches).toHaveLength(0);

    await user.type(nameInput, "Provincetown Harbormaster");
    expect(await within(brandingForm).findByText("Saved ✓")).toBeInTheDocument();
    expect(patches[0]).toEqual({ name: "Provincetown Harbormaster", primaryColor: "#0ea5e9" });

    fireEvent.change(within(brandingForm).getByLabelText("Brand color"), { target: { value: "#0369a1" } });
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ name: "Provincetown Harbormaster", primaryColor: "#0369a1" });

    failPatch = true;
    const logoInput = within(brandingForm).getByLabelText("Logo URL (optional)");
    await user.type(logoInput, "https://ptown.example/logo.png");
    fireEvent.blur(logoInput);
    expect(await within(brandingForm).findByText("Server busy.")).toBeInTheDocument();
    expect(logoInput).toHaveValue("https://ptown.example/logo.png");

    failPatch = false;
    await user.click(within(brandingForm).getByRole("button", { name: "Retry" }));
    expect(await within(brandingForm).findByText("Saved ✓")).toBeInTheDocument();
    expect(patches[3]).toEqual({
      name: "Provincetown Harbormaster",
      primaryColor: "#0369a1",
      logoUrl: "https://ptown.example/logo.png",
    });

    const locSection = screen.getByRole("region", { name: "Harbor location" });
    await user.click(within(locSection).getByRole("button", { name: "Move harbor pin" }));
    expect(await within(locSection).findByText("Location error.")).toBeInTheDocument();
    expect(locs).toHaveLength(1);

    failLoc = false;
    await user.click(within(locSection).getByRole("button", { name: "Retry" }));
    expect(await within(locSection).findByText("Saved ✓")).toBeInTheDocument();
    expect(locs).toHaveLength(2);
    expect(locs[1]).toEqual({ centerLat: 42.05, centerLng: -70.18, zoom: 13 });
  });

  it("shows the server's message on a 409 and then marks the town as used", async () => {
    let taken = false;
    server.use(
      http.get("*/api/v1/admin/authorities/ptown/research", () => HttpResponse.json(workspaceFor(detail))),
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
    await user.click(await screen.findByRole("button", { name: /Authority details/ }));
    await user.type(await screen.findByLabelText("Town name"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: "Link Provincetown, MA" }));
    expect(await screen.findByText("That town is used by another municipality.")).toBeInTheDocument();
    expect(await screen.findByText("Used by /other")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link Provincetown, MA" })).not.toBeInTheDocument();
  });

  it("enables the Link button again after a network error", async () => {
    server.use(
      http.get("*/api/v1/admin/authorities/ptown/research", () => HttpResponse.json(workspaceFor(detail))),
      http.get("*/api/v1/admin/towns", () => HttpResponse.json([ptown])),
      http.put("*/api/v1/admin/tenants/m1/town", () => HttpResponse.error()),
    );
    const { user } = renderWithProviders(<Municipality />, {
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
      apex: true,
    });
    await user.click(await screen.findByRole("button", { name: /Authority details/ }));
    await user.type(await screen.findByLabelText("Town name"), "provincetown");
    await user.click(screen.getByRole("button", { name: "Search" }));
    const link = await screen.findByRole("button", { name: "Link Provincetown, MA" });
    await user.click(link);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Link Provincetown, MA" })).toBeEnabled());
  });

  it("does not count commas in the 2-letter check", async () => {
    server.use(http.get("*/api/v1/admin/authorities/ptown/research", () => HttpResponse.json(workspaceFor(detail))));
    const { user } = renderWithProviders(<Municipality />, {
      route: "/console/authorities/ptown",
      path: "/console/authorities/:slug",
      apex: true,
    });
    await user.click(await screen.findByRole("button", { name: /Authority details/ }));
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
        http.get("*/api/v1/admin/authorities/ptown/research", () =>
          HttpResponse.json(workspaceFor({ ...detail, admins } as typeof detail)),
        ),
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
      await user.click(await screen.findByRole("button", { name: /Authority details/ }));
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
        http.get("*/api/v1/admin/authorities/ptown/research", () =>
          HttpResponse.json(workspaceFor({ ...detail, admins: [boss, { ...boss, id: "a2", email: "OPS@harbor.app" }] } as typeof detail)),
        ),
      );
      const { user } = mount();
      await user.click(await screen.findByRole("button", { name: /Authority details/ }));
      expect(await screen.findByText("OPS@harbor.app")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add me as admin" })).not.toBeInTheDocument();
    });

    it("shows the button again when the super user's admin record is deactivated", async () => {
      server.use(
        http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
        http.get("*/api/v1/admin/authorities/ptown/research", () =>
          HttpResponse.json(workspaceFor({ ...detail, admins: [{ ...boss, email: "ops@harbor.app", status: "deactivated" }] } as typeof detail)),
        ),
      );
      const { user } = mount();
      await user.click(await screen.findByRole("button", { name: /Authority details/ }));
      expect(await screen.findByRole("button", { name: "Add me as admin" })).toBeInTheDocument();
    });
  });

  describe("research again and tracked sources", () => {
    const superMe = { ...defaultMe, id: "s1", email: "ops@harbor.app", role: undefined, realm: "platform", isPlatformAdmin: true };
    const mount = () =>
      renderWithProviders(<Municipality />, {
        route: "/console/authorities/ptown",
        path: "/console/authorities/:slug",
        apex: true,
      });

    it("queues research again from the header and refreshes tracked sources", async () => {
      let postCount = 0;
      let sourcesRequests = 0;
      server.use(
        http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
        http.get("*/api/v1/admin/authorities/ptown/research", () =>
          HttpResponse.json(
            workspaceFor({
              ...detail,
              town: { geoid: "2500155500", name: "Provincetown", state: "MA", suggestedSlug: "provincetown-ma", municipalitySlug: "ptown" },
            }),
          ),
        ),
        http.post("*/api/v1/admin/authorities/ptown/research-again", () => {
          postCount += 1;
          return HttpResponse.json({
            townGeoid: "2500155500",
            slug: "ptown",
            researchRequestedAt: "2026-12-09T10:00:00Z",
          });
        }),
        http.get("*/api/v1/admin/authorities/ptown/sources", () => {
          sourcesRequests += 1;
          return HttpResponse.json({
            townGeoid: "2500155500",
            state: {
              townGeoid: "2500155500",
              slug: "ptown",
              sourceChangedAt: "2026-12-09T09:00:00Z",
              sourceChangeReason: "Source content changed",
              researchRequestedAt: postCount > 0 ? "2026-12-09T10:00:00Z" : null,
            },
            sources: [
              {
                url: "https://www.provincetown-ma.gov/harbor",
                format: "html",
                contentType: "text/html",
                lastStatus: 200,
                lastCheckedAt: "2026-12-09T09:00:00Z",
                errorCount: 0,
                factCount: 4,
              },
              {
                url: "https://www.provincetown-ma.gov/fees.pdf",
                format: "pdf",
                contentType: "application/pdf",
                lastStatus: 404,
                lastCheckedAt: "2026-12-09T09:05:00Z",
                errorCount: 2,
                lastError: "HTTP 404",
                factCount: 1,
              },
            ],
          });
        }),
      );

      const { user } = mount();
      const researchBtn = await screen.findByRole("button", { name: "Research again" });
      expect(sourcesRequests).toBe(0);

      const toggle = screen.getByRole("button", { name: /Tracked sources/ });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      await user.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");

      expect(await screen.findByText("https://www.provincetown-ma.gov/harbor")).toBeInTheDocument();
      expect(screen.getByText("https://www.provincetown-ma.gov/fees.pdf")).toBeInTheDocument();
      expect(screen.getByText("HTML")).toBeInTheDocument();
      expect(screen.getByText("PDF")).toBeInTheDocument();
      expect(screen.getByText("200")).toBeInTheDocument();
      expect(screen.getByText("404")).toBeInTheDocument();
      expect(screen.getByText("HTTP 404")).toBeInTheDocument();
      expect(screen.getByText("Source content changed")).toBeInTheDocument();
      expect(sourcesRequests).toBe(1);

      await user.click(researchBtn);
      expect(await screen.findByText("Authority queued for research.")).toBeInTheDocument();
      expect(postCount).toBe(1);
      await waitFor(() => expect(sourcesRequests).toBe(2));
      expect(document.querySelectorAll("form form")).toHaveLength(0);
    });

    it("shows loading, empty, and retryable error states in the Tracked sources drawer", async () => {
      let failSources = true;
      let releaseLoad!: () => void;
      const slowFirst = new Promise<void>((resolve) => {
        releaseLoad = resolve;
      });
      server.use(
        http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
        http.get("*/api/v1/admin/authorities/ptown/research", () => HttpResponse.json(workspaceFor(detail))),
        http.get("*/api/v1/admin/authorities/ptown/sources", async () => {
          if (failSources) {
            await slowFirst;
            return HttpResponse.json({ message: "Sources unavailable." }, { status: 500 });
          }
          return HttpResponse.json({
            townGeoid: null,
            state: { slug: "ptown" },
            sources: [],
          });
        }),
      );

      const { user } = mount();
      await user.click(await screen.findByRole("button", { name: /Tracked sources/ }));
      expect(screen.getByText("Loading tracked sources…")).toBeInTheDocument();
      releaseLoad();

      expect(await screen.findByText("Sources unavailable.")).toBeInTheDocument();
      failSources = false;
      const sourcesRegion = screen.getByRole("region", { name: "Tracked sources" });
      await user.click(within(sourcesRegion).getByRole("button", { name: "Retry" }));
      expect(await screen.findByText("No tracked sources yet.")).toBeInTheDocument();
    });

    it("surfaces server error on 403/409 from Research again and hides controls from non-superusers", async () => {
      server.use(
        http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
        http.get("*/api/v1/admin/authorities/ptown/research", () => HttpResponse.json(workspaceFor(detail))),
        http.post("*/api/v1/admin/authorities/ptown/research-again", () =>
          HttpResponse.json({ message: "Forbidden." }, { status: 403 }),
        ),
      );
      const { user } = mount();
      await user.click(await screen.findByRole("button", { name: "Research again" }));
      expect(await screen.findByText("Forbidden.")).toBeInTheDocument();

      server.use(
        http.get("*/api/v1/auth/me", () => HttpResponse.json(defaultMe)),
        http.get("*/api/v1/admin/authorities/ptown/research", () => HttpResponse.json(workspaceFor(detail))),
      );
      mount();
      await waitFor(() => expect(screen.getAllByText(/Address:/).length).toBeGreaterThanOrEqual(2));
      expect(screen.getAllByRole("button", { name: "Research again" })).toHaveLength(1);
    });
  });
});
