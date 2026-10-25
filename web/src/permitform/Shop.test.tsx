import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw/http";
import Apply from "../pages/Apply";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";
import { clearPurchaseToken } from "../auth/purchaseToken";

// Products sold online show under "What and where" beside the permits, on /apply and on the
// harbor map's side box (the same ApplyQuickForm). A member pays now or puts them on account;
// a guest pays now with only an email, through a purchase token.
const kayak = {
  id: "t1",
  name: "Kayak rack",
  slug: "kayak-rack",
  priceCents: 5000,
  billingPeriod: "seasonal",
  spatialMode: "none",
  waitlistMode: "none",
  capacityMode: "unlimited",
  soldOut: false,
  state: "open",
  requiresVessel: false,
  pricingMode: "flat",
  fields: [],
  inventory: null,
};
const ice = { id: "p-ice", name: "Ice", unit: "bag", priceCents: 500, buyers: "anyone" };
const flares = { id: "p-flares", name: "Flares", unit: "each", priceCents: 2000, buyers: "members" };
const invoice = {
  id: "inv-1",
  reference: "2026-0042",
  status: "open",
  memo: "Online purchase",
  issuedAt: "2026-10-23T12:00:00Z",
  paidAt: null,
  holderUserId: "u-1",
  totalCents: 1000,
  balanceCents: 1000,
  payable: true,
  charges: [{ id: "c1", kind: "product", description: "Ice × 2 (bag @ $5.00)", amountCents: 1000, status: "owed", createdAt: "2026-10-23T12:00:00Z" }],
  payments: [],
};

let posted: Record<string, unknown> | null = null;
let tokenSeen: string | null = null;

function mount(opts: { account?: object; purchase?: (b: Record<string, unknown>) => Response; products?: () => object[] } = {}) {
  server.use(
    http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak])),
    http.get("*/api/v1/map", () => new HttpResponse(null, { status: 500 })),
    http.get("*/api/v1/vessel-types", () => HttpResponse.json([])),
    http.get("*/api/v1/me/profile", () => HttpResponse.json({ fields: [], values: {} })),
    http.get("*/api/v1/profile-fields", () => HttpResponse.json({ fields: [], builtInFields: [] })),
    http.get("*/api/v1/apply/permit-types/:id/quote", () => HttpResponse.json({ feeCents: 5000 })),
    http.get("*/api/v1/shop/products", () => HttpResponse.json(opts.products ? opts.products() : [ice, flares])),
    http.get("*/api/v1/me/account", () =>
      HttpResponse.json({ dueCents: 0, openInvoiceCount: 0, unbilledCents: 4200, unbilledCount: 3, accountAllowed: false, limitCents: null, lines: [], ...(opts.account ?? {}) }),
    ),
    http.post("*/api/v1/shop/purchases", async ({ request }) => {
      posted = (await request.json()) as Record<string, unknown>;
      if (opts.purchase) return opts.purchase(posted);
      return HttpResponse.json(
        { saleId: "s1", invoiceId: "inv-1", reference: "2026-0042", totalCents: 1000, settlement: "pay_now", lines: [{ chargeId: "c1", productId: "p-ice", description: "Ice × 2 (bag @ $5.00)", quantity: 2, amountCents: 1000 }] },
        { status: 201 },
      );
    }),
    http.get("*/api/v1/invoices/inv-1", ({ request }) => {
      tokenSeen = request.headers.get("X-Purchase-Token");
      return HttpResponse.json(invoice);
    }),
    http.get("*/api/v1/invoices/inv-1/payment-options", () =>
      HttpResponse.json([{ method: "card", available: true, feeCents: 0, totalCents: 1000, settles: "immediately" }]),
    ),
  );
  return renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });
}

beforeEach(() => {
  posted = null;
  tokenSeen = null;
  clearPurchaseToken();
});

describe("Products on the apply form", () => {
  it("lists the products beside the permits; picking one opens the basket and clears the permit", async () => {
    const { user } = mount();
    expect(await screen.findByText("Permits")).toBeInTheDocument();
    const row = screen.getByRole("radiogroup", { name: "Products" });
    expect(within(row).getByRole("radio", { name: /Ice · \$5\.00 \/ bag/ })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Kayak rack/ }));
    expect(screen.getByRole("button", { name: "Submit application" })).toBeInTheDocument();
    await user.click(within(row).getByRole("radio", { name: /Ice/ }));
    // The permit is no longer chosen; the basket is open with one Ice.
    expect(screen.getByRole("radio", { name: /Kayak rack/ })).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("button", { name: "Submit application" })).toBeNull();
    expect(screen.getByLabelText("Ice quantity")).toHaveValue("1");
    await user.click(screen.getByRole("button", { name: "One more Ice" }));
    expect(screen.getByLabelText("Total")).toHaveTextContent("$10.00");
    // Picking a permit again clears the basket.
    await user.click(screen.getByRole("radio", { name: /Kayak rack/ }));
    expect(screen.queryByLabelText("Total")).toBeNull();
    expect(screen.getByRole("button", { name: "Submit application" })).toBeInTheDocument();
  });

  it("lets a member pay now: the purchase is recorded and the pay panel opens in place", async () => {
    const { user } = mount();
    await user.click(await screen.findByRole("radio", { name: /Ice/ }));
    await user.click(screen.getByRole("button", { name: "One more Ice" }));
    // Not allowed on account: no choice to make, the button pays.
    expect(screen.queryByRole("radio", { name: /Put it on my account/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pay $10.00" }));
    await waitFor(() => expect(posted).toEqual({ lines: [{ productId: "p-ice", quantity: 2 }], settlement: "pay_now" }));
    expect(await screen.findByText("Balance due: $10.00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay $10.00 online" })).toBeInTheDocument();
    expect(tokenSeen).toBeNull();
  });

  it("lets a member who may buy on account choose, and confirms an account purchase", async () => {
    const { user } = mount({
      account: { accountAllowed: true, limitCents: 30000, unbilledCents: 4200 },
      purchase: () => HttpResponse.json({ saleId: "s2", totalCents: 500, settlement: "account", lines: [{ chargeId: "c2", productId: "p-ice", description: "Ice × 1 (bag @ $5.00)", quantity: 1, amountCents: 500 }] }, { status: 201 }),
    });
    await user.click(await screen.findByRole("radio", { name: /Ice/ }));
    expect(await screen.findByText("On account: $42.00 of $300.00")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Pay now" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Put it on my account" }));
    await user.click(screen.getByRole("button", { name: "Put $5.00 on my account" }));
    await waitFor(() => expect(posted).toEqual({ lines: [{ productId: "p-ice", quantity: 1 }], settlement: "account" }));
    const done = await screen.findByRole("status", { name: "Purchase recorded" });
    expect(done).toHaveTextContent("Added to your account — $5.00.");
    expect(done).toHaveTextContent("Show this to the harbormaster's staff.");
  });

  it("asks a visitor for an email, blocks a members-only product, and pays with the purchase token", async () => {
    server.use(loggedOutMeHandler);
    const { user } = mount({
      purchase: () =>
        HttpResponse.json(
          { saleId: "s3", invoiceId: "inv-1", reference: "2026-0042", totalCents: 500, settlement: "pay_now", purchaseToken: "tok-1", tokenExpiresAt: "2026-10-23T14:00:00Z", lines: [] },
          { status: 201 },
        ),
    });
    const row = await screen.findByRole("radiogroup", { name: "Products" });
    const flaresChip = within(row).getByRole("radio", { name: /Flares/ });
    expect(flaresChip).toBeDisabled();
    expect(flaresChip).toHaveTextContent("Sign in to buy");
    await user.click(within(row).getByRole("radio", { name: /Ice/ }));
    const pay = screen.getByRole("button", { name: "Pay $5.00" });
    expect(pay).toBeDisabled();
    expect(screen.getByText("Enter your email.")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Email/), "guest@x.test");
    expect(pay).toBeEnabled();
    await user.click(pay);
    await waitFor(() => expect(posted).toEqual({ lines: [{ productId: "p-ice", quantity: 1 }], settlement: "pay_now", email: "guest@x.test" }));
    expect(await screen.findByText("Balance due: $10.00")).toBeInTheDocument();
    // The invoice was read with the token the purchase returned.
    expect(tokenSeen).toBe("tok-1");
  });

  it("shows a refused line under the basket and reads the products again", async () => {
    let reads = 0;
    const { user } = mount({
      products: () => (reads++ === 0 ? [ice, flares] : [flares]),
      purchase: () => HttpResponse.json({ message: "Line 1: Ice is not on sale.", field: "lines[0].productId" }, { status: 400 }),
    });
    await user.click(await screen.findByRole("radio", { name: /Ice/ }));
    await user.click(screen.getByRole("button", { name: "Pay $5.00" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Line 1: Ice is not on sale.");
    await waitFor(() => expect(screen.queryByRole("button", { name: "One more Ice" })).toBeNull());
  });

  it("keeps no form inside a form", async () => {
    const { user } = mount();
    await user.click(await screen.findByRole("radio", { name: /Ice/ }));
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });
});
