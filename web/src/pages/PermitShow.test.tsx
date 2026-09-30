import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import PermitShow from "./PermitShow";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import { useLocation } from "react-router-dom";

// Shows the router state an invoice link passed, so a test can read it.
function InvoiceStateProbe() {
  const location = useLocation();
  return <p>Invoice from {(location.state as { from?: string } | null)?.from ?? "nowhere"}</p>;
}

const PERMIT_ID = "11111111-1111-1111-1111-111111111111";

const grantedView = {
  phase: "granted",
  permitId: PERMIT_ID,
  applicationId: "33333333-3333-3333-3333-333333333333",
  permitTypeName: "Kayak rack",
  permitNumber: "KAYAK-1",
  status: "active",
  conditional: false,
  periodStart: "2026-01-01",
  periodEnd: "2026-12-31",
  location: { kind: "spot", label: "Slot 1" },
  vesselName: "Sea Breeze",
  vesselType: "sailboat",
  vesselLoaFt: 28,
  holderName: "Jane Boater",
  holderEmail: "jane@x.test",
  approvedByName: "Boss Admin",
  fieldValues: {},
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
  ],
  balanceCents: 12000,
  paymentState: "open",
  renewable: false,
  renewableNow: false,
  renewalGraceDays: 0,
  appliedAt: "2026-01-02T15:04:05Z",
  priceCents: 12000,
  // The server computes the fee; the page must render THAT, never priceCents (which is the
  // rate on a per-foot type). Keep the fixture shaped like the real response.
  pricingMode: "flat",
  minimumChargeCents: 0,
  estimatedFeeCents: 12000,
  billingPeriod: "seasonal",
  insurance: {
    insuredName: "Jane B. Trust",
    provider: "Acme Marine",
    policyNumber: "POL-123",
    effectiveDate: "2025-06-01",
    expiryDate: "2027-05-31",
  },
};

function mountKey(key: string, view: Record<string, unknown>, messages: unknown[] = []) {
  server.use(
    http.get(`*/api/v1/permits/view/${key}`, () => HttpResponse.json(view)),
    http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([])),
    // The correspondence thread fetches the record's messages.
    http.get("*/api/v1/applications/:id/messages", () => HttpResponse.json(messages)),
  );
  return renderWithProviders(<PermitShow />, { route: `/permits/${key}`, path: "/permits/:key" });
}

describe("PermitShow", () => {
  // These cases read the page as the HOLDER. An admin at the same URL gets the full record
  // page instead (see the admin case below).
  beforeEach(() => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, email: "jane@x.test", role: "user" })));
  });

  it("gives an admin the full record page at the permit's own URL", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json(defaultMe)),
      http.get("*/api/v1/admin/applications/33333333-3333-3333-3333-333333333333", () =>
        HttpResponse.json({
          id: "33333333-3333-3333-3333-333333333333", kind: "", status: "granted", permitTypeName: "Kayak rack",
          fieldValues: {}, events: [], messages: [],
          applicant: { userId: "u1", email: "jane@x.test", displayName: "Jane Boater", accountStatus: "active", emailVerified: true },
          vesselSnapshot: {},
        }),
      ),
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/profile-fields", () => HttpResponse.json({ fields: [], builtInFields: [] })),
      http.get("*/api/v1/permits/view/33333333-3333-3333-3333-333333333333", () => HttpResponse.json({ ...grantedView, activity: [] })),
    );
    mountKey("KAYAK-1", { ...grantedView, activity: [] });
    // The admin record page: the permit & payments panel and the admin-only Revoke.
    expect(await screen.findByText("Permit & payments")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Revoke permit" })).toBeInTheDocument();
    expect(screen.getByText("#KAYAK-1")).toBeInTheDocument();
  });

  it("gives an admin who holds the permit their own view, with a link to the admin view", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, email: "jane@x.test" })));
    mountKey("KAYAK-1", grantedView);
    expect(await screen.findByText("#KAYAK-1")).toBeInTheDocument();
    // The holder page, not the admin record page.
    expect(screen.queryByText("Permit & payments")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke permit" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the admin view of this record →" })).toHaveAttribute(
      "href",
      "/admin/permits/KAYAK-1",
    );
  });

  it("gives an admin who holds the permit the admin view at the admin URL", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, email: "jane@x.test" })),
      http.get("*/api/v1/permits/view/KAYAK-1", () => HttpResponse.json({ ...grantedView, activity: [] })),
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([])),
      http.get("*/api/v1/applications/:id/messages", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/applications/33333333-3333-3333-3333-333333333333", () =>
        HttpResponse.json({
          id: "33333333-3333-3333-3333-333333333333", kind: "", status: "granted", permitTypeName: "Kayak rack",
          fieldValues: {}, events: [], messages: [],
          applicant: { userId: "u1", email: "jane@x.test", displayName: "Jane Boater", accountStatus: "active", emailVerified: true },
          vesselSnapshot: {},
        }),
      ),
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/profile-fields", () => HttpResponse.json({ fields: [], builtInFields: [] })),
      http.get("*/api/v1/permits/view/33333333-3333-3333-3333-333333333333", () => HttpResponse.json({ ...grantedView, activity: [] })),
    );
    renderWithProviders(<PermitShow asAdmin />, { route: "/admin/permits/KAYAK-1", path: "/admin/permits/:key" });
    expect(await screen.findByText("Permit & payments")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Revoke permit" })).toBeInTheDocument();
  });

  it("does not offer the admin view to a holder who is not an admin", async () => {
    mountKey("KAYAK-1", grantedView);
    expect(await screen.findByText("#KAYAK-1")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /admin view/ })).not.toBeInTheDocument();
  });

  it("links an owed fee to its invoice, and tells the invoice to come back to this permit", async () => {
    const view = { ...grantedView, charges: [{ ...grantedView.charges[0], invoiceId: "inv-5" }] };
    server.use(
      http.get("*/api/v1/permits/view/KAYAK-1", () => HttpResponse.json(view)),
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([])),
      http.get("*/api/v1/applications/:id/messages", () => HttpResponse.json([])),
    );
    const { user } = renderWithProviders(<></>, {
      route: "/permits/KAYAK-1",
      routes: [
        { path: "/permits/:key", element: <PermitShow /> },
        { path: "/invoices/:id", element: <InvoiceStateProbe /> },
      ],
    });
    const link = await screen.findByRole("link", { name: "Open the invoice to pay online" });
    expect(link).toHaveAttribute("href", "/invoices/inv-5");
    await user.click(link);
    expect(await screen.findByText("Invoice from /permits/KAYAK-1")).toBeInTheDocument();
  });

  it("renders a granted permit: number, status, period, vessel, owner, approver and charges", async () => {
    mountKey("KAYAK-1", grantedView);
    expect(await screen.findByText("#KAYAK-1")).toBeInTheDocument();
    expect(screen.getByText("active")).toBeInTheDocument();
    expect(screen.getByText("2026-01-01 → 2026-12-31")).toBeInTheDocument();
    expect(screen.getByText(/Sea Breeze/)).toBeInTheDocument();
    expect(screen.getByText(/28 ft/)).toBeInTheDocument();
    expect(screen.getByText("Jane Boater")).toBeInTheDocument();
    expect(screen.getByText("jane@x.test")).toBeInTheDocument(); // owner email (holder/admin)
    expect(screen.getByText("Boss Admin")).toBeInTheDocument(); // approved by
    expect(screen.getByText("Slot 1")).toBeInTheDocument();
    // cost
    expect(screen.getByText("Kayak rack permit")).toBeInTheDocument();
    expect(screen.getByText(/Balance due/)).toBeInTheDocument();
    expect(screen.getAllByText("$120.00").length).toBeGreaterThanOrEqual(2);
    // applied date + insurance + permit fee (the enrichments)
    expect(screen.getByText("Applied")).toBeInTheDocument();
    expect(screen.getByText("Insurance")).toBeInTheDocument();
    expect(screen.getByText("Acme Marine")).toBeInTheDocument();
    expect(screen.getByText("POL-123")).toBeInTheDocument();
    expect(screen.getByText("Permit fee")).toBeInTheDocument();
  });

  it("omits the owner email when the server didn't include it (non-holder/non-admin gating)", async () => {
    mountKey("KAYAK-2", { ...grantedView, permitNumber: "KAYAK-2", holderEmail: undefined });
    await screen.findByText("#KAYAK-2");
    expect(screen.queryByText("jane@x.test")).not.toBeInTheDocument();
  });

  it("renders 'Permit # pending' when a granted permit has no number", async () => {
    mountKey("33333333-3333-3333-3333-333333333333", { ...grantedView, permitNumber: "" });
    expect(await screen.findByText(/Permit # pending/)).toBeInTheDocument();
  });

  it("renders an application-phase record with its reference and no permit number", async () => {
    mountKey("44444444-4444-4444-4444-444444444444", {
      phase: "application",
      applicationId: "44444444-4444-4444-4444-444444444444",
      reference: "2026-0007",
      permitTypeName: "Mooring permit",
      status: "submitted",
      conditional: false,
      fieldValues: {},
      charges: [],
      balanceCents: 0,
    });
    expect(await screen.findByText("2026-0007")).toBeInTheDocument();
    expect(screen.getByText("submitted")).toBeInTheDocument();
    expect(screen.queryByText(/Permit number/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Renew" })).not.toBeInTheDocument();
  });

  it("shows outstanding requirements on an application record", async () => {
    mountKey("55555555-5555-5555-5555-555555555555", {
      phase: "application",
      applicationId: "55555555-5555-5555-5555-555555555555",
      reference: "2026-0008",
      permitTypeName: "Mooring permit",
      status: "submitted",
      conditional: false,
      fieldValues: {},
      charges: [],
      balanceCents: 0,
      outstanding: [{ fieldKey: "insurance_doc", label: "Insurance document", type: "document" }],
    });
    expect(await screen.findByText("Outstanding requirements")).toBeInTheDocument();
    expect(screen.getByText("Insurance document")).toBeInTheDocument();
    // The record has a linked application, so the page also loads the correspondence
    // thread. Wait for it: otherwise that fetch lands after afterEach has reset the
    // handlers, and MSW's "error" strategy turns it into an unhandled rejection.
    expect(await screen.findByRole("button", { name: "Message the harbormaster" })).toBeInTheDocument();
  });

  it("does not claim an unbilled application is paid up", async () => {
    // Charges are raised at GRANT. A submitted application has none, so a zero balance
    // means "not billed yet", not "settled" — saying "Paid up" told an applicant their
    // permit was square before the harbormaster had even seen it.
    mountKey("77777777-7777-7777-7777-777777777777", {
      phase: "application",
      applicationId: "77777777-7777-7777-7777-777777777777",
      reference: "2026-0005",
      permitTypeName: "Mooring permit",
      status: "submitted",
      conditional: false,
      priceCents: 800,
      pricingMode: "per_foot",
      minimumChargeCents: 0,
      vesselLoaFt: 90,
      estimatedFeeCents: 72000,
      fieldValues: {},
      charges: [],
      balanceCents: 0,
      paymentState: "unbilled",
    });
    expect(await screen.findByText("Nothing due yet")).toBeInTheDocument();
    expect(screen.queryByText(/Paid up/)).not.toBeInTheDocument();
    expect(screen.getByText(/nothing to pay yet/i)).toBeInTheDocument();
    // The estimate still shows, so the applicant knows what it will come to.
    expect(screen.getByText(/\$720\.00/)).toBeInTheDocument();
  });

  it("still says paid up once a charge exists and is settled", async () => {
    mountKey("PAID-1", {
      ...grantedView,
      permitNumber: "PAID-1",
      balanceCents: 0,
      paymentState: "paid",
      charges: [{ ...grantedView.charges[0], status: "paid" }],
    });
    expect(await screen.findByText("Paid up — $0.00")).toBeInTheDocument();
  });

  it("does not call a refunded permit fee paid up", async () => {
    // A refund leaves a zero balance, exactly like a settled permit, so reading the balance
    // alone showed "Paid up — $0.00" in green above a line marked refunded.
    mountKey("REFUND-1", {
      ...grantedView,
      permitNumber: "REFUND-1",
      balanceCents: 0,
      paymentState: "refunded",
      charges: [{ ...grantedView.charges[0], status: "refunded" }],
    });
    expect(await screen.findByText("Refunded")).toBeInTheDocument();
    expect(screen.getByText("Refunded in full")).toBeInTheDocument();
    expect(screen.queryByText(/Paid up/)).not.toBeInTheDocument();
  });

  it("shows a per-foot permit's real cost, not the per-foot rate", async () => {
    // A 90 ft boat on an $8/ft mooring owes $720. The page showed "$8.00" until the server
    // started computing the fee, because priceCents is the RATE on a per-foot type.
    mountKey("MOOR-9", {
      ...grantedView,
      permitNumber: "MOOR-9",
      permitTypeName: "Mooring permit",
      priceCents: 800,
      pricingMode: "per_foot",
      minimumChargeCents: 20000,
      vesselLoaFt: 90,
      estimatedFeeCents: 72000,
    });
    expect(await screen.findByText("Permit fee")).toBeInTheDocument();
    expect(screen.getByText(/\$720\.00/)).toBeInTheDocument();
    // The rate is still shown, as the explanation of where $720 came from.
    expect(screen.getByText(/\$8\.00 per foot/)).toBeInTheDocument();
    expect(screen.getByText(/× 90 ft/)).toBeInTheDocument();
    expect(screen.getByText(/minimum \$200\.00/)).toBeInTheDocument();
    // The rate must never stand alone as the cost.
    expect(screen.queryByText("$8.00 / Seasonal")).not.toBeInTheDocument();
  });

  it("shows a Review-your-information section with an add-insurance prompt to the holder", async () => {
    mountKey("66666666-6666-6666-6666-666666666666", {
      phase: "application",
      applicationId: "66666666-6666-6666-6666-666666666666",
      reference: "2026-0009",
      permitTypeName: "Mooring permit",
      status: "waitlisted",
      conditional: false,
      vesselName: "blue boss",
      vesselType: "Powerboat",
      vesselLoaFt: 23,
      holderEmail: "jane@x.test", // matches the holder viewer set in beforeEach → holder view
      fieldValues: {},
      charges: [],
      balanceCents: 0,
      // no insurance → the prompt + Add insurance link
    });
    expect(await screen.findByText("Review your information")).toBeInTheDocument();
    expect(screen.getByText("Edit boat & insurance →")).toBeInTheDocument();
    expect(screen.getByText("none on file")).toBeInTheDocument();
    expect(screen.getByText(/No insurance is on file/i)).toBeInTheDocument();
    expect(screen.getByText("Update →")).toBeInTheDocument();
  });

  it("renews a renewable, in-window permit then shows 'Permit # pending'", async () => {
    let renewed = false;
    server.use(
      http.get("*/api/v1/permits/view/KAYAK-1", () =>
        HttpResponse.json(
          renewed
            ? { ...grantedView, permitNumber: "", renewable: true, renewableNow: true }
            : { ...grantedView, renewable: true, renewableNow: true },
        ),
      ),
      http.post(`*/api/v1/permits/${PERMIT_ID}/renew`, () => {
        renewed = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([])),
      http.get("*/api/v1/applications/:id/messages", () => HttpResponse.json([])),
    );
    renderWithProviders(<PermitShow />, { route: "/permits/KAYAK-1", path: "/permits/:key" });

    const renew = await screen.findByRole("button", { name: "Renew" });
    expect(renew).toBeEnabled();
    await userEvent.click(renew);
    await waitFor(() => expect(screen.getByText(/Permit # pending/)).toBeInTheDocument());
  });

  it("disables Renew outside the renewal window", async () => {
    mountKey("KAYAK-1", { ...grantedView, renewable: true, renewableNow: false });
    const renew = await screen.findByRole("button", { name: "Renew" });
    expect(renew).toBeDisabled();
    expect(screen.getByText(/Renewal window closed/)).toBeInTheDocument();
  });

  it("shows the correspondence thread and a reply box (so an email 'view & reply' link lands here)", async () => {
    mountKey(
      "44444444-4444-4444-4444-444444444444",
      {
        phase: "application",
        applicationId: "44444444-4444-4444-4444-444444444444",
        reference: "2026-0007",
        permitTypeName: "Kayak rack",
        status: "awaiting_applicant",
        fieldValues: {},
        charges: [],
        balanceCents: 0,
      },
      [{ id: "m1", authorRole: "hm", authorName: "Harbor Master", body: "Please send your registration.", createdAt: "2026-06-01T10:00:00Z" }],
    );
    expect(await screen.findByText("Please send your registration.")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/reply/i)).toBeInTheDocument();
  });

  it("lists the record's activity newest first, one sentence per entry", async () => {
    const activity = [
      { kind: "refund", at: "2026-09-07T10:00:00Z", actorKind: "harbormaster", actorName: "Boss Admin", summary: "Refunded $720.00", detail: "Returned to the original card" },
      { kind: "payment", at: "2026-09-05T10:00:00Z", actorKind: "applicant", actorName: "", summary: "Paid $720.00 by card", detail: "" },
      { kind: "email", at: "2026-09-03T10:00:01Z", actorKind: "system", actorName: "", summary: "Mooring permit application update", detail: "Sent to jane@x.test" },
      { kind: "status", at: "2026-09-03T10:00:00Z", actorKind: "harbormaster", actorName: "Boss Admin", summary: "Permit granted", detail: "" },
      { kind: "status", at: "2026-09-01T10:00:00Z", actorKind: "applicant", actorName: "Jane Boater", summary: "Application submitted", detail: "" },
    ];
    mountKey("ACT-1", { ...grantedView, permitNumber: "ACT-1", activity });
    expect(await screen.findByText("#ACT-1")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Activity" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent("Refunded $720.00");
    expect(items[0]).toHaveTextContent("Returned to the original card");
    expect(items[0]).toHaveTextContent("Boss Admin");
    expect(items[1]).toHaveTextContent("Paid $720.00 by card");
    // The viewer is the holder, so their own action reads "You".
    expect(items[1]).toHaveTextContent("You");
    expect(items[2]).toHaveTextContent("Sent to jane@x.test");
    expect(items[4]).toHaveTextContent("Application submitted");
    expect(items[4]).toHaveTextContent("You");
  });

  it("says 'You' for the holder's own actions when the holder is viewing", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, email: "jane@x.test", role: "user" })));
    mountKey("ACT-2", {
      ...grantedView,
      permitNumber: "ACT-2",
      activity: [{ kind: "payment", at: "2026-09-05T10:00:00Z", actorKind: "applicant", actorName: "", summary: "Paid $720.00 by card", detail: "" }],
    });
    expect(await screen.findByText("#ACT-2")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Activity" });
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("You");
  });

  it("says so when there is no activity yet", async () => {
    mountKey("QUIET-1", { ...grantedView, permitNumber: "QUIET-1", activity: [] });
    expect(await screen.findByText("#QUIET-1")).toBeInTheDocument();
    expect(screen.getByText("No activity yet.")).toBeInTheDocument();
  });

  it("shows a not-found state on 404", async () => {
    server.use(
      http.get("*/api/v1/permits/view/NOPE", () => new HttpResponse(null, { status: 404 })),
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([])),
    );
    renderWithProviders(<PermitShow />, { route: "/permits/NOPE", path: "/permits/:key" });
    await waitFor(() => expect(screen.getByText(/Permit not found/)).toBeInTheDocument());
  });
});
