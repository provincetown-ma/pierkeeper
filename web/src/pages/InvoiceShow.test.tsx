import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import InvoiceShow from "./InvoiceShow";
import CheckoutReturn from "./CheckoutReturn";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

const stripeMocks = vi.hoisted(() => ({
  load: vi.fn(() => Promise.resolve(null)),
  confirm: vi.fn(async (): Promise<{ type: string; error?: { message: string } }> => ({ type: "success" })),
}));
vi.mock("@stripe/stripe-js/pure", () => ({ loadStripe: stripeMocks.load }));
vi.mock("@stripe/react-stripe-js/checkout", () => ({
  CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PaymentElement: () => <div>Secure card details</div>,
  useCheckoutElements: () => ({ type: "success", checkout: {
    canConfirm: true,
    lineItems: [{ id: "fee", name: "Card convenience fee", total: { amount: "$12.00" } }],
    total: { total: { amount: "$412.00" } },
    confirm: stripeMocks.confirm,
  } }),
}));

const openInvoice = {
  id: "inv-1",
  reference: "2026-0042",
  status: "open",
  memo: "Dock repair",
  issuedAt: "2026-09-18T12:00:00Z",
  paidAt: null,
  totalCents: 40000,
  balanceCents: 40000,
  payable: true,
  holderUserId: "u1",
  holderEmail: "boater@x.test",
  holderName: "Bo Boater",
  charges: [
    { id: "c1", kind: "permit_fee", description: "Dock slip permit", amountCents: 35000, glCode: "7300-DOCK", status: "owed", createdAt: "2026-09-18T12:00:00Z" },
    { id: "c2", kind: "manual", description: "Cleat replacement", amountCents: 5000, glCode: "6000-MISC", status: "owed", createdAt: "2026-09-18T12:00:00Z" },
  ],
};

const paidInvoice = {
  ...openInvoice,
  id: "inv-2",
  reference: "2026-0043",
  status: "paid",
  paidAt: "2026-09-19T09:00:00Z",
  balanceCents: 0,
  payable: false,
  charges: openInvoice.charges.map((c) => ({ ...c, status: "paid", method: "card", cardBrand: "visa", cardLast4: "4242" })),
};

describe("InvoiceShow", () => {
  it("renders an open invoice: reference, lines, balance due, pay-by-mail instructions", async () => {
    server.use(http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)));
    renderWithProviders(<InvoiceShow />, {
      route: "/invoices/inv-1",
      routes: [{ path: "/invoices/:id", element: <InvoiceShow /> }],
    });

    expect(await screen.findByRole("heading", { name: /invoice 2026-0042/i })).toBeInTheDocument();
    expect(screen.getByText("Dock slip permit")).toBeInTheDocument();
    expect(screen.getByText("Cleat replacement")).toBeInTheDocument();
    expect(screen.getByText("$400.00")).toBeInTheDocument(); // total
    expect(screen.getByText(/balance due/i)).toBeInTheDocument();
    // payable:true → the in-person wording sits alongside the Pay online button.
    expect(screen.getByText(/prefer to pay in person/i)).toBeInTheDocument();
    expect(screen.getByText("Dock repair")).toBeInTheDocument(); // memo
  });

  it("renders a paid invoice with the paid badge and no pay instructions", async () => {
    server.use(http.get("*/api/v1/invoices/inv-2", () => HttpResponse.json(paidInvoice)));
    renderWithProviders(<InvoiceShow />, {
      route: "/invoices/inv-2",
      routes: [{ path: "/invoices/:id", element: <InvoiceShow /> }],
    });

    expect(await screen.findByRole("heading", { name: /invoice 2026-0043/i })).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument(); // the invoice-level badge (lines show lowercase "paid")
    expect(screen.queryByText(/pay by check or cash/i)).toBeNull();
    expect(screen.getByText(/settled/i)).toBeInTheDocument();
  });

  it("says which card paid each paid line", async () => {
    server.use(http.get("*/api/v1/invoices/inv-2", () => HttpResponse.json(paidInvoice)));
    renderWithProviders(<InvoiceShow />, { route: "/invoices/inv-2", path: "/invoices/:id" });
    expect((await screen.findAllByText("Paid by Visa •••• 4242")).length).toBe(2);
  });

  it("tells the holder a bank payment is clearing and they need not pay again", async () => {
    server.use(http.get("*/api/v1/invoices/inv-2", () => HttpResponse.json({
      ...paidInvoice,
      charges: paidInvoice.charges.map((c) => ({ ...c, method: "us_bank_account", cardBrand: "us_bank_account", cardLast4: "6789" })),
      payments: [{
        id: "pay-b", amountCents: 40000, method: "us_bank_account", status: "processing", reference: "pi_b",
        cardBrand: "us_bank_account", cardLast4: "6789", createdAt: "2026-09-20T12:00:00Z", achFailedAt: null,
        refundStatus: "none", refundedAmountCents: 0, charges: [],
      }],
    })));
    renderWithProviders(<InvoiceShow />, { route: "/invoices/inv-2", path: "/invoices/:id" });
    const started = new Date("2026-09-20T12:00:00Z").toLocaleDateString();
    expect(await screen.findByText(/^Bank payment clearing/)).toHaveTextContent(
      `Bank payment clearing — started ${started}. Usually up to 4 business days. You do not need to pay again.`,
    );
    expect(screen.getAllByText("Paid by Bank •••• 6789")).toHaveLength(2);
  });

  it("shows a not-found state on 404", async () => {
    server.use(http.get("*/api/v1/invoices/nope", () => new HttpResponse(null, { status: 404 })));
    renderWithProviders(<InvoiceShow />, {
      route: "/invoices/nope",
      routes: [{ path: "/invoices/:id", element: <InvoiceShow /> }],
    });

    expect(await screen.findByText(/couldn't find that invoice/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My permits & applications" })).toBeInTheDocument();
  });

  it("embeds payment on the invoice, shows the final fee-inclusive total, and confirms without a hosted redirect", async () => {
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      http.post("*/api/v1/invoices/inv-1/checkout", () => HttpResponse.json({ clientSecret: "cs_1_secret_test", accountId: "acct_town", publishableKey: "pk_test_platform", sessionId: "cs_1" })),
    );
    const { user } = renderWithProviders(<InvoiceShow />, {
      route: "/invoices/inv-1",
      routes: [{ path: "/invoices/:id", element: <InvoiceShow /> }, { path: "/checkout/return", element: <p>Confirming receipt</p> }],
    });
    await user.click(await screen.findByRole("button", { name: /pay \$400\.00 online/i }));
    expect(await screen.findByRole("region", { name: "Pay invoice" })).toBeInTheDocument();
    expect(screen.getByText("Secure card details")).toBeInTheDocument();
    expect(stripeMocks.load).toHaveBeenCalledWith("pk_test_platform", { stripeAccount: "acct_town" });
    expect(screen.getByText("Card convenience fee")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pay $412.00" }));
    expect(stripeMocks.confirm).toHaveBeenCalledWith({ redirect: "if_required" });
    expect(await screen.findByText("Confirming receipt")).toBeInTheDocument();
  });

  it("lets the boater pay part of the balance online, and shows the server's reason for a bad amount", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      http.post("*/api/v1/invoices/inv-1/checkout", async ({ request }) => {
        const body = (await request.json()) as { amountCents?: number };
        bodies.push(body);
        if ((body.amountCents ?? 0) > 40000) {
          return HttpResponse.json({ message: "That is more than the invoice owes.", field: "amountCents" }, { status: 400 });
        }
        return HttpResponse.json({ clientSecret: "cs_2_secret_test", accountId: "acct_town", publishableKey: "pk_test_platform", sessionId: "cs_2" });
      }),
    );
    const { user } = renderWithProviders(<InvoiceShow />, { route: "/invoices/inv-1", path: "/invoices/:id" });
    await user.click(await screen.findByRole("button", { name: /pay part of the balance instead/i }));
    const amount = screen.getByRole("textbox", { name: "Amount to pay now" });
    await user.type(amount, "500");
    await user.click(screen.getByRole("button", { name: "Pay this amount online" }));
    expect(await screen.findByText("That is more than the invoice owes.")).toBeInTheDocument();
    await user.clear(amount);
    await user.type(amount, "150.50");
    await user.click(screen.getByRole("button", { name: "Pay this amount online" }));
    expect(await screen.findByRole("region", { name: "Pay invoice" })).toBeInTheDocument();
    expect(bodies).toEqual([{ amountCents: 50000 }, { amountCents: 15050 }]);
  });

  it("keeps a declined payment in the invoice form for correction", async () => {
    stripeMocks.confirm.mockResolvedValueOnce({ type: "error", error: { message: "Your card was declined." } });
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      http.post("*/api/v1/invoices/inv-1/checkout", () => HttpResponse.json({ clientSecret: "cs_1_secret_test", accountId: "acct_town", publishableKey: "pk_test_platform", sessionId: "cs_1" })),
    );
    const { user } = renderWithProviders(<InvoiceShow />, { route: "/invoices/inv-1", routes: [{ path: "/invoices/:id", element: <InvoiceShow /> }] });
    await user.click(await screen.findByRole("button", { name: /pay \$400\.00 online/i }));
    await user.click(await screen.findByRole("button", { name: "Pay $412.00" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your card was declined.");
    expect(screen.getByRole("button", { name: "Pay $412.00" })).toBeEnabled();
  });

  it("cancels the invoice payment through Harbor Master", async () => {
    let canceledInvoice: unknown;
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      http.post("*/api/v1/invoices/inv-1/checkout", () => HttpResponse.json({ clientSecret: "cs_1_secret_test", accountId: "acct_town", publishableKey: "pk_test_platform", sessionId: "cs_1" })),
      http.post("*/api/v1/checkout/cancel", async ({ request }) => { canceledInvoice = await request.json(); return new HttpResponse(null, { status: 204 }); }),
    );
    const { user } = renderWithProviders(<InvoiceShow />, {
      route: "/invoices/inv-1",
      routes: [{ path: "/invoices/:id", element: <InvoiceShow /> }, { path: "/checkout/return", element: <CheckoutReturn /> }],
    });
    await user.click(await screen.findByRole("button", { name: /pay \$400\.00 online/i }));
    await user.click(await screen.findByRole("button", { name: "Cancel payment" }));
    expect(await screen.findByText("Payment canceled.")).toBeInTheDocument();
    expect(canceledInvoice).toEqual({ invoiceId: "inv-1" });
  });

  it("hides Pay online when the harbor can't accept cards", async () => {
    server.use(http.get("*/api/v1/invoices/inv-3", () => HttpResponse.json({ ...openInvoice, id: "inv-3", payable: false })));
    renderWithProviders(<InvoiceShow />, {
      route: "/invoices/inv-3",
      routes: [{ path: "/invoices/:id", element: <InvoiceShow /> }],
    });
    await screen.findByRole("heading", { name: /invoice 2026-0042/i });
    expect(screen.queryByRole("button", { name: /pay .* online/i })).toBeNull();
    expect(screen.getByText(/pay by check or cash/i)).toBeInTheDocument();
  });
});
