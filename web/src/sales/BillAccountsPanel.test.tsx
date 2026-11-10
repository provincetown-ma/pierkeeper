import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { InvoicesView } from "../pages/AdminInvoices";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

describe("Bill account purchases (Payments tab)", () => {
  it("checks first with a dry run, then bills on confirm", async () => {
    const calls: { dryRun: string | null; tz: string | null; body: Record<string, unknown> }[] = [];
    server.use(
      http.get("*/api/v1/admin/invoices", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/sales/bill-accounts", async ({ request }) => {
        const q = new URL(request.url).searchParams;
        const dryRun = q.get("dryRun");
        calls.push({ dryRun, tz: q.get("tz"), body: (await request.json()) as Record<string, unknown> });
        return HttpResponse.json({ invoices: 4, customers: 4, totalCents: 18250, invoiceIds: dryRun === "true" ? [] : ["a", "b", "c", "d"], dryRun: dryRun === "true", throughDate: "2026-09-30", timeZone: "America/New_York" });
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
    expect(await within(panel).findByText("This creates 4 invoices for 4 customers, $182.50 total.")).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0].dryRun).toBe("true");
    expect(calls[0].tz).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(calls[0].body).toEqual({ throughDate: "2026-09-30", note: "September purchases" });

    await user.click(within(panel).getByRole("button", { name: "Create and email 4 invoices" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].dryRun).toBe("false");
    expect(await screen.findByText("Created 4 invoices for $182.50. The emails are on their way.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Bill account purchases" })).toBeNull();
  });

  it("says when there is nothing to bill", async () => {
    server.use(
      http.get("*/api/v1/admin/invoices", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/sales/bill-accounts", () => HttpResponse.json({ invoices: 0, customers: 0, totalCents: 0, invoiceIds: [], dryRun: true, throughDate: "2026-10-08", timeZone: "UTC" })),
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
        return HttpResponse.json({ invoices: 2, customers: 2, totalCents: 1500, invoiceIds: dry ? [] : ["a", "b"], notEmailed: 1, dryRun: dry, throughDate: "2026-10-08", timeZone: "UTC" });
      }),
    );
    const { user } = renderWithProviders(<InvoicesView brand="#123" />);
    await user.click(await screen.findByRole("button", { name: "Bill account purchases" }));
    await user.click(screen.getByRole("button", { name: "Check what will be billed" }));
    await user.click(await screen.findByRole("button", { name: "Create and email 2 invoices" }));
    expect(await screen.findByText("Created 2 invoices for $15.00. 1 invoice was not emailed because the customer has no email address.")).toBeInTheDocument();
  });
});
