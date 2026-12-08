import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import PersonPage from "../people/PersonPage";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

const ID = "u-jane";
const jane = { id: ID, email: "jane@x.test", role: "user", status: "active", displayName: "Jane Doe", emailVerified: true };
const account = {
  allowed: true,
  limitCents: 30000 as number | null,
  unbilledCents: 1300,
  unbilledCount: 2,
  unpaidCents: 4200,
  lines: [
    { id: "c1", description: "Ice × 2 (bag @ $5.00)", amountCents: 1000, quantity: 2, unitPriceCents: 500, productId: "p-ice", createdAt: "2026-10-01T15:00:00Z" },
    { id: "c2", description: "Bait × 1 (each @ $3.00)", amountCents: 300, quantity: 1, unitPriceCents: 300, productId: "p-bait", createdAt: "2026-10-02T15:00:00Z" },
  ],
};

function mountAdmin(opts: { me?: object; onPut?: (b: unknown) => void; onVoid?: (id: string) => void } = {}) {
  let acct = account;
  server.use(
    http.get("*/api/v1/auth/me", () => HttpResponse.json(opts.me ?? defaultMe)),
    http.get(`*/api/v1/admin/users/${ID}`, () => HttpResponse.json(jane)),
    http.get(`*/api/v1/admin/users/${ID}/vessels`, () => HttpResponse.json([])),
    http.get(`*/api/v1/admin/users/${ID}/insurance`, () => HttpResponse.json([])),
    http.get(`*/api/v1/admin/users/${ID}/profile`, () => HttpResponse.json({ fields: [], values: {} })),
    http.get(`*/api/v1/admin/users/${ID}/account`, () => HttpResponse.json(acct)),
    http.put(`*/api/v1/admin/users/${ID}/account`, async ({ request }) => {
      const b = (await request.json()) as { allowed: boolean; limitCents: number | null };
      opts.onPut?.(b);
      acct = { ...acct, ...b };
      return HttpResponse.json(acct);
    }),
    http.post("*/api/v1/admin/charges/:id/void", ({ params }) => {
      opts.onVoid?.(params.id as string);
      acct = { ...acct, lines: acct.lines.filter((l) => l.id !== params.id), unbilledCount: 1, unbilledCents: 300 };
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return renderWithProviders(<PersonPage mode="admin" />, { route: `/console/users/${ID}`, path: "/console/users/:id" });
}

describe("Account section (admin person page)", () => {
  it("shows the account, saves the switch and the limit, and voids a line", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    let put: unknown = null;
    let voided = "";
    const { user } = mountAdmin({ onPut: (b) => (put = b), onVoid: (id) => (voided = id) });
    const form = await screen.findByRole("form", { name: "Account settings" });
    expect(within(form).getByRole("checkbox", { name: "May buy on account" })).toBeChecked();
    expect(within(form).getByLabelText("Account limit")).toHaveValue("300");
    expect(screen.getByText("$42.00")).toBeInTheDocument();
    expect(screen.getByText("$13.00 · 2")).toBeInTheDocument();

    const save = within(form).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.clear(within(form).getByLabelText("Account limit"));
    await user.click(save);
    await waitFor(() => expect(put).toEqual({ allowed: true, limitCents: null }));
    expect(await within(form).findByRole("button", { name: "Saved ✓" })).toBeDisabled();

    const lines = screen.getByRole("list", { name: "Unbilled purchases" });
    await user.click(within(lines).getByRole("button", { name: "Void Ice × 2 (bag @ $5.00)" }));
    await waitFor(() => expect(voided).toBe("c1"));
    await waitFor(() => expect(screen.queryByText("Ice × 2 (bag @ $5.00)")).toBeNull());
  });

  it("offers Sell for this customer only with the sales.record permission", async () => {
    mountAdmin({ me: { ...defaultMe, permissions: ["sales.record"] } });
    expect(await screen.findByRole("link", { name: "Sell" })).toHaveAttribute("href", `/console/sell?customer=${ID}`);
  });

  it("hides Sell without the permission", async () => {
    mountAdmin();
    expect(await screen.findByRole("link", { name: "Issue a permit" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sell" })).toBeNull();
  });
});

describe("On account (My account)", () => {
  it("shows the purchases not billed yet, apart from the balance due", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user", email: "jane@x.test", displayName: "Jane Doe" })),
      http.get("*/api/v1/me/profile", () => HttpResponse.json({ fields: [], values: {} })),
      http.get("*/api/v1/vessels/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json({ balanceCents: 0, charges: [] })),
      http.get("*/api/v1/invoices/mine", () => HttpResponse.json({ invoices: [] })),
      http.get("*/api/v1/me/account", () =>
        HttpResponse.json({
          unbilledCents: 4200,
          unbilledCount: 3,
          lines: [
            { description: "Ice × 2 (bag @ $5.00)", amountCents: 1000, createdAt: "2026-10-01T15:00:00Z" },
            { description: "Pump-out × 1 (each @ $25.00)", amountCents: 2500, createdAt: "2026-10-02T15:00:00Z" },
            { description: "Bait × 1 (each @ $7.00)", amountCents: 700, createdAt: "2026-10-03T15:00:00Z" },
          ],
        }),
      ),
    );
    renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });
    expect(await screen.findByText("On account: $42.00 · 3 purchases")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Account purchases" });
    expect(within(list).getByText("Pump-out × 1 (each @ $25.00)")).toBeInTheDocument();
    // Account purchases are not billed yet, so they are not in "Balance due".
    expect(screen.getByText("Balance due").nextSibling).toHaveTextContent("$0.00");
  });
});
