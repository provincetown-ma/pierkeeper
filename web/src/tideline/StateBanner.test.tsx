import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { syncContextFromLocation } from "../tenant/context";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { defaultMe, defaultTenant, server } from "../test/server";
import {
  StateBannerGroup,
  resolveMunicipalityLabel,
  useDetailsCapabilities,
  type StateBannerItem,
} from "./StateBanner";

function enterTown(slug: string, subPath: string) {
  window.history.pushState(null, "", `/${slug}${subPath}`);
  syncContextFromLocation();
}

function BannerHarness({
  items = [],
  includeSupportBanner = true,
  checkedFeatures = ["messaging", "permits"],
}: {
  items?: readonly StateBannerItem[];
  includeSupportBanner?: boolean;
  checkedFeatures?: readonly ("messaging" | "permits" | "waitlists" | "chart")[];
}) {
  const capabilities = useDetailsCapabilities();
  return (
    <div>
      <div data-testid="resolved-town">
        {capabilities.municipalitySlug}:{resolveMunicipalityLabel(capabilities)}
      </div>
      <StateBannerGroup
        items={items}
        includeSupportBanner={includeSupportBanner}
        checkedFeatures={checkedFeatures}
        capabilities={capabilities}
      />
    </div>
  );
}

describe("StateBanner", () => {
  it("resolves the municipality from /<slug> via route and brand context without hardcoding town slugs", async () => {
    enterTown("gloucester", "/console/vessels/v1");
    server.use(
      http.get("*/gloucester/api/v1/tenant", () =>
        HttpResponse.json({
          ...defaultTenant,
          slug: "gloucester",
          name: "Gloucester Harbor",
          features: {
            chart: true,
            townSheet: true,
            messaging: false,
            waitlists: true,
            permits: true,
          },
        }),
      ),
      http.get("*/gloucester/api/v1/auth/me", () =>
        HttpResponse.json({
          ...defaultMe,
          role: "admin",
          permissions: ["sales.record"],
        }),
      ),
    );

    renderWithProviders(<BannerHarness />, {
      route: "/console/vessels/v1",
    });

    expect(await screen.findByText("gloucester:Gloucester Harbor")).toBeInTheDocument();
    const msgBanner = await screen.findByRole("note", {
      name: "Messaging is off in Gloucester Harbor.",
    });
    expect(msgBanner).toHaveTextContent(
      "Staff and owners cannot send new messages here while messaging is disabled.",
    );
  });

  it("gates banner actions and banners by server capabilities", async () => {
    const onIssue = vi.fn();
    const items: StateBannerItem[] = [
      {
        id: "mooring-available",
        tone: "action",
        glyphState: "open",
        glyphLabel: "Available",
        title: "This mooring is available.",
        description: "Offer it to the next person on the waitlist or issue a permit.",
        actions: [
          {
            label: "Offer to the next person",
            variant: "primary",
            requiredCapability: "canManageWaitlists",
          },
          {
            label: "Issue a permit",
            variant: "secondary",
            onClick: onIssue,
            requiredCapability: "canIssuePermits",
          },
        ],
      },
    ];

    server.use(
      http.get("*/api/v1/tenant", () =>
        HttpResponse.json({
          ...defaultTenant,
          features: {
            chart: true,
            townSheet: true,
            messaging: true,
            waitlists: false,
            permits: true,
          },
        }),
      ),
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({
          ...defaultMe,
          role: "admin",
          permissions: ["sales.record"],
        }),
      ),
    );

    const { user } = renderWithProviders(
      <BannerHarness items={items} checkedFeatures={["waitlists"]} />,
      { route: "/console/moorings/m1" },
    );

    const availableBanner = await screen.findByRole("note", {
      name: "This mooring is available.",
    });
    const issueBtn = await within(availableBanner).findByRole("button", {
      name: "Issue a permit",
    });
    expect(
      within(availableBanner).queryByRole("button", { name: "Offer to the next person" }),
    ).toBeNull();
    await user.click(issueBtn);
    expect(onIssue).toHaveBeenCalledTimes(1);

    expect(
      screen.getByRole("note", { name: "Waitlists are off in Provincetown Harbor." }),
    ).toBeInTheDocument();
  });

  it("shows a Superuser support-view banner naming the resolved municipality", async () => {
    enterTown("chatham", "/console/vessels/v1");
    server.use(
      http.get("*/chatham/api/v1/tenant", () =>
        HttpResponse.json({
          ...defaultTenant,
          slug: "chatham",
          name: "Chatham Harbormaster",
        }),
      ),
      http.get("*/chatham/api/v1/auth/me", () =>
        HttpResponse.json({
          ...defaultMe,
          role: "",
          realm: "tenant",
          isPlatformAdmin: true,
          permissions: [],
        }),
      ),
    );

    renderWithProviders(<BannerHarness />, {
      route: "/console/vessels/v1",
    });

    const supportBanner = await screen.findByRole("status", { name: "Support view" });
    expect(supportBanner).toHaveClass("tideline-hatch-magenta");
    expect(supportBanner).toHaveTextContent("Support view · Chatham Harbormaster");
  });

  it("resolves contextPath banner links against the active /<slug> municipality", async () => {
    enterTown("falmouth", "/console/moorings/m1");
    server.use(
      http.get("*/falmouth/api/v1/tenant", () =>
        HttpResponse.json({
          ...defaultTenant,
          slug: "falmouth",
          name: "Falmouth Harbor",
        }),
      ),
      http.get("*/falmouth/api/v1/auth/me", () =>
        HttpResponse.json({
          ...defaultMe,
          role: "admin",
          permissions: ["sales.record"],
        }),
      ),
    );

    const items: StateBannerItem[] = [
      {
        id: "issue",
        tone: "action",
        title: "Ready to issue",
        actions: [
          {
            label: "Issue permit",
            contextPath: "/console/issue",
            requiredCapability: "canIssuePermits",
          },
        ],
      },
    ];

    renderWithProviders(<BannerHarness items={items} />, {
      route: "/console/moorings/m1",
    });

    const link = await screen.findByRole("link", { name: "Issue permit" });
    expect(link).toHaveAttribute("href", "/falmouth/console/issue");
  });
});
