import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import AdminInventory from "./AdminInventory";
import AdminInventoryTree from "./AdminInventoryTree";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import { act } from "@testing-library/react";

// MapLibre and Terra Draw cannot run in jsdom (convention #17's carve-out). The map module is
// stubbed, and useMapEditor is replaced by a fake that keeps the features the page passes, so
// a test can finish a "drawing" and check the PATCH the page sends.
vi.mock("maplibre-gl", () => {
  class FakeMap {
    on() {}
    addControl() {}
    remove() {}
    jumpTo() {}
  }
  return { default: { Map: FakeMap, NavigationControl: class {} } };
});
vi.mock("../map/basemap", () => ({ osmStyle: {}, addSatelliteToggle: () => {} }));
vi.mock("../map/MapView", () => ({ renderHarborLayers: () => {} }));
const editor = vi.hoisted(() => ({ features: {} as Record<string, { onCreate: (g: unknown) => Promise<void> }> }));
vi.mock("../map/useMapEditor", () => {
  const stable = {
    target: null,
    coordText: "",
    setCoordText: () => {},
    startDraw: () => {},
    startEdit: () => {},
    exitEdit: () => {},
    saveDragged: async () => true,
    applyCoordText: async () => true,
    draggedGeometry: () => null,
  };
  return {
    useMapEditor: (opts: { features: typeof editor.features }) => {
      editor.features = opts.features;
      return stable;
    },
  };
});

const ROOT = "00000000-0000-0000-0000-0000000000a0";
const RACK1 = "00000000-0000-0000-0000-0000000000a1";
const RACK2 = "00000000-0000-0000-0000-0000000000a2";
const SLOT1 = "00000000-0000-0000-0000-0000000000b1";
const SLOT2 = "00000000-0000-0000-0000-0000000000b2";

const node = (o: Record<string, unknown>) => ({
  rootId: ROOT,
  position: 0,
  active: true,
  traits: {},
  openCount: 0,
  totalCount: 0,
  geom: null,
  markerPoint: null,
  status: null,
  holder: null,
  ...o,
});

function makeTree() {
  const root = node({ id: ROOT, parentId: null, kind: "group", name: "Town Beach", openCount: 1, totalCount: 2 });
  return {
    root,
    traitDefs: [{ rootId: ROOT, key: "level", label: "Level", fieldType: "select", options: ["Ground", "Top"], position: 0 }],
    nodes: [
      root,
      node({ id: RACK1, parentId: ROOT, kind: "group", name: "Rack 1", openCount: 1, totalCount: 2 }),
      node({ id: RACK2, parentId: ROOT, kind: "group", name: "Rack 2", position: 1 }),
      node({ id: SLOT1, parentId: RACK1, kind: "unit", name: "Slot 1", status: "open", traits: { level: "Ground" } }),
      node({
        id: SLOT2,
        parentId: RACK1,
        kind: "unit",
        name: "Slot 2",
        position: 1,
        status: "taken",
        holder: { permitId: "00000000-0000-0000-0000-0000000000c1", permitNumber: "K-007", name: "Jane Doe", periodEnd: "2027-09-30" },
      }),
    ],
    linkedTypes: [{ nodeId: ROOT, permitTypeId: "00000000-0000-0000-0000-0000000000d1", permitTypeName: "Kayak rack" }],
  };
}

let treeReads = 0;
beforeEach(() => {
  treeReads = 0;
  server.use(
    http.get("*/api/v1/admin/inventory/:rootId", () => {
      treeReads++;
      return HttpResponse.json(makeTree());
    }),
    http.get("*/api/v1/map", () =>
      HttpResponse.json({
        settings: { centerLng: -70.2, centerLat: 42.05, defaultZoom: 14, defaultReservedRadiusM: 15, ownershipVisibility: "occupancy_only" },
        restrictedAreas: { type: "FeatureCollection", features: [] },
        moorings: { type: "FeatureCollection", features: [] },
        mooringFields: { type: "FeatureCollection", features: [] },
      }),
    ),
  );
});

function renderTree(route = `/admin/inventory/${ROOT}`) {
  return renderWithProviders(<AdminInventoryTree />, {
    routes: [
      { path: "/admin/inventory/:rootId", element: <AdminInventoryTree /> },
      { path: "/admin/inventory", element: <p>The inventory list</p> },
    ],
    route,
  });
}

// openActions opens the "⋯" menu of a row and returns the menu.
async function openActions(user: ReturnType<typeof renderTree>["user"], name: string) {
  await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
  return screen.getByRole("group", { name: `Actions for ${name}` });
}

describe("AdminInventory (the list)", () => {
  it("lists the trees with their open counts; New inventory creates one and opens it", async () => {
    let posted: unknown = null;
    server.use(
      http.get("*/api/v1/admin/inventory", () =>
        HttpResponse.json([{ id: ROOT, name: "Town Beach", active: true, openCount: 3, totalCount: 24 }]),
      ),
      http.post("*/api/v1/admin/inventory", async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ id: "00000000-0000-0000-0000-0000000000ff", name: "Dinghy dock", active: true, openCount: 0, totalCount: 0 });
      }),
    );
    const { user } = renderWithProviders(<AdminInventory />, {
      routes: [
        { path: "/admin/inventory", element: <AdminInventory /> },
        { path: "/admin/inventory/:rootId", element: <p>Opened the tree</p> },
      ],
      route: "/admin/inventory",
    });

    expect(await screen.findByRole("link", { name: /Town Beach/ })).toHaveAttribute("href", `/admin/inventory/${ROOT}`);
    expect(screen.getByText("3 of 24 open")).toBeInTheDocument();
    expect(document.title).toMatch(/^Inventory/);

    await user.click(screen.getByRole("button", { name: "New inventory" }));
    await user.type(screen.getByLabelText("Name"), "Dinghy dock");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Opened the tree")).toBeInTheDocument();
    expect(posted).toEqual({ name: "Dinghy dock" });
  });
});

describe("AdminInventoryTree (the builder)", () => {
  it("shows the tree and adds numbered units to a group in bulk", async () => {
    let body: unknown = null;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/bulk", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([]);
      }),
    );
    const { user } = renderTree();
    const tree = await screen.findByRole("list", { name: "Inventory tree" });
    expect(within(tree).getByText("Slot 1")).toBeInTheDocument();
    expect(within(tree).getByText("Taken · Jane Doe")).toBeInTheDocument();
    expect(document.title).toMatch(/^Inventory/);

    const menu = await openActions(user, "Rack 1");
    await user.click(within(menu).getByRole("button", { name: /Add units/ }));
    const form = screen.getByRole("form", { name: "Add units under Rack 1" });
    const prefix = within(form).getByLabelText("Name prefix");
    await user.clear(prefix);
    await user.type(prefix, "Slot ");
    await user.clear(within(form).getByLabelText("First number"));
    await user.type(within(form).getByLabelText("First number"), "1");
    await user.clear(within(form).getByLabelText("How many"));
    await user.type(within(form).getByLabelText("How many"), "12");
    const reads = treeReads;
    await user.click(within(form).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(body).toEqual({ parentId: RACK1, prefix: "Slot ", start: 1, count: 12 }));
    await waitFor(() => expect(treeReads).toBeGreaterThan(reads));
  });

  it("duplicates a group under a new name", async () => {
    let body: unknown = null;
    let dupId = "";
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/:id/duplicate", async ({ request, params }) => {
        body = await request.json();
        dupId = String(params.id);
        return HttpResponse.json(node({ id: "00000000-0000-0000-0000-0000000000a9", parentId: ROOT, kind: "group", name: "Rack 3" }));
      }),
    );
    const { user } = renderTree();
    const menu = await openActions(user, "Rack 1");
    await user.click(within(menu).getByRole("button", { name: /Duplicate/ }));
    const form = screen.getByRole("form", { name: "Duplicate Rack 1" });
    const name = within(form).getByLabelText("Name of the copy");
    await user.clear(name);
    await user.type(name, "Rack 2");
    await user.click(within(form).getByRole("button", { name: "Duplicate" }));
    await waitFor(() => expect(body).toEqual({ name: "Rack 2" }));
    expect(dupId).toBe(RACK1);
  });

  it("edits a unit's traits in place: Save is disabled until a change, then PATCHes the traits", async () => {
    let body: unknown = null;
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(node({ id: SLOT1, parentId: RACK1, kind: "unit", name: "Slot 1", traits: { level: "Top" } }));
      }),
    );
    const { user } = renderTree(`/admin/inventory/${ROOT}?node=${SLOT1}`);
    const details = await screen.findByRole("form", { name: "Details" });
    const save = within(details).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    expect(within(details).getByLabelText("Level")).toHaveValue("Ground");

    await user.selectOptions(within(details).getByLabelText("Level"), "Top");
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(body).toEqual({ traits: { level: "Top" } }));
  });

  it("shows the holder of a taken unit with a link to the permit, and the permit types that sell it", async () => {
    renderTree(`/admin/inventory/${ROOT}?node=${SLOT2}`);
    const link = await screen.findByRole("link", { name: "Permit K-007" });
    expect(link).toHaveAttribute("href", "/admin/permits/K-007");
    expect(screen.getByText(/ends Sep 30, 2027/)).toBeInTheDocument();
    const soldBy = screen.getByRole("region", { name: "Sold by" });
    expect(within(soldBy).getByText("Kayak rack")).toBeInTheDocument();
    expect(within(soldBy).getByText(/through Town Beach/)).toBeInTheDocument();
  });

  it("warns before retiring a taken unit, naming the holder and the end date", async () => {
    let body: unknown = null;
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(node({ id: SLOT2, parentId: RACK1, kind: "unit", name: "Slot 2", active: false }));
      }),
    );
    const { user } = renderTree();
    const menu = await openActions(user, "Slot 2");
    await user.click(within(menu).getByRole("button", { name: /Retire/ }));
    expect(body).toBeNull();
    const warn = screen.getByRole("group", { name: "Retire Slot 2" });
    expect(within(warn).getByText(/held by Jane Doe until Sep 30, 2027/)).toBeInTheDocument();
    await user.click(within(warn).getByRole("button", { name: /Retire it/ }));
    await waitFor(() => expect(body).toEqual({ active: false }));
  });

  it("shows the server's reason when a delete is refused", async () => {
    server.use(
      http.delete("*/api/v1/admin/inventory/nodes/:id", () =>
        HttpResponse.json({ message: "A permit uses Slot 1. Retire it instead." }, { status: 409 }),
      ),
    );
    const { user } = renderTree();
    const menu = await openActions(user, "Slot 1");
    await user.click(within(menu).getByRole("button", { name: /Delete/ }));
    await user.click(within(screen.getByRole("group", { name: "Delete Slot 1" })).getByRole("button", { name: /Delete it/ }));
    expect(await screen.findByText("A permit uses Slot 1. Retire it instead.")).toBeInTheDocument();
  });

  it("moves a node to another group; the choices leave out the node's own subtree", async () => {
    let body: unknown = null;
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(node({ id: RACK1, parentId: RACK2, kind: "group", name: "Rack 1" }));
      }),
    );
    const { user } = renderTree();
    const menu = await openActions(user, "Rack 1");
    await user.click(within(menu).getByRole("button", { name: /Move to/ }));
    const form = screen.getByRole("form", { name: "Move Rack 1" });
    const select = within(form).getByLabelText("New parent group");
    const options = within(select).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Choose a group…", "Town Beach › Rack 2"]);
    await user.selectOptions(select, RACK2);
    await user.click(within(form).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(body).toEqual({ parentId: RACK2 }));
  });

  it("saves a drawn shape and removes a shape", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(node({ id: RACK2, parentId: ROOT, kind: "group", name: "Rack 2" }));
      }),
    );
    const tree = makeTree();
    tree.nodes[2] = { ...tree.nodes[2], geom: { type: "Point", coordinates: [-70.2, 42.05] } as never };
    server.use(http.get("*/api/v1/admin/inventory/:rootId", () => HttpResponse.json(tree)));
    const { user } = renderTree(`/admin/inventory/${ROOT}?node=${RACK2}`);
    const shape = await screen.findByRole("region", { name: "Map shape" });
    expect(within(shape).getByText("A point")).toBeInTheDocument();

    await act(() => editor.features["inv-area"].onCreate({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }));
    await waitFor(() => expect(bodies[0]).toEqual({ geom: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } }));

    await user.click(within(shape).getByRole("button", { name: "Remove shape" }));
    await waitFor(() => expect(bodies[1]).toEqual({ clearGeom: true }));
  });

  it("adds a select trait on the Traits tab and shows a refusal at the trait list", async () => {
    let body: unknown = null;
    server.use(
      http.put("*/api/v1/admin/inventory/:rootId/traits", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ message: "Units still use the trait Color.", field: "traitDefs" }, { status: 409 });
      }),
    );
    const { user } = renderTree(`/admin/inventory/${ROOT}?tab=traits`);
    const form = await screen.findByRole("form", { name: "Traits" });
    expect(within(form).getByRole("button", { name: "Save traits" })).toBeDisabled();

    await user.click(within(form).getByRole("button", { name: "+ Add trait" }));
    const names = within(form).getAllByLabelText("Trait name");
    await user.type(names[1], "Row");
    await user.selectOptions(within(form).getAllByLabelText("Trait type")[1], "select");
    await user.type(within(form).getAllByLabelText("Choices")[1], "Front, Back");
    await user.click(within(form).getByRole("button", { name: "Save traits" }));

    await waitFor(() =>
      expect(body).toEqual({
        traitDefs: [
          { key: "level", label: "Level", fieldType: "select", options: ["Ground", "Top"] },
          { key: "row", label: "Row", fieldType: "select", options: ["Front", "Back"] },
        ],
      }),
    );
    const list = screen.getByRole("list", { name: "Trait list" });
    expect(await within(list).findByText("Units still use the trait Color.")).toBeInTheDocument();
  });
});
