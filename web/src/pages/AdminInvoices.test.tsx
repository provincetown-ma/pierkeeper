import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { InvoicesView } from "./AdminInvoices";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const openInvoice = {
  id: "inv-1",
  reference: "2026-0042",
  status: "open",
  memo: "",
  issuedAt: "2026-09-18T12:00:00Z",
  paidAt: null,
  totalCents: 35000,
  balanceCents: 35000,
  holderUserId: "u1",
  holderEmail: "bo@x.test",
  holderName: "Bo Boater",
};

const glList = [{ id: "gl-1", code: "6000-MISC", description: "Misc", active: true }];
const users = [{ id: "u1", email: "bo@x.test", displayName: "Bo Boater" }];

function baseHandlers(overrides: {
  invoices?: object[];
  onRecord?: (id: string, body: Record<string, unknown>) => void;
  onVoid?: (id: string) => void;
  onResend?: (id: string) => void;
  onCreate?: (body: Record<string, unknown>) => void;
}) {
  server.use(
    http.get("*/api/v1/admin/invoices", () => HttpResponse.json(overrides.invoices ?? [openInvoice])),
    http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json(glList)),
    http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json(users)),
    http.post("*/api/v1/admin/invoices", async ({ request }) => {
      overrides.onCreate?.((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ ...openInvoice, id: "inv-new", reference: "2026-0043" });
    }),
    http.post("*/api/v1/admin/invoices/:id/record-payment", async ({ params, request }) => {
      overrides.onRecord?.(params.id as string, (await request.json()) as Record<string, unknown>);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post("*/api/v1/admin/invoices/:id/void", ({ params }) => {
      overrides.onVoid?.(params.id as string);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post("*/api/v1/admin/invoices/:id/resend", ({ params }) => {
      overrides.onResend?.(params.id as string);
      return new HttpResponse(null, { status: 204 });
    }),
  );
}

describe("AdminInvoices (InvoicesView)", () => {
  it("lists invoices with reference, holder, total, and due amount", async () => {
    baseHandlers({});
    renderWithProviders(<InvoicesView brand="#0ea5e9" />, { route: "/admin/permits" });

    expect(await screen.findByText("2026-0042")).toBeInTheDocument();
    expect(screen.getByText(/bo boater/i)).toBeInTheDocument();
    expect(screen.getByText("$350.00")).toBeInTheDocument();
    expect(screen.getByText(/\$350\.00 due/i)).toBeInTheDocument();
  });

  it("records an offline payment on an open invoice", async () => {
    const recorded: [string, Record<string, unknown>][] = [];
    baseHandlers({ onRecord: (id, body) => recorded.push([id, body]) });
    const { user } = renderWithProviders(<InvoicesView brand="#0ea5e9" />, { route: "/admin/permits" });

    await screen.findByText("2026-0042");
    await user.type(screen.getByLabelText(/payment reference for 2026-0042/i), "#987");
    await user.click(screen.getByRole("button", { name: /record payment/i }));

    expect(await screen.findByText("Payment recorded.")).toBeInTheDocument();
    expect(recorded).toEqual([["inv-1", { method: "check", reference: "#987" }]]);
  });

  it("voids after confirm and resends", async () => {
    const voided: string[] = [];
    const resent: string[] = [];
    baseHandlers({ onVoid: (id) => voided.push(id), onResend: (id) => resent.push(id) });
    const confirmSpy = window.confirm;
    window.confirm = () => true;
    try {
      const { user } = renderWithProviders(<InvoicesView brand="#0ea5e9" />, { route: "/admin/permits" });
      await screen.findByText("2026-0042");
      await user.click(screen.getByRole("button", { name: /^void$/i }));
      await waitFor(() => expect(voided).toEqual(["inv-1"]));
      await user.click(screen.getByRole("button", { name: /resend email/i }));
      await waitFor(() => expect(resent).toEqual(["inv-1"]));
    } finally {
      window.confirm = confirmSpy;
    }
  });

  it("creates a manual invoice with cents + glCodeId from the form", async () => {
    let created: Record<string, unknown> | null = null;
    baseHandlers({ onCreate: (b) => (created = b) });
    const { user } = renderWithProviders(<InvoicesView brand="#0ea5e9" />, { route: "/admin/permits" });

    await screen.findByText("2026-0042");
    await user.click(screen.getByRole("button", { name: /new invoice/i }));
    await user.selectOptions(screen.getByLabelText(/boater to invoice/i), "u1");
    await user.type(screen.getByPlaceholderText("Dock repair"), "Repairs");
    await user.type(screen.getByLabelText("Line 1 description"), "Cleat replacement");
    await user.type(screen.getByLabelText("Line 1 amount"), "25");
    await user.type(document.getElementById("inv-line-0-gl") as HTMLInputElement, "6000-MISC");
    await user.click(await screen.findByRole("button", { name: /6000-MISC/ }));
    await user.click(screen.getByRole("button", { name: /create invoice/i }));

    expect(await screen.findByText("Invoice created and emailed.")).toBeInTheDocument();
    expect(created).toMatchObject({
      holderUserId: "u1",
      memo: "Repairs",
      lines: [{ description: "Cleat replacement", amountCents: 2500, glCodeId: "gl-1" }],
    });
  });

  it("refunds a paid invoice after confirmation", async () => {
    const refunded: string[] = [];
    const paid = { ...openInvoice, id: "inv-2", reference: "2026-0043", status: "paid", balanceCents: 0, paymentId: "pay-7" };
    server.use(
      http.get("*/api/v1/admin/invoices", () => HttpResponse.json([paid])),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json(glList)),
      http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json(users)),
      http.post("*/api/v1/admin/payments/:id/refund", ({ params }) => {
        refunded.push(params.id as string);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const confirmSpy = window.confirm;
    window.confirm = () => true;
    try {
      const { user } = renderWithProviders(<InvoicesView brand="#0ea5e9" />, { route: "/admin/permits" });
      await screen.findByText("2026-0043");
      await user.click(screen.getByRole("button", { name: /^refund$/i }));
      await waitFor(() => expect(refunded).toEqual(["pay-7"]));
      expect(await screen.findByText("Refund recorded.")).toBeInTheDocument();
    } finally {
      window.confirm = confirmSpy;
    }
  });
});
