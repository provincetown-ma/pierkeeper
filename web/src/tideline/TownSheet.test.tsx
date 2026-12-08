import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

vi.mock("../tenant/context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tenant/context")>()),
  switchContext: vi.fn(),
}));

import { switchContext } from "../tenant/context";
import { TownSheet, type TownSheetHarborData, type TownSheetTown } from "./TownSheet";

function renderTownSheet(
  props: React.ComponentProps<typeof TownSheet>,
) {
  return render(
    <MemoryRouter>
      <TownSheet {...props} />
    </MemoryRouter>,
  );
}

const ACTIVE_TOWN: TownSheetTown = {
  geoid: "2500155500",
  name: "Provincetown",
  municipality: "Provincetown Harbor",
  state: "MA",
  slug: "provincetown",
  color: "#0369A1",
  vhfChannel: "9",
  season: "Apr 15 – Oct 31",
  waitlistCount: 86,
};

const SAMPLE_HARBOR_DATA: TownSheetHarborData = {
  moorings: {
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: { id: "A-01", available: true } },
      { type: "Feature", properties: { id: "A-02", status: "available" } },
      { type: "Feature", properties: { id: "A-03", status: "assigned" } },
      { type: "Feature", properties: { id: "A-04", available: false, status: "applied_for" } },
    ],
  },
};

describe("TownSheet", () => {
  it("renders an active PierKeeper town on Depth 1 Clear glass with tabular counts and actions", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onShowMoorings = vi.fn();

    renderTownSheet({
      town: ACTIVE_TOWN,
      harborData: SAMPLE_HARBOR_DATA,
      onClose,
      onShowMoorings,
    });

    const region = screen.getByRole("region", { name: "Provincetown Harbor" });
    expect(region).toHaveClass("tideline-glass-place", "tideline-type");
    expect(screen.getByText("Provincetown, MA")).toHaveClass("text-tideline-muted");
    expect(screen.getByRole("heading", { name: "Provincetown Harbor" })).toHaveClass(
      "text-tideline-abyss",
      "font-semibold",
      "text-base",
    );
    expect(screen.getByText("Season Apr 15 – Oct 31")).toHaveClass("text-tideline-slate");
    expect(screen.getByText("Runs on PierKeeper")).toBeVisible();

    const swatch = screen.getByTestId("town-color-swatch");
    expect(swatch).toHaveAttribute("aria-hidden", "true");
    expect(swatch).toHaveStyle({ backgroundColor: "rgb(3, 105, 161)" });

    const vhfRow = screen.getByText("Harbormaster on").closest("p") as HTMLElement;
    expect(vhfRow).toHaveClass("md:hidden");
    expect(within(vhfRow).getByText("VHF Ch 9")).toHaveClass("tideline-mono");

    const mooringTerm = screen.getByText("Moorings");
    const openTerm = screen.getByText("Open");
    const waitlistTerm = screen.getByText("Waitlist");

    const mooringValue = mooringTerm.nextElementSibling as HTMLElement;
    const openValue = openTerm.nextElementSibling as HTMLElement;
    const waitlistValue = waitlistTerm.nextElementSibling as HTMLElement;

    expect(mooringValue).toHaveTextContent("4");
    expect(openValue).toHaveTextContent("2");
    expect(waitlistValue).toHaveTextContent("86");
    expect(mooringValue).toHaveClass("tideline-tabular");
    expect(openValue).toHaveClass("tideline-tabular");
    expect(waitlistValue).toHaveClass("tideline-tabular");

    const applyLink = screen.getByRole("link", { name: "Request a mooring" });
    expect(applyLink).toHaveAttribute("href", "/provincetown/apply");
    expect(applyLink).toHaveClass("bg-tideline-magenta", "hover:bg-tideline-magenta-hover", "text-white");
    vi.mocked(switchContext).mockClear();
    await user.click(applyLink);
    expect(switchContext).toHaveBeenCalledTimes(1);
    expect(switchContext).toHaveBeenCalledWith("/provincetown/apply");

    const showMooringsBtn = screen.getByRole("button", { name: "Show the moorings" });
    await user.click(showMooringsBtn);
    expect(onShowMoorings).toHaveBeenCalledTimes(1);
    expect(onShowMoorings).toHaveBeenCalledWith("provincetown");

    const closeBtn = screen.getByRole("button", { name: "Close town sheet" });
    await user.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders Show the moorings as a cross-context link when onShowMoorings is omitted", async () => {
    const user = userEvent.setup();
    renderTownSheet({
      town: {
        name: "Chatham",
        state: "MA",
        slug: "chatham",
      },
      harborData: null,
      onClose: vi.fn(),
    });

    expect(screen.getByRole("region", { name: "Chatham" })).toBeInTheDocument();
    expect(screen.queryByTestId("town-color-swatch")).not.toBeInTheDocument();
    expect(screen.queryByText(/VHF Ch/)).not.toBeInTheDocument();

    const showLink = screen.getByRole("link", { name: "Show the moorings" });
    expect(showLink).toHaveAttribute("href", "/chatham/");
    vi.mocked(switchContext).mockClear();
    await user.click(showLink);
    expect(switchContext).toHaveBeenCalledTimes(1);
    expect(switchContext).toHaveBeenCalledWith("/chatham/");

    const dashes = screen.queryAllByText("—");
    expect(dashes).toHaveLength(0);
    expect(screen.getAllByText("0")).toHaveLength(3);
  });

  it("shows loading placeholders for all three counts while loadingHarbor is true", () => {
    renderTownSheet({
      town: ACTIVE_TOWN,
      harborData: null,
      loadingHarbor: true,
      onClose: vi.fn(),
    });

    const statsList = screen.getByText("Moorings").closest("dl") as HTMLElement;
    expect(statsList).toHaveAttribute("aria-busy", "true");
    expect(within(statsList).getAllByText("—")).toHaveLength(3);
    expect(screen.getByRole("status")).toHaveTextContent("Loading harbor counts.");
  });

  it("prefers harborData.settings public fields, deduplicates harbor names, and derives factual overview fallbacks", () => {
    const { rerender } = renderTownSheet({
      town: {
        geoid: "2500155500",
        name: "Provincetown",
        municipality: "Provincetown Harbor",
        state: "MA",
        slug: "provincetown",
        waitlistCount: 0,
      },
      harborData: {
        settings: {
          defaultZoom: 14,
          defaultReservedRadiusM: 15,
          ownershipVisibility: "occupancy_only",
          description: "Protected harbor behind Long Point.",
          season: "Season May 1 – Oct 31",
          vhfChannel: "VHF 12",
        },
        harbors: {
          type: "FeatureCollection",
          features: [
            { type: "Feature", properties: { name: "Provincetown Harbor" } },
            { type: "Feature", properties: { name: "MacMillan Pier" } },
            { type: "Feature", properties: { name: "MacMillan Pier" } },
          ],
        },
        mooringFields: {
          type: "FeatureCollection",
          features: [{ type: "Feature", properties: { id: "f1" } }],
        },
        moorings: SAMPLE_HARBOR_DATA.moorings,
        waitlistCount: 14,
      },
      onClose: vi.fn(),
    });

    expect(
      screen.getByText("MacMillan Pier · Season May 1 – Oct 31"),
    ).toBeVisible();
    expect(
      screen.getByText("Protected harbor behind Long Point."),
    ).toBeVisible();
    expect(screen.getByText("VHF 12")).toBeVisible();
    const waitlistValue = screen.getByText("Waitlist").nextElementSibling as HTMLElement;
    expect(waitlistValue).toHaveTextContent("14");

    rerender(
      <MemoryRouter>
        <TownSheet
          town={{ name: "Provincetown", state: "MA", slug: "provincetown" }}
          harborData={{
            harbors: { type: "FeatureCollection", features: [{ type: "Feature", properties: { name: "West Harbor" } }] },
            mooringFields: { type: "FeatureCollection", features: [{ type: "Feature", properties: {} }] },
            moorings: { type: "FeatureCollection", features: [] },
          }}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Town moorings in 1 mooring field.")).toBeVisible();
    expect(screen.getByText("West Harbor")).toBeVisible();

    rerender(
      <MemoryRouter>
        <TownSheet
          town={{ name: "Provincetown", state: "MA", slug: "provincetown" }}
          harborData={{
            harbors: { type: "FeatureCollection", features: [{ type: "Feature", properties: { name: "East Harbor" } }] },
            mooringFields: { type: "FeatureCollection", features: [] },
            moorings: { type: "FeatureCollection", features: [] },
          }}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Harbor waters mapped on PierKeeper.")).toBeVisible();
  });

  it("renders a listed harbor with public facts and a safe external town website link", () => {
    renderTownSheet({
      town: {
        geoid: "2500174210",
        name: "Wellfleet",
        state: "MA",
        censusKind: "town",
        center: [-70.031, 41.9306],
        website: "https://www.wellfleet-ma.gov/harbormaster",
        description: "Town pier and seasonal moorings on Cape Cod Bay.",
      },
      onClose: vi.fn(),
    });

    const region = screen.getByRole("region", { name: "Wellfleet" });
    expect(region).toHaveClass("tideline-glass-place", "tideline-type");
    expect(screen.getByText("Wellfleet, MA")).toBeVisible();
    expect(screen.getByText("Listed harbor")).toBeVisible();
    expect(
      screen.getByText(
        "This harbor is listed on the chart and does not run on PierKeeper yet.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Town pier and seasonal moorings on Cape Cod Bay."),
    ).toBeVisible();

    const facts = within(region).getByLabelText("Public facts");
    expect(within(facts).getByText("Town of Wellfleet, Massachusetts")).toBeVisible();
    expect(within(facts).getByText("U.S. Census Bureau")).toBeVisible();
    expect(within(facts).getByText("41.9306° N, 70.0310° W")).toHaveClass("tideline-mono");
    expect(within(facts).getByText("Chart boundary")).toBeVisible();
    expect(within(facts).getByText("Charted coastline and shoals")).toBeVisible();
    expect(within(facts).getByText("NOAA ENC")).toBeVisible();
    expect(within(facts).getByText("wellfleet-ma.gov")).toBeVisible();
    expect(within(facts).getByText("Town directory")).toBeVisible();

    const websiteLink = screen.getByRole("link", { name: "Visit town website" });
    expect(websiteLink).toHaveAttribute(
      "href",
      "https://www.wellfleet-ma.gov/harbormaster",
    );
    expect(websiteLink).toHaveAttribute("target", "_blank");
    expect(websiteLink).toHaveAttribute("rel", "noopener noreferrer");

    expect(
      screen.queryByRole("link", { name: "Request a mooring" }),
    ).not.toBeInTheDocument();
  });

  it("rejects unsafe or invalid website URLs on listed harbors", () => {
    const unsafeUrls = [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "ftp://example.com/moorings",
      "not a valid url",
      "   ",
    ];

    for (const website of unsafeUrls) {
      const { unmount } = renderTownSheet({
        town: {
          name: "Eastham",
          state: "MA",
          website,
        },
        onClose: vi.fn(),
      });

      expect(
        screen.queryByRole("link", { name: "Visit town website" }),
      ).not.toBeInTheDocument();
      unmount();
    }
  });

  it("positions itself absolutely inside the chart overlay and clears bottom-left pills", () => {
    renderTownSheet({
      town: ACTIVE_TOWN,
      harborData: SAMPLE_HARBOR_DATA,
      onClose: vi.fn(),
    });
    const region = screen.getByRole("region", { name: "Provincetown Harbor" });
    expect(region).toHaveClass(
      "absolute",
      "pointer-events-auto",
      "md:top-20",
      "md:left-3",
      "md:right-auto",
      "md:max-h-[calc(100%-9.75rem)]",
    );
    expect(region).not.toHaveClass("fixed");
  });

  it("shows Manage <Authority> link for managers on active towns and hides it otherwise", async () => {
    const user = userEvent.setup();
    const { rerender } = renderTownSheet({
      town: ACTIVE_TOWN,
      harborData: SAMPLE_HARBOR_DATA,
      canManage: true,
      onClose: vi.fn(),
    });

    const manageLink = screen.getByRole("link", { name: "Manage Provincetown Harbor" });
    expect(manageLink).toHaveAttribute("href", "/provincetown/console/permits?tab=queue");
    vi.mocked(switchContext).mockClear();
    await user.click(manageLink);
    expect(switchContext).toHaveBeenCalledWith("/provincetown/console/permits?tab=queue");

    rerender(
      <MemoryRouter>
        <TownSheet
          town={ACTIVE_TOWN}
          harborData={SAMPLE_HARBOR_DATA}
          canManage={false}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: /Manage / })).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <TownSheet
          town={{ geoid: "2500170605", name: "Truro", state: "MA" }}
          canManage
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: /Manage / })).not.toBeInTheDocument();
  });

  it("shows super-user curation buttons on unlinked listed and hidden towns, and hides them otherwise", async () => {
    const user = userEvent.setup();
    const onAddToPierKeeper = vi.fn();
    const onSetHidden = vi.fn();

    const { rerender } = renderTownSheet({
      town: { geoid: "2500170605", name: "Truro", state: "MA" },
      superAdmin: false,
      onAddToPierKeeper,
      onSetHidden,
      onClose: vi.fn(),
    });
    expect(screen.queryByRole("button", { name: "Add this to Pierkeeper" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hide from Pierkeeper" })).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <TownSheet
          town={{ geoid: "2500170605", name: "Truro", state: "MA" }}
          superAdmin
          onAddToPierKeeper={onAddToPierKeeper}
          onSetHidden={onSetHidden}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: "Add this to Pierkeeper" }));
    expect(onAddToPierKeeper).toHaveBeenCalledWith(expect.objectContaining({ geoid: "2500170605" }));
    await user.click(screen.getByRole("button", { name: "Hide from Pierkeeper" }));
    expect(onSetHidden).toHaveBeenCalledWith(expect.objectContaining({ geoid: "2500170605" }), true);

    rerender(
      <MemoryRouter>
        <TownSheet
          town={{ geoid: "2500170605", name: "Truro", state: "MA", hidden: true }}
          superAdmin
          onAddToPierKeeper={onAddToPierKeeper}
          onSetHidden={onSetHidden}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Hidden from Pierkeeper")).toBeVisible();
    expect(screen.getByText("This town is hidden from the public map.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show in Pierkeeper" }));
    expect(onSetHidden).toHaveBeenCalledWith(expect.objectContaining({ geoid: "2500170605" }), false);

    rerender(
      <MemoryRouter>
        <TownSheet
          town={ACTIVE_TOWN}
          harborData={SAMPLE_HARBOR_DATA}
          superAdmin
          onAddToPierKeeper={onAddToPierKeeper}
          onSetHidden={onSetHidden}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: "Add this to Pierkeeper" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hide from Pierkeeper" })).not.toBeInTheDocument();
  });

  it("validates and autosaves a listed town website for a superuser without nested forms", async () => {
    const user = userEvent.setup();
    const onSetWebsite = vi.fn().mockResolvedValue({ ok: true });

    renderTownSheet({
      town: { geoid: "2500112995", name: "Chatham", state: "MA", censusKind: "UT" },
      superAdmin: true,
      onSetWebsite,
      onClose: vi.fn(),
    });

    expect(screen.getByText("Chatham (UT), Massachusetts")).toBeVisible();
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    const input = screen.getByLabelText("Town website") as HTMLInputElement;
    await user.type(input, "javascript:alert(1)");
    await user.tab();
    expect(
      screen.getByText(
        "Enter the full address of the website, for example https://www.chatham-ma.gov.",
      ),
    ).toBeVisible();
    expect(onSetWebsite).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, "https://www.chatham-ma.gov");
    await user.tab();
    expect(onSetWebsite).toHaveBeenCalledWith(
      expect.objectContaining({ geoid: "2500112995" }),
      "https://www.chatham-ma.gov",
    );
    expect(await screen.findByText("Saved ✓")).toBeVisible();
  });
});
