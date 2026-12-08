import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminPermitTypes from "./AdminPermitTypes";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// A minimal valid PermitType (server read shape) for the list fixture.
const aPermitType = {
  id: "1",
  name: "Kayak rack",
  slug: "kayak-rack",
  description: "",
  priceCents: 12000,
  glCode: "4200-KAYAK",
  glCodeId: "gl-1",
  active: true,
  billingPeriod: "annual",
  spatialMode: "none",
  waitlistMode: "none",
  capacityMode: "unlimited",
  capacity: 0,
  waitlistAutoOffer: false,
  expirationMode: "billing_period",
  expirationIntervalMonths: 0,
  renewable: false,
  renewalGraceDays: 0,
  sold: 0,
  waitlistCount: 0,
  fields: [],
  inventoryNodeIds: [],
};

// The page reads GET /map (useMapData) for the area editor; answer it so MSW
// reports no unhandled requests.
const mapHandler = http.get("*/api/v1/map", () => HttpResponse.json({ settings: {} }));

// The GL-code registry the GLCodeSelect combobox loads + its find-or-create POST.
const glHandlers = [
  http.get("*/api/v1/admin/gl-codes", () =>
    HttpResponse.json([{ id: "gl-1", code: "4200-KAYAK", description: "Kayak fees", active: true }]),
  ),
  http.post("*/api/v1/admin/gl-codes", async ({ request }) => {
    const body = (await request.json()) as { code: string };
    return HttpResponse.json({ id: "gl-new", code: body.code, description: "", active: true });
  }),
];

// One inventory tree: Town Beach > Rack 1 > Slot 1 (held) + Slot 2 (open).
const invNode = (p: Record<string, unknown>) => ({
  parentId: null, rootId: "beach", kind: "unit", position: 0, active: true, traits: {},
  openCount: 0, totalCount: 0, ...p,
});
const beachTree = {
  root: invNode({ id: "beach", kind: "group", name: "Town Beach", openCount: 1, totalCount: 2 }),
  traitDefs: [],
  linkedTypes: [],
  nodes: [
    invNode({ id: "beach", kind: "group", name: "Town Beach", openCount: 1, totalCount: 2 }),
    invNode({ id: "r1", parentId: "beach", kind: "group", name: "Rack 1", openCount: 1, totalCount: 2 }),
    invNode({ id: "s1", parentId: "r1", name: "Slot 1", status: "taken", holder: { permitId: "p1", permitNumber: "K-1", name: "Ann Holder" } }),
    invNode({ id: "s2", parentId: "r1", name: "Slot 2", status: "open", openCount: 1, totalCount: 1 }),
  ],
};
const inventoryHandlers = [
  http.get("*/api/v1/admin/inventory", () =>
    HttpResponse.json([{ id: "beach", name: "Town Beach", active: true, openCount: 1, totalCount: 2 }])),
  http.get("*/api/v1/admin/inventory/beach", () => HttpResponse.json(beachTree)),
];

// Mount both the list and detail routes so cross-route navigation (row-click open,
// save → return-to-list) works in a single render.
const detailRoutes = [
  { path: "/console/permit-types", element: <AdminPermitTypes /> },
  { path: "/console/permit-types/:slug", element: <AdminPermitTypes /> },
];

// Fill the three required identity inputs with valid values. The GL code goes through
// the find-or-create combobox: type an unknown code, click its Create row.
async function fillRequired(user: ReturnType<typeof renderWithProviders>["user"]) {
  await user.type(document.getElementById("pt-name") as HTMLInputElement, "Dock slip");
  await user.type(document.getElementById("pt-glCode") as HTMLInputElement, "4300-DOCK");
  await user.click(await screen.findByRole("button", { name: /create "4300-DOCK"/i }));
  await user.type(document.getElementById("pt-priceDollars") as HTMLInputElement, "150");
}

describe("AdminPermitTypes", () => {
  it("opens the editor when a row is clicked", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () =>
        HttpResponse.json(aPermitType),
      ),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: detailRoutes,
    });

    // The list row renders. Click it (the whole row is a RowLink).
    await user.click(await screen.findByText("Kayak rack"));

    // The editor opens: the form's Name field is populated with the type's name.
    await screen.findByRole("heading", { name: /^edit permit$/i });
    expect((document.getElementById("pt-name") as HTMLInputElement).value).toBe("Kayak rack");
  });

  it("lists an inventory type with its place-group count", async () => {
    const rack = { ...aPermitType, spatialMode: "inventory", capacityMode: "inventory", inventoryNodeIds: ["beach"] };
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([rack])),
      mapHandler,
      ...glHandlers,
    );
    renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    expect(await screen.findByText(/sells 1 location$/)).toBeInTheDocument();
  });

  it("sells a new type from a checked inventory node", async () => {
    let posted: { spatialMode?: string; inventoryNodeIds?: string[]; capacityMode?: string } | undefined;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        posted = (await request.json()) as typeof posted;
        return HttpResponse.json(aPermitType);
      }),
      mapHandler,
      ...glHandlers,
      ...inventoryHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("radio", { name: "Locations and spots" }));

    // The tree loads. The builder asks for no quantity: each place says how many permits it holds.
    await user.click(await screen.findByRole("checkbox", { name: "Town Beach" }));
    expect(screen.getByText(/The locations set the quantity/)).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Fixed number" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Unlimited" })).not.toBeInTheDocument();
    // A node under a checked node is sold already: it shows checked and locked.
    expect(screen.getByRole("checkbox", { name: "Rack 1" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Rack 1" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /^create permit$/i }));
    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
    expect(posted?.spatialMode).toBe("inventory");
    expect(posted?.capacityMode).toBe("inventory");
    expect(posted?.inventoryNodeIds).toEqual(["beach"]);
  });

  it("shows the server's field error when no place is checked", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", () =>
        HttpResponse.json(
          { message: "Choose at least one place from the inventory.", field: "inventoryNodeIds" },
          { status: 400 },
        )),
      mapHandler,
      ...glHandlers,
      ...inventoryHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("radio", { name: "Locations and spots" }));
    await screen.findByRole("checkbox", { name: "Town Beach" });
    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(await screen.findByText("Choose at least one place from the inventory.")).toBeInTheDocument();
    expect(document.getElementById("pt-inventoryNodeIds")).toHaveClass("border-red-400");
  });

  it("warns that held permits stay valid when a saved node is unchecked", async () => {
    const rack = { ...aPermitType, spatialMode: "inventory", capacityMode: "inventory", inventoryNodeIds: ["r1"] };
    let put: { inventoryNodeIds?: string[] } | undefined;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([rack])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(rack)),
      http.put("*/api/v1/admin/permit-types/1", async ({ request }) => {
        put = (await request.json()) as typeof put;
        return HttpResponse.json(rack);
      }),
      mapHandler,
      ...glHandlers,
      ...inventoryHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByText("Kayak rack"));
    const r1 = await screen.findByRole("checkbox", { name: "Rack 1" });
    expect(r1).toBeChecked();
    expect(screen.queryByText(/stay valid|stays valid/)).toBeNull();

    await user.click(r1);
    expect(screen.getByText("1 spot under Rack 1 is held by an active permit. It stays valid; this permit stops selling the rest.")).toBeInTheDocument();

    // Checking the whole beach sells Rack 1 again, so the warning goes.
    await user.click(screen.getByRole("checkbox", { name: "Town Beach" }));
    expect(screen.queryByText(/stays valid|stay valid/)).toBeNull();

    await user.click(screen.getByRole("button", { name: /save changes/i }));
    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
    expect(put?.inventoryNodeIds).toEqual(["beach"]);
  });

  it("lists a saved place that no longer exists and removes it", async () => {
    const rack = { ...aPermitType, spatialMode: "inventory", capacityMode: "inventory", inventoryNodeIds: ["r1", "gone"] };
    let put: { inventoryNodeIds?: string[] } | undefined;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([rack])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(rack)),
      http.put("*/api/v1/admin/permit-types/1", async ({ request }) => {
        put = (await request.json()) as typeof put;
        return HttpResponse.json(rack);
      }),
      mapHandler,
      ...glHandlers,
      ...inventoryHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByText("Kayak rack"));
    expect(await screen.findByText("A location that no longer exists")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByText("A location that no longer exists")).toBeNull();

    await user.click(screen.getByRole("button", { name: /save changes/i }));
    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
    expect(put?.inventoryNodeIds).toEqual(["r1"]);
  });

  it("keeps a New form that was opened before the list arrived", async () => {
    // The list answers only after "New permit" is clicked. Its arrival re-runs the
    // URL effect, which once closed the new form.
    let answer!: () => void;
    let served = false;
    const listed = new Promise<void>((r) => (answer = r));
    server.use(
      http.get("*/api/v1/admin/permit-types", async () => {
        await listed;
        served = true;
        return HttpResponse.json([aPermitType]);
      }),
      mapHandler,
      ...glHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    expect(await screen.findByRole("heading", { name: "New permit" })).toBeInTheDocument();
    answer();
    await waitFor(() => expect(served).toBe(true));
    await new Promise((r) => setTimeout(r, 50)); // let the list render and its effects run
    expect(screen.getByRole("heading", { name: "New permit" })).toBeInTheDocument();
  });

  it("returns to the list and flashes success when a permit type saves", async () => {
    let postedGL: string | undefined;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        postedGL = ((await request.json()) as { glCodeId?: string }).glCodeId;
        return HttpResponse.json({ ...aPermitType, id: "2", slug: "dock-slip" }, { status: 200 });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: detailRoutes,
    });

    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    // Success flash.
    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();

    // The body carried the registry id the combobox's Create row minted.
    expect(postedGL).toBe("gl-new");

    // Editor closed, list view shown: the "New permit" button reappears and
    // the form (the Name input) is gone.
    expect(await screen.findByRole("button", { name: /^new permit$/i })).toBeInTheDocument();
    expect(document.getElementById("pt-name")).toBeNull();
  });

  it("shows field-level validation for an invalid slug", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: detailRoutes,
    });

    // List content renders.
    await screen.findByText("Kayak rack");

    // Open the builder.
    await user.click(screen.getByRole("button", { name: /^new permit$/i }));

    // Valid required fields, but a syntactically invalid slug → a custom (not
    // native-required) validation failure the handler owns.
    await fillRequired(user);
    await user.type(document.getElementById("pt-slug") as HTMLInputElement, "Bad Slug!");

    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(
      await screen.findByText("Use lowercase letters, numbers, and hyphens."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Please fix the highlighted fields.")).toBeInTheDocument();
  });

  it("shows the built-in mooring type with a badge, no delete, and a locked spatial note", async () => {
    const mooringType = {
      ...aPermitType,
      id: "m1",
      name: "Mooring permit",
      slug: "mooring-permit",
      spatialMode: "mooring",
    };
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([mooringType])),
      http.get("*/api/v1/admin/permit-types/by-slug/mooring-permit", () =>
        HttpResponse.json(mooringType),
      ),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: detailRoutes,
    });

    // List row shows the built-in badge and no delete button.
    await screen.findByText("Mooring permit");
    expect(screen.getByText(/Built-in · placed on the harbor map/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^delete$/i })).toBeNull();

    // Open the builder: the spatial section is locked (no none/area radios), with a note.
    await user.click(screen.getByText("Mooring permit"));
    await screen.findByRole("heading", { name: /^edit permit$/i });
    expect(
      screen.getByText(/Built-in mooring permit — moorings are placed on the harbor map/i),
    ).toBeInTheDocument();
    // The none/area radios are NOT rendered for the locked mooring type.
    expect(screen.queryByText("Anywhere in town")).toBeNull();
    expect(screen.queryByText("Individual spots")).toBeNull();
    // But identity stays editable.
    expect((document.getElementById("pt-name") as HTMLInputElement).value).toBe("Mooring permit");
  });

  it("round-trips the 'Assigned by harbormaster' checkbox on a custom field", async () => {
    let posted: { fields?: { label: string; hmAssigned?: boolean }[] } | null = null;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        posted = (await request.json()) as typeof posted;
        return HttpResponse.json({ ...aPermitType, id: "9", slug: "dock-slip" }, { status: 200 });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: detailRoutes,
    });

    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);

    // Add a custom field and flag it HM-assigned.
    await user.click(screen.getByRole("button", { name: /add field/i }));
    await user.type(document.getElementById("pt-field-0-label") as HTMLInputElement, "Sticker color");
    const hmCheckbox = screen.getByLabelText(/assigned by harbormaster/i);
    await user.click(hmCheckbox);
    // The helper text appears once checked.
    expect(
      screen.getByText(/the harbormaster fills this when granting/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
    expect(posted).not.toBeNull();
    expect(posted!.fields).toEqual([
      expect.objectContaining({ label: "Sticker color", hmAssigned: true }),
    ]);
  });

  it("shows an inline slug error on a 409 conflict", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", () => new HttpResponse(null, { status: 409 })),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: detailRoutes,
    });

    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(
      await screen.findByText("That link is already taken — pick another."),
    ).toBeInTheDocument();
  });

  it("round-trips an interval expiration (N years → months) with renewal + grace days", async () => {
    let posted: {
      expirationMode?: string;
      expirationIntervalMonths?: number;
      renewable?: boolean;
      renewalGraceDays?: number;
    } | null = null;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        posted = (await request.json()) as typeof posted;
        return HttpResponse.json({ ...aPermitType, id: "9", slug: "dock-slip" }, { status: 200 });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: detailRoutes,
    });

    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);

    // Set Expires → "Every N…", then 5 years (→ 60 months).
    await user.selectOptions(screen.getByLabelText(/^Expires$/i), "interval");
    const intervalInput = document.getElementById("pt-expirationInterval") as HTMLInputElement;
    await user.clear(intervalInput);
    await user.type(intervalInput, "5");
    // Default unit is years; keep it.

    // Renewable + grace days.
    await user.click(screen.getByLabelText(/can be renewed/i));
    const grace = document.getElementById("pt-renewalGraceDays") as HTMLInputElement;
    await user.clear(grace);
    await user.type(grace, "45");

    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
    expect(posted).not.toBeNull();
    expect(posted!.expirationMode).toBe("interval");
    expect(posted!.expirationIntervalMonths).toBe(60);
    expect(posted!.renewable).toBe(true);
    expect(posted!.renewalGraceDays).toBe(45);
  });

  it("round-trips per-foot pricing with a vessel requirement and minimum charge", async () => {
    let posted: {
      requiresVessel?: boolean;
      pricingMode?: string;
      priceCents?: number;
      minimumChargeCents?: number;
    } | null = null;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        posted = (await request.json()) as typeof posted;
        return HttpResponse.json({ ...aPermitType, id: "11", slug: "dock-space" }, { status: 200 });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);

    // Per-foot is unavailable until the type collects a boat — there'd be nothing to measure.
    expect(screen.getByLabelText(/how it's priced/i)).toBeDisabled();

    await user.click(document.getElementById("pt-requiresVessel") as HTMLInputElement);
    await user.selectOptions(screen.getByLabelText(/how it's priced/i), "per_foot");

    // The price field re-labels: the number now means dollars PER FOOT, not a total.
    expect(screen.getByLabelText(/rate \(usd per foot\)/i)).toBeInTheDocument();

    const minimum = document.getElementById("pt-minimumCharge") as HTMLInputElement;
    await user.clear(minimum);
    await user.type(minimum, "200");

    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
    expect(posted).not.toBeNull();
    expect(posted!.requiresVessel).toBe(true);
    expect(posted!.pricingMode).toBe("per_foot");
    expect(posted!.minimumChargeCents).toBe(20000);
  });

  it("drops back to flat pricing when the vessel requirement is turned off", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      mapHandler,
      ...glHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));

    const vessel = document.getElementById("pt-requiresVessel") as HTMLInputElement;
    await user.click(vessel);
    await user.selectOptions(screen.getByLabelText(/how it's priced/i), "per_foot");
    expect(screen.getByLabelText(/how it's priced/i)).toHaveValue("per_foot");

    // Unchecking must not leave a per-foot type with no boat to measure — the server
    // rejects that pairing, so the form can't be left holding it either.
    await user.click(vessel);
    expect(screen.getByLabelText(/how it's priced/i)).toHaveValue("flat");
    expect(screen.getByLabelText(/how it's priced/i)).toBeDisabled();
  });

  it("shows the server's reason for a 400 instead of a generic apology", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", () =>
        HttpResponse.json(
          { message: "A fixed capacity must be at least 1.", field: "capacity" },
          { status: 400 },
        )),
      mapHandler,
      ...glHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    // The named field carries the reason inline, where the admin can act on it.
    expect(await screen.findByText("A fixed capacity must be at least 1.")).toBeInTheDocument();
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
  });

  it("flashes the server's message when the 400 names no field", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", () =>
        HttpResponse.json({ message: "That GL code isn't in this municipality's registry." }, { status: 400 })),
      mapHandler,
      ...glHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(await screen.findByText(/GL code isn't in this municipality's registry/i)).toBeInTheDocument();
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
  });

  it("round-trips calendar_year_end expiration", async () => {
    let posted: { expirationMode?: string; expirationIntervalMonths?: number; renewable?: boolean } | null = null;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        posted = (await request.json()) as typeof posted;
        return HttpResponse.json({ ...aPermitType, id: "9", slug: "dock-slip" }, { status: 200 });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: detailRoutes,
    });

    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    await user.selectOptions(screen.getByLabelText(/^Expires$/i), "calendar_year_end");
    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
    expect(posted!.expirationMode).toBe("calendar_year_end");
    expect(posted!.expirationIntervalMonths).toBe(0);
    expect(posted!.renewable).toBe(false);
  });
  it("keeps Active off until a usable GL code is chosen", async () => {
    let posted: { active?: boolean } | undefined;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        posted = (await request.json()) as typeof posted;
        return HttpResponse.json(aPermitType);
      }),
      mapHandler,
      ...glHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));

    const active = await screen.findByRole("checkbox", { name: "Active" });
    expect(active).toBeDisabled();
    expect(active).not.toBeChecked();
    expect(screen.getByText("Choose a GL code first.")).toBeInTheDocument();

    await fillRequired(user);
    // A usable code turns Active on for a new type, and the hint goes away.
    expect(screen.getByRole("checkbox", { name: "Active" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Active" })).toBeChecked();
    expect(screen.queryByText("Choose a GL code first.")).toBeNull();

    await user.click(screen.getByRole("button", { name: /^create permit$/i }));
    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
    expect(posted?.active).toBe(true);
  });

  it("lets an active type on an inactive GL code be deactivated, but not turned back on", async () => {
    const onOldCode = { ...aPermitType, glCodeId: "gl-old", glCode: "1000-OLD" };
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([onOldCode])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(onOldCode)),
      http.get("*/api/v1/admin/gl-codes", () =>
        HttpResponse.json([
          { id: "gl-old", code: "1000-OLD", description: "", active: false },
          { id: "gl-1", code: "4200-KAYAK", description: "Kayak fees", active: true },
        ])),
      mapHandler,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types/kayak-rack", routes: detailRoutes });
    await screen.findByRole("heading", { name: /^edit permit$/i });

    const active = screen.getByRole("checkbox", { name: "Active" });
    expect(active).toBeChecked();
    expect(active).toBeEnabled();
    expect(screen.getByText("Choose a GL code first.")).toBeInTheDocument();

    await user.click(active);
    expect(screen.getByRole("checkbox", { name: "Active" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Active" })).toBeDisabled();
  });

  it("shows the server's GL code refusal under the GL code input", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", () =>
        HttpResponse.json(
          { message: "Choose a GL code before making this permit type active.", field: "glCodeId" },
          { status: 400 },
        )),
      mapHandler,
      ...glHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(await screen.findByText("Choose a GL code before making this permit type active.")).toBeInTheDocument();
    expect(document.getElementById("pt-glCode")).toHaveFocus();
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
  });
  it("marks an active type whose GL code is inactive or the placeholder", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([
        { ...aPermitType, id: "1", name: "Kayak rack", slug: "kayak-rack" },
        { ...aPermitType, id: "2", name: "Old dock", slug: "old-dock", glCodeId: "gl-old", glCode: "1000-OLD" },
        { ...aPermitType, id: "3", name: "Shed", slug: "shed", glCodeId: "gl-none", glCode: "UNASSIGNED" },
        { ...aPermitType, id: "4", name: "Retired", slug: "retired", glCodeId: "gl-old", glCode: "1000-OLD", active: false },
      ])),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([
        { id: "gl-1", code: "4200-KAYAK", description: "", active: true },
        { id: "gl-old", code: "1000-OLD", description: "", active: false },
        { id: "gl-none", code: "UNASSIGNED", description: "", active: true },
      ])),
      mapHandler,
    );
    renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await screen.findByText("Old dock");
    const badges = await screen.findAllByText("Needs a GL code");
    expect(badges).toHaveLength(2);
    expect(screen.getByText("Old dock").closest("div")).toHaveTextContent("Needs a GL code");
    expect(screen.getByText("Shed").closest("div")).toHaveTextContent("Needs a GL code");
    expect(screen.getByText("Kayak rack").closest("div")).not.toHaveTextContent("Needs a GL code");
    expect(screen.getByText("Retired").closest("div")).not.toHaveTextContent("Needs a GL code");
  });

  it("turns Active on when the find-or-create reactivates a code the list holds as inactive", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/gl-codes", () =>
        HttpResponse.json([{ id: "gl-old", code: "1000-OLD", description: "", active: false }])),
      http.post("*/api/v1/admin/gl-codes", () =>
        HttpResponse.json({ id: "gl-old", code: "1000-OLD", description: "", active: true })),
      mapHandler,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await user.type(document.getElementById("pt-glCode") as HTMLInputElement, "1000-OLD");
    await user.click(await screen.findByRole("button", { name: /create "1000-OLD"/i }));
    expect(screen.getByRole("checkbox", { name: "Active" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Active" })).toBeEnabled();
  });

  it("says a new type saved inactive is not on sale until it has a GL code", async () => {
    let posted: { active?: boolean } | undefined;
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/gl-codes", () =>
        HttpResponse.json([{ id: "gl-none", code: "UNASSIGNED", description: "", active: true }])),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        posted = (await request.json()) as typeof posted;
        return HttpResponse.json(aPermitType);
      }),
      mapHandler,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await user.type(document.getElementById("pt-name") as HTMLInputElement, "Shed");
    await user.type(document.getElementById("pt-glCode") as HTMLInputElement, "UNASSIGNED");
    await user.click(await screen.findByRole("button", { name: /UNASSIGNED/ }));
    await user.type(document.getElementById("pt-priceDollars") as HTMLInputElement, "10");
    // The placeholder is not a real code: Active stays off.
    expect(screen.getByRole("checkbox", { name: "Active" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Active" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /^create permit$/i }));
    expect(await screen.findByText("Saved as inactive: choose a GL code to put it on sale.")).toBeInTheDocument();
    expect(posted?.active).toBe(false);
  });

  it("a saved permit has a Settings tab and a Locations tab; a new permit has none", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])),
      http.get("*/api/v1/admin/inventory", () => HttpResponse.json([])),
      mapHandler,
      ...glHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types/kayak-rack", routes: detailRoutes });
    await screen.findByRole("heading", { name: /^edit permit$/i });
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: "Locations" }));
    // The locations take the place of the settings form. No location exists yet.
    expect(await screen.findByText("This permit has no locations.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^edit permit$/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Add locations" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: /^edit permit$/i })).toBeInTheDocument();
  });

  it("the list has the Permits and Locations tabs; a new permit says to save before it gets locations", async () => {
    server.use(http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])), mapHandler, ...glHandlers);
    const { user } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: [...detailRoutes, { path: "/console/inventory", element: <p>The locations list</p> }],
    });
    expect(await screen.findByRole("tab", { name: "Permits" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("button", { name: /^new permit$/i }));
    expect(screen.getByText("Save the permit first. Then add its locations on the Locations tab.")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Settings" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("tab", { name: "Locations" }));
    expect(await screen.findByText("The locations list")).toBeInTheDocument();
  });

  it("a change on the Locations tab reads the permit again: the tab counts its locations", async () => {
    let linked = false;
    server.use(
      http.get("*/api/v1/admin/permit-types", () =>
        HttpResponse.json([linked ? { ...aPermitType, spatialMode: "inventory", capacityMode: "inventory", inventoryNodeIds: ["beach"] } : aPermitType]),
      ),
      // No location is listed, so the tab shows no editor (and no map) in this test.
      http.get("*/api/v1/admin/inventory", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/inventory", () =>
        HttpResponse.json({ id: "beach", name: "Kayak rack", slug: "kayak-rack", active: true, openCount: 0, totalCount: 0, unlimited: false, heldCount: 0 }),
      ),
      http.post("*/api/v1/admin/inventory/nodes/beach/permit-types", () => {
        linked = true;
        return HttpResponse.json(beachTree);
      }),
      mapHandler,
      ...glHandlers,
    );
    const { user } = renderWithProviders(<></>, { route: "/console/permit-types/kayak-rack?tab=locations", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: "Add locations" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /Locations/ })).toHaveTextContent("1"));
    // Settings now reads "Locations and spots", with no quantity of its own.
    await user.click(screen.getByRole("tab", { name: "Settings" }));
    expect(await screen.findByRole("radio", { name: "Locations and spots" })).toBeChecked();
    expect(screen.getByText(/The locations set the quantity/)).toBeInTheDocument();
  });
});
