import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import InvoicePage from "./InvoicePage";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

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
  payments: [],
  charges: [
    { id: "c1", kind: "permit_fee", description: "Dock slip permit", amountCents: 35000, glCode: "7300-DOCK", status: "owed", createdAt: "2026-09-18T12:00:00Z" },
    { id: "c2", kind: "manual", description: "Cleat replacement", amountCents: 5000, glCode: "6000-MISC", status: "owed", createdAt: "2026-09-18T12:00:00Z" },
  ],
};

// The server prices each method for the amount. The page shows these numbers as they are.
function options(amountCents: number, bank: Partial<{ available: boolean; unavailableReason: string }> = {}) {
  const cardFee = Math.round(amountCents * 0.03);
  return [
    { method: "card", available: true, feeCents: cardFee, totalCents: amountCents + cardFee, settles: "immediately" },
    { method: "us_bank_account", available: bank.available ?? true, ...(bank.unavailableReason ? { unavailableReason: bank.unavailableReason } : {}), feeCents: 0, totalCents: amountCents, settles: "in up to 4 business days" },
  ];
}

const optionsHandler = (bank?: Partial<{ available: boolean; unavailableReason: string }>) =>
  http.get("*/api/v1/invoices/inv-1/payment-options", ({ request }) => {
    const amount = Number(new URL(request.url).searchParams.get("amountCents") ?? 40000);
    return HttpResponse.json(options(amount, bank));
  });

const session = { clientSecret: "cs_1_secret_test", accountId: "acct_town", publishableKey: "pk_test_platform", sessionId: "cs_1" };

// Opens Pay online, chooses card, and continues to the Stripe form.
async function payByCard(user: { click: (el: Element) => Promise<void> }) {
  await user.click(await screen.findByRole("button", { name: /pay \$400\.00 online/i }));
  await user.click(await screen.findByRole("radio", { name: /pay by card/i }));
  await user.click(screen.getByRole("button", { name: "Continue to payment" }));
}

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

describe("InvoicePage", () => {
  // These cases read the invoice as its HOLDER (the personal view shows only your own).
  beforeEach(() => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, email: "boater@x.test", role: "user" })));
  });

  it("the personal view does not show an admin another person's invoice; it links to the admin view", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json(defaultMe)),
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
    );
    renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-1", path: "/invoices/:id" });
    expect(await screen.findByText(/This invoice belongs to Bo Boater/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open it in the admin view →" })).toHaveAttribute("href", "/console/invoices/inv-1");
    expect(screen.queryByText("Dock slip permit")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pay .* online/i })).not.toBeInTheDocument();
  });

  it("the admin view shows the harbormaster actions and no payment controls, even on the admin's own invoice", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, email: "boater@x.test" })),
      http.get("*/api/v1/invoices/inv-1", () =>
        HttpResponse.json({
          ...openInvoice,
          lastEmailedAt: "2026-09-21T15:00:00Z",
          emails: [
            { id: "em-1", kind: "invoice", to: "bo@x.test", sentAt: "2026-09-20T15:00:00Z", tracked: true, deliveredAt: "2026-09-20T15:00:05Z", openedAt: "2026-09-20T16:00:00Z", openCount: 2 },
            { id: "em-2", kind: "invoice", to: "bo@x.test", sentAt: "2026-09-21T15:00:00Z", tracked: true, bouncedAt: "2026-09-21T15:00:03Z", openCount: 0 },
          ],
        }),
      ),
    );
    const { user } = renderWithProviders(<InvoicePage mode="admin" />, { route: "/console/invoices/inv-1", path: "/console/invoices/:id" });
    expect(await screen.findByText("Dock slip permit")).toBeInTheDocument();
    expect(screen.getByText("Billed to Bo Boater")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pay .* online/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Payments/ })).toHaveAttribute("href", "/console/permits?tab=payments");
    // The same actions as the Payments list, from the one shared component.
    expect(screen.getByRole("heading", { name: "Harbormaster actions" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record payment" })).toBeInTheDocument();
    expect(screen.getByText(/Emailed Sep 21, 2026/)).toBeInTheDocument();
    // The send panel lists every email that delivered the invoice, newest first.
    await user.click(screen.getByRole("button", { name: "Email invoice" }));
    const sent = screen.getByRole("list", { name: /Emails for/ });
    const items = within(sent).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Bounced");
    expect(items[1]).toHaveTextContent("Opened 2 times");
  });

  it("renders an open invoice: reference, lines, balance due, pay-by-mail instructions", async () => {
    server.use(http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)));
    renderWithProviders(<InvoicePage mode="personal" />, {
      route: "/invoices/inv-1",
      routes: [{ path: "/invoices/:id", element: <InvoicePage mode="personal" /> }],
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
    renderWithProviders(<InvoicePage mode="personal" />, {
      route: "/invoices/inv-2",
      routes: [{ path: "/invoices/:id", element: <InvoicePage mode="personal" /> }],
    });

    expect(await screen.findByRole("heading", { name: /invoice 2026-0043/i })).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument(); // the invoice-level badge (lines show lowercase "paid")
    expect(screen.queryByText(/pay by check or cash/i)).toBeNull();
    expect(screen.getByText(/settled/i)).toBeInTheDocument();
  });

  it("says which card paid each paid line", async () => {
    server.use(http.get("*/api/v1/invoices/inv-2", () => HttpResponse.json(paidInvoice)));
    renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-2", path: "/invoices/:id" });
    expect((await screen.findAllByText("Paid by Visa •••• 4242")).length).toBe(2);
  });

  it("tells the holder a bank payment is clearing, without saying nothing more is due", async () => {
    server.use(http.get("*/api/v1/invoices/inv-2", () => HttpResponse.json({
      ...paidInvoice,
      charges: paidInvoice.charges.map((c) => ({ ...c, method: "us_bank_account", cardBrand: "us_bank_account", cardLast4: "6789" })),
      payments: [{
        id: "pay-b", amountCents: 40000, method: "us_bank_account", status: "processing", reference: "pi_b",
        cardBrand: "us_bank_account", cardLast4: "6789", createdAt: "2026-09-20T12:00:00Z", achFailedAt: null,
        refundStatus: "none", refundedAmountCents: 0, charges: [],
      }],
    })));
    renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-2", path: "/invoices/:id" });
    const started = new Date("2026-09-20T12:00:00Z").toLocaleDateString();
    expect(await screen.findByText(/^Bank payment clearing/)).toHaveTextContent(
      `Bank payment clearing — started ${started}. Usually up to 4 business days.`,
    );
    expect(screen.queryByText(/need to pay again/i)).toBeNull();
    expect(screen.getAllByText("Paid by Bank •••• 6789")).toHaveLength(2);
  });

  it("shows a not-found state on 404", async () => {
    server.use(http.get("*/api/v1/invoices/nope", () => new HttpResponse(null, { status: 404 })));
    renderWithProviders(<InvoicePage mode="personal" />, {
      route: "/invoices/nope",
      routes: [{ path: "/invoices/:id", element: <InvoicePage mode="personal" /> }],
    });

    expect(await screen.findByText(/couldn't find that invoice/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My permits & applications" })).toBeInTheDocument();
  });

  it("embeds payment on the invoice, and shows the card result on the invoice after confirm", async () => {
    let gets = 0;
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => {
        gets += 1;
        return HttpResponse.json(gets === 1 ? openInvoice : { ...paidInvoice, id: "inv-1", reference: "2026-0042" });
      }),
      optionsHandler(),
      http.post("*/api/v1/invoices/inv-1/checkout", () => HttpResponse.json(session)),
      http.get("*/api/v1/checkout/status", ({ request }) => {
        expect(new URL(request.url).searchParams.get("session")).toBe("cs_1");
        return HttpResponse.json({ status: "succeeded", amountCents: 41200, invoiceId: "inv-1" });
      }),
    );
    const { user } = renderWithProviders(<InvoicePage mode="personal" />, {
      route: "/invoices/inv-1",
      routes: [{ path: "/invoices/:id", element: <InvoicePage mode="personal" /> }, { path: "/checkout/return", element: <p>Left the invoice</p> }],
    });
    await payByCard(user);
    expect(await screen.findByRole("region", { name: "Pay invoice" })).toBeInTheDocument();
    expect(screen.getByText("Secure card details")).toBeInTheDocument();
    expect(stripeMocks.load).toHaveBeenCalledWith("pk_test_platform", { stripeAccount: "acct_town" });
    expect(screen.getByText("Card convenience fee")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pay $412.00" }));
    expect(stripeMocks.confirm).toHaveBeenCalledWith({ redirect: "if_required" });
    expect(await screen.findByText("Payment received. $412.00.")).toBeInTheDocument();
    expect(screen.queryByText("Left the invoice")).toBeNull();
    expect(screen.queryByRole("region", { name: "Pay invoice" })).toBeNull();
    // The invoice reloads and shows it settled.
    expect(await screen.findByText(/settled/i)).toBeInTheDocument();
  });

  it("shows a part-payment by bank on the invoice with the new balance, and the payer can dismiss it", async () => {
    let gets = 0;
    let savedAtConfirm: string | null = "unset";
    stripeMocks.confirm.mockImplementationOnce(async () => {
      savedAtConfirm = sessionStorage.getItem("harbor.checkoutReturnTo");
      return { type: "success" };
    });
    const afterPart = {
      ...openInvoice,
      balanceCents: 36572,
      charges: [
        { ...openInvoice.charges[0], amountCents: 31572 },
        { id: "c1p", kind: "permit_fee", description: "Dock slip permit", amountCents: 3428, glCode: "7300-DOCK", status: "paid", method: "us_bank_account", cardBrand: "us_bank_account", cardLast4: "6789", createdAt: "2026-09-18T12:00:00Z" },
        openInvoice.charges[1],
      ],
    };
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => {
        gets += 1;
        return HttpResponse.json(gets === 1 ? openInvoice : afterPart);
      }),
      optionsHandler(),
      http.post("*/api/v1/invoices/inv-1/checkout", () => HttpResponse.json({ ...session, sessionId: "cs_bank" })),
      http.get("*/api/v1/checkout/status", () => HttpResponse.json({ status: "processing", amountCents: 3428, invoiceId: "inv-1" })),
    );
    const { user } = renderWithProviders(<InvoicePage mode="personal" />, {
      route: "/invoices/inv-1",
      path: "/invoices/:id",
      state: { from: "/permits/P-7" },
    });
    // Paying part of it is visible from the start, beside paying it all.
    await user.type(await screen.findByRole("textbox", { name: "Amount to pay now" }), "34.28");
    await user.click(screen.getByRole("button", { name: "Pay this amount online" }));
    await user.click(await screen.findByRole("radio", { name: /pay by bank/i }));
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    await user.click(await screen.findByRole("button", { name: "Pay $412.00" }));

    const notice = await screen.findByRole("status", { name: "Payment result" });
    await waitFor(() => expect(notice).toHaveTextContent("Bank payment received. $34.28."));
    expect(notice).toHaveTextContent("It clears in up to 4 business days.");
    expect(screen.queryByText(/need to pay again/i)).toBeNull();
    // Stripe could have left the page, so the return path was saved before confirm.
    expect(savedAtConfirm).toBe("/permits/P-7");
    // The payment finished in the page, so the saved path is gone.
    expect(sessionStorage.getItem("harbor.checkoutReturnTo")).toBeNull();
    // The invoice reloads with the payment and the remaining balance.
    expect(await screen.findByText("Balance due: $365.72")).toBeInTheDocument();
    expect(screen.getByText("Paid by Bank •••• 6789")).toBeInTheDocument();
    expect(gets).toBe(2);

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status", { name: "Payment result" })).toBeNull();
    expect(screen.getByText("Balance due: $365.72")).toBeInTheDocument();
  });

  it("links back to the page the payer came from", async () => {
    server.use(http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)));
    renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-1", path: "/invoices/:id", state: { from: "/permits/P-7" } });
    expect(await screen.findByRole("link", { name: /back to your permit/i })).toHaveAttribute("href", "/permits/P-7");
  });

  it("links back to My permits when the payer came from nowhere known", async () => {
    server.use(http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)));
    renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-1", path: "/invoices/:id" });
    expect(await screen.findByRole("link", { name: /back to my permits & applications/i })).toHaveAttribute("href", "/applications");
  });

  it("lets the boater pay part of the balance online, and shows the server's reason for a bad amount", async () => {
    const bodies: unknown[] = [];
    const priced: (string | null)[] = [];
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      http.get("*/api/v1/invoices/inv-1/payment-options", ({ request }) => {
        const amount = new URL(request.url).searchParams.get("amountCents");
        priced.push(amount);
        if (Number(amount) > 40000) {
          return HttpResponse.json({ message: "That is more than the invoice owes.", field: "amountCents" }, { status: 400 });
        }
        return HttpResponse.json(options(Number(amount ?? 40000)));
      }),
      http.post("*/api/v1/invoices/inv-1/checkout", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...session, sessionId: "cs_2" });
      }),
    );
    const { user } = renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-1", path: "/invoices/:id" });
    const amount = await screen.findByRole("textbox", { name: "Amount to pay now" });
    await user.type(amount, "500");
    await user.click(screen.getByRole("button", { name: "Pay this amount online" }));
    expect(await screen.findByText("That is more than the invoice owes.")).toBeInTheDocument();
    await user.clear(amount);
    await user.type(amount, "150.50");
    await user.click(screen.getByRole("button", { name: "Pay this amount online" }));
    // The chooser re-prices for the part amount: card 3% of $150.50 = $4.52 (server numbers).
    expect(await screen.findByRole("radio", { name: /pay by card — \$4\.52 fee · immediate/i })).toBeInTheDocument();
    expect(screen.getByText("Total $155.02")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /pay by card/i }));
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(await screen.findByRole("region", { name: "Pay invoice" })).toBeInTheDocument();
    expect(priced).toEqual(["50000", "15050"]);
    expect(bodies).toEqual([{ method: "card", amountCents: 15050 }]);
  });

  it("shows each method's fee, timing and total before the payment form", async () => {
    server.use(http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)), optionsHandler());
    const { user } = renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-1", path: "/invoices/:id" });
    await user.click(await screen.findByRole("button", { name: /pay \$400\.00 online/i }));
    const card = await screen.findByRole("radio", { name: /pay by card — \$12\.00 fee · immediate/i });
    const bank = screen.getByRole("radio", { name: /pay by bank — \$0\.00 fee · clears in up to 4 business days/i });
    expect(card).not.toBeChecked();
    expect(bank).not.toBeChecked();
    expect(screen.getByText("Total $412.00")).toBeInTheDocument();
    expect(screen.getByText("Total $400.00")).toBeInTheDocument();
    // No Stripe form until the payer chooses.
    expect(screen.queryByRole("region", { name: "Pay invoice" })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue to payment" })).toBeDisabled();
  });

  it("starts a bank checkout, and lets the payer go back and switch to card", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      optionsHandler(),
      http.post("*/api/v1/invoices/inv-1/checkout", async ({ request }) => {
        const body = (await request.json()) as { method: string };
        bodies.push(body);
        return HttpResponse.json({ ...session, sessionId: `cs_${body.method}` });
      }),
    );
    const { user } = renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-1", path: "/invoices/:id" });
    await user.click(await screen.findByRole("button", { name: /pay \$400\.00 online/i }));
    await user.click(await screen.findByRole("radio", { name: /pay by bank/i }));
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(await screen.findByRole("region", { name: "Pay invoice" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Change payment method" }));
    // The chooser remembers the bank choice; the payer switches to card.
    expect(await screen.findByRole("radio", { name: /pay by bank/i })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: /pay by card/i }));
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(await screen.findByRole("region", { name: "Pay invoice" })).toBeInTheDocument();
    expect(bodies).toEqual([{ method: "us_bank_account" }, { method: "card" }]);
  });

  it("disables an unavailable method with its reason, and pre-selects the only available one", async () => {
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      optionsHandler({ available: false, unavailableReason: "This harbor cannot take bank payments yet." }),
    );
    const { user } = renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-1", path: "/invoices/:id" });
    await user.click(await screen.findByRole("button", { name: /pay \$400\.00 online/i }));
    const bank = await screen.findByRole("radio", { name: /pay by bank/i });
    expect(bank).toBeDisabled();
    expect(screen.getByText("This harbor cannot take bank payments yet.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /pay by card/i })).toBeChecked();
    expect(screen.getByRole("button", { name: "Continue to payment" })).toBeEnabled();
  });

  it("keeps a declined payment in the invoice form for correction", async () => {
    stripeMocks.confirm.mockResolvedValueOnce({ type: "error", error: { message: "Your card was declined." } });
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      optionsHandler(),
      http.post("*/api/v1/invoices/inv-1/checkout", () => HttpResponse.json(session)),
    );
    const { user } = renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-1", routes: [{ path: "/invoices/:id", element: <InvoicePage mode="personal" /> }] });
    await payByCard(user);
    await user.click(await screen.findByRole("button", { name: "Pay $412.00" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your card was declined.");
    expect(screen.getByRole("button", { name: "Pay $412.00" })).toBeEnabled();
  });

  it("cancels the invoice payment in place", async () => {
    let canceledInvoice: unknown;
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      optionsHandler(),
      http.post("*/api/v1/invoices/inv-1/checkout", () => HttpResponse.json(session)),
      http.post("*/api/v1/checkout/cancel", async ({ request }) => { canceledInvoice = await request.json(); return new HttpResponse(null, { status: 204 }); }),
    );
    const { user } = renderWithProviders(<InvoicePage mode="personal" />, {
      route: "/invoices/inv-1",
      routes: [{ path: "/invoices/:id", element: <InvoicePage mode="personal" /> }, { path: "/checkout/return", element: <p>Left the invoice</p> }],
    });
    await payByCard(user);
    await user.click(await screen.findByRole("button", { name: "Cancel payment" }));
    expect(await screen.findByText("Payment canceled. Nothing was charged.")).toBeInTheDocument();
    expect(canceledInvoice).toEqual({ invoiceId: "inv-1" });
    expect(screen.queryByRole("region", { name: "Pay invoice" })).toBeNull();
    expect(screen.queryByText("Left the invoice")).toBeNull();
    expect(screen.getByRole("button", { name: /pay \$400\.00 online/i })).toBeInTheDocument();
  });

  it("keeps the payment form open and shows the server's reason when a cancel fails", async () => {
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      optionsHandler(),
      http.post("*/api/v1/invoices/inv-1/checkout", () => HttpResponse.json(session)),
      http.post("*/api/v1/checkout/cancel", () => HttpResponse.json({ message: "Stripe did not confirm the cancellation." }, { status: 409 })),
    );
    const { user } = renderWithProviders(<InvoicePage mode="personal" />, { route: "/invoices/inv-1", path: "/invoices/:id" });
    await payByCard(user);
    await user.click(await screen.findByRole("button", { name: "Cancel payment" }));
    expect(await screen.findByText("Stripe did not confirm the cancellation.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Pay invoice" })).toBeInTheDocument();
  });

  it("hides Pay online when the harbor can't accept cards", async () => {
    server.use(http.get("*/api/v1/invoices/inv-3", () => HttpResponse.json({ ...openInvoice, id: "inv-3", payable: false })));
    renderWithProviders(<InvoicePage mode="personal" />, {
      route: "/invoices/inv-3",
      routes: [{ path: "/invoices/:id", element: <InvoicePage mode="personal" /> }],
    });
    await screen.findByRole("heading", { name: /invoice 2026-0042/i });
    expect(screen.queryByRole("button", { name: /pay .* online/i })).toBeNull();
    expect(screen.getByText(/pay by check or cash/i)).toBeInTheDocument();
  });
});
