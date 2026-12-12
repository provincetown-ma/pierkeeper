import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import type { components } from "@harbor/core";
import IssuePermitPage from "../issue/IssuePermitPage";
import PersonPage from "../people/PersonPage";
import { syncContextFromLocation } from "../tenant/context";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { defaultMe, defaultTenant, server } from "../test/server";
import VesselPage from "../vessels/VesselPage";
import { PermitsBox, vesselPermitToHMRecord } from "./PermitsBox";

vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);

type VesselPermitRecord = components["schemas"]["VesselPermitRecord"];

const ORIGINAL_INNER_WIDTH = window.innerWidth;

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    writable: true,
    configurable: true,
    value: width,
  });
}

function enterTown(slug: string, subPath: string) {
  window.history.pushState(null, "", `/${slug}${subPath}`);
  syncContextFromLocation();
}

afterEach(() => {
  setViewportWidth(ORIGINAL_INNER_WIDTH);
  enterTown("provincetown", "/");
});

const vesselRecordFixture = (
  key: string,
  paymentState: VesselPermitRecord["paymentState"],
  overrides: Partial<VesselPermitRecord["record"]>,
): VesselPermitRecord => ({
  key,
  createdAt: "2026-10-01T12:00:00Z",
  paymentState,
  record: {
    phase: "granted",
    permitTypeName: "Mooring permit",
    permitNumber: "",
    status: "active",
    conditional: false,
    fieldValues: {},
    charges: [],
    balanceCents: 0,
    ...overrides,
  },
});

describe("PermitsBox", () => {
  it("renders StateGlyph shapes, Chart magenta only on actionable items, and mono/tabular typography across all lifecycle states", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, permissions: ["sales.record"] }),
      ),
    );

    const raw: VesselPermitRecord[] = [
      vesselRecordFixture("rec-active", "paid", {
        phase: "granted",
        permitTypeName: "Mooring permit",
        permitNumber: "M-114",
        status: "active",
        periodStart: "2026-04-01",
        periodEnd: "2026-10-31",
        location: {
          kind: "mooring",
          label: "M-114",
          point: '{"type":"Point","coordinates":[-70.18,42.05]}',
        },
      }),
      vesselRecordFixture("rec-waitlisted", "unbilled", {
        phase: "application",
        permitTypeName: "MacMillan slips",
        reference: "W-0341",
        status: "waitlisted",
        waitlistPosition: 6,
        waitlistSize: 41,
      }),
      vesselRecordFixture("rec-submitted", "unbilled", {
        phase: "application",
        permitTypeName: "Kayak rack",
        reference: "2026-0005",
        status: "submitted",
      }),
      vesselRecordFixture("rec-offered", "unbilled", {
        phase: "application",
        permitTypeName: "Skiff slip",
        reference: "2026-0007",
        status: "offered",
        waitlistPosition: 1,
        waitlistSize: 8,
      }),
      vesselRecordFixture("rec-expired", "paid", {
        phase: "granted",
        permitTypeName: "Seasonal ramp",
        permitNumber: "R-009",
        status: "expired",
        periodStart: "2025-05-01",
        periodEnd: "2025-10-01",
      }),
      vesselRecordFixture("rec-withdrawn", "unbilled", {
        phase: "application",
        permitTypeName: "Dinghy dock",
        reference: "2026-0003",
        status: "withdrawn",
      }),
      vesselRecordFixture("rec-unpaid", "open", {
        phase: "granted",
        permitTypeName: "Kayak rack",
        permitNumber: "K-017",
        status: "active",
        balanceCents: 2500,
        periodStart: "2026-04-01",
        periodEnd: "2026-10-31",
        charges: [
          {
            id: "c1",
            kind: "permit_fee",
            description: "Kayak rack fee",
            amountCents: 2500,
            glCode: "4000",
            status: "owed",
            createdAt: "2026-04-01T00:00:00Z",
          },
        ],
      }),
    ];

    const items = raw.map((r) => vesselPermitToHMRecord(r, "admin"));

    renderWithProviders(
      <PermitsBox
        items={items}
        mode="admin"
        issueHref="/console/issue?customer=u1&vessel=v1"
      />,
      { route: "/console/vessels/v1" },
    );

    const box = await screen.findByRole("region", { name: "Permits & waitlists" });
    const issueLink = await within(box).findByRole("link", { name: "+ Issue a permit" });
    expect(issueLink).toHaveAttribute("href", "/console/issue?customer=u1&vessel=v1");
    expect(issueLink).toHaveClass("bg-tideline-magenta");

    // Active (calm: held dot, paid dot, no magenta action border)
    const activeCard = within(box)
      .getByRole("link", { name: "Open Mooring permit M-114" })
      .closest("li") as HTMLElement;
    expect(activeCard.className).not.toContain("border-l-tideline-magenta");
    expect(activeCard.querySelectorAll('svg[data-state="held"][data-shape="dot"]')).toHaveLength(2);
    expect(within(activeCard).getByText("Permit #M-114")).toHaveClass("tideline-mono");
    expect(within(activeCard).getByRole("link", { name: "M-114" })).toHaveClass("tideline-mono");
    expect(within(activeCard).getByText(/Apr 1, 2026/)).toHaveClass("tideline-tabular");

    // Waitlisted (calm: open-ring, no magenta)
    const waitlistedCard = within(box)
      .getByRole("link", { name: "Open MacMillan slips W-0341" })
      .closest("li") as HTMLElement;
    expect(waitlistedCard.className).not.toContain("border-l-tideline-magenta");
    expect(waitlistedCard.querySelector('svg[data-state="open"][data-shape="open-ring"]')).toBeInTheDocument();
    expect(within(waitlistedCard).getByText("W-0341")).toHaveClass("tideline-mono");
    expect(within(waitlistedCard).getByText("On the waitlist (#6 of 41)")).not.toHaveClass(
      "text-tideline-magenta",
    );

    // Submitted (actionable: asked_for halo-dot, Chart magenta)
    const submittedCard = within(box)
      .getByRole("link", { name: "Open Kayak rack 2026-0005" })
      .closest("li") as HTMLElement;
    expect(submittedCard.className).toContain("border-l-tideline-magenta");
    expect(submittedCard.querySelector('svg[data-state="asked_for"][data-shape="halo-dot"]')).toBeInTheDocument();
    expect(within(submittedCard).getByText("2026-0005")).toHaveClass("tideline-mono");

    // Offered (actionable: offered thick-ring, Chart magenta)
    const offeredCard = within(box)
      .getByRole("link", { name: "Open Skiff slip 2026-0007" })
      .closest("li") as HTMLElement;
    expect(offeredCard.querySelector('svg[data-state="offered"][data-shape="thick-ring"]')).toBeInTheDocument();
    expect(within(offeredCard).getByText("#1 of 8")).toHaveClass("tideline-mono");

    // Expired (calm: in_grace half-dot, no magenta)
    const expiredCard = within(box)
      .getByRole("link", { name: "Open Seasonal ramp R-009" })
      .closest("li") as HTMLElement;
    expect(expiredCard.className).not.toContain("border-l-tideline-magenta");
    expect(expiredCard.querySelector('svg[data-state="in_grace"][data-shape="half-dot"]')).toBeInTheDocument();

    // Withdrawn (calm: open-ring, no magenta)
    const withdrawnCard = within(box)
      .getByRole("link", { name: "Open Dinghy dock 2026-0003" })
      .closest("li") as HTMLElement;
    expect(withdrawnCard.className).not.toContain("border-l-tideline-magenta");
    expect(withdrawnCard.querySelector('svg[data-state="open"][data-shape="open-ring"]')).toBeInTheDocument();

    // Unpaid (actionable: lapses_soon ringed-dot, Chart magenta, tabular amount)
    const unpaidCard = within(box)
      .getByRole("link", { name: "Open Kayak rack K-017" })
      .closest("li") as HTMLElement;
    expect(unpaidCard.className).toContain("border-l-tideline-magenta");
    expect(unpaidCard.querySelector('svg[data-state="lapses_soon"][data-shape="ringed-dot"]')).toBeInTheDocument();
    expect(within(unpaidCard).getByText("$25.00 due").closest("span[class*='inline-flex']")).toHaveClass(
      "tideline-tabular",
    );
    expect(within(unpaidCard).getByText("Fee $25.00")).toHaveClass("tideline-tabular");
  });

  it("hides + Issue a permit for unauthorized admins, personal mode, or disabled permits feature", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, permissions: [] }),
      ),
    );
    renderWithProviders(
      <PermitsBox items={[]} mode="admin" issueHref="/console/issue?customer=u1" />,
      { route: "/console/users/u1" },
    );

    const box = await screen.findByRole("region", { name: "Permits & waitlists" });
    await waitFor(() =>
      expect(within(box).queryByRole("link", { name: "+ Issue a permit" })).toBeNull(),
    );

    cleanup();
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, permissions: ["sales.record"] }),
      ),
    );
    renderWithProviders(
      <PermitsBox items={[]} mode="personal" issueHref="/console/issue?customer=u1" />,
      { route: "/account" },
    );
    const personalBox = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(within(personalBox).queryByRole("link", { name: "+ Issue a permit" })).toBeNull();

    cleanup();
    server.use(
      http.get("*/api/v1/tenant", () =>
        HttpResponse.json({
          ...defaultTenant,
          features: { chart: true, townSheet: true, messaging: true, waitlists: true, permits: false },
        }),
      ),
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, permissions: ["sales.record"] }),
      ),
    );
    renderWithProviders(
      <PermitsBox items={[]} mode="admin" issueHref="/console/issue?customer=u1" />,
      { route: "/console/users/u1" },
    );
    const disabledBox = await screen.findByRole("region", { name: "Permits & waitlists" });
    await waitFor(() =>
      expect(within(disabledBox).queryByRole("link", { name: "+ Issue a permit" })).toBeNull(),
    );
  });

  it("renders loading, empty, missing-owner, and inline error-with-retry states and 44 px phone targets", async () => {
    setViewportWidth(390);
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, permissions: ["sales.record"] }),
      ),
    );
    const onRetry = vi.fn();

    renderWithProviders(
      <PermitsBox items={[]} mode="admin" loading />,
      { route: "/console/vessels/v1" },
    );
    const loadingBox = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(within(loadingBox).getByRole("status")).toHaveTextContent("Loading permits & waitlists…");

    cleanup();
    renderWithProviders(
      <PermitsBox items={[]} mode="admin" emptyMessage="No permits yet." />,
      { route: "/console/vessels/v1" },
    );
    const emptyBox = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(within(emptyBox).getByText("No permits yet.")).toBeInTheDocument();

    cleanup();
    renderWithProviders(
      <PermitsBox
        items={[]}
        mode="admin"
        missingOwnerMessage="A known customer and owned vessel are required to issue a permit."
      />,
      { route: "/console/vessels/v1" },
    );
    const missingOwnerBox = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(within(missingOwnerBox).getByRole("note")).toHaveTextContent(
      "A known customer and owned vessel are required to issue a permit.",
    );
    expect(within(missingOwnerBox).getByText("No permits or applications in this municipality.")).toBeInTheDocument();

    cleanup();
    const { user } = renderWithProviders(
      <PermitsBox
        items={[]}
        mode="admin"
        error
        onRetry={onRetry}
        issueHref="/console/issue?customer=u1&vessel=v1"
      />,
      { route: "/console/vessels/v1" },
    );
    const errorBox = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(within(errorBox).getByRole("alert")).toHaveTextContent("Permits and waitlists could not be loaded.");
    await user.click(within(errorBox).getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const issueLink = await within(errorBox).findByRole("link", { name: "+ Issue a permit" });
    expect(issueLink).toHaveClass("min-h-11", "bg-tideline-magenta");
  });

  it("opens /console/issue with vessel and customer presets inside /<slug> and refreshes records on return", async () => {
    enterTown("falmouth", "/console/vessels/v1");
    let vesselRecordCalls = 0;

    server.use(
      http.get("*/falmouth/api/v1/tenant", () =>
        HttpResponse.json({ ...defaultTenant, slug: "falmouth", name: "Falmouth Harbor" }),
      ),
      http.get("*/falmouth/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, permissions: ["sales.record"] }),
      ),
      http.get("*/falmouth/api/v1/admin/vessels/v1", () =>
        HttpResponse.json({
          id: "v1",
          userId: "ident-1",
          ownerMemberId: "m1",
          ownerName: "Maria Costa",
          ownerEmail: "maria@example.test",
          vesselTypeId: "vt",
          typeName: "Sailboat",
          name: "Blue Heron",
          lengthFt: 24,
          commercial: false,
          fieldValues: {},
        }),
      ),
      http.get("*/falmouth/api/v1/admin/vessels/v1/records", () => {
        vesselRecordCalls++;
        return HttpResponse.json(
          vesselRecordCalls === 1
            ? []
            : [
                vesselRecordFixture("p-new", "paid", {
                  phase: "granted",
                  permitTypeName: "Mooring permit",
                  permitNumber: "M-201",
                  status: "active",
                }),
              ],
        );
      }),
      http.get("*/falmouth/api/v1/admin/users", () =>
        HttpResponse.json([
          { id: "m1", email: "maria@example.test", displayName: "Maria Costa", role: "user", status: "active", emailVerified: true },
        ]),
      ),
      http.get("*/falmouth/api/v1/admin/users/m1/vessels", () =>
        HttpResponse.json([
          { id: "v1", vesselTypeId: "vt", typeName: "Sailboat", name: "Blue Heron", lengthFt: 24, commercial: false, fieldValues: {} },
        ]),
      ),
      http.get("*/falmouth/api/v1/admin/users/m1/insurance", () => HttpResponse.json([])),
      http.get("*/falmouth/api/v1/apply/permit-types", () => HttpResponse.json([])),
    );

    const { user } = renderWithProviders(
      <Routes>
        <Route path="/console/vessels/:id" element={<VesselPage mode="admin" />} />
        <Route path="/console/issue" element={<IssuePermitPage />} />
      </Routes>,
      { route: "/console/vessels/v1" },
    );

    const box = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(await within(box).findByText("No permits or applications in this municipality.")).toBeInTheDocument();

    const issueLink = within(box).getByRole("link", { name: "+ Issue a permit" });
    expect(issueLink).toHaveAttribute("href", "/console/issue?customer=m1&vessel=v1");
    await user.click(issueLink);

    expect(await screen.findByRole("heading", { name: "Issue a permit" })).toBeInTheDocument();
    expect(screen.getByText("Maria Costa")).toBeInTheDocument();

    const backLink = await screen.findByRole("link", { name: "← Back to vessel" });
    await user.click(backLink);

    const refreshedBox = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(await within(refreshedBox).findByRole("link", { name: "Open Mooring permit M-201" })).toBeInTheDocument();
    await waitFor(() => expect(vesselRecordCalls).toBe(2));
  });

  it("opens /console/issue with customer preset from PersonPage and refreshes records on return", async () => {
    enterTown("falmouth", "/console/users/m1");
    let permitCalls = 0;

    server.use(
      http.get("*/falmouth/api/v1/tenant", () =>
        HttpResponse.json({ ...defaultTenant, slug: "falmouth", name: "Falmouth Harbor" }),
      ),
      http.get("*/falmouth/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, permissions: ["sales.record"] }),
      ),
      http.get("*/falmouth/api/v1/admin/users/m1", () =>
        HttpResponse.json({
          id: "m1",
          email: "maria@example.test",
          displayName: "Maria Costa",
          role: "user",
          status: "active",
          emailVerified: true,
        }),
      ),
      http.get("*/falmouth/api/v1/admin/users/m1/vessels", () => HttpResponse.json([])),
      http.get("*/falmouth/api/v1/admin/users/m1/insurance", () => HttpResponse.json([])),
      http.get("*/falmouth/api/v1/admin/users/m1/profile", () =>
        HttpResponse.json({ fields: [], values: {} }),
      ),
      http.get("*/falmouth/api/v1/admin/applications", () => HttpResponse.json([])),
      http.get("*/falmouth/api/v1/admin/permits", () => {
        permitCalls++;
        return HttpResponse.json(
          permitCalls === 1
            ? []
            : [
                {
                  id: "p-new",
                  permitTypeId: "t1",
                  permitTypeName: "Kayak rack",
                  permitNumber: "K-019",
                  status: "active",
                  holderUserId: "m1",
                  holderName: "Maria Costa",
                  periodStart: "2026-04-01",
                  periodEnd: "2026-10-31",
                  conditional: false,
                  fieldValues: {},
                },
              ],
        );
      }),
      http.get("*/falmouth/api/v1/admin/invoices", () => HttpResponse.json([])),
      http.get("*/falmouth/api/v1/admin/users", () =>
        HttpResponse.json([
          { id: "m1", email: "maria@example.test", displayName: "Maria Costa", role: "user", status: "active", emailVerified: true },
        ]),
      ),
      http.get("*/falmouth/api/v1/apply/permit-types", () => HttpResponse.json([])),
    );

    const { user } = renderWithProviders(
      <Routes>
        <Route path="/console/users/:id" element={<PersonPage mode="admin" />} />
        <Route path="/console/issue" element={<IssuePermitPage />} />
      </Routes>,
      { route: "/console/users/m1" },
    );

    const box = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(within(box).getByText("No permits or applications.")).toBeInTheDocument();
    const callsBeforeReturn = permitCalls;

    const issueLink = await within(box).findByRole("link", { name: "+ Issue a permit" });
    expect(issueLink).toHaveAttribute("href", "/console/issue?customer=m1");
    await user.click(issueLink);

    const backLink = await screen.findByRole("link", { name: "← Back to person" });
    await user.click(backLink);

    const refreshedBox = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(await within(refreshedBox).findByRole("link", { name: "Open Kayak rack K-019" })).toBeInTheDocument();
    await waitFor(() => expect(permitCalls).toBeGreaterThan(callsBeforeReturn));
  });
});
