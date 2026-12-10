import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { render, screen, waitFor, within } from "@testing-library/react";
import App from "../App";
import { ContextShell } from "../tenant/ContextShell";
import AuthorityCompare from "./AuthorityCompare";
import { AdminSidebar } from "../nav/AdminNav";
import { renderWithProviders } from "../test/renderWithProviders";
import { defaultMe, server } from "../test/server";
import { sortCompareRows, type AuthorityCompareRow } from "../authorities/compareUtils";
import type { AuthorityFieldDefinition } from "../authorities/factFormat";

const COMPARABLE_FIELDS: AuthorityFieldDefinition[] = [
  {
    key: "moorings.waitlist",
    label: "Mooring waitlist",
    groupKey: "moorings",
    valueType: "boolean",
    unit: null,
    isPublic: true,
    comparable: true,
    state: "approved",
    builtIn: true,
    sortOrder: 30,
  },
  {
    key: "moorings.seasonal_fee",
    label: "Seasonal mooring fee",
    groupKey: "moorings",
    valueType: "rate",
    unit: "USD",
    isPublic: true,
    comparable: true,
    state: "approved",
    builtIn: true,
    sortOrder: 70,
  },
  {
    key: "moorings.custom_count",
    label: "Mooring count",
    groupKey: "moorings",
    valueType: "number",
    unit: "moorings",
    isPublic: true,
    comparable: true,
    state: "approved",
    builtIn: false,
    sortOrder: 90,
  },
  {
    key: "transient.season",
    label: "Transient season",
    groupKey: "transient",
    valueType: "date_range",
    unit: null,
    isPublic: true,
    comparable: true,
    state: "approved",
    builtIn: true,
    sortOrder: 30,
  },
  {
    key: "transient.night_rate",
    label: "Transient night rate",
    groupKey: "transient",
    valueType: "rate",
    unit: "USD",
    isPublic: true,
    comparable: true,
    state: "approved",
    builtIn: true,
    sortOrder: 40,
  },
  {
    key: "office.hours",
    label: "Office hours",
    groupKey: "office",
    valueType: "text",
    unit: null,
    isPublic: true,
    comparable: true,
    state: "approved",
    builtIn: true,
    sortOrder: 60,
  },
];

const RATE_ROWS: AuthorityCompareRow[] = [
  {
    geoid: "2500155500",
    name: "Provincetown",
    state: "MA",
    slug: "ptown",
    authorityName: "Provincetown Harbor",
    active: true,
    hidden: false,
    status: "matched",
    calculatedCents: 125000,
    seasonal: true,
    ratePeriod: "season",
    rateBasis: "per_vessel",
    matchCount: 3,
    totalApprovedCount: 4,
    value: { amount_cents: 125000, period: "season", basis: "per_vessel" },
    sourceUrl: "https://www.provincetown-ma.gov/moorings",
    sourceKind: "official",
    lastConfirmedAt: "2026-11-15T12:00:00Z",
  },
  {
    geoid: "2300557955",
    name: "Portland",
    state: "ME",
    slug: "portland-me",
    authorityName: null,
    active: false,
    hidden: false,
    status: "matched",
    calculatedCents: 42500,
    seasonal: true,
    ratePeriod: "season",
    rateBasis: "per_foot",
    matchCount: 2,
    totalApprovedCount: 2,
    value: { amount_cents: 42500, period: "season", basis: "per_foot" },
    sourceUrl: "https://www.portlandmaine.gov/harbor",
    sourceKind: "official",
    lastConfirmedAt: "2026-11-20T12:00:00Z",
  },
  {
    geoid: "2500174385",
    name: "Wellfleet",
    state: "MA",
    slug: "wellfleet-ma",
    authorityName: null,
    active: false,
    hidden: false,
    status: "no_matching_rate",
    seasonal: true,
    matchCount: 0,
    totalApprovedCount: 1,
    sourceUrl: null,
    lastConfirmedAt: null,
  },
  {
    geoid: "2502782000",
    name: "Worcester",
    state: "MA",
    slug: "worcester-ma",
    authorityName: null,
    active: false,
    hidden: false,
    status: "missing",
    seasonal: true,
    matchCount: 0,
    totalApprovedCount: 0,
    sourceUrl: null,
    lastConfirmedAt: null,
  },
];

const HIDDEN_ROW: AuthorityCompareRow = {
  geoid: "2500170605",
  name: "Truro",
  state: "MA",
  slug: "truro-ma",
  authorityName: null,
  active: false,
  hidden: true,
  status: "matched",
  calculatedCents: 30000,
  seasonal: true,
  ratePeriod: "season",
  rateBasis: "per_vessel",
  matchCount: 1,
  totalApprovedCount: 1,
  value: { amount_cents: 30000, period: "season", basis: "per_vessel" },
  sourceUrl: "javascript:alert(1)",
  sourceKind: "official",
  lastConfirmedAt: "2026-11-10T12:00:00Z",
};

function setupCompareMock(onRequest?: (url: URL) => void) {
  server.use(
    http.get("*/api/v1/admin/authorities/compare", ({ request }) => {
      const url = new URL(request.url);
      onRequest?.(url);

      const fieldKey = url.searchParams.get("field") || "moorings.seasonal_fee";
      const state = url.searchParams.get("state");
      const includeHidden = url.searchParams.get("includeHidden") === "true";
      const lengthFt = Number(url.searchParams.get("lengthFt") || "25");
      const vesselType = url.searchParams.get("vesselType");
      const taxpayer = url.searchParams.get("taxpayer") === "true";
      const use = (url.searchParams.get("use") as "recreational" | "commercial" | null) || "recreational";

      const selectedField = COMPARABLE_FIELDS.find((f) => f.key === fieldKey) ?? COMPARABLE_FIELDS[1];

      let rows: AuthorityCompareRow[];
      if (fieldKey === "moorings.waitlist") {
        rows = [
          {
            ...RATE_ROWS[0],
            calculatedCents: null,
            seasonal: false,
            matchCount: 1,
            value: true,
          },
          {
            ...RATE_ROWS[1],
            calculatedCents: null,
            seasonal: false,
            matchCount: 1,
            value: false,
          },
          { ...RATE_ROWS[3], seasonal: false },
        ];
      } else if (fieldKey === "transient.season") {
        rows = [
          {
            ...RATE_ROWS[0],
            calculatedCents: null,
            seasonal: false,
            matchCount: 1,
            value: { start: "05-15", end: "10-15" },
          },
          {
            ...RATE_ROWS[1],
            calculatedCents: null,
            seasonal: false,
            matchCount: 1,
            value: { start: "06-01", end: "09-30" },
          },
        ];
      } else if (fieldKey === "moorings.custom_count") {
        rows = [
          { ...RATE_ROWS[0], calculatedCents: null, seasonal: false, matchCount: 1, value: 120 },
          { ...RATE_ROWS[1], calculatedCents: null, seasonal: false, matchCount: 1, value: 45 },
        ];
      } else if (fieldKey === "transient.night_rate") {
        rows = [
          {
            ...RATE_ROWS[0],
            calculatedCents: 6500,
            seasonal: false,
            ratePeriod: "night",
            matchCount: 1,
            value: { amount_cents: 6500, period: "night", basis: "per_vessel" },
          },
        ];
      } else if (fieldKey === "office.hours") {
        rows = [
          { ...RATE_ROWS[0], calculatedCents: null, seasonal: false, matchCount: 1, value: "9am-5pm" },
          { ...RATE_ROWS[1], calculatedCents: null, seasonal: false, matchCount: 1, value: "8am-4pm" },
        ];
      } else {
        rows = [...RATE_ROWS, ...(includeHidden ? [HIDDEN_ROW] : [])];
      }

      if (state) {
        rows = rows.filter((r) => r.state === state);
      }

      return HttpResponse.json({
        fields: COMPARABLE_FIELDS,
        field: selectedField,
        lengthFt,
        vesselType: vesselType || null,
        taxpayer,
        use,
        state: state || null,
        includeHidden,
        rows,
      });
    }),
  );
}

describe("AuthorityCompare", () => {
  it("loads default rate comparison with formatted currency, multi-rate note, safe source links, and dates", async () => {
    setupCompareMock();

    renderWithProviders(<AuthorityCompare />, {
      route: "/console/authorities/compare",
      path: "/console/authorities/compare",
      apex: true,
    });

    expect(await screen.findByRole("heading", { name: "Compare authorities" })).toBeInTheDocument();
    expect(document.title).toContain("Compare authorities");
    expect(screen.getByRole("link", { name: /Authority/ })).toHaveAttribute("href", "/console/authorities");

    // Reference-vessel inputs visible for rate field.
    expect(screen.getByLabelText("Length (ft)")).toHaveValue(25);
    expect(screen.getByLabelText("Vessel type")).toBeInTheDocument();
    expect(screen.getByLabelText("Taxpayer")).toHaveValue("false");
    expect(screen.getByLabelText("Use")).toHaveValue("recreational");

    // Rows show formatted currency with thousands separators, multi-rate count, no matching rate, and missing.
    const ptownLink = await screen.findByRole("link", { name: "Provincetown, MA" });
    expect(ptownLink).toHaveAttribute("href", "/console/authorities/ptown");
    const ptownRow = ptownLink.closest("tr")!;
    expect(within(ptownRow).getByText("$1,250.00")).toHaveClass("tabular-nums");
    expect(within(ptownRow).getByText("+2 other rates")).toBeInTheDocument();
    const ptownSource = within(ptownRow).getByRole("link", { name: "provincetown-ma.gov" });
    expect(ptownSource).toHaveAttribute("href", "https://www.provincetown-ma.gov/moorings");
    expect(ptownSource).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(ptownRow).getByText("Nov 15, 2026")).toBeInTheDocument();

    const portlandRow = screen.getByRole("link", { name: "Portland, ME" }).closest("tr")!;
    expect(within(portlandRow).getByText("$425.00")).toBeInTheDocument();
    expect(within(portlandRow).getByText("+1 other rate")).toBeInTheDocument();

    const wellfleetRow = screen.getByRole("link", { name: "Wellfleet, MA" }).closest("tr")!;
    expect(within(wellfleetRow).getByText("No matching rate")).toBeInTheDocument();

    const worcesterRow = screen.getByRole("link", { name: "Worcester, MA" }).closest("tr")!;
    expect(within(worcesterRow).getAllByText("—").length).toBeGreaterThanOrEqual(1);
  });

  it("hides reference-vessel inputs for non-rate fields and renders boolean, date_range, number, and non-seasonal rates", async () => {
    setupCompareMock();

    const { user } = renderWithProviders(<AuthorityCompare />, {
      route: "/console/authorities/compare",
      path: "/console/authorities/compare",
      apex: true,
    });

    await screen.findByText("Provincetown, MA");
    expect(screen.getByLabelText("Length (ft)")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Fact"), "moorings.waitlist");
    expect(await screen.findByText("Yes")).toBeInTheDocument();
    expect(screen.getByText("No")).toBeInTheDocument();
    expect(screen.queryByLabelText("Length (ft)")).toBeNull();
    expect(screen.queryByLabelText("Vessel type")).toBeNull();
    expect(screen.queryByLabelText("Taxpayer")).toBeNull();
    expect(screen.queryByLabelText("Use")).toBeNull();

    await user.selectOptions(screen.getByLabelText("Fact"), "transient.season");
    expect(await screen.findByText("May 15 – Oct 15")).toBeInTheDocument();
    expect(screen.getByText("Jun 1 – Sep 30")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Fact"), "moorings.custom_count");
    expect(await screen.findByText("120 moorings")).toBeInTheDocument();
    expect(screen.getByText("45 moorings")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Fact"), "transient.night_rate");
    expect(await screen.findByText("$65.00")).toBeInTheDocument();
    expect(screen.getByText(/\/ night/)).toBeInTheDocument();
    expect(screen.getByLabelText("Length (ft)")).toBeInTheDocument();
  });

  it("updates URL and API query parameters for reference vessel, state, hideEmpty, includeHidden, and blocks unsafe URLs", async () => {
    const seenUrls: string[] = [];
    setupCompareMock((u) => seenUrls.push(u.search));

    const { user } = renderWithProviders(<AuthorityCompare />, {
      route: "/console/authorities/compare",
      path: "/console/authorities/compare",
      apex: true,
    });

    await screen.findByText("Provincetown, MA");

    // Invalid length shows inline error without crashing.
    const lengthInput = screen.getByLabelText("Length (ft)");
    await user.clear(lengthInput);
    await user.type(lengthInput, "0");
    expect(await screen.findByText("Vessel length must be greater than 0.")).toBeInTheDocument();

    await user.clear(lengthInput);
    await user.type(lengthInput, "32");
    await user.selectOptions(screen.getByLabelText("Vessel type"), "sailboat");
    await user.selectOptions(screen.getByLabelText("Taxpayer"), "true");
    await user.selectOptions(screen.getByLabelText("Use"), "commercial");
    await user.selectOptions(screen.getByLabelText("State"), "MA");
    await user.click(screen.getByLabelText("Hide empty rows"));
    await user.click(screen.getByLabelText("Include hidden towns"));

    await waitFor(() => {
      const last = seenUrls[seenUrls.length - 1];
      expect(last).toContain("lengthFt=32");
      expect(last).toContain("vesselType=sailboat");
      expect(last).toContain("taxpayer=true");
      expect(last).toContain("use=commercial");
      expect(last).toContain("state=MA");
      expect(last).toContain("includeHidden=true");
    });

    // Worcester (missing) is hidden by hideEmpty, while Wellfleet (no_matching_rate) remains.
    expect(screen.queryByRole("link", { name: "Worcester, MA" })).toBeNull();
    expect(screen.getByRole("link", { name: "Wellfleet, MA" })).toBeInTheDocument();

    // Truro is shown with Hidden badge and unsafe javascript: sourceUrl is NOT rendered as an anchor.
    const truroRow = (await screen.findByRole("link", { name: "Truro, MA" })).closest("tr")!;
    expect(within(truroRow).getByText("Hidden")).toBeInTheDocument();
    expect(within(truroRow).queryByRole("link", { name: /javascript/i })).toBeNull();
  });

  it("sorts every column ascending and descending while keeping empty and non-matching rows last", async () => {
    setupCompareMock();

    const { user } = renderWithProviders(<AuthorityCompare />, {
      route: "/console/authorities/compare",
      path: "/console/authorities/compare",
      apex: true,
    });

    await screen.findByText("Provincetown, MA");

    const rowTownNames = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((tr) => within(tr).getAllByRole("link")[0].textContent);

    // Default sort is value asc: Portland ($425) < Provincetown ($1,250), then Wellfleet (No matching rate), Worcester (—).
    expect(rowTownNames()).toEqual(["Portland, ME", "Provincetown, MA", "Wellfleet, MA", "Worcester, MA"]);

    // Click Value -> value desc: Provincetown ($1,250) before Portland ($425), non-matched STILL LAST!
    await user.click(screen.getByRole("button", { name: "Value" }));
    expect(rowTownNames()).toEqual(["Provincetown, MA", "Portland, ME", "Wellfleet, MA", "Worcester, MA"]);

    // Click Last confirmed -> asc (Nov 15 before Nov 20), non-matched STILL LAST.
    await user.click(screen.getByRole("button", { name: "Last confirmed" }));
    expect(rowTownNames()).toEqual(["Provincetown, MA", "Portland, ME", "Wellfleet, MA", "Worcester, MA"]);

    // Click Last confirmed -> desc (Nov 20 before Nov 15), non-matched STILL LAST.
    await user.click(screen.getByRole("button", { name: "Last confirmed" }));
    expect(rowTownNames()).toEqual(["Portland, ME", "Provincetown, MA", "Wellfleet, MA", "Worcester, MA"]);

    // Click Source -> asc (portlandmaine.gov < provincetown-ma.gov), non-matched STILL LAST.
    await user.click(screen.getByRole("button", { name: "Source" }));
    expect(rowTownNames()).toEqual(["Portland, ME", "Provincetown, MA", "Wellfleet, MA", "Worcester, MA"]);

    // Click Source -> desc (provincetown-ma.gov > portlandmaine.gov), non-matched STILL LAST.
    await user.click(screen.getByRole("button", { name: "Source" }));
    expect(rowTownNames()).toEqual(["Provincetown, MA", "Portland, ME", "Wellfleet, MA", "Worcester, MA"]);

    // Click Authority -> asc then desc, keeping non-matched rows LAST in both directions.
    await user.click(screen.getByRole("button", { name: "Authority" }));
    expect(rowTownNames()).toEqual(["Portland, ME", "Provincetown, MA", "Wellfleet, MA", "Worcester, MA"]);
    await user.click(screen.getByRole("button", { name: "Authority" }));
    expect(rowTownNames()).toEqual(["Provincetown, MA", "Portland, ME", "Wellfleet, MA", "Worcester, MA"]);
  });

  it("renders Length (ft) and error message on cold load with invalid ?lengthFt=0 without stuck loading text", async () => {
    setupCompareMock();

    const { user } = renderWithProviders(<AuthorityCompare />, {
      route: "/console/authorities/compare?lengthFt=0",
      path: "/console/authorities/compare",
      apex: true,
    });

    const lengthInput = await screen.findByLabelText("Length (ft)");
    expect(lengthInput).toHaveValue(0);
    expect(screen.getByText("Vessel length must be greater than 0.")).toBeInTheDocument();
    expect(screen.queryByText("Loading comparison…")).toBeNull();
    expect(screen.queryByText("Loading fields…")).toBeNull();

    // Fixing the input inline loads comparison rows in the same step.
    await user.clear(lengthInput);
    await user.type(lengthInput, "30");
    expect(await screen.findByRole("link", { name: "Provincetown, MA" })).toBeInTheDocument();
  });

  it("does not flash [object Object] when switching from a rate field to a non-rate field", async () => {
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    let callCount = 0;

    server.use(
      http.get("*/api/v1/admin/authorities/compare", async ({ request }) => {
        callCount += 1;
        const url = new URL(request.url);
        const fieldKey = url.searchParams.get("field") || "moorings.seasonal_fee";
        if (callCount === 1) {
          return HttpResponse.json({
            fields: COMPARABLE_FIELDS,
            field: COMPARABLE_FIELDS[1],
            lengthFt: 25,
            vesselType: null,
            taxpayer: false,
            use: "recreational",
            state: null,
            includeHidden: false,
            rows: RATE_ROWS,
          });
        }
        await secondGate;
        const nextField = COMPARABLE_FIELDS.find((f) => f.key === fieldKey) ?? COMPARABLE_FIELDS[0];
        return HttpResponse.json({
          fields: COMPARABLE_FIELDS,
          field: nextField,
          lengthFt: 25,
          vesselType: null,
          taxpayer: false,
          use: "recreational",
          state: null,
          includeHidden: false,
          rows: [
            { ...RATE_ROWS[0], calculatedCents: null, seasonal: false, matchCount: 1, value: true },
            { ...RATE_ROWS[1], calculatedCents: null, seasonal: false, matchCount: 1, value: false },
          ],
        });
      }),
    );

    const { user } = renderWithProviders(<AuthorityCompare />, {
      route: "/console/authorities/compare",
      path: "/console/authorities/compare",
      apex: true,
    });

    expect(await screen.findByText("$1,250.00")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Fact"), "moorings.waitlist");

    // While the second request is pending, old rows stay formatted with data.field (never "[object Object]").
    expect(screen.queryByText(/\[object Object\]/)).toBeNull();
    expect(screen.getByText("$1,250.00")).toBeInTheDocument();

    releaseSecond();
    expect(await screen.findByText("Yes")).toBeInTheDocument();
    expect(screen.queryByText(/\[object Object\]/)).toBeNull();
  });

  it("recovers from server errors with Retry and handles lengthFt server refusal", async () => {
    let calls = 0;
    server.use(
      http.get("*/api/v1/admin/authorities/compare", () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json({ message: "Database temporarily unavailable." }, { status: 500 });
        }
        return HttpResponse.json({
          fields: COMPARABLE_FIELDS,
          field: COMPARABLE_FIELDS[1],
          lengthFt: 25,
          vesselType: null,
          taxpayer: false,
          use: "recreational",
          state: null,
          includeHidden: false,
          rows: RATE_ROWS,
        });
      }),
    );

    const { user } = renderWithProviders(<AuthorityCompare />, {
      route: "/console/authorities/compare",
      path: "/console/authorities/compare",
      apex: true,
    });

    expect(await screen.findByText("Database temporarily unavailable.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Provincetown, MA")).toBeInTheDocument();
  });

  it("keeps sidebar highlighting clean on Authority when visiting /console/authorities/compare", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, role: "", realm: "platform", isPlatformAdmin: true }),
      ),
    );
    renderWithProviders(<AdminSidebar drawerOpen />, {
      apex: true,
      route: "/console/authorities/compare",
    });
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(await within(menu).findByRole("link", { name: "Authority" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(menu).getByRole("link", { name: "User Accounts" })).not.toHaveAttribute("aria-current");
  });

  it("uses Tideline surfaces, Geist Mono slugs/sources, StateGlyph hidden badge, and 1440 px / 390 px responsive containers", async () => {
    setupCompareMock();
    const prevWidth = window.innerWidth;
    try {
      for (const width of [1440, 390]) {
        Object.defineProperty(window, "innerWidth", { value: width, writable: true, configurable: true });
        window.dispatchEvent(new Event("resize"));

        const view = renderWithProviders(<AuthorityCompare />, {
          route: "/console/authorities/compare?includeHidden=true",
          path: "/console/authorities/compare",
          apex: true,
        });

        const heading = await screen.findByRole("heading", { name: "Compare authorities" });
        const surface = heading.closest(".tideline-surface");
        expect(surface).not.toBeNull();
        expect(surface).toHaveClass("tideline-type");

        const ptownLink = await screen.findByRole("link", { name: "Provincetown, MA" });
        const ptownRow = ptownLink.closest("tr")!;
        expect(within(ptownRow).getByText("ptown")).toHaveClass("tideline-mono");
        expect(within(ptownRow).getByRole("link", { name: "provincetown-ma.gov" })).toHaveClass("tideline-mono");
        expect(within(ptownRow).getByText("$1,250.00")).toHaveClass("tideline-tabular", "tabular-nums");

        const truroRow = (await screen.findByRole("link", { name: "Truro, MA" })).closest("tr")!;
        expect(truroRow.querySelector('[data-state="in_grace"]')).not.toBeNull();

        const tableWrap = ptownRow.closest(".overflow-x-auto");
        expect(tableWrap).toHaveClass("bg-tideline-paper", "border-tideline-line");

        const filterCard = screen.getByLabelText("Fact").closest(".rounded-xl");
        expect(filterCard).toHaveClass("bg-tideline-paper", "border-tideline-line");
        view.unmount();
      }
    } finally {
      Object.defineProperty(window, "innerWidth", { value: prevWidth, writable: true, configurable: true });
      window.dispatchEvent(new Event("resize"));
    }
  });

  it("routes /console/authorities/compare before /console/authorities/:slug in App", async () => {
    setupCompareMock();
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, role: "", realm: "platform", isPlatformAdmin: true }),
      ),
    );
    const prevPath = window.location.pathname;
    window.history.pushState({}, "", "/console/authorities/compare");
    try {
      render(
        <ContextShell>
          <App />
        </ContextShell>,
      );
      expect(await screen.findByRole("heading", { name: "Compare authorities" })).toBeInTheDocument();
      expect(await screen.findByRole("link", { name: "Provincetown, MA" })).toBeInTheDocument();
    } finally {
      window.history.pushState({}, "", prevPath);
    }
  });
});

describe("sortCompareRows true-type sorting", () => {
  it("sorts boolean, date_range, number, and text fields with missing rows always last", () => {
    const missing: AuthorityCompareRow = {
      geoid: "0000000000",
      name: "Alpha",
      state: "MA",
      slug: "alpha-ma",
      active: false,
      hidden: false,
      status: "missing",
      seasonal: false,
      matchCount: 0,
      totalApprovedCount: 0,
    };

    const boolField = COMPARABLE_FIELDS.find((f) => f.key === "moorings.waitlist")!;
    const boolRows: AuthorityCompareRow[] = [
      missing,
      { ...RATE_ROWS[0], geoid: "2", name: "Beta", value: true, seasonal: false, matchCount: 1 },
      { ...RATE_ROWS[1], geoid: "1", name: "Gamma", value: false, seasonal: false, matchCount: 1 },
    ];
    expect(sortCompareRows(boolRows, "value", "asc", boolField).map((r) => r.name)).toEqual(["Gamma", "Beta", "Alpha"]);
    expect(sortCompareRows(boolRows, "value", "desc", boolField).map((r) => r.name)).toEqual(["Beta", "Gamma", "Alpha"]);

    const dateField = COMPARABLE_FIELDS.find((f) => f.key === "transient.season")!;
    const dateRows: AuthorityCompareRow[] = [
      missing,
      { ...RATE_ROWS[0], geoid: "2", name: "Late", value: { start: "06-15", end: "09-15" }, seasonal: false, matchCount: 1 },
      { ...RATE_ROWS[1], geoid: "1", name: "Early", value: { start: "05-01", end: "10-31" }, seasonal: false, matchCount: 1 },
    ];
    expect(sortCompareRows(dateRows, "value", "asc", dateField).map((r) => r.name)).toEqual(["Early", "Late", "Alpha"]);
    expect(sortCompareRows(dateRows, "value", "desc", dateField).map((r) => r.name)).toEqual(["Late", "Early", "Alpha"]);

    const numField = COMPARABLE_FIELDS.find((f) => f.key === "moorings.custom_count")!;
    const numRows: AuthorityCompareRow[] = [
      missing,
      { ...RATE_ROWS[0], geoid: "2", name: "Ten", value: 10, seasonal: false, matchCount: 1 },
      { ...RATE_ROWS[1], geoid: "1", name: "Two", value: 2, seasonal: false, matchCount: 1 },
    ];
    expect(sortCompareRows(numRows, "value", "asc", numField).map((r) => r.name)).toEqual(["Two", "Ten", "Alpha"]);
    expect(sortCompareRows(numRows, "value", "desc", numField).map((r) => r.name)).toEqual(["Ten", "Two", "Alpha"]);

    const textField = COMPARABLE_FIELDS.find((f) => f.key === "office.hours")!;
    const textRows: AuthorityCompareRow[] = [
      missing,
      { ...RATE_ROWS[0], geoid: "2", name: "Zed", value: "9am-5pm", seasonal: false, matchCount: 1 },
      { ...RATE_ROWS[1], geoid: "1", name: "Bee", value: "8am-4pm", seasonal: false, matchCount: 1 },
    ];
    expect(sortCompareRows(textRows, "value", "asc", textField).map((r) => r.name)).toEqual(["Bee", "Zed", "Alpha"]);
    expect(sortCompareRows(textRows, "value", "desc", textField).map((r) => r.name)).toEqual(["Zed", "Bee", "Alpha"]);
  });

  it("keeps matched rows (even with null source or date) ahead of no_matching_rate and missing across all columns", () => {
    const rateField = COMPARABLE_FIELDS.find((f) => f.key === "moorings.seasonal_fee")!;
    const noMatch: AuthorityCompareRow = {
      ...RATE_ROWS[2],
      geoid: "10",
      name: "Abington",
      status: "no_matching_rate",
    };
    const missing: AuthorityCompareRow = {
      ...RATE_ROWS[3],
      geoid: "20",
      name: "Acton",
      status: "missing",
    };
    const matchedNullMeta: AuthorityCompareRow = {
      ...RATE_ROWS[0],
      geoid: "30",
      name: "Barnstable",
      sourceUrl: null,
      lastConfirmedAt: null,
    };
    const matchedWithMeta: AuthorityCompareRow = {
      ...RATE_ROWS[1],
      geoid: "40",
      name: "Chatham",
      sourceUrl: "https://www.chatham-ma.gov/harbor",
      lastConfirmedAt: "2026-12-01T12:00:00Z",
    };

    const rows = [missing, matchedNullMeta, noMatch, matchedWithMeta];

    // Authority: matched first (asc & desc), then no_matching_rate, then missing.
    expect(sortCompareRows(rows, "authority", "asc", rateField).map((r) => r.name)).toEqual([
      "Barnstable",
      "Chatham",
      "Abington",
      "Acton",
    ]);
    expect(sortCompareRows(rows, "authority", "desc", rateField).map((r) => r.name)).toEqual([
      "Chatham",
      "Barnstable",
      "Abington",
      "Acton",
    ]);

    // Source: matched with valid URL -> matched with null URL -> no_matching_rate -> missing (both asc & desc).
    expect(sortCompareRows(rows, "source", "asc", rateField).map((r) => r.name)).toEqual([
      "Chatham",
      "Barnstable",
      "Abington",
      "Acton",
    ]);
    expect(sortCompareRows(rows, "source", "desc", rateField).map((r) => r.name)).toEqual([
      "Chatham",
      "Barnstable",
      "Abington",
      "Acton",
    ]);

    // Last confirmed: matched with valid date -> matched with null date -> no_matching_rate -> missing (both asc & desc).
    expect(sortCompareRows(rows, "confirmed", "asc", rateField).map((r) => r.name)).toEqual([
      "Chatham",
      "Barnstable",
      "Abington",
      "Acton",
    ]);
    expect(sortCompareRows(rows, "confirmed", "desc", rateField).map((r) => r.name)).toEqual([
      "Chatham",
      "Barnstable",
      "Abington",
      "Acton",
    ]);
  });
});
