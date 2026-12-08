import { describe, expect, it } from "vitest";
import type { AvailableInventory, InventoryNode } from "@harbor/core";
import { inventoryGroupFeatures, inventoryTrees, inventoryUnitAreaFeatures, inventoryUnitAreaLabelFeatures, inventoryUnitFeatures, parseTypeIds, pointedNodes, unitHasShape, unitPoint, unitPolygon, withInventory } from "./mapLayer";
import type { MapData } from "../map/useMapData";
import { unitTitle } from "./tree";

function node(p: Partial<InventoryNode> & { id: string }): InventoryNode {
  return { parentId: null, rootId: "beach", kind: "group", name: p.id, code: "", slug: "", position: 0, active: true, traits: {}, openCount: 0, totalCount: 0, sharesLocation: false, capacity: 1, unlimited: false, heldCount: 0, ...p };
}
function type(name: string, nodes: InventoryNode[]): AvailableInventory {
  return { permitTypeId: name, permitTypeName: name, slug: name.toLowerCase(), traitDefs: [], nodes };
}

describe("inventory map layer", () => {
  const pt = (lng: number, lat = 42) => ({ type: "Point", coordinates: [lng, lat] });
  const square = { type: "Polygon", coordinates: [[[-70, 42], [-70.01, 42], [-70.01, 42.01], [-70, 42]]] };

  it("a group with a no-limit place under it reads open, with no number, and stays green", () => {
    const fc = inventoryGroupFeatures([
      type("Beach storage", [
        node({ id: "root", name: "Beach storage" }),
        // No limited place under it: openCount is 0, but the place with no limit always has room.
        node({ id: "west", parentId: "root", name: "West beach", geom: pt(-70.2, 42.1), markerPoint: [-70.2, 42.1], openCount: 0, unlimited: true }),
      ]),
    ]);
    expect(fc.features[0].properties).toMatchObject({ id: "west", label: "West beach · open" });
    expect(fc.features[0].properties?.open).toBeGreaterThan(0);
  });

  it("marks a placed group under a root at its own point, with its name and count", () => {
    // Kayak racks → Washington Ave (placed), Bradford St, Commercial St (not placed).
    const fc = inventoryGroupFeatures([
      type("Kayak rack", [
        node({ id: "root", name: "Kayak racks", markerPoint: [-70.5, 42.5], openCount: 30 }),
        node({ id: "wash", parentId: "root", name: "Washington Ave", geom: pt(-70.2, 42.1), markerPoint: [-70.2, 42.1], openCount: 11 }),
        node({ id: "brad", parentId: "root", name: "Bradford St", openCount: 9 }),
        node({ id: "comm", parentId: "root", name: "Commercial St", openCount: 10 }),
      ]),
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].geometry.coordinates).toEqual([-70.2, 42.1]);
    expect(fc.features[0].properties).toMatchObject({ id: "wash", label: "Washington Ave · 11 open", open: 11, rootId: "beach" });
  });

  it("marks a polygon group at its marker point", () => {
    const fc = inventoryGroupFeatures([
      type("Kayak rack", [
        node({ id: "root", name: "Kayak racks" }),
        node({ id: "yard", parentId: "root", name: "Yard", geom: square, markerPoint: [-70.005, 42.003], openCount: 4 }),
      ]),
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].geometry.coordinates).toEqual([-70.005, 42.003]);
    expect(fc.features[0].properties).toMatchObject({ id: "yard", label: "Yard · 4 open" });
  });

  it("marks an unplaced group with pointed units at its marker point", () => {
    const fc = inventoryGroupFeatures([
      type("Kayak rack", [
        node({ id: "root", name: "Kayak racks" }),
        node({ id: "r1", parentId: "root", name: "Rack 1", markerPoint: [-70.15, 42], openCount: 2 }),
        node({ id: "u1", parentId: "r1", kind: "unit", geom: pt(-70.1) }),
        node({ id: "u2", parentId: "r1", kind: "unit", geom: pt(-70.2) }),
      ]),
    ]);
    expect(fc.features.map((f) => f.properties?.id)).toEqual(["r1"]);
    expect(fc.features[0].geometry.coordinates).toEqual([-70.15, 42]);
    expect(fc.features[0].properties?.label).toBe("Rack 1 · 2 open");
  });

  it("gives a root with no own place no marker, even with a marker point", () => {
    const fc = inventoryGroupFeatures([
      type("Kayak rack", [node({ id: "beach", name: "Town Beach", markerPoint: [-70, 42], openCount: 3 })]),
      type("Shed", [node({ id: "yard", name: "Yard", openCount: 1 })]),
    ]);
    expect(fc.features).toHaveLength(0);
  });

  it("names each type when two types share a group", () => {
    const fc = inventoryGroupFeatures([
      type("Kayak rack", [node({ id: "beach", name: "Town Beach", geom: pt(-70), markerPoint: [-70, 42], openCount: 3 })]),
      type("Dinghy", [node({ id: "beach", name: "Town Beach", geom: pt(-70), markerPoint: [-70, 42], openCount: 2 })]),
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].properties?.label).toBe("Town Beach · Kayak rack 3 open · Dinghy 2 open");
  });

  it("carries the selling types and whether every unit has its own point", () => {
    const pointed = [
      node({ id: "beach", name: "Town Beach", markerPoint: [-70, 42] }),
      node({ id: "u1", parentId: "beach", kind: "unit", geom: pt(-70.1) }),
      node({ id: "u2", parentId: "beach", kind: "unit", geom: pt(-70.2) }),
    ];
    const half = [...pointed.slice(0, 2), node({ id: "u2", parentId: "beach", kind: "unit" })];
    let fc = inventoryGroupFeatures([type("Kayak", pointed), type("Dinghy", pointed)]);
    expect(parseTypeIds(fc.features[0].properties?.typeIds)).toEqual(["Kayak", "Dinghy"]);
    expect(fc.features[0].properties?.pointed).toBe(true);
    fc = inventoryGroupFeatures([type("Kayak", half)]);
    expect(fc.features[0].properties?.pointed).toBe(false);
  });

  it("makes one dot per active unit with its own point, titled by its code", () => {
    const nodes = [
      node({ id: "beach", slug: "town-beach" }),
      node({ id: "u1", parentId: "beach", kind: "unit", name: "Slot 1", code: "097", status: "open", geom: { type: "Point", coordinates: [-70.1, 42] } }),
      node({ id: "u2", parentId: "beach", kind: "unit", name: "Slot 2", code: "", status: "taken", geom: { type: "Point", coordinates: [-70.2, 42] } }),
      node({ id: "u3", parentId: "beach", kind: "unit", name: "Slot 3", status: "open" }), // no point
      node({ id: "u4", parentId: "beach", kind: "unit", name: "Slot 4", status: "open", active: false, geom: { type: "Point", coordinates: [-70.3, 42] } }),
      node({ id: "u5", parentId: "beach", kind: "unit", name: "Slot 5", geom: { type: "Polygon", coordinates: [] } }),
    ];
    const fc = inventoryUnitFeatures([type("Kayak", nodes), type("Dinghy", nodes.slice(0, 2))]);
    expect(fc.features.map((f) => f.properties)).toEqual([
      { id: "u1", code: "097", status: "open", typeIds: "Kayak,Dinghy", rootId: "beach", treeSlug: "town-beach" },
      { id: "u2", code: "Slot 2", status: "taken", typeIds: "Kayak", rootId: "beach", treeSlug: "town-beach" },
    ]);
    expect(fc.features[0].geometry.coordinates).toEqual([-70.1, 42]);
  });

  it("lists each tree once, named by its root, in the order it first appears", () => {
    const racks = [
      node({ id: "racks", rootId: "racks", name: "Kayak racks" }),
      node({ id: "wash", rootId: "racks", parentId: "racks", name: "Washington Ave" }),
    ];
    const dock = [node({ id: "dock", rootId: "dock", name: "Dinghy dock" })];
    // A tree sold by two types is listed once.
    expect(inventoryTrees([type("Kayak", racks), type("Dinghy", [...dock, ...racks])])).toEqual([
      { rootId: "racks", name: "Kayak racks" },
      { rootId: "dock", name: "Dinghy dock" },
    ]);
    expect(inventoryTrees([])).toEqual([]);
  });

  it("reads a unit's point, polygon, shape presence, title and the type list", () => {
    expect(unitPoint(node({ id: "u", geom: { type: "Point", coordinates: [1, 2] } }))).toEqual([1, 2]);
    expect(unitPoint(node({ id: "u", geom: null }))).toBeNull();
    expect(unitPolygon(node({ id: "u", geom: square }))).toEqual(square);
    const multi = { type: "MultiPolygon", coordinates: [square.coordinates] };
    expect(unitPolygon(node({ id: "u", geom: multi }))).toEqual(multi);
    expect(unitPolygon(node({ id: "u", geom: { type: "Polygon", coordinates: [] } }))).toBeNull();
    expect(unitPolygon(node({ id: "u", geom: pt(-70) }))).toBeNull();
    expect(unitHasShape(node({ id: "u", geom: pt(-70) }))).toBe(true);
    expect(unitHasShape(node({ id: "u", geom: square }))).toBe(true);
    expect(unitHasShape(node({ id: "u", geom: null }))).toBe(false);
    expect(unitTitle({ name: "Slot 7", code: " 007 " })).toBe("007");
    expect(unitTitle({ name: "Slot 7", code: "" })).toBe("Slot 7");
    expect(parseTypeIds("")).toEqual([]);
    expect(parseTypeIds(undefined)).toEqual([]);
  });

  it("treats polygon units as placed for group markers and pointed nodes", () => {
    const nodes = [
      node({ id: "root", name: "Marina" }),
      node({ id: "pier", parentId: "root", name: "Pier A", markerPoint: [-70.005, 42.005], openCount: 2 }),
      node({ id: "s1", parentId: "pier", kind: "unit", code: "S-1", status: "open", geom: square, markerPoint: [-70.005, 42.005] }),
      node({ id: "s2", parentId: "pier", kind: "unit", code: "S-2", status: "taken", geom: pt(-70.006, 42.006), markerPoint: [-70.006, 42.006] }),
    ];
    expect(pointedNodes(nodes).has("pier")).toBe(true);
    const groups = inventoryGroupFeatures([type("Slip", nodes)]);
    expect(groups.features).toHaveLength(1);
    expect(groups.features[0].geometry.coordinates).toEqual([-70.005, 42.005]);
    expect(groups.features[0].properties).toMatchObject({ id: "pier", pointed: true });
  });

  it("builds polygon features and centered markerPoint labels for active polygon units", () => {
    const multi = { type: "MultiPolygon", coordinates: [square.coordinates] };
    const nodes = [
      node({ id: "beach", slug: "town-marina" }),
      node({ id: "s1", parentId: "beach", kind: "unit", name: "Slip 1", code: "A-1", status: "open", geom: square, markerPoint: [-70.005, 42.005] }),
      node({ id: "s2", parentId: "beach", kind: "unit", name: "Slip 2", code: "", status: "taken", geom: multi, markerPoint: [-70.006, 42.006] }),
      node({ id: "s3", parentId: "beach", kind: "unit", name: "Slip 3", status: "open", geom: square }), // no markerPoint -> polygon only, no label
      node({ id: "s4", parentId: "beach", kind: "unit", name: "Slip 4", status: "open", active: false, geom: square, markerPoint: [-70.007, 42.007] }),
      node({ id: "s5", parentId: "beach", kind: "unit", name: "Slip 5", status: "open", geom: pt(-70.1, 42) }), // point unit excluded from area features
    ];
    const areas = inventoryUnitAreaFeatures([type("Slip", nodes), type("Seasonal", nodes.slice(0, 2))]);
    expect(areas.features.map((f) => ({ type: f.geometry.type, props: f.properties }))).toEqual([
      { type: "Polygon", props: { id: "s1", code: "A-1", status: "open", typeIds: "Slip,Seasonal", rootId: "beach", treeSlug: "town-marina" } },
      { type: "MultiPolygon", props: { id: "s2", code: "Slip 2", status: "taken", typeIds: "Slip", rootId: "beach", treeSlug: "town-marina" } },
      { type: "Polygon", props: { id: "s3", code: "Slip 3", status: "open", typeIds: "Slip", rootId: "beach", treeSlug: "town-marina" } },
    ]);
    const labels = inventoryUnitAreaLabelFeatures([type("Slip", nodes), type("Seasonal", nodes.slice(0, 2))]);
    expect(labels.features.map((f) => ({ coords: f.geometry.coordinates, props: f.properties }))).toEqual([
      { coords: [-70.005, 42.005], props: { id: "s1", code: "A-1", status: "open", typeIds: "Slip,Seasonal", rootId: "beach", treeSlug: "town-marina" } },
      { coords: [-70.006, 42.006], props: { id: "s2", code: "Slip 2", status: "taken", typeIds: "Slip", rootId: "beach", treeSlug: "town-marina" } },
    ]);
  });

  it("handles a 5000-unit tree in one pass", () => {
    // 50 racks of 100 units, all with a point, except one unit in rack 7.
    const nodes: InventoryNode[] = [node({ id: "beach", markerPoint: [-70, 42] })];
    for (let r = 0; r < 50; r++) {
      nodes.push(node({ id: `r${r}`, parentId: "beach", markerPoint: [-70, 42 + r * 1e-5] }));
      for (let u = 0; u < 100; u++) {
        const geom = r === 7 && u === 50 ? null : { type: "Point", coordinates: [-70 + u * 1e-5, 42 + r * 1e-5] };
        nodes.push(node({ id: `r${r}u${u}`, parentId: `r${r}`, kind: "unit", geom }));
      }
    }
    const ids = pointedNodes(nodes);
    expect(ids.has("r0")).toBe(true);
    expect(ids.has("r7")).toBe(false);
    expect(ids.has("beach")).toBe(false);
    expect(ids.has("r0u0")).toBe(true);
    const fc = inventoryGroupFeatures([type("Kayak rack", nodes)]);
    // One marker per rack (each has pointed units); none for the unplaced root.
    expect(fc.features).toHaveLength(50);
    expect(fc.features.find((f) => f.properties?.id === "r7")?.properties?.pointed).toBe(false);
    expect(fc.features.find((f) => f.properties?.id === "r0")?.properties?.pointed).toBe(true);
    expect(inventoryUnitFeatures([type("Kayak rack", nodes)]).features).toHaveLength(4999);
  });

  // The root map opens the page of a tree from a click on another town's dot: each feature
  // carries the slug of its tree's root node.
  const tree = [
    node({ id: "beach", name: "Kayak racks", slug: "kayak-racks" }),
    node({ id: "wash", parentId: "beach", name: "Washington Ave", slug: "washington-ave", geom: pt(-70.2, 42.1), markerPoint: [-70.2, 42.1], openCount: 1 }),
    node({ id: "u1", parentId: "wash", kind: "unit", code: "A1", geom: pt(-70.2, 42.1) }),
  ];

  it("gives each group marker and unit dot the slug of its tree", () => {
    const groups = inventoryGroupFeatures([type("Kayak rack", tree)]);
    expect(groups.features.map((f) => f.properties?.treeSlug)).toEqual(["kayak-racks"]);
    const units = inventoryUnitFeatures([type("Kayak rack", tree)]);
    expect(units.features.map((f) => f.properties?.treeSlug)).toEqual(["kayak-racks"]);
  });

  it("gives an empty tree slug when the root is not in the list", () => {
    const noRoot = tree.filter((n) => n.id !== "beach");
    expect(inventoryGroupFeatures([type("Kayak rack", noRoot)]).features[0].properties?.treeSlug).toBe("");
    expect(inventoryUnitFeatures([type("Kayak rack", noRoot)]).features[0].properties?.treeSlug).toBe("");
  });

  it("withInventory adds the inventory layers to the map data, and keeps the data without inventory", () => {
    const data = { settings: { defaultZoom: 12, defaultReservedRadiusM: 15, ownershipVisibility: "occupancy_only" }, restrictedAreas: {}, mooringFields: {}, moorings: {} } as MapData;
    expect(withInventory(data, [])).toBe(data);
    expect(withInventory(data, null)).toBe(data);
    expect(withInventory(data, undefined)).toBe(data);
    const list = [type("Kayak rack", tree)];
    const out = withInventory(data, list);
    expect(out).toEqual({
      ...data,
      inventoryGroups: inventoryGroupFeatures(list),
      inventoryUnits: inventoryUnitFeatures(list),
      inventoryUnitAreas: inventoryUnitAreaFeatures(list),
      inventoryUnitAreaLabels: inventoryUnitAreaLabelFeatures(list),
      inventoryTrees: inventoryTrees(list),
    });
    expect(out.inventoryTrees).toEqual([{ rootId: "beach", name: "Kayak racks" }]);
    expect(data).not.toHaveProperty("inventoryGroups");
  });
});
