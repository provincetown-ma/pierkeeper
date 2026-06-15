import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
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
  renewable: false,
  renewableNow: false,
  renewalGraceDays: 0,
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

  it("renews a renewable, in-window permit and then shows 'Permit # pending'", async () => {
    let renewed = false;
    server.use(
      http.get(`*/api/v1/permits/${PERMIT_ID}`, () =>
        HttpResponse.json(
          renewed
            ? { ...basePermit, permitNumber: "", periodEnd: "2027-12-31", renewable: true, renewableNow: true, renewalGraceDays: 30 }
            : { ...basePermit, renewable: true, renewableNow: true, renewalGraceDays: 30 },
        ),
      ),
      http.post(`*/api/v1/permits/${PERMIT_ID}/renew`, () => {
        renewed = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json(charges)),
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([])),
    );
    renderWithProviders(<MyPermit />, { route: `/account/permits/${PERMIT_ID}`, path: "/account/permits/:id" });

    const renew = await screen.findByRole("button", { name: "Renew" });
    expect(renew).toBeEnabled();
    // "renew by" hint = period_end + grace = 2027-01-30 (from 2026-12-31 + 30 days).
    expect(screen.getByText(/Renew by 2027-01-30/)).toBeInTheDocument();

    await userEvent.click(renew);

    // After renew the number is cleared (pending).
    await waitFor(() => expect(screen.getByText(/Permit # pending/)).toBeInTheDocument());
  });

  it("disables Renew when not yet in the renewal window", async () => {
    mount({ ...basePermit, renewable: true, renewableNow: false, renewalGraceDays: 30 });
    const renew = await screen.findByRole("button", { name: "Renew" });
    expect(renew).toBeDisabled();
    expect(screen.getByText(/Renewal window closed/)).toBeInTheDocument();
  });

  it("shows no Renew button for a non-renewable permit", async () => {
    mount();
    await screen.findByText("#KAYAK-1");
    expect(screen.queryByRole("button", { name: "Renew" })).not.toBeInTheDocument();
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
