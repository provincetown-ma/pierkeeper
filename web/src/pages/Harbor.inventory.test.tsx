import { describe, it, expect, beforeEach, vi } from "vitest";
import { act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { InventoryNode } from "@harbor/core";
import Harbor from "./Harbor";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server } from "../test/server";

// The harbor map is a MapLibre map jsdom cannot draw, so MapView is replaced by a stub that keeps
// its props. A test "clicks" a group marker or a unit dot by calling the prop MapView calls.
type MapProps = {
  data: { inventoryGroups?: GeoJSON.FeatureCollection; inventoryUnits?: GeoJSON.FeatureCollection };
  onInventoryGroupClick?: (nodeId: string, typeIds: string[]) => void;
  onInventoryUnitClick?: (unitId: string, typeIds: string[], status: "open" | "taken") => void;
};
const map = vi.hoisted(() => ({ props: null as null | MapProps }));
vi.mock("../map/MapView", () => ({
  MapView: (p: MapProps) => {
    map.props = p;
    return <div data-testid="map" />;
  },
}));

function node(p: Partial<InventoryNode> & { id: string }): InventoryNode {
  return { parentId: null, rootId: "beach", kind: "unit", name: p.id, code: "", position: 0, active: true, traits: {}, openCount: 0, totalCount: 0, ...p };
}
const pt = (lng: number) => ({ type: "Point", coordinates: [lng, 42] });
// Town Beach → Rack 1 (097 taken, 098 open) and Rack 2 (Slot 3 open, no code).
const nodes = [
  node({ id: "beach", kind: "group", name: "Town Beach", markerPoint: [-70, 42] }),
  node({ id: "r1", parentId: "beach", kind: "group", name: "Rack 1", position: 0 }),
  node({ id: "r2", parentId: "beach", kind: "group", name: "Rack 2", position: 1 }),
  node({ id: "s1", parentId: "r1", name: "Slot 1", code: "097", position: 0, status: "taken", geom: pt(-70.1) }),
  node({ id: "s2", parentId: "r1", name: "Slot 2", code: "098", position: 1, status: "open", geom: pt(-70.2) }),
  node({ id: "s3", parentId: "r2", name: "Slot 3", status: "open" }),
];
const base = {
  priceCents: 5000,
  billingPeriod: "seasonal",
  waitlistMode: "none",
  capacityMode: "unlimited",
  soldOut: false,
  state: "open",
  requiresVessel: false,
  pricingMode: "flat",
  fields: [],
};
const kayak = { ...base, id: "t1", name: "Kayak rack", slug: "kayak-rack", spatialMode: "inventory", inventory: { traitDefs: [], nodes } };
const dinghy = { ...base, id: "t2", name: "Dinghy rack", slug: "dinghy-rack", spatialMode: "inventory", inventory: { traitDefs: [], nodes } };

function available(types: { id: string; name: string; slug: string }[]) {
  return types.map((t) => ({ permitTypeId: t.id, permitTypeName: t.name, slug: t.slug, traitDefs: [], nodes }));
}

function setup(types: (typeof kayak)[]) {
  server.use(
    http.get("*/api/v1/map", () => HttpResponse.json({ settings: {}, harbors: { type: "FeatureCollection", features: [] }, restrictedAreas: null, moorings: { type: "FeatureCollection", features: [] }, mooringFields: null })),
    http.get("*/api/v1/apply/permit-types", () => HttpResponse.json(types)),
    http.get("*/api/v1/inventory/available", () => HttpResponse.json(available(types))),
    http.get("*/api/v1/vessel-types", () => HttpResponse.json([])),
    http.get("*/api/v1/me/profile", () => HttpResponse.json({ fields: [], values: {} })),
    http.get("*/api/v1/profile-fields", () => HttpResponse.json({ fields: [], builtInFields: [] })),
    http.get("*/api/v1/apply/permit-types/:id/quote", () => HttpResponse.json({ feeCents: 5000 })),
  );
}

// waitForInventory waits until the map has the "Available" layer and the form has its types.
async function waitForInventory() {
  await screen.findByRole("radio", { name: /Kayak rack/ });
  await vi.waitFor(() => expect(map.props?.data.inventoryUnits).toBeTruthy());
}

beforeEach(() => {
  map.props = null;
});

describe("Harbor map: picking inventory", () => {
  it("draws the unit dots with their codes and open/taken status", async () => {
    setup([kayak]);
    renderWithProviders(<Harbor />);
    await waitForInventory();
    expect(map.props!.data.inventoryUnits!.features.map((f) => f.properties)).toEqual([
      { id: "s1", code: "097", status: "taken", typeIds: "t1" },
      { id: "s2", code: "098", status: "open", typeIds: "t1" },
    ]);
  });

  it("a click on a group marker opens the form at that group", async () => {
    setup([kayak]);
    renderWithProviders(<Harbor />);
    await waitForInventory();
    act(() => map.props!.onInventoryGroupClick!("r1", ["t1"]));
    expect(await screen.findByRole("radio", { name: /Kayak rack/, checked: true })).toBeInTheDocument();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText("Rack 1")).toBeInTheDocument();
    // The units of Rack 1 are listed; Rack 2's are not.
    expect(screen.getByRole("radio", { name: "Slot 2" })).not.toBeChecked();
    expect(screen.queryByRole("radio", { name: "Slot 3" })).not.toBeInTheDocument();
  });

  it("a click on an open unit dot opens the form with that unit chosen", async () => {
    setup([kayak]);
    renderWithProviders(<Harbor />);
    await waitForInventory();
    act(() => map.props!.onInventoryUnitClick!("s2", ["t1"], "open"));
    expect(await screen.findByLabelText("Chosen spot")).toHaveTextContent("Town Beach › Rack 1 › Slot 2");
    expect(screen.getByRole("radio", { name: "Slot 2" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Submit application" })).toBeEnabled();
  });

  it("a click on a taken unit dot says it is taken and chooses nothing", async () => {
    setup([kayak]);
    renderWithProviders(<Harbor />);
    await waitForInventory();
    act(() => map.props!.onInventoryUnitClick!("s1", ["t1"], "taken"));
    expect(await screen.findByText("097 · Taken")).toBeInTheDocument();
    expect(screen.queryByLabelText("Chosen spot")).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Kayak rack/ })).not.toBeChecked();
  });

  it("asks which permit first when two permit types sell the spot", async () => {
    setup([kayak, dinghy]);
    const { user } = renderWithProviders(<Harbor />);
    await waitForInventory();
    act(() => map.props!.onInventoryUnitClick!("s2", ["t1", "t2"], "open"));
    const ask = await screen.findByRole("group", { name: "Which permit?" });
    expect(screen.queryByLabelText("Chosen spot")).not.toBeInTheDocument();
    await user.click(within(ask).getByRole("button", { name: "Dinghy rack" }));
    expect(screen.queryByRole("group", { name: "Which permit?" })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Dinghy rack/ })).toHaveAttribute("aria-checked", "true");
    expect(await screen.findByLabelText("Chosen spot")).toHaveTextContent("Town Beach › Rack 1 › Slot 2");
  });
});
