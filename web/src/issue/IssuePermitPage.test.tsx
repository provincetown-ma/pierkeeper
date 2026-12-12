import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import IssuePermitPage from "./IssuePermitPage";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

// jsdom can't run MapLibre (convention #17): the map picker is stubbed; its choices are also in
// the lists beside it, which these tests use.
vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);

const kayak = {
  id: "t-kayak", name: "Kayak rack", slug: "kayak", priceCents: 4000, billingPeriod: "annual", spatialMode: "none",
  requiresVessel: false, pricingMode: "flat", minimumChargeCents: 0, waitlistMode: "none", capacityMode: "unlimited",
  soldOut: false, state: "open",
  fields: [{ id: "f-color", label: "Sticker color", type: "text", requirement: "optional", hmAssigned: true }],
  inventory: null,
};
const mooring = {
  ...kayak, id: "t-moor", name: "Mooring", slug: "mooring", spatialMode: "mooring", requiresVessel: true, fields: [],
};
// An inventory permit: Rack 1 has Slot 1 (taken) and Slot 2 (open).
const unit = (id: string, name: string, status: "open" | "taken", position: number) => ({
  id, parentId: "r1", rootId: "r1", kind: "unit", name, position, active: true, traits: {}, openCount: 0, totalCount: 0, status,
});
const slots = {
  ...kayak, id: "t-slot", name: "Kayak slot", slug: "kayak-slot", spatialMode: "inventory", fields: [],
  inventory: {
    traitDefs: [],
    nodes: [
      { id: "r1", parentId: null, rootId: "r1", kind: "group", name: "Rack 1", position: 0, active: true, traits: {}, openCount: 1, totalCount: 2 },
      unit("s1", "Slot 1", "taken", 0),
      unit("s2", "Slot 2", "open", 1),
    ],
  },
};
const jane = { id: "u-jane", email: "jane@x.test", displayName: "Jane Boater", role: "user", status: "active", emailVerified: true };

function mount(route = "/console/issue", issued?: (body: Record<string, unknown>) => void, extra: Parameters<typeof server.use> = []) {
  server.use(
    ...extra,
    http.get("*/api/v1/admin/users", () => HttpResponse.json([jane])),
    http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak, mooring, slots])),
    http.get("*/api/v1/map", () =>
      HttpResponse.json({
        settings: {},
        moorings: { type: "FeatureCollection", features: [
          { type: "Feature", geometry: { type: "Point", coordinates: [-70.18, 42.05] }, properties: { id: "m-7", label: "Mooring 7", status: "available" } },
          { type: "Feature", geometry: { type: "Point", coordinates: [-70.181, 42.051] }, properties: { id: "m-8", label: "Mooring 8", status: "assigned" } },
        ] },
      }),
    ),
    http.get("*/api/v1/vessel-types", () =>
      HttpResponse.json([
        { id: "vt", name: "Kayak", slug: "kayak", insuranceShow: "never", insuranceRequired: "optional", fields: [] },
      ]),
    ),
    http.get("*/api/v1/admin/users/:id/vessels", ({ params }) =>
      HttpResponse.json(
        params.id === "u-jane"
          ? [{ id: "v-1", vesselTypeId: "vt", typeName: "Sailboat", name: "Sea Otter", lengthFt: 24, commercial: false, fieldValues: {} }]
          : [],
      ),
    ),
    http.get("*/api/v1/admin/users/:id/insurance", () => HttpResponse.json([])),
    http.get("*/api/v1/admin/permits/issue/quote", ({ request }) => {
      const t = new URL(request.url).searchParams.get("permitTypeId");
      return HttpResponse.json({ feeCents: 4000, suggestedPermitNumber: t === "t-kayak" ? "K-2" : "M-10" });
    }),
    http.post("*/api/v1/admin/people", async ({ request }) => {
      const b = (await request.json()) as Record<string, string>;
      return HttpResponse.json({
        person: { id: "u-new", email: b.email ?? "", phone: b.phone ? `+1${b.phone.replace(/\D/g, "")}` : null, displayName: b.displayName, role: "user", status: "active", emailVerified: false },
        existingAccount: false,
      });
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
  return renderWithProviders(<IssuePermitPage />, { route, path: "/console/issue" });
}

it("validates a vessel preset, selects it instead of the first vessel and offers a safe return after issuance", async () => {
  let sent: Record<string, unknown> | undefined;
  const { user } = mount("/console/issue?customer=u-jane&vessel=v-2", (body) => { sent = body; }, [
    http.get("*/api/v1/admin/users/u-jane/vessels", () => HttpResponse.json([
      { id: "v-1", typeName: "Sailboat", name: "First vessel", lengthFt: 24 },
      { id: "v-2", typeName: "Sailboat", name: "Selected vessel", lengthFt: 26 },
    ])),
  ]);
  expect(await screen.findByRole("link", { name: "← Back to vessel" })).toHaveAttribute("href", "/console/vessels/v-2");
  await user.click(await screen.findByRole("radio", { name: "Mooring" }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Boat" })).toHaveValue("v-2"));
  await user.selectOptions(screen.getByRole("combobox", { name: "Existing mooring" }), "m-7");
  await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("M-10"));
  await user.click(screen.getByRole("button", { name: "Issue permit · collect $40.00" }));
  await waitFor(() => expect(sent?.vesselId).toBe("v-2"));
  expect(await screen.findByRole("link", { name: "Back to vessel" })).toHaveAttribute("href", "/console/vessels/v-2");
});

it("refuses a missing or wrong-owner preset without silently selecting the first vessel", async () => {
  let writes = 0;
  const { user } = mount("/console/issue?customer=u-jane&vessel=foreign-vessel", () => { writes++; });
  expect(await screen.findByRole("alert")).toHaveTextContent("The linked vessel is unavailable for this customer. Choose a vessel.");
  await user.click(await screen.findByRole("radio", { name: "Mooring" }));
  expect(screen.getByRole("combobox", { name: "Boat" })).toHaveValue("");
  expect(screen.queryByRole("link", { name: /Back to vessel/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Issue permit/ })).toBeDisabled();
  expect(writes).toBe(0);
  await user.click(screen.getByRole("button", { name: "Clear vessel preset" }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Boat" })).toHaveValue("v-1"));
});

describe("IssuePermitPage", () => {
  it("signs up a walk-in in one view: new customer, permit, paid at the counter", async () => {
    let body: Record<string, unknown> = {};
    const { user } = mount("/console/issue", (b) => (body = b));

    // No match for a typed email: the list offers a new customer with it.
    await user.type(await screen.findByLabelText("Search customers"), "wanda@x.test");
    await user.click(screen.getByRole("button", { name: "+ New customer: wanda@x.test" }));
    // The shared New person form opens inside this form, with the typed email filled in.
    expect(screen.getByLabelText("Email")).toHaveValue("wanda@x.test");
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    expect(screen.queryByLabelText("May buy on account")).toBeNull();
    await user.type(screen.getByLabelText("Name"), "Wanda Walker");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    // The new person is the chosen customer; the old inputs are gone.
    expect(await screen.findByText("Wanda Walker")).toBeInTheDocument();
    expect(screen.queryByLabelText("Email")).toBeNull();

    // One click picks the type; the fee and the next number arrive on their own.
    await user.click(await screen.findByRole("radio", { name: "Kayak rack" }));
    await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("K-2"));
    expect(screen.getByText("$40.00")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Sticker color"), "blue");

    // Paid now in cash is the default.
    await user.click(screen.getByRole("button", { name: "Issue permit · collect $40.00" }));
    await waitFor(() =>
      expect(body).toMatchObject({
        customerUserId: "u-new", permitTypeId: "t-kayak", permitNumber: "K-2",
        payment: "paid", method: "cash", hmFieldValues: { "f-color": "blue" },
      }),
    );
    const done = await screen.findByRole("status", { name: "Permit issued" });
    expect(done).toHaveTextContent("Kayak rack #K-2 issued to Wanda Walker.");
    expect(done).toHaveTextContent("Paid $40.00.");
    expect(done).toHaveTextContent("The permit was emailed to them.");
    expect(within(done).getByRole("link", { name: "Open the permit" })).toHaveAttribute("href", "/console/permits/K-2");
    expect(within(done).getByRole("link", { name: "Open the customer" })).toHaveAttribute("href", "/console/users/u-new");
  });

  it("issues to a person with only a phone: no email goes out and the result says so", async () => {
    let body: Record<string, unknown> = {};
    const { user } = mount("/console/issue", (b) => (body = b));
    await user.type(await screen.findByLabelText("Search customers"), "508-555-0142");
    await user.click(screen.getByRole("button", { name: "+ New customer: 508-555-0142" }));
    expect(screen.getByLabelText("Phone")).toHaveValue("508-555-0142");
    await user.type(screen.getByLabelText("Name"), "Pat Phone");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByText("Pat Phone")).toBeInTheDocument();
    expect(screen.getByText("(508) 555-0142")).toBeInTheDocument();

    await user.click(await screen.findByRole("radio", { name: "Kayak rack" }));
    await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("K-2"));
    // "Pay online now" emails the invoice: it is not offered to a customer with no email.
    expect(await screen.findByText('This customer has no email, so "Pay online now" is not offered.')).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Pay online now" })).toBeNull();
    expect(screen.getByRole("radio", { name: "Paid now" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: /^Issue permit · collect/ }));
    await waitFor(() => expect(body).toMatchObject({ customerUserId: "u-new", payment: "paid" }));
    expect(body.email).toBeUndefined();

    const done = await screen.findByRole("status", { name: "Permit issued" });
    expect(done).toHaveTextContent("issued to Pat Phone.");
    expect(done).toHaveTextContent("No email was sent. The customer has no email address.");
    expect(done).not.toHaveTextContent("emailed");
    expect(done).not.toHaveTextContent("We created their account");
    expect(screen.queryByRole("button", { name: "Resend the invoice email" })).toBeNull();
  });

  it("from a customer's page: their boat and an available mooring, paid online while the harbormaster watches", async () => {
    let body: Record<string, unknown> = {};
    let invoiceStatus = "open";
    server.use(
      http.get("*/api/v1/invoices/inv-1", () =>
        HttpResponse.json({ id: "inv-1", reference: "2026-0001", status: invoiceStatus, memo: "", issuedAt: "2026-09-01T00:00:00Z", totalCents: 4000, balanceCents: invoiceStatus === "open" ? 4000 : 0, payments: [] }),
      ),
    );
    const { user } = mount("/console/issue?customer=u-jane", (b) => (body = b));

    expect(await screen.findByText("Jane Boater")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "← Back to person" })).toHaveAttribute("href", "/console/users/u-jane");
    await user.click(await screen.findByRole("radio", { name: "Mooring" }));
    // Only the available mooring is offered; the customer's saved boat is chosen already.
    const moorings = screen.getByLabelText("Existing mooring");
    expect(within(moorings).queryByRole("option", { name: "Mooring 8" })).toBeNull();
    await user.selectOptions(moorings, "m-7");
    await waitFor(() => expect(screen.getByLabelText("Boat")).toHaveValue("v-1"));
    await user.click(await screen.findByRole("radio", { name: "Pay online now" }));
    await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("M-10"));
    await user.click(screen.getByRole("button", { name: "Issue permit" }));

    await waitFor(() =>
      expect(body).toMatchObject({ customerUserId: "u-jane", mooringId: "m-7", vesselId: "v-1", payment: "invoice", permitNumber: "M-10" }),
    );
    expect(body.method).toBeUndefined();
    expect(await screen.findByRole("status", { name: "Permit issued" })).toHaveTextContent("Invoice for $40.00 emailed to the customer.");
    // The harbormaster sees the payment arrive while the customer pays on their phone.
    expect(await screen.findByText("Waiting for payment of $40.00…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resend the invoice email" })).toBeInTheDocument();
    invoiceStatus = "paid";
    expect(await screen.findByText("Paid ✓ $40.00.", {}, { timeout: 8000 })).toBeInTheDocument();
  }, 15000);

  it("places a NEW mooring on the map instead of an existing one", async () => {
    const { user } = mount("/console/issue?customer=u-jane");
    await screen.findByText("Jane Boater");
    await user.click(await screen.findByRole("radio", { name: "Mooring" }));
    await user.click(await screen.findByRole("radio", { name: "New location" }));
    expect(screen.getByLabelText("Map: click where the new one goes")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Placement" })).toHaveTextContent("Click the map where the new mooring goes");
    expect(screen.queryByLabelText("Existing mooring")).toBeNull();
  });

  it("shows the server's reason when it refuses and clears inline errors on edit", async () => {
    const { user } = mount("/console/issue?customer=u-jane");
    let step = 0;
    server.use(
      http.post("*/api/v1/admin/permits/issue", () => {
        step++;
        if (step === 1) {
          return HttpResponse.json({ message: "That permit number is already used. Enter another.", field: "permitNumber" }, { status: 409 });
        }
        return HttpResponse.json({ message: "Fill in Sticker color.", field: "hm.f-color" }, { status: 400 });
      }),
    );
    await screen.findByText("Jane Boater");
    await user.click(await screen.findByRole("radio", { name: "Kayak rack" }));
    const permitInput = screen.getByLabelText("Permit number");
    await waitFor(() => expect(permitInput).toHaveValue("K-2"));
    await user.click(screen.getByRole("button", { name: /Issue permit/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That permit number is already used. Enter another.");
    expect(permitInput.className).toContain("border-red-500");

    // Typing a new permit number clears the inline error.
    await user.type(permitInput, "3");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(permitInput.className).not.toContain("border-red-500");

    // Refusal on a PermitChoice field highlights that field and clears when edited.
    const colorInput = screen.getByLabelText(/^Sticker color/);
    await user.click(screen.getByRole("button", { name: /Issue permit/ }));
    await waitFor(() => expect(colorInput.closest("label")).toHaveTextContent("Fill in Sticker color."));
    expect(colorInput.className).toContain("border-red-400");
    await user.type(colorInput, "Blue");
    await waitFor(() => expect(colorInput.closest("label")).not.toHaveTextContent("Fill in Sticker color."));
    expect(colorInput.className).not.toContain("border-red-400");
  });

  it("picks a spot from the inventory tree: a taken one cannot be chosen", async () => {
    let body: Record<string, unknown> = {};
    const { user } = mount("/console/issue?customer=u-jane", (b) => (body = b));
    await screen.findByText("Jane Boater");
    await user.click(await screen.findByRole("radio", { name: "Kayak slot" }));
    await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("M-10"));
    expect(screen.getByRole("button", { name: /Issue permit/ })).toBeDisabled();

    const spot = screen.getByRole("group", { name: "Spot" });
    const slot1 = within(spot).getAllByRole("listitem").find((r) => within(r).queryByText("Slot 1"))!;
    expect(within(slot1).getByText("Taken")).toBeInTheDocument();
    expect(within(slot1).queryByRole("radio")).toBeNull();
    await user.click(within(spot).getByRole("radio", { name: "Slot 2" }));
    expect(screen.getByLabelText("Chosen spot")).toHaveTextContent("Rack 1 › Slot 2");

    await user.click(screen.getByRole("button", { name: /Issue permit/ }));
    await waitFor(() => expect(body).toMatchObject({ customerUserId: "u-jane", permitTypeId: "t-slot", inventoryUnitId: "s2" }));
  });

  it("marks the spot when the server says it was just taken", async () => {
    const { user } = mount("/console/issue?customer=u-jane");
    // After the refusal the apply read says Slot 2 is taken.
    let taken = false;
    const takenSlots = { ...slots, inventory: { ...slots.inventory, nodes: slots.inventory.nodes.map((n) => (n.id === "s2" ? { ...n, status: "taken" } : n)) } };
    server.use(
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak, mooring, taken ? takenSlots : slots])),
      http.post("*/api/v1/admin/permits/issue", () => {
        taken = true;
        return HttpResponse.json({ message: "That spot was just taken. Choose another.", field: "inventoryUnitId" }, { status: 409 });
      }),
    );
    await screen.findByText("Jane Boater");
    await user.click(await screen.findByRole("radio", { name: "Kayak slot" }));
    await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("M-10"));
    await user.click(await screen.findByRole("radio", { name: "Slot 2" }));
    await user.click(screen.getByRole("button", { name: /Issue permit/ }));
    const spot = screen.getByRole("group", { name: "Spot" });
    expect(await within(spot.parentElement!).findByRole("alert")).toHaveTextContent("That spot was just taken. Choose another.");
    expect(spot.className).toContain("ring-red-400");
    // The types are read again: Slot 2 now shows as taken, and the mark stays.
    await waitFor(() => {
      const slot2 = within(screen.getByRole("group", { name: "Spot" })).getAllByRole("listitem").find((r) => within(r).queryByText("Slot 2"))!;
      expect(within(slot2).getByText("Taken")).toBeInTheDocument();
    });
    expect(screen.getByRole("group", { name: "Spot" }).className).toContain("ring-red-400");
    expect(screen.getByRole("button", { name: /Issue permit/ })).toBeDisabled();
  });

  it("displays permit type standardConditions, sends specialConditions on issue, and validates length", async () => {
    let body: Record<string, unknown> = {};
    const kayakWithStd = { ...kayak, standardConditions: "Display sticker on port side." };
    const { user } = mount("/console/issue?customer=u-jane", (b) => (body = b), [
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayakWithStd, mooring, slots])),
    ]);
    await screen.findByText("Jane Boater");
    await user.click(await screen.findByRole("radio", { name: "Kayak rack" }));
    await waitFor(() => expect(screen.getByLabelText("Permit number")).toHaveValue("K-2"));

    // Standard conditions appear cleanly on the chosen permit type.
    expect(screen.getByText("Standard conditions")).toBeInTheDocument();
    expect(screen.getByText("Display sticker on port side.")).toBeInTheDocument();

    // Too long specialConditions shows inline error and does not issue.
    const spec = screen.getByLabelText(/special conditions/i);
    await user.click(spec);
    await user.paste("x".repeat(5001));
    await user.click(screen.getByRole("button", { name: /Issue permit/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Special conditions must be 5000 characters or fewer.");
    expect(body.specialConditions).toBeUndefined();

    // Valid specialConditions sends in POST /admin/permits/issue and clears on "Another permit".
    await user.clear(spec);
    await user.type(spec, "Bow in only.");
    await user.click(screen.getByRole("button", { name: /Issue permit/ }));
    await waitFor(() => expect(body.specialConditions).toBe("Bow in only."));
    const done = await screen.findByRole("status", { name: "Permit issued" });
    await user.click(within(done).getByRole("button", { name: /Another permit/i }));
    await user.click(await screen.findByRole("radio", { name: "Kayak rack" }));
    expect((screen.getByLabelText(/special conditions/i) as HTMLTextAreaElement).value).toBe("");
  });

  it("adds a vessel via embedded VesselForm with type fields and insurance checks, selects it, and issues the permit without nested forms", async () => {
    const powerboat = {
      id: "vt-power",
      name: "Powerboat",
      slug: "powerboat",
      insuranceShow: "always",
      insuranceRequired: "required_if_commercial",
      fields: [
        { key: "registration_number", label: "Registration #", type: "text", show: "always", requirement: "required_to_submit" },
        { key: "captain", label: "Captain", type: "text", show: "commercial", requirement: "required_to_submit" },
      ],
    };
    const perFootMooring = { ...mooring, pricingMode: "per_foot", priceCents: 1000 };
    const createdVessel = {
      id: "v-new",
      vesselTypeId: "vt-power",
      typeName: "Powerboat",
      name: "Harbor Hawk",
      lengthFt: 30,
      commercial: true,
      insurancePolicyId: "pol-1",
      fieldValues: { registration_number: "MA-99", captain: "Jane" },
    };
    let vessels = [
      { id: "v-1", vesselTypeId: "vt-power", typeName: "Powerboat", name: "Sea Otter", lengthFt: 24, commercial: false, fieldValues: {} },
    ];
    let vesselPostBody: Record<string, unknown> | undefined;
    let issueBody: Record<string, unknown> | undefined;

    const { user } = mount("/console/issue?customer=u-jane", (b) => { issueBody = b; }, [
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak, perFootMooring])),
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([powerboat])),
      http.get("*/api/v1/admin/users/u-jane/vessels", () => HttpResponse.json(vessels)),
      http.get("*/api/v1/admin/users/u-jane/insurance", () =>
        HttpResponse.json([{ id: "pol-1", insuredName: "Jane Commercial Policy" }]),
      ),
      http.get("*/api/v1/admin/permits/issue/quote", ({ request }) => {
        const loa = Number(new URL(request.url).searchParams.get("loaFt") ?? 0);
        return HttpResponse.json({ feeCents: loa > 0 ? loa * 1000 : 0, suggestedPermitNumber: "M-11" });
      }),
      http.post("*/api/v1/admin/vessels", async ({ request }) => {
        vesselPostBody = (await request.json()) as Record<string, unknown>;
        vessels = [...vessels, createdVessel];
        return HttpResponse.json(createdVessel);
      }),
    ]);

    expect(await screen.findByText("Jane Boater")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "← Back to person" })).toHaveAttribute("href", "/console/users/u-jane");
    await user.click(await screen.findByRole("radio", { name: "Mooring" }));
    await user.selectOptions(screen.getByLabelText("Existing mooring"), "m-7");
    expect(screen.queryByLabelText("Boat name")).toBeNull();
    expect(screen.queryByRole("option", { name: "Another boat…" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Add a vessel" }));
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    expect(screen.getByLabelText(/Registration #/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Issue permit/ })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: /Used commercially/i }));
    expect(await screen.findByLabelText(/Captain/)).toBeInTheDocument();

    // Missing required fields and insurance shows inline validation inside VesselForm.
    await user.click(screen.getByRole("button", { name: "Add vessel" }));
    expect(await screen.findByText("An insurance policy is required for this vessel.")).toBeInTheDocument();
    expect(vesselPostBody).toBeUndefined();

    await user.type(screen.getByLabelText("Name", { exact: true }), "Harbor Hawk");
    await user.type(screen.getByLabelText(/Length \(ft\)/), "30");
    await user.type(screen.getByLabelText(/Registration #/), "MA-99");
    await user.type(screen.getByLabelText(/Captain/), "Jane");
    await user.selectOptions(screen.getByRole("combobox", { name: /Insurance policy/i }), "pol-1");

    await user.click(screen.getByRole("button", { name: "Add vessel" }));
    await waitFor(() =>
      expect(vesselPostBody).toMatchObject({
        customerUserId: "u-jane",
        vesselTypeId: "vt-power",
        name: "Harbor Hawk",
        lengthFt: 30,
        commercial: true,
        insurancePolicyId: "pol-1",
        fieldValues: { registration_number: "MA-99", captain: "Jane" },
      }),
    );

    // Inline VesselForm closes, customerVessels reloads, and the new vessel is selected.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Add vessel" })).toBeNull());
    expect(screen.getByRole("combobox", { name: "Boat" })).toHaveValue("v-new");
    expect(await screen.findByText("$300.00")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Issue permit · collect $300.00" }));
    await waitFor(() =>
      expect(issueBody).toMatchObject({
        customerUserId: "u-jane",
        permitTypeId: "t-moor",
        mooringId: "m-7",
        vesselId: "v-new",
      }),
    );
    expect(issueBody?.vesselName).toBeUndefined();
    expect(issueBody?.vesselType).toBeUndefined();
    expect(issueBody?.vesselLoaFt).toBeUndefined();
  });

  it("displays server ErrorResponse { message, field } errors inline in VesselForm and supports cancel", async () => {
    const powerboat = {
      id: "vt-power",
      name: "Powerboat",
      slug: "powerboat",
      insuranceShow: "never",
      insuranceRequired: "optional",
      fields: [{ key: "registration_number", label: "Registration #", type: "text", show: "always", requirement: "optional" }],
    };
    const { user } = mount("/console/issue?customer=u-jane", undefined, [
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([powerboat])),
      http.post("*/api/v1/admin/vessels", () =>
        HttpResponse.json({ message: "Registration is invalid.", field: "field.registration_number" }, { status: 400 }),
      ),
    ]);

    expect(await screen.findByText("Jane Boater")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "← Back to person" })).toHaveAttribute("href", "/console/users/u-jane");
    await user.click(await screen.findByRole("radio", { name: "Mooring" }));
    await user.click(screen.getByRole("button", { name: "Add a vessel" }));

    await user.type(screen.getByLabelText("Name", { exact: true }), "Bad Reg");
    await user.type(screen.getByLabelText(/Length \(ft\)/), "22");
    await user.type(screen.getByLabelText(/Registration #/), "BAD");
    await user.click(screen.getByRole("button", { name: "Add vessel" }));

    await waitFor(() => expect(screen.getByLabelText(/Registration #/)).toHaveClass("border-red-400"));
    expect(screen.getByLabelText(/Registration #/).closest("label")).toHaveTextContent("Registration is invalid.");
    expect(screen.getByLabelText(/Registration #/)).toHaveValue("BAD");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Add vessel" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Boat" })).toHaveValue("v-1");
  });

  it("closes VesselForm and reloads vessels and insurance when switching customers", async () => {
    const sam = { id: "u-sam", email: "sam@x.test", displayName: "Sam Other", role: "user", status: "active", emailVerified: true };
    const { user } = mount("/console/issue?customer=u-jane", undefined, [
      http.get("*/api/v1/admin/users", () => HttpResponse.json([jane, sam])),
      http.get("*/api/v1/admin/users/:id/vessels", ({ params }) =>
        HttpResponse.json(
          params.id === "u-jane"
            ? [{ id: "v-1", vesselTypeId: "vt", typeName: "Kayak", name: "Jane Kayak", lengthFt: 12, commercial: false, fieldValues: {} }]
            : [{ id: "v-2", vesselTypeId: "vt", typeName: "Kayak", name: "Sam Kayak", lengthFt: 14, commercial: false, fieldValues: {} }],
        ),
      ),
    ]);

    expect(await screen.findByText("Jane Boater")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "← Back to person" })).toHaveAttribute("href", "/console/users/u-jane");
    await user.click(await screen.findByRole("radio", { name: "Mooring" }));
    await user.click(screen.getByRole("button", { name: "Add a vessel" }));
    expect(screen.getByRole("button", { name: "Add vessel" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Change" }));
    await user.type(await screen.findByLabelText("Search customers"), "Sam");
    await user.click(screen.getByRole("option", { name: /Sam Other/ }));

    expect(await screen.findByText("Sam Other")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add vessel" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Boat" })).toHaveValue("v-2"));
  });

  it("allows adding a first vessel for a customer with no saved vessels and retries failed insurance loads", async () => {
    const sam = { id: "u-sam", email: "sam@x.test", displayName: "Sam New", role: "user", status: "active", emailVerified: true };
    const kayakType = { id: "vt", name: "Kayak", slug: "kayak", insuranceShow: "always", insuranceRequired: "optional", fields: [] };
    let samVessels: Array<Record<string, unknown>> = [];
    let insuranceFails = true;
    let issueBody: Record<string, unknown> | undefined;

    const { user } = mount("/console/issue?customer=u-sam", (b) => { issueBody = b; }, [
      http.get("*/api/v1/admin/users", () => HttpResponse.json([jane, sam])),
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([kayakType])),
      http.get("*/api/v1/admin/users/u-sam/vessels", () => HttpResponse.json(samVessels)),
      http.get("*/api/v1/admin/users/u-sam/insurance", () =>
        insuranceFails
          ? HttpResponse.json({ message: "Insurance unavailable." }, { status: 500 })
          : HttpResponse.json([{ id: "pol-sam", insuredName: "Sam Policy" }]),
      ),
      http.post("*/api/v1/admin/vessels", () => {
        const created = { id: "v-sam-1", vesselTypeId: "vt", typeName: "Kayak", name: "Blue Kayak", lengthFt: 12, commercial: false, fieldValues: {} };
        samVessels = [created];
        return HttpResponse.json(created);
      }),
    ]);

    expect(await screen.findByText("Sam New")).toBeInTheDocument();
    await user.click(await screen.findByRole("radio", { name: "Mooring" }));
    await user.selectOptions(screen.getByLabelText("Existing mooring"), "m-7");
    expect(screen.getByText("This customer has no saved vessels yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Issue permit/ })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Add a vessel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Insurance unavailable.");

    insuranceFails = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("option", { name: "Sam Policy" })).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    await user.type(screen.getByLabelText("Name", { exact: true }), "Blue Kayak");
    await user.type(screen.getByLabelText(/Length \(ft\)/), "12");
    await user.click(screen.getByRole("button", { name: "Add vessel" }));

    await waitFor(() => expect(screen.getByRole("combobox", { name: "Boat" })).toHaveValue("v-sam-1"));
    await user.click(screen.getByRole("button", { name: /Issue permit/ }));
    await waitFor(() => expect(issueBody?.vesselId).toBe("v-sam-1"));
  });
});
