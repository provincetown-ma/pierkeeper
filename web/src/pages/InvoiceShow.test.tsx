import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import InvoiceShow from "./InvoiceShow";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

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
  charges: openInvoice.charges.map((c) => ({ ...c, status: "paid", method: "check" })),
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

  it("shows a not-found state on 404", async () => {
    server.use(http.get("*/api/v1/invoices/nope", () => new HttpResponse(null, { status: 404 })));
    renderWithProviders(<InvoiceShow />, {
      route: "/invoices/nope",
      routes: [{ path: "/invoices/:id", element: <InvoiceShow /> }],
    });

    expect(await screen.findByText(/couldn't find that invoice/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My permits & applications" })).toBeInTheDocument();
  });

  it("offers Pay online for a payable invoice and redirects to Stripe", async () => {
    let started = false;
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(openInvoice)),
      http.post("*/api/v1/invoices/inv-1/checkout", () => {
        started = true;
        return HttpResponse.json({ url: "https://checkout.stripe.example/pay/cs_1", sessionId: "cs_1" });
      }),
    );
    const assign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", { value: { ...originalLocation, assign }, writable: true, configurable: true });
    try {
      const { user } = renderWithProviders(<InvoiceShow />, {
        route: "/invoices/inv-1",
        routes: [{ path: "/invoices/:id", element: <InvoiceShow /> }],
      });
      await user.click(await screen.findByRole("button", { name: /pay \$400\.00 online/i }));
      await waitFor(() => expect(started).toBe(true));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.example/pay/cs_1"));
      // Paying in person stays available alongside the button.
      expect(screen.getByText(/prefer to pay in person/i)).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "location", { value: originalLocation, writable: true, configurable: true });
    }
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
