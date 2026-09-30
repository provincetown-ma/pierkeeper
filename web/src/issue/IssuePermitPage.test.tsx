import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import IssuePermitPage from "./IssuePermitPage";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

const kayak = {
  id: "t-kayak", name: "Kayak rack", slug: "kayak", priceCents: 4000, billingPeriod: "annual", spatialMode: "none",
  requiresVessel: false, pricingMode: "flat", minimumChargeCents: 0, waitlistMode: "none", capacityMode: "unlimited",
  soldOut: false, state: "open",
  fields: [{ id: "f-color", label: "Sticker color", type: "text", requirement: "optional", hmAssigned: true }],
  spots: [],
};
const mooring = {
  ...kayak, id: "t-moor", name: "Mooring", slug: "mooring", spatialMode: "mooring", requiresVessel: true, fields: [],
};
const jane = { id: "u-jane", email: "jane@x.test", displayName: "Jane Boater", role: "user", status: "active", emailVerified: true };

function mount(route = "/admin/issue", issued?: (body: Record<string, unknown>) => void) {
  server.use(
    http.get("*/api/v1/admin/users", () => HttpResponse.json([jane])),
    http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak, mooring])),
    http.get("*/api/v1/map", () =>
      HttpResponse.json({
        settings: {},
        moorings: { type: "FeatureCollection", features: [
          { type: "Feature", geometry: null, properties: { id: "m-7", label: "Mooring 7", status: "available" } },
          { type: "Feature", geometry: null, properties: { id: "m-8", label: "Mooring 8", status: "assigned" } },
        ] },
      }),
    ),
    http.get("*/api/v1/vessel-types", () => HttpResponse.json([{ id: "vt", name: "Kayak", slug: "kayak", fields: [] }])),
    http.get("*/api/v1/admin/users/u-jane/vessels", () =>
      HttpResponse.json([{ id: "v-1", vesselTypeId: "vt", typeName: "Sailboat", name: "Sea Otter", lengthFt: 24, commercial: false, fieldValues: {} }]),
    ),
    http.get("*/api/v1/admin/permits/issue/quote", ({ request }) => {
      const t = new URL(request.url).searchParams.get("permitTypeId");
      return HttpResponse.json({ feeCents: 4000, suggestedPermitNumber: t === "t-kayak" ? "K-2" : "M-10" });
    }),
    http.post("*/api/v1/admin/permits/issue", async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      issued?.(body);
      return HttpResponse.json({
        applicationId: "a-1", permitId: "p-1", permitNumber: body.permitNumber, customerUserId: "u-new",
        newCustomer: !body.customerUserId, conditional: true, invoiceId: "inv-1", feeCents: 4000, payment: body.payment === "waive" ? "waived" : body.payment,
      });
    }),
  );
  return renderWithProviders(<IssuePermitPage />, { route, path: "/admin/issue" });
}

describe("IssuePermitPage", () => {
  it("signs up a walk-in in one view: new customer, permit, paid at the counter", async () => {
    let body: Record<string, unknown> = {};
    const { user } = mount("/admin/issue", (b) => (body = b));

    // No match for a typed email: the list offers a new customer with it.
    await user.type(await screen.findByLabelText("Search customers"), "wanda@x.test");
    await user.click(screen.getByRole("button", { name: "+ New customer: wanda@x.test" }));
    expect(screen.getByLabelText("Email")).toHaveValue("wanda@x.test");
    await user.type(screen.getByLabelText("Full name"), "Wanda Walker");

    // One click picks the type; the fee and the next number arrive on their own.
    await user.click(screen.getByRole("radio", { name: "Kayak rack" }));
    await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("K-2"));
    expect(screen.getByText("$40.00")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Sticker color"), "blue");

    // Paid now in cash is the default.
    await user.click(screen.getByRole("button", { name: "Issue permit · collect $40.00" }));
    await waitFor(() =>
      expect(body).toMatchObject({
        email: "wanda@x.test", name: "Wanda Walker", permitTypeId: "t-kayak", permitNumber: "K-2",
        payment: "paid", method: "cash", hmFieldValues: { "f-color": "blue" },
      }),
    );
    const done = await screen.findByRole("status", { name: "Permit issued" });
    expect(done).toHaveTextContent("Kayak rack #K-2 issued to Wanda Walker.");
    expect(done).toHaveTextContent("Paid $40.00.");
    expect(done).toHaveTextContent("We created their account");
    expect(within(done).getByRole("link", { name: "Open the permit" })).toHaveAttribute("href", "/admin/permits/K-2");
    expect(within(done).getByRole("link", { name: "Open the customer" })).toHaveAttribute("href", "/admin/users/u-new");
  });

  it("from a customer's page: their boat and an available mooring, invoiced to pay later", async () => {
    let body: Record<string, unknown> = {};
    const { user } = mount("/admin/issue?customer=u-jane", (b) => (body = b));

    expect(await screen.findByText("Jane Boater")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Mooring" }));
    // Only the available mooring is offered; the customer's saved boat is chosen already.
    const moorings = screen.getByLabelText("Mooring");
    expect(within(moorings).queryByRole("option", { name: "Mooring 8" })).toBeNull();
    await user.selectOptions(moorings, "m-7");
    await waitFor(() => expect(screen.getByLabelText("Boat")).toHaveValue("v-1"));
    await user.click(screen.getByRole("radio", { name: "Send an invoice" }));
    await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("M-10"));
    await user.click(screen.getByRole("button", { name: "Issue permit" }));

    await waitFor(() =>
      expect(body).toMatchObject({ customerUserId: "u-jane", mooringId: "m-7", vesselId: "v-1", payment: "invoice", permitNumber: "M-10" }),
    );
    expect(body.method).toBeUndefined();
    expect(await screen.findByRole("status", { name: "Permit issued" })).toHaveTextContent("Invoice for $40.00 emailed to the customer.");
  });

  it("shows the server's reason when it refuses", async () => {
    const { user } = mount("/admin/issue?customer=u-jane");
    server.use(
      http.post("*/api/v1/admin/permits/issue", () =>
        HttpResponse.json({ message: "That permit number is already used. Enter another.", field: "permitNumber" }, { status: 409 }),
      ),
    );
    await screen.findByText("Jane Boater");
    await user.click(screen.getByRole("radio", { name: "Kayak rack" }));
    await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("K-2"));
    await user.click(screen.getByRole("button", { name: /Issue permit/ }));
    expect(await screen.findByText("That permit number is already used. Enter another.")).toBeInTheDocument();
    // Still on the form, to fix it.
    expect(screen.getByLabelText("Permit number")).toBeInTheDocument();
  });
});
