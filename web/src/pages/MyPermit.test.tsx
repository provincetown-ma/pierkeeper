import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import MyPermit from "./MyPermit";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const PERMIT_ID = "11111111-1111-1111-1111-111111111111";

const basePermit = {
  id: PERMIT_ID,
  permitTypeId: "22222222-2222-2222-2222-222222222222",
  permitTypeName: "Kayak rack",
  permitNumber: "KAYAK-1",
  status: "active",
  periodStart: "2026-01-01",
  periodEnd: "2026-12-31",
  fieldValues: {},
  spotLabel: "Slot 1",
  priceCents: 12000,
  billingPeriod: "monthly",
  vesselName: "Sea Breeze",
  vesselType: "sailboat",
  vesselLoaFt: 28,
};

const charges = {
  charges: [
    {
      id: "c1",
      kind: "permit_fee",
      description: "Kayak rack permit",
      amountCents: 12000,
      glCode: "4200-KAYAK",
      status: "owed",
      permitId: PERMIT_ID,
      createdAt: "2026-01-01T00:00:00Z",
    },
    {
      id: "c2",
      kind: "permit_fee",
      description: "Some other permit",
      amountCents: 5000,
      glCode: "4300-X",
      status: "paid",
      permitId: "other-permit",
      createdAt: "2026-01-01T00:00:00Z",
    },
  ],
  balanceCents: 12000,
};

function mount(permit: Record<string, unknown> = basePermit) {
  server.use(
    http.get(`*/api/v1/permits/${PERMIT_ID}`, () => HttpResponse.json(permit)),
    http.get("*/api/v1/charges/mine", () => HttpResponse.json(charges)),
    http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([])),
  );
  return renderWithProviders(<MyPermit />, {
    route: `/account/permits/${PERMIT_ID}`,
    path: "/account/permits/:id",
  });
}

describe("MyPermit", () => {
  it("shows the permit number prominently, status, period, vessel and the permit's charges", async () => {
    mount();
    expect(await screen.findByText("#KAYAK-1")).toBeInTheDocument();
    // status + period
    expect(screen.getByText("active")).toBeInTheDocument();
    expect(screen.getByText("2026-01-01 → 2026-12-31")).toBeInTheDocument();
    // vessel line
    expect(screen.getByText(/Sea Breeze/)).toBeInTheDocument();
    expect(screen.getByText(/28 ft/)).toBeInTheDocument();
    // spot
    expect(screen.getByText("Slot 1")).toBeInTheDocument();
    // cost: only THIS permit's owed charge → balance due $120.00 (the other permit's $50 paid is excluded)
    expect(screen.getByText("Kayak rack permit")).toBeInTheDocument();
    expect(screen.queryByText("Some other permit")).not.toBeInTheDocument();
    // $120.00 appears for both the balance-due total and the single owed charge row.
    expect(screen.getAllByText("$120.00").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Balance due/)).toBeInTheDocument();
  });

  it("renders 'Permit # pending' when the number is empty", async () => {
    mount({ ...basePermit, permitNumber: "" });
    expect(await screen.findByText(/Permit # pending/)).toBeInTheDocument();
    expect(screen.queryByText("#KAYAK-1")).not.toBeInTheDocument();
  });

  it("shows a not-found state when the permit isn't the caller's (404)", async () => {
    server.use(
      http.get(`*/api/v1/permits/${PERMIT_ID}`, () => new HttpResponse(null, { status: 404 })),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json(charges)),
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([])),
    );
    renderWithProviders(<MyPermit />, {
      route: `/account/permits/${PERMIT_ID}`,
      path: "/account/permits/:id",
    });
    await waitFor(() => expect(screen.getByText(/Permit not found/)).toBeInTheDocument());
  });
});
