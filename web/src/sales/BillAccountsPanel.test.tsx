import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { InvoicesView } from "../pages/AdminInvoices";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

const DRY_ITEMS = [
  { chargeId: "ch-1", customerUserId: "u-1", customerName: "Alice Adams", description: "Ice × 2 (bag @ $5.00)", amountCents: 1000, createdAt: "2026-09-28T14:00:00Z" },
  { chargeId: "ch-2", customerUserId: "u-1", customerName: "Alice Adams", description: "Bait × 1 (box @ $7.50)", amountCents: 750, createdAt: "2026-09-29T14:00:00Z" },
  { chargeId: "ch-3", customerUserId: "u-2", customerName: "Bob Baker", description: "Pump-out × 1 (each @ $25.00)", amountCents: 2500, createdAt: "2026-09-30T14:00:00Z" },
];

describe("Bill account purchases (Payments tab)", () => {
  it("checks first with a dry run, lets staff uncheck items, and bills only selected chargeIds", async () => {
    const calls: { dryRun: string | null; tz: string | null; body: Record<string, unknown> }[] = [];
    server.use(
      http.get("*/api/v1/admin/invoices", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/sales/bill-accounts", async ({ request }) => {
        const q = new URL(request.url).searchParams;
        const dryRun = q.get("dryRun");
        const body = (await request.json()) as Record<string, unknown>;
        calls.push({ dryRun, tz: q.get("tz"), body });
        if (dryRun === "true") {
          return HttpResponse.json({
            invoices: 2,
            customers: 2,
            totalCents: 4250,
            invoiceIds: [],
            items: DRY_ITEMS,
            dryRun: true,
            throughDate: "2026-09-30",
            timeZone: "America/New_York",
            notEmailed: 0,
          });
        }
        return HttpResponse.json({
          invoices: 1,
          customers: 1,
          totalCents: 1000,
          invoiceIds: ["inv-1"],
          items: [],
          dryRun: false,
          throughDate: "2026-09-30",
          timeZone: "America/New_York",
          notEmailed: 0,
        });
      }),
    );
    const { user } = renderWithProviders(<InvoicesView brand="#123" />);
    await user.click(await screen.findByRole("button", { name: "Bill account purchases" }));
    const panel = screen.getByRole("group", { name: "Bill account purchases" });
    const date = within(panel).getByLabelText("Through date");
    await user.clear(date);
    await user.type(date, "2026-09-30");
    await user.type(within(panel).getByRole("textbox"), "September purchases");
    await user.click(within(panel).getByRole("button", { name: "Check what will be billed" }));

    expect(await within(panel).findByText("This creates 2 invoices for 2 customers, $42.50 total.")).toBeInTheDocument();
    expect(within(panel).getByText("3 of 3 selected")).toBeInTheDocument();
    const list = within(panel).getByRole("list", { name: "Purchases to bill" });
    const aliceIce = within(list).getByRole("checkbox", { name: "Alice Adams: Ice × 2 (bag @ $5.00)" });
    const aliceBait = within(list).getByRole("checkbox", { name: "Alice Adams: Bait × 1 (box @ $7.50)" });
    const bobPump = within(list).getByRole("checkbox", { name: "Bob Baker: Pump-out × 1 (each @ $25.00)" });
    expect(aliceIce).toBeChecked();
    expect(aliceBait).toBeChecked();
    expect(bobPump).toBeChecked();

    // Uncheck Bob's only item: drops to 1 invoice / 1 customer, $17.50.
    await user.click(bobPump);
    expect(within(panel).getByText("2 of 3 selected")).toBeInTheDocument();
    expect(within(panel).getByText("This creates 1 invoice for 1 customer, $17.50 total.")).toBeInTheDocument();

    // Select all restores all 3 items, then Clear all disables confirmation and prompts selection.
    await user.click(within(panel).getByRole("button", { name: "Select all" }));
    expect(within(panel).getByText("3 of 3 selected")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Clear all" }));
    expect(within(panel).getByText("Choose at least one purchase to bill.")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Create and email 0 invoices" })).toBeDisabled();

    // Select all, then uncheck Alice's bait and Bob's pump-out so only ch-1 is billed.
    await user.click(within(panel).getByRole("button", { name: "Select all" }));
    await user.click(aliceBait);
    await user.click(bobPump);
    expect(within(panel).getByText("This creates 1 invoice for 1 customer, $10.00 total.")).toBeInTheDocument();

    expect(calls).toHaveLength(1);
    expect(calls[0].dryRun).toBe("true");
    expect(calls[0].tz).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(calls[0].body).toEqual({ throughDate: "2026-09-30", note: "September purchases" });

    await user.click(within(panel).getByRole("button", { name: "Create and email 1 invoice" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].dryRun).toBe("false");
    expect(calls[1].body).toEqual({ throughDate: "2026-09-30", note: "September purchases", chargeIds: ["ch-1"] });
    expect(await screen.findByText("Created 1 invoice for $10.00. The emails are on their way.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Bill account purchases" })).toBeNull();
  });

  it("says when there is nothing to bill", async () => {
    server.use(
      http.get("*/api/v1/admin/invoices", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/sales/bill-accounts", () =>
        HttpResponse.json({ invoices: 0, customers: 0, totalCents: 0, invoiceIds: [], items: [], dryRun: true, throughDate: "2026-10-08", timeZone: "UTC", notEmailed: 0 }),
      ),
    );
    const { user } = renderWithProviders(<InvoicesView brand="#123" />);
    await user.click(await screen.findByRole("button", { name: "Bill account purchases" }));
    await user.click(screen.getByRole("button", { name: "Check what will be billed" }));
    expect(await screen.findByText("Nothing to bill up to Oct 8, 2026.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create and email/ })).toBeNull();
  });

  it("says how many invoices were not emailed because the customer has no email", async () => {
    server.use(
      http.get("*/api/v1/admin/invoices", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/sales/bill-accounts", ({ request }) => {
        const dry = new URL(request.url).searchParams.get("dryRun") === "true";
        return HttpResponse.json({
          invoices: 2,
          customers: 2,
          totalCents: 1500,
          invoiceIds: dry ? [] : ["a", "b"],
          items: dry ? DRY_ITEMS.slice(0, 2).map((it, idx) => ({ ...it, customerUserId: `u-${idx}` })) : [],
          notEmailed: 1,
          dryRun: dry,
          throughDate: "2026-10-08",
          timeZone: "UTC",
        });
      }),
    );
    const { user } = renderWithProviders(<InvoicesView brand="#123" />);
    await user.click(await screen.findByRole("button", { name: "Bill account purchases" }));
    await user.click(screen.getByRole("button", { name: "Check what will be billed" }));
    await user.click(await screen.findByRole("button", { name: "Create and email 2 invoices" }));
    expect(await screen.findByText("Created 2 invoices for $15.00. 1 invoice was not emailed because the customer has no email address.")).toBeInTheDocument();
  });

  it("informs the user when selected items were already billed or voided before confirm", async () => {
    server.use(
      http.get("*/api/v1/admin/invoices", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/sales/bill-accounts", ({ request }) => {
        const dry = new URL(request.url).searchParams.get("dryRun") === "true";
        if (dry) {
          return HttpResponse.json({
            invoices: 1,
            customers: 1,
            totalCents: 1000,
            invoiceIds: [],
            items: [DRY_ITEMS[0]],
            notEmailed: 0,
            dryRun: true,
            throughDate: "2026-10-08",
            timeZone: "UTC",
          });
        }
        return HttpResponse.json({
          invoices: 0,
          customers: 0,
          totalCents: 0,
          invoiceIds: [],
          items: [],
          notEmailed: 0,
          dryRun: false,
          throughDate: "2026-10-08",
          timeZone: "UTC",
        });
      }),
    );
    const { user } = renderWithProviders(<InvoicesView brand="#123" />);
    await user.click(await screen.findByRole("button", { name: "Bill account purchases" }));
    await user.click(screen.getByRole("button", { name: "Check what will be billed" }));
    await user.click(await screen.findByRole("button", { name: "Create and email 1 invoice" }));
    expect(await screen.findByText("Those purchases were already billed or voided.")).toBeInTheDocument();
  });
});
