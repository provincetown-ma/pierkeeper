import { describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import MooringPage from "./MooringPage";
import App from "../App";
import { ADMIN_GROUPS, isActive } from "../nav/navLinks";
import { FlashProvider } from "../flash/FlashProvider";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { defaultMe, server } from "../test/server";
import { currentBasePath } from "../tenant/context";
import { resetTownCache } from "../tenant/townCache";

const sampleMooring = {
  id: "11111111-1111-1111-1111-111111111111",
  geom: { type: "Point", coordinates: [-70.18456, 42.05123] },
  reservedRadiusM: 15,
  status: "assigned",
  physicalState: "set_in_service",
  ownerUserId: "22222222-2222-2222-2222-222222222222",
  label: "M-114",
  useClass: "Commercial",
  season: "Apr 15 – Nov 15",
  ratedCapacityFt: 36,
  transientUse: false,
  fieldValues: { bottom_type: "Mud", chain_size_in: 0.75, inspected: true },
  removedAt: null,
};

describe("MooringPage", () => {
  beforeEach(() => {
    server.use(http.get("*/api/v1/map", () => new HttpResponse(null, { status: 404 })));
  });

  it("renders loading state first and then ready Mooring fields in Tideline DetailsLayout", async () => {
    let resolveMooring!: (res: HttpResponse<typeof sampleMooring>) => void;
    server.use(
      http.get("*/api/v1/admin/moorings/:id", () =>
        new Promise<HttpResponse<typeof sampleMooring>>((resolve) => {
          resolveMooring = resolve;
        }),
      ),
      http.get("*/api/v1/map", () =>
        HttpResponse.json({
          settings: {
            defaultZoom: 13,
            defaultReservedRadiusM: 15,
            ownershipVisibility: "occupancy_only",
            depthUnit: "m",
          },
          restrictedAreas: { type: "FeatureCollection", features: [] },
          moorings: { type: "FeatureCollection", features: [] },
          mooringFields: { type: "FeatureCollection", features: [] },
        }),
      ),
    );

    const { container } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${sampleMooring.id}`,
      path: "/console/moorings/:id",
    });

    const loadingStatus = await screen.findByText("Loading mooring details…");
    expect(loadingStatus.closest('[role="status"]')).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Harbor settings" })).toHaveAttribute(
      "href",
      "/console/harbor",
    );

    resolveMooring(HttpResponse.json(sampleMooring));

    const banner = await screen.findByRole("banner", { name: "Mooring overview" });
    expect(screen.getByRole("main")).toHaveClass("tideline-surface", "tideline-type");
    await waitFor(() => expect(document.title).toContain("Mooring"));

    // FactsBox label in .tideline-mono, coordinates & radius in .tideline-tabular, status with StateGlyph
    const labelValue = within(banner).getAllByText("M-114").find((el) => el.tagName === "DD");
    expect(labelValue).toHaveClass("tideline-mono");
    const coordsValue = within(banner).getByText("42.05123, -70.18456");
    expect(coordsValue).toHaveClass("tideline-tabular");
    const radiusValue = within(banner).getByText("15.0 m");
    expect(radiusValue).toHaveClass("tideline-tabular");

    expect(banner.querySelector('svg[data-state="held"][data-shape="dot"]')).toBeInTheDocument();
    expect(within(banner).getByText("Assigned")).toBeVisible();
    expect(within(banner).getByText("Physical: Set in service")).toBeVisible();
    expect(screen.queryByRole("note", { name: "Mooring availability" })).not.toBeInTheDocument();
    expect(within(banner).getByRole("link", { name: "View person record" })).toHaveAttribute(
      "href",
      `/console/users/${sampleMooring.ownerUserId}`,
    );

    // Primary Open map action uses Chart magenta and links to /?lng=...&lat=...
    const openMap = screen.getByRole("link", { name: "Open map" });
    expect(openMap).toHaveClass("bg-tideline-magenta", "min-h-11", "text-white");
    expect(openMap).toHaveAttribute("href", "/?lng=-70.18456&lat=42.05123");

    // Two-column responsive layout (stacks at 390 px, 1/3 + 2/3 at 1440 px)
    const grid = container.querySelector('[data-details-grid="two-column"]');
    expect(grid).toHaveClass("grid-cols-1", "lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]");

    // Existing Mooring fields and inline physicalState selector in DetailsCard
    const detailsRegion = screen.getByRole("region", { name: "Mooring details" });
    expect(within(detailsRegion).getByLabelText("Physical state")).toHaveValue("set_in_service");
    expect(within(detailsRegion).getByText("Set in service")).toBeInTheDocument();
    expect(within(detailsRegion).getByText("36 ft")).toHaveClass("tideline-tabular");
    expect(within(detailsRegion).getByText("Commercial")).toBeInTheDocument();
    expect(within(detailsRegion).getByText("Apr 15 – Nov 15")).toBeInTheDocument();
    expect(within(detailsRegion).getByText("No")).toBeInTheDocument();
    expect(within(detailsRegion).getByText(sampleMooring.id)).toHaveClass("tideline-mono");

    const customRegion = screen.getByRole("region", { name: "Custom fields" });
    expect(within(customRegion).getByText("bottom_type")).toHaveClass("tideline-mono");
    expect(within(customRegion).getByText("Mud")).toBeInTheDocument();
    expect(within(customRegion).getByText("Yes")).toBeInTheDocument();
  });

  it("renders missing state on 404 and 403", async () => {
    server.use(
      http.get("*/api/v1/admin/moorings/:id", () =>
        HttpResponse.json({ message: "We did not find that mooring." }, { status: 404 }),
      ),
    );

    const first = renderWithProviders(<MooringPage />, {
      route: "/console/moorings/missing-id",
      path: "/console/moorings/:id",
    });

    expect(await screen.findByText("We could not find this mooring.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Harbor settings" })).toHaveAttribute(
      "href",
      "/console/harbor",
    );
    first.unmount();

    server.use(
      http.get("*/api/v1/admin/moorings/:id", () => new HttpResponse(null, { status: 403 })),
    );

    renderWithProviders(<MooringPage />, {
      route: "/console/moorings/forbidden-id",
      path: "/console/moorings/:id",
    });

    expect(await screen.findByText("We could not find this mooring.")).toBeInTheDocument();
  });

  it("renders error state on failure and recovers via Try again", async () => {
    let attempts = 0;
    server.use(
      http.get("*/api/v1/admin/moorings/:id", () => {
        attempts += 1;
        if (attempts === 1) {
          return HttpResponse.json({ message: "Server error" }, { status: 500 });
        }
        return HttpResponse.json({
          ...sampleMooring,
          status: "available",
          ownerUserId: null,
          removedAt: "2026-10-05T12:00:00Z",
          fieldValues: {},
        });
      }),
    );

    const { user } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${sampleMooring.id}`,
      path: "/console/moorings/:id",
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Mooring details could not be loaded.",
    );

    await user.click(screen.getByRole("button", { name: "Try again" }));

    const banner = await screen.findByRole("banner", { name: "Mooring overview" });
    expect(banner.querySelector('svg[data-state="open"][data-shape="open-ring"]')).toBeInTheDocument();
    expect(within(banner).getByText("Available")).toBeVisible();
    expect(screen.getByRole("note", { name: "Archived mooring" })).toHaveTextContent(
      "Archived on Oct 5, 2026",
    );
    expect(screen.getByText("No custom fields recorded.")).toBeInTheDocument();
  });

  it("requires Admin access in App routing and marks Harbor settings active in nav", async () => {
    const harborItem = ADMIN_GROUPS.flatMap((g) => g.links).find(
      (l) => l.to === "/console/harbor",
    )!;
    expect(isActive(harborItem, `/console/moorings/${sampleMooring.id}`)).toBe(true);

    const fetchSpy = vi.fn();
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })),
      http.get("*/api/v1/admin/moorings/:id", () => {
        fetchSpy();
        return HttpResponse.json(sampleMooring);
      }),
    );

    const customerView = render(
      <FlashProvider>
        <MemoryRouter
          basename={currentBasePath()}
          initialEntries={[`/provincetown/console/moorings/${sampleMooring.id}`]}
        >
          <App />
        </MemoryRouter>
      </FlashProvider>,
    );

    expect(await screen.findByRole("heading", { name: "Provincetown Harbor" })).toBeInTheDocument();
    expect(screen.queryByRole("banner", { name: "Mooring overview" })).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    customerView.unmount();

    resetTownCache();
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json(defaultMe)));
    render(
      <FlashProvider>
        <MemoryRouter
          basename={currentBasePath()}
          initialEntries={[`/provincetown/console/moorings/${sampleMooring.id}`]}
        >
          <App />
        </MemoryRouter>
      </FlashProvider>,
    );

    expect(await screen.findByRole("banner", { name: "Mooring overview" })).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("shows independent physicalState and status StateGlyph pills plus an availability StateBanner when unpermitted", async () => {
    server.use(
      http.get("*/api/v1/admin/moorings/:id", () =>
        HttpResponse.json({
          ...sampleMooring,
          status: "available",
          physicalState: "damaged",
          ownerUserId: null,
        }),
      ),
    );

    renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${sampleMooring.id}`,
      path: "/console/moorings/:id",
    });

    const header = await screen.findByRole("banner", { name: "Mooring overview" });
    expect(header.querySelector('svg[data-state="open"][data-shape="open-ring"]')).toBeInTheDocument();
    expect(header.querySelector('svg[data-state="lapses_soon"][data-shape="ringed-dot"]')).toBeInTheDocument();
    expect(within(header).getByText("Available")).toBeVisible();
    expect(within(header).getByText("Physical: Damaged")).toBeVisible();

    const availBanner = screen.getByRole("note", { name: "Mooring availability" });
    expect(availBanner.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(availBanner).getByText("Available for a permit")).toBeInTheDocument();

    const issueLink = within(availBanner).getByRole("link", { name: "Issue a permit" });
    expect(issueLink).toHaveClass("bg-tideline-magenta", "text-white");
    expect(issueLink).toHaveAttribute("href", `/console/issue?mooring=${sampleMooring.id}`);

    const offerLink = within(availBanner).getByRole("link", { name: "Offer" });
    expect(offerLink).toHaveAttribute("href", "/console/permits?tab=waitlists");
  });

  it("edits physicalState inline with autosave, keeps unsaved selection on ErrorResponse, and recovers via Retry", async () => {
    let attempt = 0;
    const puts: Array<Record<string, unknown>> = [];
    server.use(
      http.get("*/api/v1/admin/moorings/:id", () =>
        HttpResponse.json({
          ...sampleMooring,
          status: "expired",
          physicalState: "unknown",
          ownerUserId: null,
        }),
      ),
      http.put("*/api/v1/admin/moorings/:id", async ({ request }) => {
        attempt += 1;
        const body = (await request.json()) as Record<string, unknown>;
        puts.push(body);
        if (attempt === 1) {
          return HttpResponse.json(
            { message: "Choose a valid physical state.", field: "physicalState" },
            { status: 400 },
          );
        }
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${sampleMooring.id}`,
      path: "/console/moorings/:id",
    });

    const select = (await screen.findByLabelText("Physical state")) as HTMLSelectElement;
    expect(select).toHaveValue("unknown");
    expect(screen.getByRole("note", { name: "Mooring availability" })).toBeInTheDocument();

    await user.selectOptions(select, "out_of_water");

    expect(await screen.findByText("Choose a valid physical state.")).toBeInTheDocument();
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveValue("out_of_water");
    expect(puts).toEqual([{ physicalState: "out_of_water" }]);

    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(screen.queryByText("Choose a valid physical state.")).not.toBeInTheDocument();
    expect(select).toHaveAttribute("aria-invalid", "false");
    expect(puts).toEqual([
      { physicalState: "out_of_water" },
      { physicalState: "out_of_water" },
    ]);

    const header = screen.getByRole("banner", { name: "Mooring overview" });
    expect(within(header).getByText("Physical: Out of water")).toBeVisible();
    expect(header.querySelector('svg[data-state="in_grace"][data-shape="half-dot"]')).toBeInTheDocument();
  });

  it("renders separate pills, availability banner, and inline physicalState controls across 1440 px and 390 px without nested forms", async () => {
    server.use(
      http.get("*/api/v1/admin/moorings/:id", () =>
        HttpResponse.json({
          ...sampleMooring,
          status: "available",
          physicalState: "planned",
          ownerUserId: null,
        }),
      ),
    );

    const prevWidth = window.innerWidth;
    try {
      for (const width of [1440, 390]) {
        Object.defineProperty(window, "innerWidth", { value: width, writable: true, configurable: true });
        window.dispatchEvent(new Event("resize"));

        const view = renderWithProviders(<MooringPage />, {
          route: `/console/moorings/${sampleMooring.id}`,
          path: "/console/moorings/:id",
        });

        const header = await screen.findByRole("banner", { name: "Mooring overview" });
        expect(within(header).getByText("Available")).toBeVisible();
        expect(within(header).getByText("Physical: Planned")).toBeVisible();

        const availBanner = screen.getByRole("note", { name: "Mooring availability" });
        expect(within(availBanner).getByRole("link", { name: "Issue a permit" })).toHaveClass("bg-tideline-magenta");
        expect(within(availBanner).getByRole("link", { name: "Offer" })).toBeInTheDocument();

        const select = screen.getByLabelText("Physical state");
        expect(select).toHaveClass("min-h-11", "w-full");
        expect(select).toHaveValue("planned");

        const grid = view.container.querySelector('[data-details-grid="two-column"]');
        expect(grid).toHaveClass("grid-cols-1", "lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]");
        expect(document.querySelectorAll("form form")).toHaveLength(0);

        view.unmount();
      }
    } finally {
      Object.defineProperty(window, "innerWidth", { value: prevWidth, writable: true, configurable: true });
      window.dispatchEvent(new Event("resize"));
    }
  });
});
