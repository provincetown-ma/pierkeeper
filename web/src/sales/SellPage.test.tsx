import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import SellPage from "./SellPage";
import { RequirePermission } from "../auth/guards";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

const jane = { id: "u-jane", email: "jane@x.test", displayName: "Jane Doe", role: "user", status: "active", emailVerified: true };
const pat = { id: "u-pat", email: "", phone: "+15085550142", displayName: "Pat Phone", role: "user", status: "active", emailVerified: false };
const ice = { id: "p-ice", name: "Ice", unit: "bag", priceCents: 500, glCodeId: "g", glCode: "4100", glCodeUsable: true, active: true, position: 0, saleCount: 0 };
const bait = { id: "p-bait", name: "Bait", unit: "each", priceCents: 300, glCodeId: "g", glCode: "4100", glCodeUsable: true, active: true, position: 1, saleCount: 0 };
const retired = { ...bait, id: "p-old", name: "Old flares", active: false };
const allowed = { allowed: true, limitCents: 30000, unbilledCents: 4200, unbilledCount: 3, unpaidCents: 4200, lines: [] };
const notAllowed = { allowed: false, limitCents: null, unbilledCents: 0, unbilledCount: 0, unpaidCents: 0, lines: [] };
const seller = { ...defaultMe, permissions: ["sales.record"] };

function mount(opts: { account?: object; onSale?: (b: Record<string, unknown>) => void; sale?: (b: Record<string, unknown>) => Response; route?: string } = {}) {
  server.use(
    http.get("*/api/v1/auth/me", () => HttpResponse.json(seller)),
    http.get("*/api/v1/admin/users", () => HttpResponse.json([jane, pat])),
    http.get("*/api/v1/admin/users/u-pat/account", () => HttpResponse.json(allowed)),
    http.get("*/api/v1/admin/products", () => HttpResponse.json([ice, bait, retired])),
    http.get("*/api/v1/admin/users/u-jane/account", () => HttpResponse.json(opts.account ?? allowed)),
    http.post("*/api/v1/admin/sales", async ({ request }) => {
      const b = (await request.json()) as Record<string, unknown>;
      opts.onSale?.(b);
      if (opts.sale) return opts.sale(b);
      return HttpResponse.json({});
    }),
  );
  return renderWithProviders(<SellPage />, { route: opts.route ?? "/console/sell", path: "/console/sell" });
}

async function pickJaneAndIce(user: ReturnType<typeof mount>["user"]) {
  await user.type(await screen.findByLabelText("Search customers"), "jane");
  await user.click(await screen.findByRole("option", { name: /Jane Doe/ }));
  await user.click(await screen.findByRole("button", { name: "Add Ice" }));
  await user.click(screen.getByRole("button", { name: "One more Ice" }));
}

const result = (over: object) =>
  HttpResponse.json({
    saleId: "s1",
    totalCents: 1000,
    customerUserId: "u-jane",
    customerName: "Jane Doe",
    lines: [{ chargeId: "c1", productId: "p-ice", description: "Ice × 2 (bag @ $5.00)", quantity: 2, amountCents: 1000 }],
    ...over,
  });

describe("Sell", () => {
  it("puts a sale on the customer's account", async () => {
    let body: Record<string, unknown> | null = null;
    const { user } = mount({ onSale: (b) => (body = b), sale: () => result({ settlement: "account", accountUnpaidCents: 5200 }) });
    await pickJaneAndIce(user);
    // Only active products are offered; the account line says where Jane stands.
    expect(screen.queryByText("Old flares")).toBeNull();
    expect(await screen.findByText("On account: $42.00 of $300.00")).toBeInTheDocument();
    expect(screen.getByLabelText("Total")).toHaveTextContent("$10.00");
    expect(screen.getByRole("radio", { name: /Put on account/ })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Put $10.00 on account" }));
    const done = await screen.findByRole("status", { name: "Sale recorded" });
    expect(within(done).getByText("Put $10.00 on Jane Doe's account.")).toBeInTheDocument();
    expect(within(done).getByText("Ice × 2 (bag @ $5.00)")).toBeInTheDocument();
    expect(within(done).getByText("Their account now owes $52.00.")).toBeInTheDocument();
    expect(body).toEqual({ customerUserId: "u-jane", lines: [{ productId: "p-ice", quantity: 2 }], settlement: "account" });
    // Another sale keeps Jane.
    await user.click(within(done).getByRole("button", { name: "Another sale for Jane Doe" }));
    expect(await screen.findByText("jane@x.test")).toBeInTheDocument();
    expect(screen.getByLabelText("Total")).toHaveTextContent("$0.00");
  });

  it("takes a typed quantity as well as the + and − buttons", async () => {
    let body: Record<string, unknown> | null = null;
    const { user } = mount({ onSale: (b) => (body = b), sale: () => result({ settlement: "account", accountUnpaidCents: 5200 }) });
    await pickJaneAndIce(user);
    const box = screen.getByLabelText("Ice quantity");
    expect(box).toHaveValue("2");
    await user.clear(box);
    await user.type(box, "4x0");
    expect(box).toHaveValue("40");
    expect(screen.getByLabelText("Total")).toHaveTextContent("$200.00");
    await user.click(screen.getByRole("button", { name: "One more Ice" }));
    expect(box).toHaveValue("41");
    await user.clear(box);
    await user.type(box, "5000");
    expect(box).toHaveValue("999");
    await user.clear(box);
    await user.type(box, "3");
    await user.click(screen.getByRole("button", { name: "Put $15.00 on account" }));
    await screen.findByRole("status", { name: "Sale recorded" });
    expect(body).toEqual({ customerUserId: "u-jane", lines: [{ productId: "p-ice", quantity: 3 }], settlement: "account" });
  });

  it("records a check payment with its reference", async () => {
    let body: Record<string, unknown> | null = null;
    const { user } = mount({ account: notAllowed, onSale: (b) => (body = b), sale: () => result({ settlement: "paid", method: "check", invoiceId: "inv-1", payment: "recorded" }) });
    await pickJaneAndIce(user);
    // Jane may not buy on account: the choice is off, with the reason.
    expect(await screen.findByText("Cannot buy on account")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Put on account/ })).toBeDisabled();
    expect(screen.getByText("Jane Doe cannot buy on account.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("radio", { name: /Paid now/ })).toBeChecked());
    await user.click(screen.getByRole("radio", { name: "Check" }));
    await user.type(screen.getByLabelText("Reference"), "1042");
    await user.click(screen.getByRole("button", { name: "Record sale · collect $10.00 check" }));
    expect(await screen.findByText("Paid · $10.00 check.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the invoice" })).toHaveAttribute("href", "/console/invoices/inv-1");
    expect(body).toMatchObject({ settlement: "paid", method: "check", reference: "1042" });
  });

  it("pay on your phone: emails the invoice and watches it", async () => {
    server.use(
      http.get("*/api/v1/invoices/inv-2", () =>
        HttpResponse.json({ id: "inv-2", reference: "2026-0009", status: "open", memo: "", issuedAt: "2026-10-08T00:00:00Z", totalCents: 1000, balanceCents: 1000, payments: [] }),
      ),
    );
    const { user } = mount({ sale: () => result({ settlement: "pay_on_phone", invoiceId: "inv-2" }) });
    await pickJaneAndIce(user);
    await user.click(await screen.findByRole("radio", { name: /Pay on your phone/ }));
    await user.click(screen.getByRole("button", { name: "Email the invoice · $10.00" }));
    expect(await screen.findByText("Invoice for $10.00 emailed to Jane Doe.")).toBeInTheDocument();
    expect(await screen.findByText("Waiting for payment of $10.00…")).toBeInTheDocument();
  });

  it("shows the server's limit refusal by the payment choice", async () => {
    const { user } = mount({
      sale: () =>
        HttpResponse.json({ message: "Jane Doe's account is at $280.00 of $300.00. This sale would make it $310.00.", field: "settlement" }, { status: 409 }),
    });
    await pickJaneAndIce(user);
    await user.click(await screen.findByRole("button", { name: "Put $10.00 on account" }));
    expect((await screen.findAllByText("Jane Doe's account is at $280.00 of $300.00. This sale would make it $310.00.")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("status", { name: "Sale recorded" })).toBeNull();
  });

  it("shows a refusal with no field as a message, not on an input", async () => {
    const { user } = mount({ sale: () => HttpResponse.json({ message: "A payment is open online for this customer. Wait for it to finish." }, { status: 409 }) });
    await pickJaneAndIce(user);
    await user.click(await screen.findByRole("button", { name: "Put $10.00 on account" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("A payment is open online for this customer. Wait for it to finish.");
  });

  it("keeps an admin without sales.record out of /console/sell", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, isPlatformAdmin: false })));
    renderWithProviders(<></>, {
      route: "/console/sell",
      routes: [
        { path: "/console/sell", element: <RequirePermission permission="sales.record"><SellPage /></RequirePermission> },
        { path: "/console/permits", element: <h1>Console page</h1> },
      ],
    });
    expect(await screen.findByRole("heading", { name: "Console page" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sell" })).toBeNull();
  });

  it("shows a failed-payment message once, in the result panel", async () => {
    const { user } = mount({ account: notAllowed, sale: () => result({ settlement: "paid", method: "cash", invoiceId: "inv-1", payment: "failed", message: "The payment was not recorded. Settle it from the invoice." }) });
    await pickJaneAndIce(user);
    await user.click(await screen.findByRole("button", { name: "Record sale · collect $10.00 cash" }));
    expect(await screen.findByText("Sale recorded for Jane Doe, but the payment was not recorded.")).toBeInTheDocument();
    expect(screen.getAllByText("The payment was not recorded. Settle it from the invoice.")).toHaveLength(1);
  });

  it("opens with the customer from ?customer=", async () => {
    mount({ route: "/console/sell?customer=u-jane" });
    expect(await screen.findByText("jane@x.test")).toBeInTheDocument();
    expect(await screen.findByText("On account: $42.00 of $300.00")).toBeInTheDocument();
  });

  it("finds a person with no email by phone and sells on account; pay on phone is off", async () => {
    let body: Record<string, unknown> | null = null;
    const { user } = mount({
      onSale: (b) => (body = b),
      sale: () => result({ settlement: "account", customerUserId: "u-pat", customerName: "Pat Phone", accountUnpaidCents: 1000 }),
    });
    await user.type(await screen.findByLabelText("Search customers"), "5085550142");
    await user.click(await screen.findByRole("option", { name: /Pat Phone/ }));
    expect(await screen.findByText("(508) 555-0142")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Add Ice" }));
    await user.click(screen.getByRole("button", { name: "One more Ice" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: /Put on account/ })).toBeChecked());
    const phoneOpt = screen.getByRole("radio", { name: /Pay on your phone/ });
    expect(phoneOpt).toBeDisabled();
    expect(screen.getByText("This customer has no email.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Put $10.00 on account" }));
    const done = await screen.findByRole("status", { name: "Sale recorded" });
    expect(within(done).getByText("Put $10.00 on Pat Phone's account.")).toBeInTheDocument();
    expect(body).toEqual({ customerUserId: "u-pat", lines: [{ productId: "p-ice", quantity: 2 }], settlement: "account" });
  });
});
