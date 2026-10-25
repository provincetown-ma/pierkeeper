import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw/http";
import MyPayments from "./MyPayments";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

const base = { paidAt: null, payable: true, payments: [] };
const permitInv = { ...base, id: "inv-1", reference: "2026-0001", status: "open", memo: "", issuedAt: "2026-09-01T12:00:00Z", totalCents: 72000, balanceCents: 52000 };
const iceInv = { ...base, id: "inv-2", reference: "2026-0007", status: "open", memo: "Account purchases through Sep 30, 2026", issuedAt: "2026-10-01T12:00:00Z", totalCents: 1500, balanceCents: 1500 };
const paidInv = { ...base, id: "inv-0", reference: "2026-0000", status: "paid", memo: "Counter sale", issuedAt: "2026-08-01T12:00:00Z", paidAt: "2026-08-01T12:05:00Z", totalCents: 1000, balanceCents: 0, payable: false };

const charges = [
  { id: "c1", kind: "permit_fee", description: "Mooring permit (90 ft @ $8.00/ft)", amountCents: 52000, status: "owed", invoiceId: "inv-1", createdAt: "2026-09-01T12:00:00Z" },
  { id: "c2", kind: "permit_fee", description: "Mooring permit (90 ft @ $8.00/ft)", amountCents: 20000, status: "paid", invoiceId: "inv-1", createdAt: "2026-09-01T12:00:00Z" },
  { id: "c3", kind: "product", description: "Ice × 3 (bag @ $5.00)", amountCents: 1500, status: "owed", invoiceId: "inv-2", createdAt: "2026-09-20T12:00:00Z" },
  { id: "c4", kind: "product", description: "Bait × 1 (each @ $3.00)", amountCents: 300, status: "owed", onAccount: true, createdAt: "2026-10-05T12:00:00Z" },
];

function mount(opts: { invoices?: object[]; account?: object } = {}) {
  server.use(
    http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })),
    http.get("*/api/v1/invoices/mine", () => HttpResponse.json({ invoices: opts.invoices ?? [permitInv, iceInv, paidInv] })),
    http.get("*/api/v1/charges/mine", () => HttpResponse.json({ charges, balanceCents: 53500 })),
    http.get("*/api/v1/me/account", () =>
      HttpResponse.json(
        opts.account ?? {
          dueCents: 53500,
          openInvoiceCount: 2,
          unbilledCents: 300,
          unbilledCount: 1,
          lines: [{ description: "Bait × 1 (each @ $3.00)", amountCents: 300, createdAt: "2026-10-05T12:00:00Z" }],
        },
      ),
    ),
    http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json({ ...permitInv, charges: [charges[0], charges[1]] })),
  );
  return renderWithProviders(<MyPayments />, { route: "/account/payments", path: "/account/payments" });
}

describe("Payments page", () => {
  it("shows everything due in one place: permit fees, purchases, and what is on account", async () => {
    mount();
    expect(await screen.findByText("$535.00")).toBeInTheDocument();
    expect(screen.getByText(/On 2 invoices/)).toBeInTheDocument();
    expect(screen.getByText(/Plus \$3\.00 on account/)).toBeInTheDocument();

    const due = screen.getByRole("list", { name: "Invoices due" });
    const cards = within(due).getAllByRole("listitem").filter((li) => li.parentElement === due);
    // Oldest first: the permit, then the billed ice.
    expect(within(cards[0]).getByText("Invoice 2026-0001")).toBeInTheDocument();
    expect(within(cards[0]).getByText("$520.00 due")).toBeInTheDocument();
    expect(within(cards[0]).getByText("$200.00 paid of $720.00")).toBeInTheDocument();
    expect(within(cards[1]).getByText("Ice × 3 (bag @ $5.00)")).toBeInTheDocument();
    expect(within(cards[1]).getByRole("link", { name: "View invoice" })).toHaveAttribute("href", "/invoices/inv-2");

    // The unbilled purchase is listed apart, not as due.
    expect(within(screen.getByRole("list", { name: "Account purchases" })).getByText("Bait × 1 (each @ $3.00)")).toBeInTheDocument();
    expect(within(due).queryByText("Bait × 1 (each @ $3.00)")).toBeNull();

    // The paid invoice is in Paid, linked to its page.
    const paid = screen.getByRole("list", { name: "Paid invoices" });
    expect(within(paid).getByRole("link", { name: /Invoice 2026-0000/ })).toHaveAttribute("href", "/invoices/inv-0");
  });

  it("opens the shared pay panel in place", async () => {
    const { user } = mount();
    const pay = await screen.findByRole("button", { name: "Pay $520.00" });
    await user.click(pay);
    expect(await screen.findByText("Pay it all")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close payment" })).toHaveAttribute("aria-expanded", "true");
  });

  it("says when nothing is due", async () => {
    mount({ invoices: [paidInv], account: { dueCents: 0, openInvoiceCount: 0, unbilledCents: 0, unbilledCount: 0, lines: [] } });
    expect(await screen.findByText("Nothing is due. ✓")).toBeInTheDocument();
    expect(screen.getByText("You have nothing to pay now.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Account purchases" })).toBeNull();
  });
});
