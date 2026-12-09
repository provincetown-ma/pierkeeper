import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminConsole from "./AdminConsole";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

// The Permits tab lists EVERY permit record, of any status. An application is a permit that
// is not approved yet, so applications in review, rejected and withdrawn ones appear beside
// active, expired and revoked permits, each as the same card the queue uses.
const base = { kind: "", fieldValues: {}, applicantEmail: "x@x.test", permitTypeName: "Kayak rack" };
const apps = [
  { ...base, id: "a1", reference: "2026-0001", status: "submitted", applicantName: "Sue Submitted", paymentState: "unbilled", balanceCents: 0,
    feeCents: 5000, feeEstimated: true },
  { ...base, id: "a2", reference: "2026-0002", status: "rejected", applicantName: "Rex Rejected", paymentState: "unbilled", balanceCents: 0 },
  { ...base, id: "a3", reference: "2026-0003", status: "granted", applicantName: "Olive Owing", permitNumber: "K-3",
    permitStatus: "active", paymentState: "open", balanceCents: 5000 },
  { ...base, id: "a4", reference: "2026-0004", status: "granted", applicantName: "Ned Numberless", permitNumber: "",
    permitStatus: "active", paymentState: "paid", balanceCents: 0, paidCents: 5000, feeCents: 5000, feeEstimated: false },
  { ...base, id: "a5", reference: "2025-0005", status: "granted", applicantName: "Rae Refunded", permitNumber: "K-5",
    permitStatus: "active", paymentState: "refunded", balanceCents: 0 },
];
const permit = (over: Record<string, unknown>) => ({
  permitTypeId: "t1", permitTypeName: "Kayak rack", fieldValues: {}, conditional: false,
  periodStart: "2026-04-01", periodEnd: "2026-10-01", ...over,
});
const permits = [
  permit({ id: "p3", applicationId: "a3", permitNumber: "K-3", status: "active", holderName: "Olive Owing" }),
  permit({ id: "p4", applicationId: "a4", permitNumber: "", status: "active", holderName: "Ned Numberless", conditional: true }),
  permit({ id: "p5", applicationId: "a5", permitNumber: "K-5", status: "active", holderName: "Rae Refunded", periodStart: "2025-04-01", periodEnd: "2025-10-01" }),
  // A backfilled permit with no source application still belongs in the registry.
  permit({ id: "p9", applicationId: null, permitNumber: "OLD-9", status: "revoked", holderName: "Pat Legacy", periodStart: "2024-04-01", periodEnd: "2024-10-01" }),
];

function mount(
  opts: {
    onRevoke?: (id: string, refund?: boolean) => void;
    onAssign?: (id: string, n: string) => void;
    onRefund?: (id: string, cancelPermit?: boolean) => void;
  } = {},
) {
  server.use(
    http.get("*/api/v1/admin/applications", () => HttpResponse.json(apps)),
    http.get("*/api/v1/admin/permits", () => HttpResponse.json(permits)),
    http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
    http.get("*/api/v1/admin/permits/pending-count", () => HttpResponse.json({ count: 1 })),
    http.get("*/api/v1/admin/waitlist/settings", () => HttpResponse.json({ enabled: false })),
    http.post("*/api/v1/admin/permits/:id/revoke", async ({ params, request }) => {
      const body = (await request.json()) as { refund?: boolean };
      opts.onRevoke?.(params.id as string, body.refund);
      return HttpResponse.json({ refundedCount: body.refund ? 1 : 0, refundedCents: body.refund ? 5000 : 0 });
    }),
    http.post("*/api/v1/admin/permits/:id/refund", async ({ params, request }) => {
      const body = (await request.json()) as { cancelPermit?: boolean };
      opts.onRefund?.(params.id as string, body.cancelPermit);
      return HttpResponse.json({ refundedCount: 1, refundedCents: 5000 });
    }),
    http.post("*/api/v1/admin/permits/:id/assign-number", async ({ params, request }) => {
      const body = (await request.json()) as { permitNumber: string };
      opts.onAssign?.(params.id as string, body.permitNumber);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return renderWithProviders(<AdminConsole />, { route: "/console/permits?tab=permits", path: "/console/permits" });
}

const names = () =>
  within(screen.getByRole("list", { name: "Permit records" }))
    .getAllByRole("listitem")
    .map((li) => li.querySelector(".font-medium")?.textContent);

describe("AdminConsole — Permits tab (every record)", () => {
  it("lists records of every status as the shared card, each linking to its one page", async () => {
    mount();
    await screen.findByText("Pat Legacy");
    expect(names()).toEqual(["Sue Submitted", "Rex Rejected", "Olive Owing", "Ned Numberless", "Rae Refunded", "Pat Legacy"]);
    expect(screen.getByText("6 records")).toBeInTheDocument();
    // Every card opens the record's own URL: its permit number once it has one, else its id.
    expect(screen.getByRole("link", { name: "Open Kayak rack 2026-0001 for Sue Submitted" })).toHaveAttribute("href", "/console/permits/a1");
    expect(screen.getByRole("link", { name: "Open Kayak rack K-3 for Olive Owing" })).toHaveAttribute("href", "/console/permits/K-3");
    expect(screen.getByRole("link", { name: "Open Kayak rack OLD-9 for Pat Legacy" })).toHaveAttribute("href", "/console/permits/OLD-9");
    // The lifecycle reads at a glance: a refund is never "Paid".
    const rae = screen.getByRole("link", { name: /for Rae Refunded/ }).closest("li") as HTMLElement;
    expect(within(rae).getByText("Refunded")).toBeInTheDocument();
    expect(within(rae).queryByText("Paid")).not.toBeInTheDocument();
  });

  it("filters by status facet, search, and year", async () => {
    const { user } = mount();
    await screen.findByText("Pat Legacy");
    await user.click(screen.getByRole("button", { name: "In review" }));
    expect(names()).toEqual(["Sue Submitted"]);
    await user.click(screen.getByRole("button", { name: "Rejected" }));
    expect(names()).toEqual(["Rex Rejected"]);
    await user.click(screen.getByRole("button", { name: "Pending #" }));
    expect(names()).toEqual(["Ned Numberless"]);
    await user.click(screen.getByRole("button", { name: "Payment required" }));
    expect(names()).toEqual(["Olive Owing"]);
    await user.click(screen.getByRole("button", { name: "Conditional" }));
    expect(names()).toEqual(["Ned Numberless"]);
    await user.click(screen.getByRole("button", { name: "Revoked" }));
    expect(names()).toEqual(["Pat Legacy"]);
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.type(screen.getByRole("searchbox", { name: "Search permits" }), "2026-0002");
    expect(names()).toEqual(["Rex Rejected"]);
    await user.clear(screen.getByRole("searchbox", { name: "Search permits" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Filter by year" }), "2025");
    expect(names()).toEqual(["Rae Refunded"]);
  });

  it("revokes from a menu (with or without refund) and assigns a pending number from the card", async () => {
    const revoked: [string, boolean | undefined][] = [];
    const assigned: [string, string][] = [];
    const { user } = mount({ onRevoke: (id, refund) => revoked.push([id, refund]), onAssign: (id, n) => assigned.push([id, n]) });
    await screen.findByText("Pat Legacy");
    // Olive owes money (nothing paid is standing), so the menu offers no refund.
    const olive = screen.getByRole("link", { name: /for Olive Owing/ }).closest("li") as HTMLElement;
    await user.click(within(olive).getByRole("button", { name: "Revoke" }));
    const oliveMenu = within(olive).getByRole("group", { name: "Revoke options" });
    expect(within(oliveMenu).queryByRole("button", { name: /^Revoke and refund/ })).not.toBeInTheDocument();
    await user.click(within(oliveMenu).getByRole("button", { name: /^Revoke without refund/ }));
    await waitFor(() => expect(revoked).toEqual([["p3", false]]));
    expect(await screen.findByText("Permit revoked. Its payments stand.")).toBeInTheDocument();

    // Ned paid, so the menu offers the refund too.
    const ned0 = screen.getByRole("link", { name: /for Ned Numberless/ }).closest("li") as HTMLElement;
    await user.click(within(ned0).getByRole("button", { name: "Revoke" }));
    await user.click(within(ned0).getByRole("button", { name: /^Revoke and refund/ }));
    await waitFor(() => expect(revoked).toEqual([["p3", false], ["p4", true]]));
    expect(await screen.findByText("Permit revoked and $50.00 refunded.")).toBeInTheDocument();

    const ned = screen.getByRole("link", { name: /for Ned Numberless/ }).closest("li") as HTMLElement;
    await user.type(within(ned).getByRole("textbox", { name: "Assign permit number for Ned Numberless" }), "K-4");
    await user.click(within(ned).getByRole("button", { name: "Assign #" }));
    await waitFor(() => expect(assigned).toEqual([["p4", "K-4"]]));
    // A revoked or rejected record offers no action.
    const pat = screen.getByRole("link", { name: /for Pat Legacy/ }).closest("li") as HTMLElement;
    expect(within(pat).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the fee at a glance and refunds from the card, next to Revoke", async () => {
    const refunded: [string, boolean | undefined][] = [];
    const { user } = mount({ onRefund: (id, cancel) => refunded.push([id, cancel]) });
    await screen.findByText("Pat Legacy");
    const sue = screen.getByRole("link", { name: /for Sue Submitted/ }).closest("li") as HTMLElement;
    expect(within(sue).getByText("Estimated fee $50.00")).toBeInTheDocument();
    // An unpaid permit has nothing to refund; a paid one does, right beside Revoke.
    const olive = screen.getByRole("link", { name: /for Olive Owing/ }).closest("li") as HTMLElement;
    expect(within(olive).queryByRole("button", { name: "Refund" })).not.toBeInTheDocument();
    const ned = screen.getByRole("link", { name: /for Ned Numberless/ }).closest("li") as HTMLElement;
    expect(within(ned).getByText("Fee $50.00")).toBeInTheDocument();
    await user.click(within(ned).getByRole("button", { name: "Refund" }));
    // The menu opens INSIDE the card, so no neighboring card can sit on top of it.
    const menu = within(ned).getByRole("group", { name: "Refund options" });
    expect(within(menu).getByText("Refund $50.00 paid on this permit?")).toBeInTheDocument();
    await user.click(within(menu).getByRole("button", { name: /^Refund only/ }));
    await waitFor(() => expect(refunded).toEqual([["p4", false]]));
    expect(await screen.findByText("$50.00 refunded. The permit stays active and is back to unpaid.")).toBeInTheDocument();
  });
});
