import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import AdminInventory from "./AdminInventory";
import { PermitLocations } from "../inventory/PermitLocations";
import AdminInventoryTree from "./AdminInventoryTree";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import { act } from "@testing-library/react";
import { useLocation } from "react-router";

// LocationProbe shows the router's location, so a test can see a redirect.
function LocationProbe() {
  const l = useLocation();
  return <span data-testid="location">{l.pathname + l.search}</span>;
}

// MapLibre and Terra Draw cannot run in jsdom (convention #17's carve-out). The map module is
// stubbed, and useMapEditor is replaced by a fake that keeps the features the page passes, so
// a test can finish a "drawing" and check the PATCH the page sends.
vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);
const editor = vi.hoisted(() => ({
  features: {} as Record<string, { onCreate: (g: unknown) => Promise<void>; onUpdate: (id: string, g: unknown) => Promise<void> }>,
  target: null as { kind: string; id: string } | null,
  dragged: null as unknown,
  startEdit: undefined as unknown as import("vitest").Mock,
  startDraw: undefined as unknown as import("vitest").Mock,
}));
vi.mock("../map/useMapEditor", async () => {
  const { vi: v } = await import("vitest");
  editor.startEdit = v.fn();
  editor.startDraw = v.fn();
  const stable = {
    get target() {
      return editor.target;
    },
    coordText: "",
    setCoordText: () => {},
    startDraw: (...args: unknown[]) => editor.startDraw(...args),
    startEdit: (...args: unknown[]) => editor.startEdit(...args),
    exitEdit: () => {},
    saveDragged: async () => true,
    applyCoordText: async () => true,
    draggedGeometry: () => editor.dragged,
    parseCoordText: () => null,
    setFeatureGeometry: () => true,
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
  capacity: 1,
  unlimited: false,
  heldCount: 0,
  geom: null,
  markerPoint: null,
  status: null,
  holder: null,
  code: "",
  slug: "",
  ...o,
});

function makeTree() {
  const root = node({ id: ROOT, parentId: null, kind: "group", name: "Town Beach", slug: "town-beach", openCount: 1, totalCount: 2 });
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
let slugReads: string[] = [];
beforeEach(() => {
  treeReads = 0;
  slugReads = [];
  editor.target = null;
  editor.dragged = null;
  editor.startEdit.mockReset();
  server.use(
    http.get("*/api/v1/admin/inventory/:rootId", () => {
      treeReads++;
      return HttpResponse.json(makeTree());
    }),
    http.get("*/api/v1/admin/inventory/by-slug/:slug", ({ params }) => {
      slugReads.push(String(params.slug));
      return params.slug === "town-beach" ? HttpResponse.json(makeTree()) : HttpResponse.json({ message: "not found" }, { status: 404 });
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

function renderTree(route = `/console/inventory/${ROOT}`) {
  return renderWithProviders(<AdminInventoryTree />, {
    routes: [
      { path: "/console/inventory/:slug", element: <AdminInventoryTree /> },
      { path: "/console/inventory", element: <p>The inventory list</p> },
    ],
    route,
  });
}

// openActions opens the "⋯" menu of a row and returns the menu.
async function openActions(user: ReturnType<typeof renderTree>["user"], name: string) {
  await user.click(await screen.findByRole("button", { name: `More actions for ${name}` }));
  return screen.getByRole("group", { name: `Actions for ${name}` });
}

// openAddPlaces clicks the row's visible "+ Add spots" button and returns the form.
async function openAddPlaces(user: ReturnType<typeof renderTree>["user"], name: string) {
  await user.click(await screen.findByRole("button", { name: `Add spots to ${name}` }));
  return screen.getByRole("form", { name: `Add spots to ${name}` });
}

describe("AdminInventory (the list)", () => {
  it("lists the trees with their open counts; New location creates one and opens it", async () => {
    let posted: unknown = null;
    server.use(
      http.get("*/api/v1/admin/inventory", () =>
        HttpResponse.json([{ id: ROOT, name: "Town Beach", slug: "town-beach", active: true, openCount: 3, totalCount: 24 }]),
      ),
      http.post("*/api/v1/admin/inventory", async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ id: "00000000-0000-0000-0000-0000000000ff", name: "Dinghy dock", slug: "dinghy-dock", active: true, openCount: 0, totalCount: 0 });
      }),
    );
    const { user } = renderWithProviders(<AdminInventory />, {
      routes: [
        { path: "/console/inventory", element: <AdminInventory /> },
        { path: "/console/inventory/dinghy-dock", element: <p>Opened the tree</p> },
      ],
      route: "/console/inventory",
    });

    expect(await screen.findByRole("link", { name: /Town Beach/ })).toHaveAttribute("href", "/console/inventory/town-beach");
    expect(screen.getByText("3 of 24 open")).toBeInTheDocument();
    await waitFor(() => expect(document.title).toMatch(/^Locations/));

    await user.click(screen.getByRole("button", { name: "New location" }));
    await user.type(screen.getByLabelText("Name"), "Dinghy dock");
    // The link fills itself from the name.
    expect(screen.getByLabelText("Link")).toHaveValue("dinghy-dock");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Opened the tree")).toBeInTheDocument();
    expect(posted).toEqual({ name: "Dinghy dock", slug: "dinghy-dock" });
  });

  it("keeps an edited link and shows a taken link under the field", async () => {
    let posted: unknown = null;
    server.use(
      http.get("*/api/v1/admin/inventory", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/inventory", async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ message: "beach is already used by Town Beach.", field: "slug" }, { status: 409 });
      }),
    );
    const { user } = renderWithProviders(<AdminInventory />, { path: "/console/inventory", route: "/console/inventory" });
    await user.click(await screen.findByRole("button", { name: "New location" }));
    await user.type(screen.getByLabelText("Link"), "beach");
    await user.type(screen.getByLabelText("Name"), "North Beach");
    expect(screen.getByLabelText("Link")).toHaveValue("beach");
    await user.click(screen.getByRole("button", { name: "Create" }));
    const form = screen.getByRole("form", { name: "New location" });
    expect(await within(form).findByText("beach is already used by Town Beach.")).toBeInTheDocument();
    expect(posted).toEqual({ name: "North Beach", slug: "beach" });
  });

  it("shows archived locations and spots, restores cleanly, and resolves slug or code conflicts", async () => {
    const ARCHIVED_ROOT = "00000000-0000-0000-0000-0000000000d1";
    const ARCHIVED_UNIT = "00000000-0000-0000-0000-0000000000d2";
    const ARCHIVED_CHILD = "00000000-0000-0000-0000-0000000000d3";

    let archivedList = [
      {
        id: ARCHIVED_ROOT,
        parentId: null,
        rootId: ARCHIVED_ROOT,
        kind: "group" as const,
        name: "South Cove",
        code: "",
        slug: "south-cove",
        active: true,
        parentLabel: "",
        parentArchived: false,
        removedAt: "2026-12-09T12:00:00Z",
      },
      {
        id: ARCHIVED_UNIT,
        parentId: RACK1,
        rootId: ROOT,
        kind: "unit" as const,
        name: "Slot 9",
        code: "097",
        slug: "",
        active: true,
        parentLabel: "Town Beach › Rack 1",
        parentArchived: false,
        removedAt: "2026-12-09T12:05:00Z",
      },
      {
        id: ARCHIVED_CHILD,
        parentId: ARCHIVED_ROOT,
        rootId: ARCHIVED_ROOT,
        kind: "unit" as const,
        name: "Cove 1",
        code: "C1",
        slug: "",
        active: true,
        parentLabel: "South Cove",
        parentArchived: true,
        removedAt: "2026-12-09T12:00:00Z",
      },
    ];
    let activeRoots = [
      { id: ROOT, name: "Town Beach", slug: "town-beach", active: true, openCount: 3, totalCount: 24, unlimited: false, heldCount: 0 },
    ];
    const restoreBodies: Array<{ id: string; body: unknown }> = [];

    server.use(
      http.get("*/api/v1/admin/inventory", () => HttpResponse.json(activeRoots)),
      http.get("*/api/v1/admin/inventory/archived", () => HttpResponse.json(archivedList)),
      http.post("*/api/v1/admin/inventory/nodes/:id/restore", async ({ params, request }) => {
        const id = String(params.id);
        const body = (await request.json().catch(() => ({}))) as { slug?: string; code?: string };
        restoreBodies.push({ id, body });

        if (id === ARCHIVED_CHILD) {
          return HttpResponse.json({ message: "Restore South Cove first.", field: "parentId" }, { status: 400 });
        }
        if (id === ARCHIVED_ROOT) {
          if (!body.slug || body.slug === "south-cove") {
            return HttpResponse.json(
              { message: 'An active location already uses the link "south-cove". Enter a new link to restore this one.', field: "slug" },
              { status: 400 },
            );
          }
          archivedList = archivedList.filter((item) => item.id !== ARCHIVED_ROOT && item.id !== ARCHIVED_CHILD);
          activeRoots = [
            ...activeRoots,
            { id: ARCHIVED_ROOT, name: "South Cove", slug: body.slug, active: true, openCount: 1, totalCount: 1, unlimited: false, heldCount: 0 },
          ];
          return HttpResponse.json(node({ id: ARCHIVED_ROOT, parentId: null, kind: "group", name: "South Cove", slug: body.slug }));
        }
        if (id === ARCHIVED_UNIT) {
          if (!body.code || body.code === "097") {
            return HttpResponse.json(
              { message: 'An active spot already uses the code "097". Enter a new code to restore this one.', field: "code" },
              { status: 400 },
            );
          }
          archivedList = archivedList.filter((item) => item.id !== ARCHIVED_UNIT);
          return HttpResponse.json(node({ id: ARCHIVED_UNIT, parentId: RACK1, kind: "unit", name: "Slot 9", code: body.code }));
        }
        return HttpResponse.json({ message: "Not found" }, { status: 404 });
      }),
    );

    const { user } = renderWithProviders(<AdminInventory />, { path: "/console/inventory", route: "/console/inventory" });
    await screen.findByRole("link", { name: /Town Beach/ });

    // Switch to Archived tab.
    await user.click(screen.getByRole("tab", { name: "Archived" }));
    const archivedUl = await screen.findByRole("list", { name: "Archived locations" });
    expect(within(archivedUl).getByText("South Cove")).toBeInTheDocument();
    expect(within(archivedUl).getByText("097 · Slot 9")).toBeInTheDocument();
    expect(within(archivedUl).getByText(/Inside Town Beach › Rack 1/)).toBeInTheDocument();

    // Child under archived parent flashes server refusal.
    const rows = within(archivedUl).getAllByRole("listitem");
    await user.click(within(rows[2]).getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("Restore South Cove first.")).toBeInTheDocument();

    // Slug conflict opens RestoreConflictDialog for location link, then restores with new slug.
    await user.click(within(rows[0]).getByRole("button", { name: "Restore" }));
    const slugDialog = await screen.findByRole("dialog", { name: "Restore location" });
    const slugInput = within(slugDialog).getByLabelText("New link");
    expect(slugInput).toHaveValue("south-cove");
    await user.clear(slugInput);
    await user.type(slugInput, "south-cove-2");
    await user.click(within(slugDialog).getByRole("button", { name: "Restore location" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Restore location" })).not.toBeInTheDocument());
    expect(await screen.findByText("South Cove restored.")).toBeInTheDocument();

    // Code conflict opens RestoreConflictDialog for spot code, then restores with new code.
    const remainingRows = within(screen.getByRole("list", { name: "Archived locations" })).getAllByRole("listitem");
    expect(remainingRows).toHaveLength(1);
    await user.click(within(remainingRows[0]).getByRole("button", { name: "Restore" }));
    const codeDialog = await screen.findByRole("dialog", { name: "Restore spot" });
    const codeInput = within(codeDialog).getByLabelText("New code");
    expect(codeInput).toHaveValue("097");
    await user.clear(codeInput);
    await user.type(codeInput, "197");
    await user.click(within(codeDialog).getByRole("button", { name: "Restore spot" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Restore spot" })).not.toBeInTheDocument());
    expect(await screen.findByText("197 restored.")).toBeInTheDocument();
    expect(await screen.findByText("No archived locations or spots.")).toBeInTheDocument();

    // Restored root appears in Active tab.
    await user.click(screen.getByRole("tab", { name: "Active" }));
    expect(await screen.findByRole("link", { name: /South Cove/ })).toHaveAttribute("href", "/console/inventory/south-cove-2");
    expect(restoreBodies).toEqual([
      { id: ARCHIVED_CHILD, body: {} },
      { id: ARCHIVED_ROOT, body: {} },
      { id: ARCHIVED_ROOT, body: { slug: "south-cove-2" } },
      { id: ARCHIVED_UNIT, body: {} },
      { id: ARCHIVED_UNIT, body: { code: "197" } },
    ]);
  });
});

describe("AdminInventoryTree (slug URLs)", () => {
  it("reads a tree by its slug", async () => {
    renderTree("/console/inventory/town-beach");
    expect(await screen.findByRole("list", { name: "Inventory tree" })).toBeInTheDocument();
    expect(slugReads).toEqual(["town-beach"]);
    expect(treeReads).toBe(0);
  });

  it("reads an old id link by id and moves to the slug URL, keeping the query", async () => {
    renderWithProviders(<AdminInventoryTree />, {
      routes: [
        { path: "/console/inventory/:slug", element: <><AdminInventoryTree /><LocationProbe /></> },
      ],
      route: `/console/inventory/${ROOT}?node=${RACK1}`,
    });
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(`/console/inventory/town-beach?node=${RACK1}`));
    expect(await screen.findByRole("list", { name: "Inventory tree" })).toBeInTheDocument();
    expect(treeReads).toBe(1);
    expect(slugReads).toEqual([]);
  });

  it("says so when no tree has the slug", async () => {
    renderTree("/console/inventory/nowhere");
    expect(await screen.findByText(/We could not find this location/)).toBeInTheDocument();
  });

  it("saves the root's link, shows the public page, and moves to the new URL; a taken link shows under the field", async () => {
    const bodies: unknown[] = [];
    let slug = "town-beach";
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        const b = (await request.json()) as { slug?: string };
        bodies.push(b);
        if (b.slug === "taken") return HttpResponse.json({ message: "taken is already used by Dinghy dock.", field: "slug" }, { status: 409 });
        slug = b.slug ?? slug;
        return HttpResponse.json(node({ id: ROOT, parentId: null, kind: "group", name: "Town Beach", slug }));
      }),
      http.get("*/api/v1/admin/inventory/:rootId", () => {
        treeReads++;
        const t = makeTree();
        t.root.slug = slug;
        t.nodes[0] = t.root;
        return HttpResponse.json(t);
      }),
    );
    const { user } = renderWithProviders(<AdminInventoryTree />, {
      routes: [{ path: "/console/inventory/:slug", element: <><AdminInventoryTree /><LocationProbe /></> }],
      route: "/console/inventory/town-beach",
    });
    // The panel can re-render while the tree reloads, so find the form again at each step.
    const details = () => screen.getByRole("form", { name: "Details" });
    await screen.findByRole("form", { name: "Details" });
    const publicUrl = (slug: string) => `${window.location.origin}/provincetown/inventory/${slug}`;
    expect(within(details()).getByRole("link", { name: publicUrl("town-beach") })).toHaveAttribute("href", publicUrl("town-beach"));
    expect(within(details()).getByRole("button", { name: "Copy" })).toBeInTheDocument();
    const link = () => within(details()).getByLabelText("Link");
    expect(within(details()).queryByRole("button", { name: "Save" })).toBeNull();

    // Invalid empty link shows inline error and blocks PATCH.
    await user.clear(link());
    await user.tab();
    expect(within(details()).getByText("Give it a link, for example kayak-racks.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.type(link(), "taken");
    await user.tab();
    await waitFor(() => expect(within(details()).getByText("taken is already used by Dinghy dock.")).toBeInTheDocument());

    await user.clear(link());
    await user.type(link(), "Beach");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/console/inventory/beach"), { timeout: 2000 });
    expect(bodies).toEqual([{ slug: "taken" }, { slug: "beach" }]);
    expect(await within(screen.getByRole("form", { name: "Details" })).findByRole("link", { name: publicUrl("beach") })).toBeInTheDocument();
    expect(within(details()).getByRole("status")).toHaveTextContent("Saved ✓");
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
    await waitFor(() => expect(document.title).toMatch(/^Locations/));

    const form = await openAddPlaces(user, "Rack 1");
    const prefix = within(form).getByLabelText("Name prefix");
    await user.clear(prefix);
    await user.type(prefix, "Slot ");
    await user.clear(within(form).getByLabelText("Start number"));
    await user.type(within(form).getByLabelText("Start number"), "1");
    await user.clear(within(form).getByLabelText("How many"));
    await user.type(within(form).getByLabelText("How many"), "12");
    // A tree with no numeric code opens with the name fields.
    expect(within(form).getByRole("button", { name: /Give them names too/ })).toHaveAttribute("aria-expanded", "true");
    expect(within(form).getByText("Makes Slot 1 to Slot 12")).toBeInTheDocument();
    const reads = treeReads;
    await user.click(within(form).getByRole("button", { name: "Add 12 spots" }));

    await waitFor(() => expect(body).toEqual({ parentId: RACK1, rows: [{ prefix: "Slot ", start: 1, count: 12 }] }));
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

  it("autosaves a unit's traits at once on discrete change and resets SaveStatus when switching nodes", async () => {
    let body: unknown = null;
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(node({ id: SLOT1, parentId: RACK1, kind: "unit", name: "Slot 1", traits: { level: "Top" } }));
      }),
    );
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${SLOT1}`);
    const details = await screen.findByRole("form", { name: "Details" });
    expect(within(details).queryByRole("button", { name: "Save" })).toBeNull();
    expect(within(details).getByLabelText("Level")).toHaveValue("Ground");

    await user.selectOptions(within(details).getByLabelText("Level"), "Top");
    await waitFor(() => expect(body).toEqual({ traits: { level: "Top" } }));
    expect(within(details).getByRole("status")).toHaveTextContent("Saved ✓");

    // Switching nodes resets SaveStatus back to idle.
    await user.click(within(screen.getByRole("list", { name: "Inventory tree" })).getByText("Rack 1"));
    await waitFor(() => expect(within(screen.getByRole("form", { name: "Details" })).getByRole("status")).toBeEmptyDOMElement());
  });

  it("shows the holder of a taken unit with a link to the permit, and the permit types that sell it", async () => {
    renderTree(`/console/inventory/${ROOT}?node=${SLOT2}`);
    const link = await screen.findByRole("link", { name: "Permit K-007" });
    expect(link).toHaveAttribute("href", "/console/permits/K-007");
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
    const select = within(form).getByLabelText("New parent location");
    const options = within(select).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Choose a location…", "Town Beach › Rack 2"]);
    await user.selectOptions(select, RACK2);
    await user.click(within(form).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(body).toEqual({ parentId: RACK2 }));
  });

  it("flags a place with no GPS", async () => {
    renderTree();
    expect(await screen.findByRole("button", { name: /GPS missing for Slot 1/ })).toBeInTheDocument();
  });

  it("the GPS-missing flag selects the place and starts a point; one click on the map saves it", async () => {
    let body: unknown = null;
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request, params }) => {
        body = { id: params.id, ...((await request.json()) as object) };
        return HttpResponse.json(node({ id: RACK2, parentId: ROOT, kind: "group", name: "Rack 2" }));
      }),
    );
    const { user } = renderTree();
    editor.startDraw.mockClear();
    await user.click(await screen.findByRole("button", { name: /GPS missing for Rack 2/ }));
    const shape = await screen.findByRole("region", { name: "Map shape" });
    // The point is in drawing with no other click.
    await waitFor(() => expect(editor.startDraw).toHaveBeenCalledWith("inv-point"));
    expect(within(shape).getByText(/Click the map where it is\./)).toBeInTheDocument();
    expect(within(shape).getByRole("button", { name: "Place a point" })).toHaveAttribute("aria-pressed", "true");
    // The click on the map (the drawing controller's onCreate) saves at once, on the flagged node.
    const point = { type: "Point", coordinates: [-70.18, 42.05] };
    await act(() => editor.features["inv-point"].onCreate(point));
    await waitFor(() => expect(body).toEqual({ id: RACK2, geom: point }));
    await waitFor(() => expect(within(shape).queryByText(/Click the map where it is\./)).not.toBeInTheDocument());
    expect(within(shape).getByRole("status")).toHaveTextContent("Saved ✓");
  });

  it("a location offers a point and an area, each with its own button", async () => {
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${RACK2}`);
    const shape = await screen.findByRole("region", { name: "Map shape" });
    editor.startDraw.mockClear();
    await user.click(within(shape).getByRole("button", { name: "Draw an area" }));
    expect(editor.startDraw).toHaveBeenCalledWith("inv-area");
    expect(within(shape).getByText(/Click the first corner again to finish\./)).toBeInTheDocument();
  });

  it("clears the GPS-missing flag on a spot once its location shares a point", async () => {
    server.use(
      http.get("*/api/v1/admin/inventory/:rootId", () => {
        const t = makeTree();
        const rack = t.nodes.find((n) => (n as { id?: string }).id === RACK1)!;
        Object.assign(rack, { geom: { type: "Point", coordinates: [-70.2, 42.05] }, markerPoint: [-70.2, 42.05], sharesLocation: true });
        return HttpResponse.json(t);
      }),
    );
    renderTree();
    // Rack 2 (empty, no point) still nags, which proves the tree is loaded.
    expect(await screen.findByRole("button", { name: /GPS missing for Rack 2/ })).toBeInTheDocument();
    // Slot 1 inherits Rack 1's shared point, so it does not.
    expect(screen.queryByRole("button", { name: /GPS missing for Slot 1/ })).not.toBeInTheDocument();
  });

  it("shares a location's GPS with the places inside it", async () => {
    let body: unknown = null;
    server.use(
      http.get("*/api/v1/admin/inventory/:rootId", () => {
        const t = makeTree();
        const rack = t.nodes.find((n) => (n as { id?: string }).id === RACK1)!;
        Object.assign(rack, { geom: { type: "Point", coordinates: [-70.2, 42.05] }, markerPoint: [-70.2, 42.05] });
        return HttpResponse.json(t);
      }),
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(node({ id: RACK1, parentId: ROOT, kind: "group", name: "Rack 1" }));
      }),
    );
    const { user } = renderTree();
    const menu = await openActions(user, "Rack 1");
    await user.click(within(menu).getByRole("button", { name: /Spots use this location/ }));
    await waitFor(() => expect(body).toEqual({ sharesLocation: true }));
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
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${RACK2}`);
    const shape = await screen.findByRole("region", { name: "Map shape" });
    expect(within(shape).getByText("A point")).toBeInTheDocument();

    await act(() => editor.features["inv-area"].onCreate({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }));
    await waitFor(() => expect(bodies[0]).toEqual({ geom: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } }));

    await user.click(within(shape).getByRole("button", { name: "Remove shape" }));
    await waitFor(() => expect(bodies[1]).toEqual({ clearGeom: true }));
  });

  it("autosaves trait additions, reordering, and removals on the Traits tab, and shows refusals or Retry", async () => {
    const bodies: unknown[] = [];
    let failMode: "none" | "409" | "500" = "none";
    let currentTree = makeTree();
    server.use(
      http.put("*/api/v1/admin/inventory/:rootId/traits", async ({ request }) => {
        const b = (await request.json()) as { traitDefs: Array<{ key: string; label: string; fieldType: string; options?: string[] }> };
        bodies.push(b);
        if (failMode === "409") {
          return HttpResponse.json({ message: "Units still use the trait Color.", field: "traitDefs" }, { status: 409 });
        }
        if (failMode === "500") {
          return HttpResponse.json({ message: "Trait storage offline." }, { status: 500 });
        }
        currentTree = {
          ...currentTree,
          traitDefs: b.traitDefs.map((d, idx) => ({ rootId: ROOT, key: d.key, label: d.label, fieldType: d.fieldType as never, options: d.options ?? [], position: idx })),
        };
        return HttpResponse.json(currentTree);
      }),
    );
    const { user } = renderTree(`/console/inventory/${ROOT}?tab=traits`);
    const form = await screen.findByRole("form", { name: "Traits" });
    expect(within(form).queryByRole("button", { name: "Save traits" })).toBeNull();

    // Adding a trait, naming it, changing to select, and adding choices autosaves.
    await user.click(within(form).getByRole("button", { name: "+ Add trait" }));
    const names = within(form).getAllByLabelText("Trait name");
    await user.type(names[1], "Row");
    await user.selectOptions(within(form).getAllByLabelText("Trait type")[1], "select");
    await user.type(within(form).getAllByLabelText("Choices")[1], "Front, Back");
    await user.tab();

    await waitFor(() =>
      expect(bodies.at(-1)).toEqual({
        traitDefs: [
          { key: "level", label: "Level", fieldType: "select", options: ["Ground", "Top"] },
          { key: "row", label: "Row", fieldType: "select", options: ["Front", "Back"] },
        ],
      }),
    );
    expect(within(form).getByRole("status")).toHaveTextContent("Saved ✓");

    // Reordering saves immediately.
    await user.click(within(form).getByRole("button", { name: "Move Row up" }));
    await waitFor(() =>
      expect(bodies.at(-1)).toEqual({
        traitDefs: [
          { key: "row", label: "Row", fieldType: "select", options: ["Front", "Back"] },
          { key: "level", label: "Level", fieldType: "select", options: ["Ground", "Top"] },
        ],
      }),
    );

    // Server 409 shows refusal at the trait list; 500 shows Retry and recovers.
    failMode = "409";
    await user.click(within(form).getAllByRole("button", { name: "remove" })[0]);
    const list = screen.getByRole("list", { name: "Trait list" });
    expect(await within(list).findByText("Units still use the trait Color.")).toBeInTheDocument();

    failMode = "500";
    await user.click(within(form).getByRole("button", { name: "Retry" }));
    expect(await within(form).findByText("Trait storage offline.")).toBeInTheDocument();
    failMode = "none";
    await user.click(within(form).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(form).getByRole("status")).toHaveTextContent("Saved ✓"));

    // A failed save of an unsaved row clears SaveStatus if that row is removed.
    failMode = "500";
    await user.click(within(form).getByRole("button", { name: "+ Add trait" }));
    await user.type(within(form).getAllByLabelText("Trait name")[1], "Color");
    await user.tab();
    expect(await within(form).findByText("Trait storage offline.")).toBeInTheDocument();
    await user.click(within(form).getAllByRole("button", { name: "remove" })[1]);
    expect(within(form).getByRole("status")).toBeEmptyDOMElement();
  });
});

// serveTree serves the default tree with some nodes changed (by index in makeTree().nodes).
function serveTree(changes: Record<number, Record<string, unknown>>) {
  const tree = makeTree();
  for (const [i, c] of Object.entries(changes)) tree.nodes[Number(i)] = { ...tree.nodes[Number(i)], ...c } as never;
  server.use(http.get("*/api/v1/admin/inventory/:rootId", () => HttpResponse.json(tree)));
}

const SQUARE = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };

describe("AdminInventoryTree (shapes, restore, checks)", () => {
  it("starts fresh on another node: no stale area choice and no drawing in progress", async () => {
    serveTree({ 2: { geom: SQUARE } });
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${RACK2}`);
    const shape = await screen.findByRole("region", { name: "Map shape" });
    await user.click(within(shape).getByRole("button", { name: "Draw a new area" }));
    expect(within(shape).getByText(/add each corner/)).toBeInTheDocument();

    await user.click(within(screen.getByRole("list", { name: "Inventory tree" })).getByText("Rack 1"));
    await waitFor(() => expect(within(shape).getByRole("button", { name: "Place a point" })).toBeInTheDocument());
    expect(within(shape).queryByText(/add each corner/)).not.toBeInTheDocument();
    expect(within(shape).getByRole("button", { name: "Draw an area" })).toHaveAttribute("aria-pressed", "false");
  });

  it("does not drag-edit an area with several parts; it offers to draw a new one or remove it", async () => {
    const multi = { type: "MultiPolygon", coordinates: [SQUARE.coordinates, [[[2, 2], [3, 2], [3, 3], [2, 2]]]] };
    serveTree({ 2: { geom: multi } });
    renderTree(`/console/inventory/${ROOT}?node=${RACK2}`);
    const shape = await screen.findByRole("region", { name: "Map shape" });
    expect(within(shape).getByText("This area has several parts; draw a new area to replace it.")).toBeInTheDocument();
    expect(within(shape).getByRole("button", { name: "Draw a new area" })).toBeInTheDocument();
    expect(within(shape).getByRole("button", { name: "Remove shape" })).toBeInTheDocument();
    expect(editor.startEdit).not.toHaveBeenCalled();
  });

  it("loads a one-part area for editing, autosaves dragged changes with SaveStatus, and retries failures", async () => {
    let failNext = true;
    const bodies: unknown[] = [];
    serveTree({ 2: { geom: SQUARE } });
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        bodies.push(await request.json());
        if (failNext) {
          return HttpResponse.json({ message: "Could not save shape." }, { status: 500 });
        }
        return HttpResponse.json(node({ id: RACK2, parentId: ROOT, kind: "group", name: "Rack 2" }));
      }),
    );
    editor.target = { kind: "inv-area", id: RACK2 };
    editor.dragged = SQUARE;
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${RACK2}`);
    const shape = await screen.findByRole("region", { name: "Map shape" });
    await waitFor(() => expect(editor.startEdit).toHaveBeenCalledWith("inv-area", RACK2, SQUARE));
    expect(within(shape).queryByRole("button", { name: "Save shape" })).not.toBeInTheDocument();
    expect(within(shape).getByText("Drag the shape on the map. Changes save at once.")).toBeInTheDocument();

    const moved = { type: "Polygon", coordinates: [[[0, 0], [2, 0], [2, 2], [0, 0]]] };
    await act(() => editor.features["inv-area"].onUpdate(RACK2, moved));
    expect(within(shape).getByRole("status")).toHaveTextContent("Could not save shape.");
    expect(bodies).toEqual([{ geom: moved }]);

    // Retry succeeds and shows Saved ✓.
    failNext = false;
    await user.click(within(shape).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(shape).getByRole("status")).toHaveTextContent("Saved ✓"));
    expect(bodies).toHaveLength(2);

    // Switching nodes resets SaveStatus back to idle.
    await user.click(within(screen.getByRole("list", { name: "Inventory tree" })).getByText("Rack 1"));
    await waitFor(() => expect(within(shape).getByRole("status")).toBeEmptyDOMElement());
  });

  it("a spot offers both Place a point and Draw an area, and saves a drawn polygon", async () => {
    let body: unknown = null;
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request, params }) => {
        body = { id: params.id, ...((await request.json()) as object) };
        return HttpResponse.json(node({ id: SLOT1, parentId: RACK1, kind: "unit", name: "Slot 1", geom: SQUARE }));
      }),
    );
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${SLOT1}`);
    const shape = await screen.findByRole("region", { name: "Map shape" });
    expect(within(shape).getByText("Place a point, or draw an area, so it shows on the map.")).toBeInTheDocument();
    expect(within(shape).getByRole("button", { name: "Place a point" })).toBeInTheDocument();
    editor.startDraw.mockClear();
    await user.click(within(shape).getByRole("button", { name: "Draw an area" }));
    expect(editor.startDraw).toHaveBeenCalledWith("inv-area");
    expect(within(shape).getByText(/Click the first corner again to finish\./)).toBeInTheDocument();

    await act(() => editor.features["inv-area"].onCreate(SQUARE));
    await waitFor(() => expect(body).toEqual({ id: SLOT1, geom: SQUARE }));
  });

  it("shows An area and Draw a new area when a spot already has a polygon", async () => {
    serveTree({ 3: { geom: SQUARE } });
    renderTree(`/console/inventory/${ROOT}?node=${SLOT1}`);
    const shape = await screen.findByRole("region", { name: "Map shape" });
    expect(within(shape).getByText("An area")).toBeInTheDocument();
    expect(within(shape).getByRole("button", { name: "Place a new point" })).toBeInTheDocument();
    expect(within(shape).getByRole("button", { name: "Draw a new area" })).toBeInTheDocument();
  });

  it("asks to restore the retired parent first, and sends nothing", async () => {
    let patched = false;
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", () => {
        patched = true;
        return HttpResponse.json({});
      }),
    );
    serveTree({ 1: { active: false }, 3: { active: false } });
    const { user } = renderTree();
    const menu = await openActions(user, "Slot 1");
    await user.click(within(menu).getByRole("button", { name: /Restore/ }));
    expect(await screen.findByText("Restore Rack 1 first; it stays retired while its parent is retired.")).toBeInTheDocument();
    expect(patched).toBe(false);
  });

  it("shows the server's reason when a restore is refused", async () => {
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", () =>
        HttpResponse.json({ message: "Restore Town Beach first.", field: "active" }, { status: 400 }),
      ),
    );
    serveTree({ 2: { active: false } });
    const { user } = renderTree();
    const menu = await openActions(user, "Rack 2");
    await user.click(within(menu).getByRole("button", { name: /Restore/ }));
    expect(await screen.findByText("Restore Town Beach first.")).toBeInTheDocument();
  });

  it("checks Add places on the client: a first number below 0 and a count above 500", async () => {
    let posted = false;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/bulk", () => {
        posted = true;
        return HttpResponse.json([]);
      }),
    );
    const { user } = renderTree();
    const form = await openAddPlaces(user, "Rack 1");
    await user.clear(within(form).getByLabelText("Start number"));
    await user.type(within(form).getByLabelText("Start number"), "-1");
    await user.clear(within(form).getByLabelText("How many"));
    await user.type(within(form).getByLabelText("How many"), "501");
    await user.click(within(form).getByRole("button", { name: "Add 501 spots" }));
    expect(within(form).getByText("Start at 0 or more.")).toBeInTheDocument();
    expect(within(form).getByText("Add between 1 and 500 spots at a time.")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("keeps a trait's error on that trait when another row is removed", async () => {
    let putCalled = false;
    server.use(
      http.put("*/api/v1/admin/inventory/:rootId/traits", () => {
        putCalled = true;
        return HttpResponse.json(makeTree());
      }),
    );
    const { user } = renderTree(`/console/inventory/${ROOT}?tab=traits`);
    const form = await screen.findByRole("form", { name: "Traits" });
    await user.click(within(form).getByRole("button", { name: "+ Add trait" }));
    await user.click(within(form).getByRole("button", { name: "+ Add trait" }));
    const names = within(form).getAllByLabelText("Trait name");
    await user.type(names[1], "Row");
    await user.selectOptions(within(form).getAllByLabelText("Trait type")[1], "select");
    const choices = within(form).getAllByLabelText("Choices")[1];
    choices.focus();
    await user.tab();
    // Row 2 ("Row") has no choices; row 3 has no name. Nothing was sent.
    expect(within(form).getByText("Add at least one choice.")).toBeInTheDocument();
    expect(within(form).getByText("Give the trait a name.")).toBeInTheDocument();
    expect(putCalled).toBe(false);

    // Remove row 2. The name error stays with row 3, which is now row 2.
    await user.click(within(form).getAllByRole("button", { name: "remove" })[1]);
    expect(within(form).queryByText("Add at least one choice.")).not.toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "Trait list" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[1]).getByText("Give the trait a name.")).toBeInTheDocument();
    expect(putCalled).toBe(false);
  });

  it("adds two rows of places with codes and no names; the codes follow the highest code and the row above", async () => {
    let body: unknown = null;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/bulk", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([]);
      }),
    );
    serveTree({ 3: { code: "0239" }, 4: { code: "0007" } });
    const { user } = renderTree();
    const tree = await screen.findByRole("list", { name: "Inventory tree" });
    // A unit with a code shows its code.
    expect(within(tree).getByText("0239")).toBeInTheDocument();

    const form = await openAddPlaces(user, "Rack 1");
    expect(within(form).getByText("Each row adds places with one level. Use a row per level.")).toBeInTheDocument();
    // The names are folded away: no name fields.
    expect(within(form).getByRole("button", { name: /Give them names too/ })).toHaveAttribute("aria-expanded", "false");
    expect(within(form).queryByLabelText("Name prefix")).not.toBeInTheDocument();
    const row1 = within(form).getByRole("group", { name: "Row 1" });
    expect(within(row1).getByLabelText("Codes from")).toHaveValue("0240");
    expect(within(row1).getByText("→ 0240 … 0249")).toBeInTheDocument();
    expect(within(row1).getByRole("option", { name: "(optional)" })).toBeInTheDocument();
    // The only row has no remove button.
    expect(within(form).queryByRole("button", { name: "Remove row 1" })).not.toBeInTheDocument();

    await user.click(within(form).getByRole("button", { name: "+ Add a row" }));
    const row2 = within(form).getByRole("group", { name: "Row 2" });
    expect(within(row2).getByLabelText("Codes from")).toHaveValue("0250");
    // A new count on row 1 moves row 2's suggested codes.
    await user.clear(within(row1).getByLabelText("How many"));
    await user.type(within(row1).getByLabelText("How many"), "4");
    expect(within(row1).getByText("→ 0240 · 0241 · 0242 · 0243")).toBeInTheDocument();
    expect(within(row2).getByLabelText("Codes from")).toHaveValue("0244");
    await user.selectOptions(within(row1).getByLabelText("Level"), "Top");
    await user.clear(within(row2).getByLabelText("How many"));
    await user.type(within(row2).getByLabelText("How many"), "2");
    await user.selectOptions(within(row2).getByLabelText("Level"), "Ground");
    await user.click(within(form).getByRole("button", { name: "Add 6 spots" }));

    await waitFor(() =>
      expect(body).toEqual({
        parentId: RACK1,
        rows: [
          { count: 4, codeStart: "0240", traits: { level: "Top" } },
          { count: 2, codeStart: "0244", traits: { level: "Ground" } },
        ],
      }),
    );
  });

  it("keeps a typed code when the row above changes, and sends names when they are open", async () => {
    let body: unknown = null;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/bulk", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([]);
      }),
    );
    serveTree({ 3: { code: "0239" } });
    const { user } = renderTree();
    const form = await openAddPlaces(user, "Rack 1");
    await user.click(within(form).getByRole("button", { name: "+ Add a row" }));
    const row1 = within(form).getByRole("group", { name: "Row 1" });
    const row2 = within(form).getByRole("group", { name: "Row 2" });
    await user.clear(within(row2).getByLabelText("Codes from"));
    await user.type(within(row2).getByLabelText("Codes from"), "0300");
    await user.clear(within(row1).getByLabelText("How many"));
    await user.type(within(row1).getByLabelText("How many"), "3");
    expect(within(row2).getByLabelText("Codes from")).toHaveValue("0300");

    await user.click(within(form).getByRole("button", { name: /Give them names too/ }));
    await user.clear(within(row2).getByLabelText("Name prefix"));
    await user.type(within(row2).getByLabelText("Name prefix"), "Low");
    await user.clear(within(row2).getByLabelText("Start number"));
    await user.type(within(row2).getByLabelText("Start number"), "5");
    await user.clear(within(row2).getByLabelText("How many"));
    await user.type(within(row2).getByLabelText("How many"), "2");
    expect(within(row2).getByText("Makes 0300 · 0301 — named Low 5 to Low 6")).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Add 5 spots" }));
    await waitFor(() =>
      expect(body).toEqual({
        parentId: RACK1,
        rows: [
          { prefix: "Slot ", start: 1, count: 3, codeStart: "0240" },
          { prefix: "Low", start: 5, count: 2, codeStart: "0300" },
        ],
      }),
    );
  });

  it("removes a row; the rows below follow the codes again", async () => {
    serveTree({ 3: { code: "0239" } });
    const { user } = renderTree();
    const form = await openAddPlaces(user, "Rack 1");
    await user.click(within(form).getByRole("button", { name: "+ Add a row" }));
    await user.click(within(form).getByRole("button", { name: "+ Add a row" }));
    expect(within(within(form).getByRole("group", { name: "Row 3" })).getByLabelText("Codes from")).toHaveValue("0260");
    expect(within(form).getByRole("button", { name: "Add 30 spots" })).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Remove row 2" }));
    expect(within(form).queryByRole("group", { name: "Row 3" })).not.toBeInTheDocument();
    expect(within(within(form).getByRole("group", { name: "Row 2" })).getByLabelText("Codes from")).toHaveValue("0250");
    expect(within(form).getByRole("button", { name: "Add 20 spots" })).toBeInTheDocument();
  });

  it("asks for a code start or a name before it sends a row with neither", async () => {
    let posted = false;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/bulk", () => {
        posted = true;
        return HttpResponse.json([]);
      }),
    );
    serveTree({ 3: { code: "0239" } });
    const { user } = renderTree();
    const form = await openAddPlaces(user, "Rack 1");
    await user.clear(within(form).getByLabelText("Codes from"));
    await user.click(within(form).getByRole("button", { name: "Add 10 spots" }));
    expect(within(form).getByText("Give a code start or a name.")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("shows + Add spots on a group, + Add location on the root, an empty group line, and a named ⋯ button", async () => {
    let body: unknown = null;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(node({ id: "00000000-0000-0000-0000-0000000000a9", parentId: ROOT, kind: "group", name: "Dock" }));
      }),
    );
    const { user } = renderTree();
    const tree = await screen.findByRole("list", { name: "Inventory tree" });
    expect(within(tree).getByRole("button", { name: "Add spots to Rack 1" })).toHaveTextContent("+ Add spots");
    expect(within(tree).queryByRole("button", { name: "Add spots to Town Beach" })).not.toBeInTheDocument();
    const more = within(tree).getByRole("button", { name: "More actions for Rack 1" });
    expect(more).toHaveAttribute("title", "More actions for Rack 1");
    expect(within(tree).getByRole("button", { name: "More actions for Slot 1" })).toBeInTheDocument();

    // Rack 2 has nothing under it.
    const empty = within(tree).getByText(/No spots yet/);
    await user.click(within(empty).getByRole("button", { name: "+ Add spots" }));
    expect(screen.getByRole("form", { name: "Add spots to Rack 2" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    // The ⋯ menu of a group keeps Add group, not Add places.
    const menu = await openActions(user, "Rack 1");
    expect(within(menu).getByRole("button", { name: /Add location/ })).toBeInTheDocument();
    expect(within(menu).queryByRole("button", { name: /Add places/ })).not.toBeInTheDocument();
    await user.click(within(menu).getByRole("button", { name: "Close" }));

    await user.click(within(tree).getByRole("button", { name: "Add location to Town Beach" }));
    const form = screen.getByRole("form", { name: "Add a location under Town Beach" });
    await user.type(within(form).getByLabelText("Location name"), "Dock");
    await user.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(body).toEqual({ parentId: ROOT, kind: "group", name: "Dock" }));
  });

  it("shows a server refusal on the row it names", async () => {
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/bulk", () =>
        HttpResponse.json({ message: "Row 2: Code 0244 is already used by Slot 9.", field: "code" }, { status: 409 }),
      ),
    );
    serveTree({ 3: { code: "0239" } });
    const { user } = renderTree();
    const form = await openAddPlaces(user, "Rack 1");
    await user.click(within(form).getByRole("button", { name: "+ Add a row" }));
    await user.click(within(form).getByRole("button", { name: "Add 20 spots" }));
    const row2 = within(form).getByRole("group", { name: "Row 2" });
    expect(await within(row2).findByText("Code 0244 is already used by Slot 9.")).toBeInTheDocument();
  });

  it("autosaves a unit's code and validates name; a code in use shows under the field", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        const b = (await request.json()) as { code?: string };
        bodies.push(b);
        if (b.code === "097") return HttpResponse.json({ message: "Code 097 is already used by Slot 2.", field: "code" }, { status: 409 });
        return HttpResponse.json(node({ id: SLOT1, parentId: RACK1, kind: "unit", name: "Slot 1", code: b.code }));
      }),
    );
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${SLOT1}`);
    const details = await screen.findByRole("form", { name: "Details" });
    const code = within(details).getByLabelText("Code");
    expect(within(details).queryByRole("button", { name: "Save" })).toBeNull();

    await user.type(code, "097");
    await user.tab();
    expect(await within(details).findByText("Code 097 is already used by Slot 2.")).toBeInTheDocument();

    await user.clear(code);
    await user.type(code, "098");
    expect(within(details).queryByText("Code 097 is already used by Slot 2.")).not.toBeInTheDocument();
    await waitFor(() => expect(bodies).toEqual([{ code: "097" }, { code: "098" }]), { timeout: 2000 });
    expect(within(details).getByRole("status")).toHaveTextContent("Saved ✓");

    // Empty name shows inline error and blocks PATCH.
    const nameInput = within(details).getByLabelText("Name");
    await user.clear(nameInput);
    await user.tab();
    expect(within(details).getByText("Give it a name.")).toBeInTheDocument();
    expect(bodies).toHaveLength(2);
  });

  it("does not offer a code on a group", async () => {
    renderTree(`/console/inventory/${ROOT}?node=${RACK1}`);
    const details = await screen.findByRole("form", { name: "Details" });
    expect(within(details).queryByLabelText("Code")).not.toBeInTheDocument();
  });

  it("puts a code clash with no row number on the row that makes the code", async () => {
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/bulk", () =>
        HttpResponse.json({ message: "Code 0252 is already used by Rack 9 › 0252.", field: "code" }, { status: 409 }),
      ),
    );
    serveTree({ 3: { code: "0239" } });
    const { user } = renderTree();
    const form = await openAddPlaces(user, "Rack 1");
    await user.click(within(form).getByRole("button", { name: "+ Add a row" }));
    // Row 1 makes 0240–0249, row 2 makes 0250–0259.
    expect(within(within(form).getByRole("group", { name: "Row 2" })).getByLabelText("Codes from")).toHaveValue("0250");
    await user.click(within(form).getByRole("button", { name: "Add 20 spots" }));
    const row2 = within(form).getByRole("group", { name: "Row 2" });
    expect(await within(row2).findByText("Code 0252 is already used by Rack 9 › 0252.")).toBeInTheDocument();
    expect(within(within(form).getByRole("group", { name: "Row 1" })).queryByText(/already used/)).not.toBeInTheDocument();
  });

  it("refuses rows whose codes overlap before it sends them", async () => {
    let posted = false;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/bulk", () => {
        posted = true;
        return HttpResponse.json([]);
      }),
    );
    serveTree({ 3: { code: "0239" } });
    const { user } = renderTree();
    const form = await openAddPlaces(user, "Rack 1");
    await user.click(within(form).getByRole("button", { name: "+ Add a row" }));
    const row2 = within(form).getByRole("group", { name: "Row 2" });
    await user.clear(within(row2).getByLabelText("Codes from"));
    await user.type(within(row2).getByLabelText("Codes from"), "0245");
    await user.click(within(form).getByRole("button", { name: "Add 20 spots" }));
    expect(within(row2).getByText("These codes overlap the codes of row 1.")).toBeInTheDocument();
    expect(posted).toBe(false);
  });
});

describe("AdminInventoryTree (the quantity of a place)", () => {
  const BEACH = "00000000-0000-0000-0000-0000000000e1";
  const DOCK = "00000000-0000-0000-0000-0000000000e2";

  it("Add location makes one shared place with no limit, open for permits at once", async () => {
    let body: unknown = null;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(node({ id: BEACH, parentId: ROOT, kind: "unit", name: "West beach", status: "open", unlimited: true, capacity: 0 }));
      }),
    );
    const { user } = renderTree();
    await user.click(await screen.findByRole("button", { name: "Add location to Town Beach" }));
    const form = screen.getByRole("form", { name: "Add a location under Town Beach" });
    // Numbered places is the first choice, and it asks for no quantity.
    expect(within(form).getByRole("radio", { name: /It has numbered spots/ })).toBeChecked();
    expect(within(form).queryByLabelText("Permits it holds")).not.toBeInTheDocument();

    await user.type(within(form).getByLabelText("Location name"), "West beach");
    await user.click(within(form).getByRole("radio", { name: /It is one shared location/ }));
    expect(within(form).getByLabelText("Permits it holds")).toHaveValue("unlimited");
    expect(within(form).getByText("The town can sell any number of permits for it.")).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(body).toEqual({ parentId: ROOT, kind: "unit", name: "West beach", unlimited: true }));
    expect(await screen.findByText("Location added. It is open for permits.")).toBeInTheDocument();
  });

  it("a shared place with a number sends the number, and refuses an empty one", async () => {
    let body: unknown = null;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(node({ id: DOCK, parentId: ROOT, kind: "unit", name: "Dinghy dock", status: "open", capacity: 12 }));
      }),
    );
    const { user } = renderTree();
    await user.click(await screen.findByRole("button", { name: "Add location to Town Beach" }));
    const form = screen.getByRole("form", { name: "Add a location under Town Beach" });
    await user.type(within(form).getByLabelText("Location name"), "Dinghy dock");
    await user.click(within(form).getByRole("radio", { name: /It is one shared location/ }));
    await user.selectOptions(within(form).getByLabelText("Permits it holds"), "number");
    await user.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(form).findByText("Enter a number of 1 or more, or choose No limit.")).toBeInTheDocument();
    expect(body).toBeNull();
    await user.type(within(form).getByLabelText("Number of permits"), "12");
    await user.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(body).toEqual({ parentId: ROOT, kind: "unit", name: "Dinghy dock", capacity: 12, unlimited: false }));
  });

  it("Add places sends no quantity for one permit each, and the quantity when each place holds more", async () => {
    const bodies: { rows: Record<string, unknown>[] }[] = [];
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/bulk", async ({ request }) => {
        bodies.push((await request.json()) as { rows: Record<string, unknown>[] });
        return HttpResponse.json([]);
      }),
    );
    const { user } = renderTree();
    let form = await openAddPlaces(user, "Rack 2");
    expect(within(form).getByLabelText("Each spot holds")).toHaveValue("one");
    await user.click(within(form).getByRole("button", { name: "Add 10 spots" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].rows[0]).not.toHaveProperty("capacity");
    expect(bodies[0].rows[0]).not.toHaveProperty("unlimited");

    form = await openAddPlaces(user, "Rack 2");
    await user.selectOptions(within(form).getByLabelText("Each spot holds"), "number");
    await user.type(within(form).getByLabelText("Number of permits"), "4");
    await user.click(within(form).getByRole("button", { name: "Add 10 spots" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].rows[0]).toMatchObject({ count: 10, capacity: 4, unlimited: false });
  });

  it("the tree and the panel say what a shared place still sells, and the panel changes the quantity", async () => {
    const tree = makeTree();
    tree.root = { ...tree.root, unlimited: true, heldCount: 10 } as never;
    tree.nodes[0] = tree.root;
    tree.nodes.push(
      node({ id: BEACH, parentId: ROOT, kind: "unit", name: "West beach", position: 2, status: "open", unlimited: true, capacity: 0, heldCount: 7 }) as never,
      node({ id: DOCK, parentId: ROOT, kind: "unit", name: "Dinghy dock", position: 3, status: "open", capacity: 12, heldCount: 3 }) as never,
    );
    let body: unknown = null;
    server.use(
      http.get("*/api/v1/admin/inventory/:rootId", () => HttpResponse.json(tree)),
      http.patch("*/api/v1/admin/inventory/nodes/:id", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ message: "This place holds 7 active permits now. Use 7 or more, or end a permit first.", field: "capacity" }, { status: 409 });
      }),
    );
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${BEACH}`);
    const list = await screen.findByRole("list", { name: "Inventory tree" });
    expect(within(list).getByText("No limit · 7 permits")).toBeInTheDocument();
    expect(within(list).getByText("9 of 12 open")).toBeInTheDocument();
    // The root: its limited places, and a location with no limit under it.
    expect(within(list).getByText("1 of 2 open, and a location with no limit")).toBeInTheDocument();

    const details = screen.getByRole("form", { name: "Details" });
    expect(screen.getByText("Shared location")).toBeInTheDocument();
    const holds = within(details).getByLabelText("Permits it holds");
    expect(holds).toHaveValue("unlimited");
    expect(within(details).queryByRole("button", { name: /Save/ })).toBeNull();
    await user.selectOptions(holds, "number");
    expect(body).toBeNull();
    await user.type(within(details).getByLabelText("Number of permits"), "5");
    await user.tab();
    await waitFor(() => expect(body).toEqual({ capacity: 5, unlimited: false }));
    // The refusal shows at the field: the place holds more permits than the new limit.
    expect(await within(details).findByText(/This place holds 7 active permits now/)).toBeInTheDocument();
    await user.click(within(details).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(details).getByText(/This place holds 7 active permits now/)).toBeInTheDocument());
  });

  it("a place that holds one permit keeps its words: Place, Open or Taken", async () => {
    renderTree(`/console/inventory/${ROOT}?node=${SLOT1}`);
    const details = await screen.findByRole("form", { name: "Details" });
    expect(within(details).getByLabelText("Permits it holds")).toHaveValue("one");
    expect(screen.getByText("Spot")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Inventory tree" });
    expect(within(list).getByText("Open")).toBeInTheDocument();
    expect(within(list).getByText("Taken · Jane Doe")).toBeInTheDocument();
  });
});

describe("AdminInventoryTree (Sold by: link or create a permit in the place panel)", () => {
  const TYPES = [
    { id: "00000000-0000-0000-0000-0000000000d1", name: "Kayak rack", priceCents: 4000, spatialMode: "inventory" },
    { id: "00000000-0000-0000-0000-0000000000d2", name: "Beach sticker", priceCents: 2500, spatialMode: "none" },
    { id: "00000000-0000-0000-0000-0000000000d3", name: "Mooring", priceCents: 9000, spatialMode: "mooring" },
  ];
  // A tree that no permit sells yet.
  const unsold = () => ({ ...makeTree(), linkedTypes: [] });

  beforeEach(() => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(TYPES)),
      http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json([{ id: "gl-1", code: "4200-KAYAK", description: "Kayak fees", active: true }])),
    );
  });

  it("links a permit that exists: the list has no mooring permit and no permit that sells the place already", async () => {
    let linkedTree = false;
    let body: unknown = null;
    server.use(
      http.get("*/api/v1/admin/inventory/:rootId", () =>
        HttpResponse.json(linkedTree ? { ...makeTree(), linkedTypes: [{ nodeId: RACK2, permitTypeId: TYPES[1].id, permitTypeName: "Beach sticker" }] } : makeTree()),
      ),
      http.post("*/api/v1/admin/inventory/nodes/:id/permit-types", async ({ request, params }) => {
        body = { id: params.id, ...((await request.json()) as object) };
        linkedTree = true;
        return HttpResponse.json(makeTree());
      }),
    );
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${RACK2}`);
    const sold = await screen.findByRole("region", { name: "Sold by" });
    // The root's permit sells Rack 2 through the root.
    expect(within(sold).getByText("Kayak rack")).toBeInTheDocument();
    expect(within(sold).getByText("(through Town Beach)")).toBeInTheDocument();

    await user.click(within(sold).getByRole("button", { name: "Link a permit" }));
    const box = within(sold).getByRole("group", { name: "Link a permit" });
    const select = within(box).getByLabelText("Permit");
    await waitFor(() => expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a permit…", "Beach sticker · $25.00"]));
    // No choice: a message at the field, and no request.
    await user.click(within(box).getByRole("button", { name: "Link" }));
    expect(within(box).getByText("Choose a permit.")).toBeInTheDocument();
    expect(body).toBeNull();

    await user.selectOptions(select, TYPES[1].id);
    await user.click(within(box).getByRole("button", { name: "Link" }));
    await waitFor(() => expect(body).toEqual({ id: RACK2, permitTypeId: TYPES[1].id }));
    // The panel shows it, not only the flash (convention #18): the form closes and the permit is in the list.
    expect(await within(sold).findByText("Beach sticker")).toBeInTheDocument();
    expect(within(sold).queryByRole("group", { name: "Link a permit" })).not.toBeInTheDocument();
  });

  it("shows the server's reason at the field when a permit cannot sell places", async () => {
    server.use(
      http.get("*/api/v1/admin/inventory/:rootId", () => HttpResponse.json(unsold())),
      http.post("*/api/v1/admin/inventory/nodes/:id/permit-types", () =>
        HttpResponse.json({ message: "Beach sticker has its own area on the map. Change it in the permit settings first.", field: "permitTypeId" }, { status: 400 }),
      ),
    );
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${RACK2}`);
    const sold = await screen.findByRole("region", { name: "Sold by" });
    expect(within(sold).getByText("No permit sells this yet. Link a permit or create one here.")).toBeInTheDocument();
    await user.click(within(sold).getByRole("button", { name: "Link a permit" }));
    const box = within(sold).getByRole("group", { name: "Link a permit" });
    await user.selectOptions(await within(box).findByLabelText("Permit"), TYPES[1].id);
    await user.click(within(box).getByRole("button", { name: "Link" }));
    expect(await within(box).findByText(/has its own area on the map/)).toBeInTheDocument();
  });

  it("creates a permit for the place here, with no quantity to type", async () => {
    let body: unknown = null;
    let created = false;
    server.use(
      http.get("*/api/v1/admin/inventory/:rootId", () =>
        HttpResponse.json(created ? { ...unsold(), linkedTypes: [{ nodeId: RACK2, permitTypeId: "new", permitTypeName: "Rack 2 storage" }] } : unsold()),
      ),
      http.post("*/api/v1/admin/permit-types", async ({ request }) => {
        body = await request.json();
        created = true;
        return HttpResponse.json({ id: "new", name: "Rack 2 storage" });
      }),
    );
    const { user } = renderTree(`/console/inventory/${ROOT}?node=${RACK2}`);
    const sold = await screen.findByRole("region", { name: "Sold by" });
    await user.click(within(sold).getByRole("button", { name: "Create a permit" }));
    const box = within(sold).getByRole("group", { name: "Create a permit" });
    // The name starts as the name of the place. Nothing asks for a quantity.
    const name = within(box).getByLabelText("Permit name");
    expect(name).toHaveValue("Rack 2");
    expect(within(box).queryByText(/Capacity|How many/)).not.toBeInTheDocument();
    expect(within(box).getByText(/Its quantity comes from the locations/)).toBeInTheDocument();

    // Nothing filled: each missing value has its message, and nothing is sent.
    await user.clear(name);
    await user.click(within(box).getByRole("button", { name: "Create permit" }));
    expect(within(box).getByText("Give the permit a name.")).toBeInTheDocument();
    expect(within(box).getByText(/Enter the price/)).toBeInTheDocument();
    expect(within(box).getByText("Choose a GL code.")).toBeInTheDocument();
    expect(body).toBeNull();

    await user.type(name, "Rack 2 storage");
    await user.type(within(box).getByLabelText(/Price for one year/), "25");
    await user.click(within(box).getByRole("combobox"));
    await user.click(await within(box).findByRole("button", { name: /4200-KAYAK/ }));
    await user.click(within(box).getByRole("button", { name: "Create permit" }));
    await waitFor(() =>
      expect(body).toEqual({
        name: "Rack 2 storage", priceCents: 2500, glCodeId: "gl-1", active: true, billingPeriod: "annual", spatialMode: "inventory", inventoryNodeIds: [RACK2],
      }),
    );
    expect(await within(sold).findByText("Rack 2 storage")).toBeInTheDocument();
    expect(within(sold).queryByRole("group", { name: "Create a permit" })).not.toBeInTheDocument();
    // No form inside a form (convention #19).
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });
});

describe("PermitLocations (the Locations tab of a permit)", () => {
  const PERMIT = { id: "00000000-0000-0000-0000-0000000000d2", name: "Beach storage", spatialMode: "none" };
  const roots = [
    { id: ROOT, name: "Town Beach", slug: "town-beach", active: true, openCount: 1, totalCount: 2, unlimited: false, heldCount: 1 },
  ];
  // mount serves the list of locations and renders the tab. `linked` says if the permit sells Town Beach.
  function mount(permit = PERMIT, state = { linked: false }, onChanged = () => {}) {
    server.use(
      http.get("*/api/v1/admin/inventory", () => HttpResponse.json(roots)),
      http.get("*/api/v1/admin/inventory/:rootId", () =>
        HttpResponse.json({ ...makeTree(), linkedTypes: state.linked ? [{ nodeId: ROOT, permitTypeId: PERMIT.id, permitTypeName: PERMIT.name }] : [] }),
      ),
    );
    return renderWithProviders(<PermitLocations permit={permit} brand="#0f172a" onChanged={onChanged} />, { route: "/console/permit-types/beach-storage?tab=locations" });
  }

  it("says a permit for an action needs no location, and adds the first one in one click", async () => {
    const state = { linked: false };
    const posts: unknown[] = [];
    let changed = 0;
    server.use(
      http.post("*/api/v1/admin/inventory", async ({ request }) => {
        posts.push(await request.json());
        return HttpResponse.json({ id: ROOT, name: "Beach storage", slug: "beach-storage", active: true, openCount: 0, totalCount: 0, unlimited: false, heldCount: 0 });
      }),
      http.post("*/api/v1/admin/inventory/nodes/:id/permit-types", async ({ request, params }) => {
        posts.push({ node: params.id, ...((await request.json()) as object) });
        state.linked = true;
        return HttpResponse.json(makeTree());
      }),
    );
    const { user } = mount(PERMIT, state, () => changed++);
    expect(await screen.findByText("This permit has no locations.")).toBeInTheDocument();
    expect(screen.getByText(/A permit for an action, such as driving on the beach, needs none/)).toBeInTheDocument();
    // No editor of a location that the permit does not sell.
    expect(screen.queryByRole("list", { name: "Inventory tree" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add locations" }));
    // A top-level location named after the permit, then the link.
    await waitFor(() => expect(posts).toEqual([{ name: "Beach storage" }, { node: ROOT, permitTypeId: PERMIT.id }]));
    // The full editor is on the tab: the tree with its row actions, and the panel.
    const section = await screen.findByRole("region", { name: "Town Beach" });
    expect(within(section).getByRole("list", { name: "Inventory tree" })).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Add location to Town Beach" })).toBeInTheDocument();
    expect(within(section).getByRole("form", { name: "Details" })).toBeInTheDocument();
    expect(screen.queryByText("This permit has no locations.")).not.toBeInTheDocument();
    expect(changed).toBe(1);
  });

  it("uses a location that exists, and stops selling it after one more question", async () => {
    const state = { linked: false };
    const calls: string[] = [];
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/:id/permit-types", ({ params }) => {
        calls.push(`link ${String(params.id)}`);
        state.linked = true;
        return HttpResponse.json(makeTree());
      }),
      http.delete("*/api/v1/admin/inventory/nodes/:id/permit-types/:typeId", ({ params }) => {
        calls.push(`unlink ${String(params.id)} ${String(params.typeId)}`);
        state.linked = false;
        return HttpResponse.json(makeTree());
      }),
    );
    const { user } = mount(PERMIT, state);
    const select = await screen.findByLabelText("Use locations that exist");
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    await user.selectOptions(select, ROOT);
    await user.click(screen.getByRole("button", { name: "Add" }));
    const section = await screen.findByRole("region", { name: "Town Beach" });
    expect(calls).toEqual([`link ${ROOT}`]);

    await user.click(within(section).getByRole("button", { name: "Stop selling Town Beach" }));
    // One more question first; "Keep" changes nothing.
    expect(within(section).getByText("The permits sold here stand.")).toBeInTheDocument();
    await user.click(within(section).getByRole("button", { name: "Keep" }));
    expect(calls).toHaveLength(1);
    await user.click(within(section).getByRole("button", { name: "Stop selling Town Beach" }));
    await user.click(within(section).getByRole("button", { name: "Stop selling" }));
    await waitFor(() => expect(calls).toEqual([`link ${ROOT}`, `unlink ${ROOT} ${PERMIT.id}`]));
    expect(await screen.findByText("This permit has no locations.")).toBeInTheDocument();
    expect(screen.getByText("Beach storage no longer sells Town Beach.")).toBeInTheDocument();
  });

  it("a mooring permit and a permit with a drawn area do not add locations", async () => {
    const first = mount({ ...PERMIT, spatialMode: "mooring" });
    expect(await screen.findByText("The mooring permit sells moorings. Place them on the harbor map.")).toBeInTheDocument();
    first.unmount();
    mount({ ...PERMIT, spatialMode: "area" });
    expect(await screen.findByText(/This permit has a drawn area/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add locations" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Use locations that exist")).not.toBeInTheDocument();
  });

  it("shows the server's reason when a location cannot be added, and says so when the stop fails", async () => {
    const state = { linked: false };
    server.use(
      http.post("*/api/v1/admin/inventory/nodes/:id/permit-types", () =>
        HttpResponse.json({ message: "Beach storage has its own area on the map. Change it in the permit settings first.", field: "permitTypeId" }, { status: 400 }),
      ),
      http.delete("*/api/v1/admin/inventory/nodes/:id/permit-types/:typeId", () => new HttpResponse(null, { status: 500 })),
    );
    const first = mount(PERMIT, state);
    await first.user.selectOptions(await screen.findByLabelText("Use locations that exist"), ROOT);
    await first.user.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText(/has its own area on the map/)).toBeInTheDocument();
    first.unmount();

    state.linked = true;
    const { user } = mount(PERMIT, state);
    const section = await screen.findByRole("region", { name: "Town Beach" });
    await user.click(within(section).getByRole("button", { name: "Stop selling Town Beach" }));
    await user.click(within(section).getByRole("button", { name: "Stop selling" }));
    expect(await screen.findByText("Couldn't stop selling the location.")).toBeInTheDocument();
  });

  it("names the part a permit sells when it does not sell the whole location, and keeps the editor's selection", async () => {
    let reads = 0;
    server.use(
      http.get("*/api/v1/admin/inventory", () => HttpResponse.json(roots)),
      http.get("*/api/v1/admin/inventory/:rootId", () => {
        reads++;
        return HttpResponse.json({ ...makeTree(), linkedTypes: [{ nodeId: RACK1, permitTypeId: PERMIT.id, permitTypeName: PERMIT.name }] });
      }),
      http.post("*/api/v1/admin/inventory/nodes", () => HttpResponse.json(node({ id: SLOT2, parentId: RACK2, kind: "group", name: "Row A" }))),
      http.delete("*/api/v1/admin/inventory/nodes/:id", () => new HttpResponse(null, { status: 204 })),
    );
    const { user } = renderWithProviders(<PermitLocations permit={PERMIT} brand="#0f172a" onChanged={() => {}} />, { route: "/console/permit-types/beach-storage?tab=locations" });
    const section = await screen.findByRole("region", { name: "Town Beach" });
    expect(within(section).getByText("This permit sells only: Rack 1")).toBeInTheDocument();

    // A row click selects the node in this editor: the panel shows it.
    const list = within(section).getByRole("list", { name: "Inventory tree" });
    await user.click(within(list).getByText("Rack 2"));
    expect(within(section).getByRole("heading", { name: "Rack 2" })).toBeInTheDocument();

    // Selecting a spot inside Permit Locations also offers Draw an area.
    await user.click(within(list).getByText("Slot 1"));
    const spotShape = within(section).getByRole("region", { name: "Map shape" });
    expect(within(spotShape).getByRole("button", { name: "Draw an area" })).toBeInTheDocument();

    // An action in the tree reads the locations again.
    const before = reads;
    const menu = await openActions(user, "Rack 2");
    await user.click(within(menu).getByRole("button", { name: /Add location/ }));
    const form = screen.getByRole("form", { name: "Add a location under Rack 2" });
    await user.type(within(form).getByLabelText("Location name"), "Row A");
    await user.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(reads).toBeGreaterThan(before));

    // A delete selects the parent and reads again.
    const afterAdd = reads;
    const menu2 = await openActions(user, "Rack 2");
    await user.click(within(menu2).getByRole("button", { name: /Delete/ }));
    await user.click(await screen.findByRole("button", { name: /^Delete/ }));
    await waitFor(() => expect(reads).toBeGreaterThan(afterAdd));
  });

  it("says so when the locations do not load", async () => {
    server.use(http.get("*/api/v1/admin/inventory", () => new HttpResponse(null, { status: 500 })));
    renderWithProviders(<PermitLocations permit={PERMIT} brand="#0f172a" onChanged={() => {}} />, { route: "/console/permit-types/beach-storage" });
    expect(await screen.findByText("Couldn't load the locations. Reload the page to try again.")).toBeInTheDocument();
  });
});

describe("a location inside a location", () => {
  it("can be one shared location too: the same choice as under the top level", async () => {
    let body: unknown = null;
    server.use(
      http.post("*/api/v1/admin/inventory/nodes", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(node({ id: SLOT2, parentId: RACK2, kind: "unit", name: "Overflow", status: "open", capacity: 0, unlimited: true }));
      }),
    );
    const { user } = renderTree();
    const menu = await openActions(user, "Rack 2");
    await user.click(within(menu).getByRole("button", { name: /Add location/ }));
    const form = screen.getByRole("form", { name: "Add a location under Rack 2" });
    await user.type(within(form).getByLabelText("Location name"), "Overflow");
    await user.click(within(form).getByRole("radio", { name: /It is one shared location/ }));
    await user.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(body).toEqual({ parentId: RACK2, kind: "unit", name: "Overflow", unlimited: true }));
  });
});
