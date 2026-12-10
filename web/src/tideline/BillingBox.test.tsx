import { afterEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import type { components } from "@harbor/core";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import { BillingBox } from "./BillingBox";

type Invoice = components["schemas"]["Invoice"];

const ORIGINAL_INNER_WIDTH = window.innerWidth;

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: width });
}

afterEach(() => {
  setViewportWidth(ORIGINAL_INNER_WIDTH);
  vi.restoreAllMocks();
});

const USER_ID = "u-maria";

const sampleInvoices: Invoice[] = [
  {
    id: "inv-open-1",
    reference: "INV-2026-0031",
    status: "open",
    memo: "Kayak rack K-017",
    issuedAt: "2026-10-01T12:00:00Z",
    paidAt: null,
    totalCents: 5000,
    balanceCents: 3000,
    payable: true,
    payments: [],
    holderUserId: USER_ID,
    holderEmail: "maria@example.test",
    holderName: "Maria Costa",
  },
  {
    id: "inv-paid-1",
    reference: "INV-2025-0029",
    status: "paid",
    memo: "Mooring permit M-114",
    issuedAt: "2025-09-28T12:00:00Z",
    paidAt: "2025-09-29T12:00:00Z",
    totalCents: 42000,
    balanceCents: 0,
    payable: false,
    payments: [],
    holderUserId: USER_ID,
    holderEmail: "maria@example.test",
    holderName: "Maria Costa",
  },
];

const sampleAdminAccount = {
  allowed: true,
  limitCents: 20000 as number | null,
  unbilledCents: 2400,
  unbilledCount: 1,
  unpaidCents: 5400,
  lines: [
    {
      id: "chg-1",
      description: "Ice × 2 (bag @ $12.00)",
      amountCents: 2400,
      quantity: 2,
      unitPriceCents: 1200,
      productId: "prod-ice",
      createdAt: "2026-10-08T15:00:00Z",
    },
  ],
};

describe("BillingBox", () => {
  it("renders admin balance, Tideline tokens, StateGlyph shapes, filters, autosave, ErrorResponse, and Bill now", async () => {
    setViewportWidth(1440);
    let acct = { ...sampleAdminAccount };
    const puts: unknown[] = [];
    const onInvoicesChanged = vi.fn();
    let failLimitSave = false;

    server.use(
      http.get(`*/api/v1/admin/users/${USER_ID}/account`, () => HttpResponse.json(acct)),
      http.put(`*/api/v1/admin/users/${USER_ID}/account`, async ({ request }) => {
        const body = (await request.json()) as { allowed: boolean; limitCents: number | null };
        puts.push(body);
        if (failLimitSave) {
          return HttpResponse.json(
            { message: "Limit cannot exceed $500.00.", field: "limitCents" },
            { status: 400 },
          );
        }
        acct = { ...acct, ...body };
        return HttpResponse.json(acct);
      }),
      http.post("*/api/v1/admin/sales/bill-accounts", () => {
        acct = { ...acct, lines: [], unbilledCount: 0, unbilledCents: 0 };
        return HttpResponse.json({
          invoices: 1,
          customers: 1,
          totalCents: 2400,
          invoiceIds: ["inv-new"],
          items: [],
          dryRun: false,
          throughDate: "2026-10-08",
          timeZone: "UTC",
          notEmailed: 0,
        });
      }),
    );

    const { user } = renderWithProviders(
      <BillingBox
        mode="admin"
        userId={USER_ID}
        invoices={sampleInvoices}
        onInvoicesChanged={onInvoicesChanged}
      />,
    );

    const billing = await screen.findByRole("region", { name: "Billing" });
    expect(within(billing).getByRole("link", { name: "Open in Accounting →" })).toHaveAttribute(
      "href",
      "/console/accounting",
    );

    // Current balance uses tabular figures and Chart magenta; StateGlyph asked_for marks due state.
    const balanceValue = within(billing).getByText("$30.00");
    expect(balanceValue).toHaveClass("tideline-tabular", "text-tideline-magenta");
    expect(billing.querySelector('svg[data-state="asked_for"][data-shape="halo-dot"]')).toBeInTheDocument();

    // Admin invoice row uses .tideline-mono and .tideline-tabular and links to /console/invoices/:id.
    const invLink = within(billing).getByRole("link", { name: "INV-2026-0031" });
    expect(invLink).toHaveAttribute("href", "/console/invoices/inv-open-1");
    expect(invLink).toHaveClass("tideline-mono");
    expect(within(billing).getByText("$30.00 due")).toHaveClass("tideline-tabular", "text-tideline-magenta");

    // Status tabs and year filter work across Due, Paid, and All.
    const invoiceTabs = within(billing).getByRole("tablist", { name: "Invoices" });
    await user.click(within(invoiceTabs).getByRole("tab", { name: /Paid/ }));
    expect(within(billing).getByRole("link", { name: "INV-2025-0029" })).toBeInTheDocument();
    expect(billing.querySelector('svg[data-state="held"][data-shape="dot"]')).toBeInTheDocument();

    await user.click(within(invoiceTabs).getByRole("tab", { name: /All/ }));
    await user.type(within(billing).getByLabelText("Invoice year"), "2026");
    expect(within(billing).getByRole("link", { name: "INV-2026-0031" })).toBeInTheDocument();
    expect(within(billing).queryByRole("link", { name: "INV-2025-0029" })).toBeNull();
    await user.click(within(billing).getByRole("button", { name: "Clear dates" }));
    expect(within(billing).getByRole("link", { name: "INV-2025-0029" })).toBeInTheDocument();

    // Buying on account section loads with StateGlyph open ("Not billed") and autosaves.
    expect(await within(billing).findByText("Buying on account")).toBeInTheDocument();
    expect(billing.querySelector('svg[data-state="open"][data-shape="open-ring"]')).toBeInTheDocument();

    const limitInput = within(billing).getByLabelText("Account limit");
    expect(limitInput).toHaveValue("200");

    // Server ErrorResponse { message, field: "limitCents" } renders inline and SaveStatus allows Retry.
    failLimitSave = true;
    await user.clear(limitInput);
    await user.type(limitInput, "900");
    await user.tab();
    expect(await within(billing).findByText("Limit cannot exceed $500.00.")).toBeInTheDocument();
    expect(within(billing).getByRole("status")).toHaveTextContent("Could not save changes.");

    failLimitSave = false;
    await user.click(within(billing).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(billing).getByRole("status")).toHaveTextContent("Saved ✓"));
    expect(puts.at(-1)).toEqual({ allowed: true, limitCents: 90000 });

    // Primary Bill now action uses Chart magenta and triggers onInvoicesChanged.
    const billBtn = within(billing).getByRole("button", { name: "Bill now · $24.00" });
    expect(billBtn).toHaveClass("bg-tideline-magenta");
    await user.click(billBtn);
    const createBtn = within(billing).getByRole("button", { name: "Create and email invoice" });
    expect(createBtn).toHaveClass("bg-tideline-magenta");
    await user.click(createBtn);

    await waitFor(() => expect(onInvoicesChanged).toHaveBeenCalledTimes(1));
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("renders customer balance, Pay action, partial payments, and MyAccountSection with zero balance support", async () => {
    server.use(
      http.get("*/api/v1/me/account", () =>
        HttpResponse.json({
          dueCents: 3000,
          openInvoiceCount: 1,
          accountAllowed: true,
          limitCents: 20000,
          unbilledCents: 2400,
          unbilledCount: 1,
          lines: [
            { description: "Ice × 2 (bag @ $12.00)", amountCents: 2400, createdAt: "2026-10-08T15:00:00Z" },
          ],
        }),
      ),
    );

    const { unmount } = renderWithProviders(
      <BillingBox mode="personal" invoices={sampleInvoices} />,
    );

    const billing = await screen.findByRole("region", { name: "Billing" });
    const payLink = within(billing).getByRole("link", { name: "Pay $30.00" });
    expect(payLink).toHaveClass("bg-tideline-magenta");
    expect(payLink).toHaveAttribute("href", "/invoices/inv-open-1");

    const invLink = within(billing).getByRole("link", { name: /Invoice INV-2026-0031/ });
    expect(invLink).toHaveAttribute("href", "/invoices/inv-open-1");
    expect(within(invLink).getByText("Invoice INV-2026-0031")).toHaveClass("tideline-mono");
    expect(within(invLink).getByText("$20.00 paid of $50.00")).toHaveClass("tideline-tabular");
    expect(within(invLink).getByText("$30.00 due")).toHaveClass("tideline-tabular", "text-tideline-magenta");

    expect(await within(billing).findByText("Buys on account · limit $200.00")).toBeInTheDocument();
    expect(within(billing).getByText("On account: $24.00 · 1 purchase")).toBeInTheDocument();
    expect(within(billing).getByText("Not billed")).toBeInTheDocument();

    // Multiple open invoices route Pay to /account/payments.
    unmount();
    const multi = renderWithProviders(
      <BillingBox
        mode="personal"
        invoices={[
          sampleInvoices[0],
          { ...sampleInvoices[0], id: "inv-open-2", reference: "INV-2026-0032", balanceCents: 1500, totalCents: 1500 },
        ]}
      />,
    );
    const billingMulti = await screen.findByRole("region", { name: "Billing" });
    expect(within(billingMulti).getByRole("link", { name: "Pay $45.00" })).toHaveAttribute(
      "href",
      "/account/payments",
    );

    // Zero balance when invoices loaded cleanly displays $0.00 in Abyss with StateGlyph held.
    multi.unmount();
    renderWithProviders(<BillingBox mode="personal" invoices={[sampleInvoices[1]]} />);
    const billingZero = await screen.findByRole("region", { name: "Billing" });
    const zeroBalance = within(billingZero).getByText("$0.00");
    expect(zeroBalance).toHaveClass("tideline-tabular", "text-tideline-abyss");
    expect(within(billingZero).getByText("All settled")).toBeInTheDocument();
  });

  it("shows inline error with retry instead of $0.00 when invoices, /admin/users/{id}/account, or /me/account fail", async () => {
    const onRetryInvoices = vi.fn();
    let failAdminAcct = true;
    let failMyAcct = true;

    server.use(
      http.get(`*/api/v1/admin/users/${USER_ID}/account`, () =>
        failAdminAcct
          ? HttpResponse.json({ message: "Account service unavailable." }, { status: 500 })
          : HttpResponse.json(sampleAdminAccount),
      ),
      http.get("*/api/v1/me/account", () =>
        failMyAcct
          ? HttpResponse.json({ message: "Personal account unavailable." }, { status: 503 })
          : HttpResponse.json({
              dueCents: 0,
              openInvoiceCount: 0,
              accountAllowed: true,
              limitCents: null,
              unbilledCents: 1000,
              unbilledCount: 1,
              lines: [{ description: "Ice × 2", amountCents: 1000, createdAt: "2026-10-08T15:00:00Z" }],
            }),
      ),
    );

    const { user, unmount } = renderWithProviders(
      <BillingBox
        mode="admin"
        userId={USER_ID}
        invoices={[]}
        invoicesStatus="error"
        invoicesError="Could not reach billing."
        onRetryInvoices={onRetryInvoices}
      />,
    );

    const billing = await screen.findByRole("region", { name: "Billing" });
    expect(within(billing).queryByText("$0.00")).toBeNull();
    expect(within(billing).getByText("Could not reach billing.")).toBeInTheDocument();

    expect(await within(billing).findByText("Account service unavailable.")).toBeInTheDocument();
    const alerts = within(billing).getAllByRole("alert");
    expect(alerts).toHaveLength(2);

    // Retry invoices calls onRetryInvoices; Retry account recovers from error.
    const retryButtons = within(billing).getAllByRole("button", { name: "Retry" });
    await user.click(retryButtons[0]);
    expect(onRetryInvoices).toHaveBeenCalledTimes(1);

    failAdminAcct = false;
    await user.click(retryButtons[1]);
    expect(await within(billing).findByLabelText("Account limit")).toHaveValue("200");

    // Personal mode failed /me/account shows inline error + Retry instead of returning null.
    unmount();
    renderWithProviders(<BillingBox mode="personal" invoices={[]} />);
    const personalBilling = await screen.findByRole("region", { name: "Billing" });
    expect(await within(personalBilling).findByText("Personal account unavailable.")).toBeInTheDocument();
    failMyAcct = false;
    await user.click(within(personalBilling).getByRole("button", { name: "Retry" }));
    expect(await within(personalBilling).findByText("Buys on account · no limit")).toBeInTheDocument();
    expect(within(personalBilling).getByText("On account: $10.00 · 1 purchase")).toBeInTheDocument();
  });

  it("uses FormShell embedded mode with zero nested <form> tags when inside an outer form", async () => {
    const puts: unknown[] = [];
    server.use(
      http.get(`*/api/v1/admin/users/${USER_ID}/account`, () => HttpResponse.json(sampleAdminAccount)),
      http.put(`*/api/v1/admin/users/${USER_ID}/account`, async ({ request }) => {
        const body = (await request.json()) as { allowed: boolean; limitCents: number | null };
        puts.push(body);
        return HttpResponse.json({ ...sampleAdminAccount, ...body });
      }),
    );

    const { user } = renderWithProviders(
      <form aria-label="Outer form">
        <BillingBox mode="admin" userId={USER_ID} invoices={sampleInvoices} embedded />
      </form>,
    );

    const settingsGroup = await screen.findByRole("group", { name: "Account settings" });
    expect(document.querySelectorAll("form")).toHaveLength(1);
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    await user.click(within(settingsGroup).getByRole("checkbox", { name: "May buy on account" }));
    await waitFor(() => expect(puts).toEqual([{ allowed: false, limitCents: 20000 }]));
    expect(within(settingsGroup).getByRole("status")).toHaveTextContent("Saved ✓");
  });

  it("meets 44 px minimum touch targets on 390 px phone layout", async () => {
    setViewportWidth(390);
    server.use(
      http.get(`*/api/v1/admin/users/${USER_ID}/account`, () => HttpResponse.json(sampleAdminAccount)),
    );

    const { unmount } = renderWithProviders(
      <BillingBox mode="admin" userId={USER_ID} invoices={sampleInvoices} />,
    );

    const billing = await screen.findByRole("region", { name: "Billing" });
    await within(billing).findByLabelText("Account limit");

    expect(within(billing).getByLabelText("Account limit")).toHaveClass("min-h-11");
    expect(within(billing).getByLabelText("May buy on account").closest("label")).toHaveClass("min-h-11");
    expect(within(billing).getByRole("button", { name: "Bill now · $24.00" })).toHaveClass("min-h-11");
    expect(within(billing).getByRole("button", { name: "Void Ice × 2 (bag @ $12.00)" })).toHaveClass("min-h-11");
    expect(within(billing).getByLabelText("Invoice year")).toHaveClass("min-h-11");
    expect(within(billing).getByLabelText("Issued from")).toHaveClass("min-h-11");
    expect(within(billing).getByLabelText("to")).toHaveClass("min-h-11");

    server.use(
      http.get("*/api/v1/me/account", () => HttpResponse.json({ message: "Unavailable" }, { status: 500 })),
    );
    unmount();
    renderWithProviders(<BillingBox mode="personal" invoices={sampleInvoices} />);

    const personalBilling = await screen.findByRole("region", { name: "Billing" });
    expect(within(personalBilling).getByRole("link", { name: "Pay $30.00" })).toHaveClass("min-h-11");
    expect(within(personalBilling).getByRole("link", { name: /Invoice INV-2026-0031/ })).toHaveClass("min-h-11");
    expect(await within(personalBilling).findByRole("button", { name: "Retry" })).toHaveClass("min-h-11");
  });
});
