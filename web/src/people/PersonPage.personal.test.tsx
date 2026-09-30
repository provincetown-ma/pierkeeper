import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import PersonPage from "./PersonPage";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

// The personal view is the SAME page as the admin's, without the admin-only detail: no role or
// account badges, no deactivate, no invoice actions; links go to the person's own pages.
describe("PersonPage — personal view (My account)", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user", email: "jane@x.test", displayName: "Jane Boater" })),
      http.get("*/api/v1/me/profile", () =>
        HttpResponse.json({
          fields: [{ key: "phone", label: "Phone", type: "text", requirement: "optional", builtIn: true }],
          values: { phone: "555-0101" },
        }),
      ),
      http.get("*/api/v1/vessels/mine", () =>
        HttpResponse.json([{ id: "v1", vesselTypeId: "t", typeName: "Kayak", name: "Sea Otter", lengthFt: 12, commercial: false, fieldValues: {} }]),
      ),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () =>
        HttpResponse.json([{ id: "p1", permitTypeId: "t", permitTypeName: "Dock Box", permitNumber: "DB-1", status: "active", periodStart: "2026-09-01", periodEnd: "2027-03-01", conditional: false }]),
      ),
      http.get("*/api/v1/charges/mine", () =>
        HttpResponse.json({
          balanceCents: 5000,
          charges: [{ id: "c1", kind: "permit_fee", description: "Dock Box permit", amountCents: 5000, glCode: "g", status: "owed", permitId: "p1", invoiceId: "inv-1", createdAt: "2026-09-01T00:00:00Z" }],
        }),
      ),
      http.get("*/api/v1/invoices/mine", () =>
        HttpResponse.json({
          invoices: [{ id: "inv-1", reference: "2026-0001", status: "open", memo: "", issuedAt: "2026-09-01T00:00:00Z", totalCents: 5000, balanceCents: 5000, payments: [] }],
        }),
      ),
    );
  });

  it("shows the person's own permits, invoices, profile and vessels, with personal links", async () => {
    renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });
    expect(await screen.findByText("Jane Boater")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "My account" })).toBeInTheDocument();

    // The record card links to the PERSONAL record page.
    expect(screen.getByRole("link", { name: /Open Dock Box DB-1/ })).toHaveAttribute("href", "/permits/DB-1");
    // The invoice links to the personal invoice page; there are no admin actions.
    expect(screen.getByRole("link", { name: /Invoice 2026-0001/ })).toHaveAttribute("href", "/invoices/inv-1");
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
    expect(screen.getByText("555-0101")).toBeInTheDocument();
    expect(screen.getByText("Sea Otter")).toBeInTheDocument();
    // Edits happen on the person's own pages.
    expect(screen.getByRole("link", { name: "Edit my profile" })).toHaveAttribute("href", "/account/profile");
    expect(screen.getAllByRole("link", { name: "Manage" }).map((a) => a.getAttribute("href"))).toEqual(["/account/vessels", "/account/insurance"]);

    // No admin-only detail.
    expect(screen.queryByText("Boater")).toBeNull();
    expect(screen.queryByRole("button", { name: /deactivate/i })).toBeNull();
  });
});
