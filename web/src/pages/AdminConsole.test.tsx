import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminConsole from "./AdminConsole";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

// A submitted non-mooring application — the single terminal Approve model: the queue
// row exposes Approve (grants directly), Waitlist, Reject — and NO "Start review" gate.
const submittedApp = {
  id: "a1",
  kind: "",
  status: "submitted",
  reference: "2026-0001",
  applicantEmail: "jane@example.com",
  applicantName: "Jane Boater",
  permitTypeName: "Kayak rack",
  fieldValues: {},
};

const permitTypes = [{ id: "t1", name: "Kayak rack", fields: [] }];

// Permits behind the granted fixtures below, so a card can act on its permit (assign #).
const permitsForQueue = [
  { id: "p2", applicationId: "a2", permitTypeId: "t1", permitTypeName: "Kayak rack", permitNumber: "", status: "active", fieldValues: {} },
];

function mount(apps: unknown[] = [submittedApp], onGrant?: (id: string) => void) {
  server.use(
    http.get("*/api/v1/admin/applications", () => HttpResponse.json(apps)),
    http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(permitTypes)),
    http.get("*/api/v1/admin/permits", () => HttpResponse.json(permitsForQueue)),
    http.get("*/api/v1/admin/permits/pending-count", () => HttpResponse.json({ count: 0 })),
    http.get("*/api/v1/admin/charges", () => HttpResponse.json([])),
    http.get("*/api/v1/admin/waitlist", () => HttpResponse.json([])),
    http.post("*/api/v1/admin/applications/:id/grant", ({ params }) => {
      onGrant?.(params.id as string);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  // The console defaults to the Queue tab at /admin/permits.
  return renderWithProviders(<AdminConsole />, { route: "/console/permits", path: "/console/permits" });
}

describe("AdminConsole — Queue tab", () => {
  it("a submitted row shows Approve (no Start review), Waitlist, Reject", async () => {
    mount();
    await screen.findByText("Jane Boater");
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^waitlist$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^reject$/i })).toBeInTheDocument();
    // The Start-review gate is gone.
    expect(screen.queryByRole("button", { name: /start review/i })).not.toBeInTheDocument();
  });

  it("Approve reveals a permit-number input; Grant POSTs /grant with it (never /approve)", async () => {
    let grantedId: string | null = null;
    let sentPermit: string | null = null;
    let approveHit = false;
    const { user } = mount([submittedApp]);
    // Registered after mount so these take precedence over mount's default grant handler.
    server.use(
      http.post("*/api/v1/admin/applications/:id/approve", () => {
        approveHit = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/admin/applications/:id/grant", async ({ params, request }) => {
        grantedId = params.id as string;
        const body = (await request.json()) as { permitNumber?: string };
        sentPermit = body.permitNumber ?? null;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await screen.findByText("Jane Boater");

    // Approve reveals the permit-number input; Grant is disabled until it's filled.
    await user.click(screen.getByRole("button", { name: /^approve$/i }));
    const input = await screen.findByPlaceholderText(/permit number/i);
    expect(screen.getByRole("button", { name: /^grant$/i })).toBeDisabled();
    await user.type(input, "P-2026-1");
    await user.click(screen.getByRole("button", { name: /^grant$/i }));

    await waitFor(() => expect(grantedId).toBe("a1"));
    expect(sentPermit).toBe("P-2026-1");
    expect(approveHit).toBe(false);
  });

  it("makes the whole card one link to the record's own URL", async () => {
    mount();
    const open = await screen.findByRole("link", { name: "Open Kayak rack 2026-0001 for Jane Boater" });
    expect(open).toHaveAttribute("href", "/console/permits/a1");
  });

  it("sorts the queue into three columns by who acts next; finished records leave it", async () => {
    mount([
      { ...submittedApp, paymentState: "unbilled", balanceCents: 0 },
      // Granted but unnumbered: the harbormaster still owes it a permit number.
      { ...submittedApp, id: "a2", reference: "2026-0002", applicantName: "Numberless Ned", status: "granted",
        permitNumber: "", permitStatus: "active", paymentState: "open", balanceCents: 5000 },
      // Issued without full payment: payment is required. Part-paid, $20 of $70.
      { ...submittedApp, id: "a3", reference: "2026-0003", applicantName: "Owing Olive", status: "granted",
        permitNumber: "K-3", permitStatus: "active", paymentState: "open", balanceCents: 5000, paidCents: 2000,
        feeCents: 7000, feeEstimated: false },
      // Finished: it belongs on the Permits tab, not in the queue.
      { ...submittedApp, id: "a4", reference: "2026-0004", applicantName: "Refunded Rae", status: "granted",
        permitNumber: "K-4", permitStatus: "active", paymentState: "refunded", balanceCents: 0 },
    ]);
    await screen.findByText("Jane Boater");
    const action = screen.getByRole("list", { name: /needs your action/i });
    const payment = screen.getByRole("list", { name: /payment required/i });
    expect(screen.getByRole("list", { name: /waiting on others/i })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /^done/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Refunded Rae")).not.toBeInTheDocument();

    expect(within(action).getByText("Jane Boater")).toBeInTheDocument();
    expect(within(action).getByText("Next: Decide: approve, waitlist or reject")).toBeInTheDocument();
    expect(within(action).getByText("Not billed")).toBeInTheDocument();
    expect(within(action).getByText("Numberless Ned")).toBeInTheDocument();
    expect(within(action).getByText("Next: Assign a permit number")).toBeInTheDocument();
    // The card that needs a number can take it right there.
    expect(within(action).getByRole("textbox", { name: "Assign permit number for Numberless Ned" })).toBeInTheDocument();

    expect(within(payment).getByText("Owing Olive")).toBeInTheDocument();
    expect(within(payment).getByText("Payment required: $50.00 due ($20.00 paid)")).toBeInTheDocument();
    expect(within(payment).getByText(/Permit #K-3/)).toBeInTheDocument();
    // The money reads at a glance: the fee, what is paid, what is due.
    expect(within(payment).getByText("Fee $70.00 · $20.00 paid · $50.00 due")).toBeInTheDocument();

    // The Queue badge counts only what needs the harbormaster (2).
    expect(screen.getByRole("button", { name: /queue/i })).toHaveTextContent("2");
  });

  it("puts a record whose bank payment failed under Needs your action, and the registry can filter it", async () => {
    const { user } = mount([
      { ...submittedApp, id: "a5", reference: "2026-0005", applicantName: "Bounced Bea", status: "granted",
        permitNumber: "K-5", permitStatus: "active", paymentState: "open", balanceCents: 35000, paymentFailed: true },
      { ...submittedApp, id: "a6", reference: "2026-0006", applicantName: "Owing Otto", status: "granted",
        permitNumber: "K-6", permitStatus: "active", paymentState: "open", balanceCents: 35000 },
    ]);
    await screen.findByText("Bounced Bea");
    const action = screen.getByRole("list", { name: /needs your action/i });
    expect(within(action).getByText("Bounced Bea")).toBeInTheDocument();
    expect(within(action).getByText("Next: Payment failed: follow up or cancel")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: /payment required/i })).getByText("Owing Otto")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^permits$/i }));
    await user.click(await screen.findByRole("button", { name: "Payment failed" }));
    const records = screen.getByRole("list", { name: "Permit records" });
    expect(within(records).getByText("Bounced Bea")).toBeInTheDocument();
    expect(within(records).queryByText("Owing Otto")).not.toBeInTheDocument();
  });

  it("switches to the Permits tab and shows the registry", async () => {
    const { user } = mount();
    await screen.findByText("Jane Boater"); // queue loaded
    await user.click(screen.getByRole("button", { name: /^permits$/i }));
    // The registry lists every record, the submitted application included.
    expect(await screen.findByRole("searchbox", { name: "Search permits" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Permit records" })).getByText("Jane Boater")).toBeInTheDocument();
  });
});

describe("AdminConsole — Payments tab", () => {
  it("names whose charge each line is, linked to that person's page", async () => {
    server.use(
      http.get("*/api/v1/admin/applications", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(permitTypes)),
      http.get("*/api/v1/admin/permits", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/permits/pending-count", () => HttpResponse.json({ count: 0 })),
      http.get("*/api/v1/admin/waitlist", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/invoices", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/charges", () =>
        HttpResponse.json([
          { id: "c1", kind: "permit_fee", description: "Dock Box permit", amountCents: 5000, glCode: "4300", status: "owed", createdAt: "2026-09-01T00:00:00Z", holderUserId: "u7", holderEmail: "jane@x.test", holderName: "Jane Boater" },
        ]),
      ),
    );
    renderWithProviders(<AdminConsole />, { route: "/console/permits?tab=payments", path: "/console/permits" });
    const who = await screen.findByRole("link", { name: "Jane Boater" });
    expect(who).toHaveAttribute("href", "/console/users/u7");
  });
});
