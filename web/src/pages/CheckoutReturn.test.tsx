import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import CheckoutReturn from "./CheckoutReturn";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const routes = [{ path: "/checkout/return", element: <CheckoutReturn /> }];

describe("CheckoutReturn", () => {
  it("shows success once the payment settles, linking to the invoice", async () => {
    server.use(
      http.get("*/api/v1/checkout/status", () =>
        HttpResponse.json({ status: "succeeded", amountCents: 35000, invoiceId: "inv-9" }),
      ),
    );
    renderWithProviders(<></>, { route: "/checkout/return?session=cs_1", routes });

    expect(await screen.findByText(/payment received/i)).toBeInTheDocument();
    expect(screen.getByText(/\$350\.00/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view invoice/i })).toHaveAttribute("href", "/invoices/inv-9");
  });

  it("polls while pending, then reports success", async () => {
    let calls = 0;
    server.use(
      http.get("*/api/v1/checkout/status", () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ status: "pending", amountCents: 35000, invoiceId: null })
          : HttpResponse.json({ status: "succeeded", amountCents: 35000, invoiceId: "inv-9" });
      }),
    );
    renderWithProviders(<></>, { route: "/checkout/return?session=cs_2", routes });

    expect(await screen.findByText(/processing your payment/i)).toBeInTheDocument();
    expect(await screen.findByText(/payment received/i, {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it("tells a bank payer the payment counts as paid while it clears, and stops polling", async () => {
    let calls = 0;
    server.use(
      http.get("*/api/v1/checkout/status", () => {
        calls += 1;
        return HttpResponse.json({ status: "processing", amountCents: 35000, invoiceId: "inv-9" });
      }),
    );
    renderWithProviders(<></>, { route: "/checkout/return?session=cs_bank", routes });

    expect(await screen.findByText(/bank payment received — \$350\.00\. it counts as paid now and clears in up to 4 business days/i)).toBeInTheDocument();
    expect(screen.getByText("You do not need to pay again.")).toBeInTheDocument();
    expect(screen.queryByText(/processing your payment/i)).not.toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 1700)); // longer than one poll interval
    expect(calls).toBe(1);
  });

  it("tears down the session on the cancel return and says nothing was charged", async () => {
    const canceled: Record<string, unknown>[] = [];
    server.use(
      http.post("*/api/v1/checkout/cancel", async ({ request }) => {
        canceled.push((await request.json()) as Record<string, unknown>);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(<></>, { route: "/checkout/return?cancel=1&invoice=inv-9", routes });

    expect(await screen.findByText(/payment canceled/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing was charged/i)).toBeInTheDocument();
    await waitFor(() => expect(canceled).toEqual([{ invoiceId: "inv-9" }]));
  });

  it("does not promise cancellation when Stripe expiration cannot be confirmed", async () => {
    server.use(http.post("*/api/v1/checkout/cancel", () => new HttpResponse(null, { status: 500 })));
    renderWithProviders(<></>, { route: "/checkout/return?cancel=1&invoice=inv-9", routes });

    expect(await screen.findByText(/couldn't confirm that cancellation/i)).toBeInTheDocument();
    expect(screen.queryByText(/nothing was charged/i)).not.toBeInTheDocument();
  });

  it("reports an unknown session without leaking anything", async () => {
    server.use(http.get("*/api/v1/checkout/status", () => new HttpResponse(null, { status: 404 })));
    renderWithProviders(<></>, { route: "/checkout/return?session=nope", routes });

    expect(await screen.findByText(/couldn't find that payment/i)).toBeInTheDocument();
  });
});
