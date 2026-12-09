import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import CheckoutReturn from "./CheckoutReturn";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const routes = [
  { path: "/checkout/return", element: <CheckoutReturn /> },
  { path: "/invoices/:id", element: <p>Invoice page</p> },
  { path: "/permits/:key", element: <p>Permit page</p> },
];

beforeEach(() => sessionStorage.clear());

describe("CheckoutReturn", () => {
  it("shows success once the payment settles; Done goes to the invoice when no return path was saved", async () => {
    server.use(
      http.get("*/api/v1/checkout/status", () =>
        HttpResponse.json({ status: "succeeded", amountCents: 35000, invoiceId: "inv-9" }),
      ),
    );
    const { user } = renderWithProviders(<></>, { route: "/checkout/return?session=cs_1", routes });

    expect(await screen.findByText("Payment received. $350.00.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Invoice page")).toBeInTheDocument();
  });

  it("Done returns the payer to the page they paid from, and forgets it", async () => {
    sessionStorage.setItem("harbor.checkoutReturnTo", "/permits/P-7");
    server.use(
      http.get("*/api/v1/checkout/status", () =>
        HttpResponse.json({ status: "processing", amountCents: 3428, invoiceId: "inv-9" }),
      ),
    );
    const { user } = renderWithProviders(<></>, { route: "/checkout/return?session=cs_1", routes });
    expect(await screen.findByText("Bank payment received. $34.28.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Permit page")).toBeInTheDocument();
    expect(sessionStorage.getItem("harbor.checkoutReturnTo")).toBeNull();
  });

  it("ignores a saved return path that leaves the app", async () => {
    sessionStorage.setItem("harbor.checkoutReturnTo", "//evil.example");
    server.use(
      http.get("*/api/v1/checkout/status", () =>
        HttpResponse.json({ status: "succeeded", amountCents: 35000, invoiceId: "inv-9" }),
      ),
    );
    const { user } = renderWithProviders(<></>, { route: "/checkout/return?session=cs_1", routes });
    expect(await screen.findByText("Payment received. $350.00.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Invoice page")).toBeInTheDocument();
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
    expect(await screen.findByText("Payment received. $350.00.", {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it("tells a bank payer the payment was received and clears in some days, and stops polling", async () => {
    let calls = 0;
    server.use(
      http.get("*/api/v1/checkout/status", () => {
        calls += 1;
        return HttpResponse.json({ status: "processing", amountCents: 35000, invoiceId: "inv-9" });
      }),
    );
    renderWithProviders(<></>, { route: "/checkout/return?session=cs_bank", routes });

    expect(await screen.findByText("Bank payment received. $350.00.")).toBeInTheDocument();
    expect(screen.getByText("It clears in up to 4 business days.")).toBeInTheDocument();
    // After a part-payment money can still be due, so the page must not say otherwise.
    expect(screen.queryByText(/need to pay again/i)).toBeNull();
    expect(screen.queryByText(/counts as paid/i)).toBeNull();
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
