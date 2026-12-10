import { describe, it, expect, vi, beforeEach } from "vitest";
import { act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { components } from "@harbor/core";
import AdminPermitTypes from "./AdminPermitTypes";
import { FeeSheetImportPanel } from "../permits/FeeSheetImportPanel";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import { mapMock } from "../test/maplibreMock";

vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);

const mapEditor = vi.hoisted(() => ({
  features: {} as Record<
    string,
    {
      kind: string;
      geometry: "point" | "polygon";
      onCreate: (g: unknown) => Promise<void>;
      onUpdate: (id: string, g: unknown) => Promise<void>;
    }
  >,
  startDraw: vi.fn(),
  startEdit: vi.fn(),
  clear: vi.fn(),
}));

vi.mock("../map/useMapEditor", () => {
  const stable = {
    target: null,
    coordText: "",
    setCoordText: () => {},
    startDraw: (...args: unknown[]) => mapEditor.startDraw(...args),
    startEdit: (...args: unknown[]) => mapEditor.startEdit(...args),
    exitEdit: () => {},
    clear: () => mapEditor.clear(),
    saveDragged: async () => true,
    applyCoordText: async () => true,
    draggedGeometry: () => null,
    parseCoordText: () => null,
    setFeatureGeometry: () => true,
  };
  return {
    useMapEditor: (opts: { features: typeof mapEditor.features }) => {
      mapEditor.features = opts.features;
      return stable;
    },
  };
});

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
const emptyCollection = { type: "FeatureCollection", features: [] };
const mapData = {
  settings: {
    centerLng: -70.2,
    centerLat: 42.05,
    defaultZoom: 13,
    defaultReservedRadiusM: 15,
    ownershipVisibility: "occupancy_only",
    mooringSwingAllowanceM: 5,
    depthSafetyMarginM: 0.5,
    hasDepthSurvey: false,
  },
  harbors: emptyCollection,
  restrictedAreas: emptyCollection,
  mooringFields: emptyCollection,
  moorings: emptyCollection,
};
const mapHandler = http.get("*/api/v1/map", () => HttpResponse.json(mapData));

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
  beforeEach(() => {
    mapMock.reset();
    mapEditor.features = {};
    mapEditor.startDraw.mockReset();
    mapEditor.startEdit.mockReset();
    mapEditor.clear.mockReset();
  });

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
    const puts: Array<{ inventoryNodeIds?: string[] }> = [];
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([rack])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(rack)),
      http.put("*/api/v1/admin/permit-types/1", async ({ request }) => {
        const body = (await request.json()) as { inventoryNodeIds?: string[] };
        puts.push(body);
        return HttpResponse.json({ ...rack, inventoryNodeIds: body.inventoryNodeIds ?? [] });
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
    expect(await screen.findByText("Choose at least one location.")).toBeInTheDocument();
    expect(puts).toHaveLength(0);

    // Checking the whole beach sells Rack 1 again, so the warning clears and autosave runs.
    await user.click(screen.getByRole("checkbox", { name: "Town Beach" }));
    expect(screen.queryByText(/stays valid|stay valid/)).toBeNull();
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(puts).toHaveLength(1);
    expect(puts[0]?.inventoryNodeIds).toEqual(["beach"]);

    await user.click(screen.getByRole("button", { name: /^done$/i }));
    expect(await screen.findByRole("button", { name: /^new permit$/i })).toBeInTheDocument();
  });

  it("lists a saved place that no longer exists and removes it", async () => {
    const rack = { ...aPermitType, spatialMode: "inventory", capacityMode: "inventory", inventoryNodeIds: ["r1", "gone"] };
    const puts: Array<{ inventoryNodeIds?: string[] }> = [];
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([rack])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(rack)),
      http.put("*/api/v1/admin/permit-types/1", async ({ request }) => {
        const body = (await request.json()) as { inventoryNodeIds?: string[] };
        puts.push(body);
        return HttpResponse.json({ ...rack, inventoryNodeIds: body.inventoryNodeIds ?? [] });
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
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(puts).toHaveLength(1);
    expect(puts[0]?.inventoryNodeIds).toEqual(["r1"]);

    await user.click(screen.getByRole("button", { name: /^done$/i }));
    expect(await screen.findByRole("button", { name: /^new permit$/i })).toBeInTheDocument();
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

  it("autosaves debounced typing, flushes on blur, and updates the route on slug change", async () => {
    const puts: Array<{ name?: string; slug?: string; priceCents?: number; description?: string }> = [];
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(aPermitType)),
      http.put("*/api/v1/admin/permit-types/1", async ({ request }) => {
        const body = (await request.json()) as { name?: string; slug?: string; priceCents?: number; description?: string };
        puts.push(body);
        return HttpResponse.json({
          ...aPermitType,
          name: body.name ?? aPermitType.name,
          slug: body.slug ?? aPermitType.slug,
          priceCents: body.priceCents ?? aPermitType.priceCents,
          description: body.description ?? aPermitType.description,
        });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, { route: "/console/permit-types/kayak-rack", routes: detailRoutes });
    await screen.findByRole("heading", { name: /^edit permit$/i });

    expect(screen.getByRole("button", { name: /^done$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save changes/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^cancel$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /create permit/i })).toBeNull();

    const nameInput = document.getElementById("pt-name") as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Harbor kayak");
    expect(screen.getByText("Changes waiting to be saved")).toBeInTheDocument();
    expect(puts).toHaveLength(0);

    // Debounced save runs after the delay without needing blur.
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2500 });
    expect(puts[0]?.name).toBe("Harbor kayak");
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();

    // Blur flushes pending text changes at once, and a changed slug keeps the editor open.
    const slugInput = document.getElementById("pt-slug") as HTMLInputElement;
    await user.clear(slugInput);
    await user.type(slugInput, "harbor-kayak");
    await user.tab();
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]?.slug).toBe("harbor-kayak");
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^edit permit$/i })).toBeInTheDocument();

    // Done flushes pending edits before returning to the list.
    const priceInput = document.getElementById("pt-priceDollars") as HTMLInputElement;
    await user.clear(priceInput);
    await user.type(priceInput, "135");
    await user.click(screen.getByRole("button", { name: /^done$/i }));
    await waitFor(() => expect(puts).toHaveLength(3));
    expect(puts[2]?.priceCents).toBe(13500);
    expect(await screen.findByRole("button", { name: /^new permit$/i })).toBeInTheDocument();
  });

  it("autosaves discrete controls, custom fields, document config, and PermitMapEditor edits", async () => {
    const puts: Array<{
      billingPeriod?: string;
      requiresVessel?: boolean;
      pricingMode?: string;
      spatialMode?: string;
      areaGeom?: unknown;
      fields?: Array<{ label: string; type: string; requirement: string; config?: { acceptedTypes?: string[]; expires?: boolean; instructions?: string } }>;
    }> = [];
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(aPermitType)),
      http.put("*/api/v1/admin/permit-types/1", async ({ request }) => {
        const body = (await request.json()) as (typeof puts)[number];
        puts.push(body);
        return HttpResponse.json({
          ...aPermitType,
          ...body,
          areaGeom: body.areaGeom ?? null,
        });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, { route: "/console/permit-types/kayak-rack", routes: detailRoutes });
    await screen.findByRole("heading", { name: /^edit permit$/i });

    // Discrete control saves immediately.
    await user.selectOptions(screen.getByLabelText(/billing frequency/i), "monthly");
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.billingPeriod).toBe("monthly");

    // Add a custom field: empty label does not save yet.
    await user.click(screen.getByRole("button", { name: /add field/i }));
    expect(puts).toHaveLength(1);
    const label0 = document.getElementById("pt-field-0-label") as HTMLInputElement;
    await user.type(label0, "Proof of residency");
    await user.tab();
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]?.fields?.[0]?.label).toBe("Proof of residency");

    // Switch field to document and toggle discrete/text DocumentConfigEditor options.
    await user.selectOptions(screen.getByLabelText("Field type"), "document");
    await waitFor(() => expect(puts).toHaveLength(3));
    await user.click(screen.getByLabelText("PDF"));
    await waitFor(() => expect(puts).toHaveLength(4));
    expect(puts[3]?.fields?.[0]?.config?.acceptedTypes).toEqual(["pdf"]);

    const helpInput = screen.getByPlaceholderText(/instructions \/ help text/i);
    await user.type(helpInput, "Attach current bill");
    await user.tab();
    await waitFor(() => expect(puts).toHaveLength(5));
    expect(puts[4]?.fields?.[0]?.config?.instructions).toBe("Attach current bill");

    // Add a second field, reorder it up, and remove it.
    await user.click(screen.getByRole("button", { name: /add field/i }));
    await user.type(document.getElementById("pt-field-1-label") as HTMLInputElement, "Boat sticker");
    await user.tab();
    await waitFor(() => expect(puts).toHaveLength(6));
    const upButtons = screen.getAllByRole("button", { name: "↑" });
    await user.click(upButtons[1]);
    await waitFor(() => expect(puts).toHaveLength(7));
    expect(puts[6]?.fields?.map((f) => f.label)).toEqual(["Boat sticker", "Proof of residency"]);
    const removeButtons = screen.getAllByRole("button", { name: /^remove$/i });
    await user.click(removeButtons[0]);
    await waitFor(() => expect(puts).toHaveLength(8));
    expect(puts[7]?.fields?.map((f) => f.label)).toEqual(["Proof of residency"]);

    // Switch to One designated area: missing map geometry pauses autosave with inline error.
    await user.click(screen.getByRole("radio", { name: "One designated area" }));
    expect(await screen.findByText("Area mode needs a marker or zone on the map.")).toBeInTheDocument();
    expect(puts).toHaveLength(8);

    // Drop a marker and drag it in PermitMapEditor -> both save at once.
    const marker = { type: "Point", coordinates: [-70.2, 42.05] };
    await act(async () => {
      await mapEditor.features["area-marker"].onCreate(marker);
    });
    await waitFor(() => expect(puts).toHaveLength(9));
    expect(puts[8]?.spatialMode).toBe("area");
    expect(puts[8]?.areaGeom).toEqual(marker);

    const moved = { type: "Point", coordinates: [-70.21, 42.06] };
    await act(async () => {
      await mapEditor.features["area-marker"].onUpdate("area", moved);
    });
    await waitFor(() => expect(puts).toHaveLength(10));
    expect(puts[9]?.areaGeom).toEqual(moved);

    // Clearing the area shows the inline error and pauses autosave.
    await user.click(screen.getByRole("button", { name: /^clear$/i }));
    expect(await screen.findByText("Area mode needs a marker or zone on the map.")).toBeInTheDocument();
    expect(puts).toHaveLength(10);
  });

  it("pauses autosave on inline validation, keeps the draft, and recovers via Retry", async () => {
    let failPut = false;
    const puts: Array<{ name?: string }> = [];
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(aPermitType)),
      http.put("*/api/v1/admin/permit-types/1", async ({ request }) => {
        const body = (await request.json()) as { name?: string };
        puts.push(body);
        if (failPut) {
          return HttpResponse.json({ message: "Server unavailable." }, { status: 500 });
        }
        return HttpResponse.json({ ...aPermitType, name: body.name ?? aPermitType.name });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, { route: "/console/permit-types/kayak-rack", routes: detailRoutes });
    await screen.findByRole("heading", { name: /^edit permit$/i });

    // Make a valid edit first (pending), then clear Name -> pauses autosave and clears pending status.
    const nameInput = document.getElementById("pt-name") as HTMLInputElement;
    await user.type(nameInput, " 2");
    expect(screen.getByText("Changes waiting to be saved")).toBeInTheDocument();
    await user.clear(nameInput);
    expect(await screen.findByText("Name is required.")).toBeInTheDocument();
    expect(screen.queryByText("Changes waiting to be saved")).toBeNull();
    expect(nameInput.value).toBe("");

    // Clicking Done while invalid keeps the editor open and sends no PUT.
    await user.click(screen.getByRole("button", { name: /^done$/i }));
    expect(puts).toHaveLength(0);
    expect(screen.getByRole("heading", { name: /^edit permit$/i })).toBeInTheDocument();

    // Fix the name and fail on the server -> SaveStatus shows error + Retry, Done stays open.
    failPut = true;
    await user.type(nameInput, "Harbor rack");
    await user.tab();
    expect(await screen.findByText("Server unavailable.")).toBeInTheDocument();
    expect(puts).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /^done$/i }));
    expect(puts).toHaveLength(2);
    expect(screen.getByRole("heading", { name: /^edit permit$/i })).toBeInTheDocument();

    // Retry succeeds and Done returns to the list.
    failPut = false;
    await user.click(screen.getByRole("button", { name: /^retry$/i }));
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(puts).toHaveLength(3);

    await user.click(screen.getByRole("button", { name: /^done$/i }));
    expect(await screen.findByRole("button", { name: /^new permit$/i })).toBeInTheDocument();
  });

  it("flushes pending Settings edits before switching to the Locations tab", async () => {
    const puts: Array<{ name?: string }> = [];
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(aPermitType)),
      http.get("*/api/v1/admin/inventory", () => HttpResponse.json([])),
      http.put("*/api/v1/admin/permit-types/1", async ({ request }) => {
        const body = (await request.json()) as { name?: string };
        puts.push(body);
        return HttpResponse.json({ ...aPermitType, name: body.name ?? aPermitType.name });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, { route: "/console/permit-types/kayak-rack", routes: detailRoutes });
    await screen.findByRole("heading", { name: /^edit permit$/i });

    const nameInput = document.getElementById("pt-name") as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Rack North");

    await user.click(screen.getByRole("tab", { name: "Locations" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.name).toBe("Rack North");
    expect(await screen.findByText("This permit has no locations.")).toBeInTheDocument();
  });

  it("creates and autosaves standardConditions, and validates max length", async () => {
    let posted: { standardConditions?: string } | undefined;
    const puts: Array<{ standardConditions?: string }> = [];
    const withCond = { ...aPermitType, standardConditions: "Existing rule." };
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([withCond])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(withCond)),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        posted = (await request.json()) as { standardConditions?: string };
        return HttpResponse.json({ ...aPermitType, id: "22", slug: "dock-slip", standardConditions: posted?.standardConditions ?? "" });
      }),
      http.put("*/api/v1/admin/permit-types/1", async ({ request }) => {
        const body = (await request.json()) as { standardConditions?: string };
        puts.push(body);
        return HttpResponse.json({ ...withCond, standardConditions: body.standardConditions ?? "" });
      }),
      mapHandler,
      ...glHandlers,
    );

    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    const stdInput = document.getElementById("pt-standardConditions") as HTMLTextAreaElement;
    await user.type(stdInput, "Display sticker.");
    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
    expect(posted?.standardConditions).toBe("Display sticker.");

    // Edit existing type's standardConditions -> autosaves on blur.
    await user.click(await screen.findByText("Kayak rack"));
    const editStd = (await screen.findByLabelText(/standard conditions/i)) as HTMLTextAreaElement;
    expect(editStd.value).toBe("Existing rule.");
    await user.clear(editStd);
    await user.type(editStd, "Updated rule.");
    await user.tab();
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(puts).toHaveLength(1);
    expect(puts[0]?.standardConditions).toBe("Updated rule.");

    // Too long (> 5000 chars) shows inline error and does not send PUT.
    const tooLong = "x".repeat(5001);
    await act(async () => {
      // Paste-like direct change via userEvent.click + paste avoids typing 5001 chars slowly.
      await user.clear(editStd);
      editStd.focus();
      await user.paste(tooLong);
    });
    expect(await screen.findByText("Standard conditions must be 5000 characters or fewer.")).toBeInTheDocument();
    expect(puts).toHaveLength(1);
  });

  it("imports a fee sheet: template download, preview errors, GL/location/update confirmation, commit, and no nested forms", async () => {
    let permitTypes: Array<Record<string, unknown>> = [aPermitType];
    let previewCall = 0;
    let commitCall = 0;
    let committedBody: { rows?: Array<Record<string, unknown>> } | undefined;

    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(permitTypes)),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ token: "test-csrf" })),
      mapHandler,
      ...glHandlers,
      ...inventoryHandlers,
      http.post("*/api/v1/admin/permit-types/fee-sheet/preview", async () => {
        previewCall += 1;
        if (previewCall === 1) {
          return HttpResponse.json(
            { message: "Unsupported file type. Upload a CSV, Excel (.xlsx), PDF, PNG, JPEG, or WebP file.", field: "file" },
            { status: 400 },
          );
        }
        return HttpResponse.json({
          sourceFormat: "csv",
          filename: "fees.csv",
          warnings: ["Checked 2 rows from fees.csv."],
          rows: [
            {
              rowIndex: 0,
              sourceLine: 2,
              name: "Dinghy Slip",
              slug: "dinghy-slip",
              description: "Seasonal slip",
              standardConditions: "",
              priceCents: 15000,
              pricingMode: "flat",
              minimumChargeCents: 0,
              requiresVessel: true,
              billingPeriod: "seasonal",
              expirationMode: "billing_period",
              expirationIntervalMonths: 0,
              renewable: true,
              renewalGraceDays: 14,
              active: true,
              glCodeHint: "4300-SLIP",
              suggestedGlCodeId: null,
              suggestedGlCode: null,
              spatialModeHint: "inventory",
              suggestedSpatialMode: "inventory",
              suggestedInventoryRootId: null,
              suggestedInventoryRootName: null,
              action: "create",
              matchedPermitTypeId: null,
              matchedPermitTypeName: null,
              matchedPermitTypeSlug: null,
              matchedPermitTypeSpatialMode: null,
              requiredFields: [{ label: "Registration", type: "text", requirement: "required_to_submit", options: [] }],
              warnings: ["No matching GL code found. Choose a GL code before saving."],
              needsConfirmation: true,
            },
            {
              rowIndex: 1,
              sourceLine: 3,
              name: "Kayak rack",
              slug: "kayak-rack",
              description: "",
              standardConditions: "",
              priceCents: 14000,
              pricingMode: "flat",
              minimumChargeCents: 0,
              requiresVessel: false,
              billingPeriod: "annual",
              expirationMode: "billing_period",
              expirationIntervalMonths: 0,
              renewable: false,
              renewalGraceDays: 0,
              active: true,
              glCodeHint: "4200-KAYAK",
              suggestedGlCodeId: "gl-1",
              suggestedGlCode: "4200-KAYAK",
              spatialModeHint: "none",
              suggestedSpatialMode: "none",
              suggestedInventoryRootId: null,
              suggestedInventoryRootName: null,
              action: "update",
              matchedPermitTypeId: "1",
              matchedPermitTypeName: "Kayak rack",
              matchedPermitTypeSlug: "kayak-rack",
              matchedPermitTypeSpatialMode: "none",
              requiredFields: [{ label: "Vessel photo", type: "document", requirement: "required_to_submit", options: [], config: { maxFiles: 3 } }],
              warnings: ['Matches existing permit type "Kayak rack". Confirm before updating.'],
              needsConfirmation: true,
            },
          ],
        });
      }),
      http.post("*/api/v1/admin/permit-types/fee-sheet/commit", async ({ request }) => {
        commitCall += 1;
        committedBody = (await request.json()) as typeof committedBody;
        if (commitCall === 1) {
          return HttpResponse.json(
            { message: "Row 1: Choose an active GL code before making \"Dinghy Slip\" active.", field: "rows[0].glCodeId" },
            { status: 400 },
          );
        }
        const dinghy = { ...aPermitType, id: "2", name: "Dinghy Slip", slug: "dinghy-slip", priceCents: 15000, spatialMode: "inventory", inventoryNodeIds: ["beach"] };
        const updatedRack = { ...aPermitType, priceCents: 14000 };
        permitTypes = [updatedRack, dinghy];
        return HttpResponse.json({ created: 1, updated: 1, permitTypes: [dinghy, updatedRack] });
      }),
    );

    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^import fee sheet$/i }));

    // Template download link is available and points to the CSV template route.
    const tplLink = screen.getByRole("link", { name: /download csv template/i });
    expect(tplLink).toHaveAttribute("href", "/provincetown/api/v1/admin/permit-types/fee-sheet-template");
    expect(tplLink).toHaveAttribute("download", "permit-types-fee-sheet-template.csv");

    // Bad file upload surfaces inline error on file input.
    const fileInput = screen.getByLabelText(/fee sheet file/i) as HTMLInputElement;
    await user.upload(fileInput, new File(["bad"], "bad.pdf", { type: "application/pdf" }));
    expect(await screen.findAllByText(/Unsupported file type/i)).not.toHaveLength(0);

    // Valid upload populates preview rows and warnings.
    await user.upload(fileInput, new File(["name,price\nDinghy Slip,150\n"], "fees.csv", { type: "text/csv" }));
    expect(await screen.findByText(/2 permit types found · 1 new · 1 update/i)).toBeInTheDocument();
    expect(screen.getByText("New")).toBeInTheDocument();
    expect(screen.getByText(/Update · Kayak rack/)).toBeInTheDocument();
    expect(screen.getByText(/Checked 2 rows from fees.csv/i)).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    // Switch row 0 to per_foot, verify minimum charge appears & edits, and add/remove a custom field.
    await user.selectOptions(document.getElementById("fs-rows-0-pricingMode") as HTMLSelectElement, "per_foot");
    const minChargeInput = document.getElementById("fs-rows-0-minimumChargeCents") as HTMLInputElement;
    expect(minChargeInput).toBeInTheDocument();
    await user.clear(minChargeInput);
    await user.type(minChargeInput, "75");
    await user.click(screen.getAllByRole("button", { name: /\+ add field/i })[0]);
    const addedLabel = screen.getByLabelText("Row 1 field 2 label") as HTMLInputElement;
    await user.type(addedLabel, "Boat length");
    await user.selectOptions(screen.getByLabelText("Row 1 field 2 type"), "number");
    await user.click(screen.getAllByRole("button", { name: /^remove field$/i })[1]);
    expect(screen.queryByLabelText("Row 1 field 2 label")).not.toBeInTheDocument();

    // Trying to commit before mapping GL code, inventory location, and update confirmation blocks client-side.
    await user.click(screen.getByRole("button", { name: /import 2 permit types/i }));
    expect(await screen.findByText("Choose a GL code.")).toBeInTheDocument();
    expect(screen.getByText("Choose an inventory location.")).toBeInTheDocument();
    expect(screen.getByText("Confirm updating this existing permit type.")).toBeInTheDocument();

    // Map GL code for row 0 via find-or-create, select inventory root, and confirm row 1 update.
    const glInput = document.getElementById("fs-rows-0-glCodeId") as HTMLInputElement;
    await user.type(glInput, "4300-SLIP");
    await user.click(await screen.findByRole("button", { name: /create "4300-SLIP"/i }));

    await user.selectOptions(document.getElementById("fs-rows-0-inventoryRootId") as HTMLSelectElement, "beach");
    await user.click(document.getElementById("fs-rows-1-updateConfirmed") as HTMLInputElement);

    // First commit simulates server 400 field error; second succeeds.
    await user.click(screen.getByRole("button", { name: /import 2 permit types/i }));
    expect(await screen.findAllByText(/Choose an active GL code before making/i)).not.toHaveLength(0);

    await user.click(screen.getByRole("button", { name: /import 2 permit types/i }));
    expect(await screen.findByText("Imported 2 permit types.")).toBeInTheDocument();

    // Panel collapsed cleanly and refreshed list shows the newly imported permit type.
    await waitFor(() => expect(screen.queryByRole("region", { name: /import fee sheet/i })).not.toBeInTheDocument());
    expect(await screen.findByText("Dinghy Slip")).toBeInTheDocument();
    expect(committedBody?.rows).toHaveLength(2);
    expect(committedBody?.rows?.[0]?.inventoryRootId).toBe("beach");
    expect(committedBody?.rows?.[0]?.minimumChargeCents).toBe(7500);
    expect(committedBody?.rows?.[1]?.updateConfirmed).toBe(true);
    expect(committedBody?.rows?.[1]?.description).toBeUndefined();
    expect(committedBody?.rows?.[1]?.standardConditions).toBeUndefined();
    expect((committedBody?.rows?.[1]?.requiredFields as Array<Record<string, unknown>>)?.[0]?.config).toEqual({ maxFiles: 3 });
  });

  it("edits fee-sheet row details, interval expiration, removes a row, and cancels", async () => {
    const mooringType = { ...aPermitType, id: "m-1", name: "Mooring permit", slug: "mooring-permit", spatialMode: "mooring" };
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([mooringType])),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ token: "test-csrf" })),
      mapHandler,
      ...glHandlers,
      ...inventoryHandlers,
      http.post("*/api/v1/admin/permit-types/fee-sheet/preview", () =>
        HttpResponse.json({
          sourceFormat: "xlsx",
          filename: "fees.xlsx",
          warnings: [],
          rows: [
            {
              rowIndex: 0,
              sourceLine: 2,
              name: "Launch Ramp",
              slug: "launch-ramp",
              description: "",
              standardConditions: "",
              priceCents: 2500,
              pricingMode: "flat",
              minimumChargeCents: 0,
              requiresVessel: false,
              billingPeriod: "annual",
              expirationMode: "billing_period",
              expirationIntervalMonths: 0,
              renewable: false,
              renewalGraceDays: 0,
              active: true,
              glCodeHint: "",
              suggestedGlCodeId: "gl-1",
              suggestedGlCode: "4200-KAYAK",
              spatialModeHint: "none",
              suggestedSpatialMode: "none",
              suggestedInventoryRootId: null,
              suggestedInventoryRootName: null,
              action: "create",
              matchedPermitTypeId: null,
              matchedPermitTypeName: null,
              matchedPermitTypeSlug: null,
              matchedPermitTypeSpatialMode: null,
              requiredFields: [],
              warnings: [],
              needsConfirmation: false,
            },
            {
              rowIndex: 1,
              sourceLine: 3,
              name: "Mooring permit",
              slug: "mooring-permit",
              description: "",
              standardConditions: "",
              priceCents: 1000,
              pricingMode: "per_foot",
              minimumChargeCents: 20000,
              requiresVessel: true,
              billingPeriod: "seasonal",
              expirationMode: "billing_period",
              expirationIntervalMonths: 0,
              renewable: true,
              renewalGraceDays: 14,
              active: true,
              glCodeHint: "4200-KAYAK",
              suggestedGlCodeId: "gl-1",
              suggestedGlCode: "4200-KAYAK",
              spatialModeHint: "mooring",
              suggestedSpatialMode: "mooring",
              suggestedInventoryRootId: null,
              suggestedInventoryRootName: null,
              action: "update",
              matchedPermitTypeId: "m-1",
              matchedPermitTypeName: "Mooring permit",
              matchedPermitTypeSlug: "mooring-permit",
              matchedPermitTypeSpatialMode: "mooring",
              requiredFields: [],
              warnings: [],
              needsConfirmation: true,
            },
          ],
        }),
      ),
    );

    const { user } = renderWithProviders(<></>, { route: "/console/permit-types", routes: detailRoutes });
    await user.click(await screen.findByRole("button", { name: /^import fee sheet$/i }));

    const fileInput = screen.getByLabelText(/fee sheet file/i) as HTMLInputElement;
    await user.upload(fileInput, new File(["xlsx"], "fees.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    expect(await screen.findByText(/2 permit types found/i)).toBeInTheDocument();

    // Edit row 0 fields: name, price, billingPeriod, expirationMode=interval, spatialMode=area, checkboxes.
    const nameInput = document.getElementById("fs-rows-0-name") as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Boat Ramp");
    const priceInput = document.getElementById("fs-rows-0-priceCents") as HTMLInputElement;
    await user.clear(priceInput);
    await user.type(priceInput, "35");
    await user.selectOptions(document.getElementById("fs-rows-0-billingPeriod") as HTMLSelectElement, "monthly");
    await user.selectOptions(document.getElementById("fs-rows-0-expirationMode") as HTMLSelectElement, "interval");
    const intInput = document.getElementById("fs-rows-0-expirationIntervalMonths") as HTMLInputElement;
    await user.clear(intInput);
    await user.type(intInput, "0");
    await user.selectOptions(document.getElementById("fs-rows-0-spatialMode") as HTMLSelectElement, "area");
    await user.click(screen.getAllByRole("checkbox", { name: /requires a vessel/i })[0]);
    await user.click(screen.getAllByRole("checkbox", { name: /^active$/i })[0]);

    // Row 1 is built-in mooring: spatialMode is locked readonly input.
    expect((document.getElementById("fs-rows-1-spatialMode") as HTMLInputElement).readOnly).toBe(true);

    // Invalid interval (0 months) fails validation cleanly.
    await user.click(screen.getByRole("button", { name: /import 2 permit types/i }));
    expect(await screen.findByText("Enter at least 1 month.")).toBeInTheDocument();

    // Remove row 1 and close via Cancel.
    await user.click(screen.getAllByRole("button", { name: /^remove$/i })[1]);
    expect(screen.getByText(/1 permit type found/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(screen.queryByRole("region", { name: /import fee sheet/i })).not.toBeInTheDocument();
  });

  it("handles duplicate slugs, select field options, error index shifting on removeRow, and embedded submit", async () => {
    let commitCall = 0;
    let committedBody: { rows?: Array<Record<string, unknown>> } | undefined;
    const inactiveGL: components["schemas"]["GLCode"] = { id: "gl-inactive", code: "9000-OLD", description: "Inactive code", active: false, permitTypeCount: 0, usedByFee: false, chargeCount: 0, productCount: 0 };
    const activeGL: components["schemas"]["GLCode"] = { id: "gl-1", code: "4200-KAYAK", description: "Kayak fees", active: true, permitTypeCount: 0, usedByFee: false, chargeCount: 0, productCount: 0 };

    server.use(
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ token: "test-csrf" })),
      ...inventoryHandlers,
      http.post("*/api/v1/admin/permit-types/fee-sheet/preview", () =>
        HttpResponse.json({
          sourceFormat: "csv",
          filename: "dup.csv",
          warnings: [],
          rows: [
            {
              rowIndex: 0,
              sourceLine: 2,
              name: "Kayak Slip",
              slug: "kayak-slip",
              description: "",
              standardConditions: "",
              priceCents: 5000,
              pricingMode: "flat",
              minimumChargeCents: 0,
              requiresVessel: false,
              billingPeriod: "annual",
              expirationMode: "billing_period",
              expirationIntervalMonths: 0,
              renewable: false,
              renewalGraceDays: 0,
              active: true,
              glCodeHint: "",
              suggestedGlCodeId: "gl-inactive",
              suggestedGlCode: "9000-OLD",
              spatialModeHint: "none",
              suggestedSpatialMode: "none",
              suggestedInventoryRootId: null,
              suggestedInventoryRootName: null,
              action: "create",
              matchedPermitTypeId: null,
              matchedPermitTypeName: null,
              matchedPermitTypeSlug: null,
              matchedPermitTypeSpatialMode: null,
              requiredFields: [],
              warnings: [],
              needsConfirmation: false,
            },
            {
              rowIndex: 1,
              sourceLine: 3,
              name: "Kayak Slip Two",
              slug: "kayak-slip",
              description: "",
              standardConditions: "",
              priceCents: 6000,
              pricingMode: "flat",
              minimumChargeCents: 0,
              requiresVessel: false,
              billingPeriod: "annual",
              expirationMode: "billing_period",
              expirationIntervalMonths: 0,
              renewable: false,
              renewalGraceDays: 0,
              active: true,
              glCodeHint: "",
              suggestedGlCodeId: null,
              suggestedGlCode: null,
              spatialModeHint: "none",
              suggestedSpatialMode: "none",
              suggestedInventoryRootId: null,
              suggestedInventoryRootName: null,
              action: "create",
              matchedPermitTypeId: null,
              matchedPermitTypeName: null,
              matchedPermitTypeSlug: null,
              matchedPermitTypeSpatialMode: null,
              requiredFields: [{ label: "Rack size", type: "select", requirement: "required_to_submit", options: [] }],
              warnings: [],
              needsConfirmation: false,
            },
          ],
        }),
      ),
      http.post("*/api/v1/admin/permit-types/fee-sheet/commit", async ({ request }) => {
        commitCall += 1;
        committedBody = (await request.json()) as typeof committedBody;
        if (commitCall === 1) {
          return HttpResponse.json({ message: "Database unavailable" }, { status: 500 });
        }
        return HttpResponse.json({ created: 1, updated: 0, permitTypes: [] });
      }),
    );

    const onImported = vi.fn();
    const onClose = vi.fn();
    const { user } = renderWithProviders(
      <form>
        <FeeSheetImportPanel
          embedded
          glCodes={[activeGL, inactiveGL]}
          onCreateGLCode={async () => activeGL}
          onImported={onImported}
          onClose={onClose}
        />
      </form>,
      { route: "/console/permit-types" },
    );

    const fileInput = (await screen.findByLabelText(/fee sheet file/i)) as HTMLInputElement;
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    await user.upload(
      fileInput,
      new File(["name,price\nKayak Slip,50\n"], "dup.csv", { type: "text/csv" }),
    );
    expect(await screen.findByText(/2 permit types found/i)).toBeInTheDocument();

    // Test invalid price on row 0, inactive GL code on row 0, duplicate slug on row 1, and empty select options on row 1.
    const price0 = document.getElementById("fs-rows-0-priceCents") as HTMLInputElement;
    await user.clear(price0);
    await user.click(screen.getByRole("button", { name: /import 2 permit types/i }));
    expect(await screen.findByText("Enter a valid price (0 or more).")).toBeInTheDocument();
    expect(screen.getByText("Choose an active GL code before making this permit type active.")).toBeInTheDocument();
    expect(screen.getByText(/Link\/slug "kayak-slip" duplicates row 1/i)).toBeInTheDocument();
    expect(screen.getByText('Add at least one option for select field "Rack size".')).toBeInTheDocument();
    expect(screen.getByText("Choose a GL code.")).toBeInTheDocument();

    // Remove row 0: row 0's errors vanish while row 1's errors shift cleanly to row 0.
    await user.click(screen.getAllByRole("button", { name: /^remove$/i })[0]);
    expect(screen.getByText(/1 permit type found/i)).toBeInTheDocument();
    expect(screen.queryByText("Enter a valid price (0 or more).")).not.toBeInTheDocument();
    expect(screen.queryByText("Choose an active GL code before making this permit type active.")).not.toBeInTheDocument();
    expect(screen.getByText("Choose a GL code.")).toBeInTheDocument();
    expect(screen.getByText('Add at least one option for select field "Rack size".')).toBeInTheDocument();

    // Auto-slug updates from name when untouched, then explicit slug edit resolves custom slug.
    // Wait: first reset slugTouched is false here (create row), so typing name derives slug; then manual edit sets custom slug.
    const slugInput = document.getElementById("fs-rows-0-slug") as HTMLInputElement;
    expect(slugInput).toBeInTheDocument();
    const nameInput = document.getElementById("fs-rows-0-name") as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Rack Choice");
    expect((document.getElementById("fs-rows-0-slug") as HTMLInputElement).value).toBe("rack-choice");
    await user.clear(slugInput);
    await user.type(slugInput, "rack-custom");

    // Fill select options and choose active GL code.
    const optsInput = screen.getByLabelText("Row 1 field 1 options") as HTMLInputElement;
    await user.type(optsInput, "Small, Large");
    const glInput = document.getElementById("fs-rows-0-glCodeId") as HTMLInputElement;
    await user.type(glInput, "4200-KAYAK");
    await user.click(await screen.findByText(/Kayak fees/i));

    // First commit hits 500 -> stays open; second commit succeeds.
    await user.click(screen.getByRole("button", { name: /import 1 permit type/i }));
    await waitFor(() => expect(commitCall).toBe(1));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /import 1 permit type/i }));
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(committedBody?.rows?.[0]?.slug).toBe("rack-custom");
    expect((committedBody?.rows?.[0]?.requiredFields as Array<Record<string, unknown>>)?.[0]?.options).toEqual(["Small", "Large"]);
  });

  it("shows an inline field error on the offending custom field when create or edit returns 400", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])),
      http.get("*/api/v1/admin/permit-types/by-slug/kayak-rack", () => HttpResponse.json(aPermitType)),
      http.post("*/api/v1/admin/permit-types", () =>
        HttpResponse.json(
          { message: "Custom fields cannot collect Social Security numbers.", field: "field.0.label" },
          { status: 400 },
        )),
      http.put("*/api/v1/admin/permit-types/1", () =>
        HttpResponse.json(
          { message: "Custom fields cannot collect credit card numbers.", field: "field.0.label" },
          { status: 400 },
        )),
      mapHandler,
      ...glHandlers,
    );

    // Create mode: inline error renders under the offending field and focuses it.
    const { user, unmount } = renderWithProviders(<></>, {
      route: "/console/permit-types",
      routes: detailRoutes,
    });
    await user.click(await screen.findByRole("button", { name: /^new permit$/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: /add field/i }));
    const createField = document.getElementById("pt-field-0-label") as HTMLInputElement;
    await user.type(createField, "SSN");
    await user.click(screen.getByRole("button", { name: /^create permit$/i }));

    expect(await screen.findByText("Custom fields cannot collect Social Security numbers.")).toBeInTheDocument();
    expect(createField).toHaveClass("border-red-400");
    expect(createField).toHaveFocus();
    unmount();

    // Edit mode: inline error renders under the offending field and keeps Done open.
    const editRender = renderWithProviders(<></>, {
      route: "/console/permit-types/kayak-rack",
      routes: detailRoutes,
    });
    await editRender.user.click(await screen.findByRole("button", { name: /add field/i }));
    const editField = document.getElementById("pt-field-0-label") as HTMLInputElement;
    await editRender.user.type(editField, "Credit card");
    await editRender.user.tab();

    expect(await screen.findAllByText("Custom fields cannot collect credit card numbers.")).toHaveLength(2);
    expect(editField).toHaveClass("border-red-400");
  });

  it("shows archived permit types and restores with inline slug rename on conflict", async () => {
    let active = [aPermitType];
    let archived = [
      { ...aPermitType, id: "arch-1", name: "Old Kayak", removedAt: "2026-12-09T12:00:00Z" },
      { ...aPermitType, id: "arch-2", name: "Clean Dock", slug: "clean-dock", removedAt: "2026-12-09T11:00:00Z" },
    ];
    server.use(
      http.get("*/api/v1/admin/permit-types", ({ request }) => {
        const url = new URL(request.url);
        return HttpResponse.json(url.searchParams.get("archived") === "true" ? archived : active);
      }),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([{ id: "gl-1", code: "4200-KAYAK", description: "Kayak", active: true }])),
      http.post("*/api/v1/admin/permit-types/:id/restore", async ({ params, request }) => {
        let body: { slug?: string } = {};
        try { body = (await request.json()) as { slug?: string }; } catch { body = {}; }
        const item = archived.find((p) => p.id === params.id);
        if (!item) return HttpResponse.json({ message: "Not found" }, { status: 404 });
        const nextSlug = body.slug ?? item.slug;
        if (active.some((p) => p.slug === nextSlug)) {
          return HttpResponse.json({ message: `An active permit type already uses the link "${nextSlug}".`, field: "slug" }, { status: 400 });
        }
        const restored = { ...item, slug: nextSlug, removedAt: null };
        archived = archived.filter((p) => p.id !== item.id);
        active = [...active, restored];
        return HttpResponse.json(restored);
      }),
    );

    const { user } = renderWithProviders(<AdminPermitTypes />, { route: "/console/permit-types" });
    expect(await screen.findByText("Kayak rack")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Archived" }));
    const archList = await screen.findByRole("list", { name: "Archived permit types" });
    expect(within(archList).getByText("Old Kayak")).toBeInTheDocument();

    const cleanRow = within(archList).getByText("Clean Dock").closest("li")!;
    await user.click(within(cleanRow).getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("Clean Dock restored.")).toBeInTheDocument();

    const conflictRow = within(await screen.findByRole("list", { name: "Archived permit types" })).getByText("Old Kayak").closest("li")!;
    await user.click(within(conflictRow).getByRole("button", { name: "Restore" }));
    const dialog = await screen.findByRole("dialog", { name: "Restore permit type" });
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    const input = within(dialog).getByLabelText("New link / slug");
    await user.clear(input);
    await user.type(input, "old-kayak");
    await user.click(within(dialog).getByRole("button", { name: "Restore permit type" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Old Kayak restored.")).toBeInTheDocument();
    expect(await screen.findByText("No archived permit types.")).toBeInTheDocument();
  });
});
