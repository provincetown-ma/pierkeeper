import { describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import AdminHarbor from "./AdminHarbor";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

// MapLibre + Terra Draw can't run in jsdom (convention #17's documented carve-out). We stub the
// map module, and replace useMapEditor with a stateful fake: it captures the page's per-feature
// EditableFeature config (so saveDragged can invoke the REAL mooring onUpdate, which PUTs), and
// exposes a `target` that startEdit sets — so the pinned edit panel (incl. the status selector)
// renders for the chosen mooring.
vi.mock("maplibre-gl", () => {
  class FakeMap {
    on() {}
    addControl() {}
    remove() {}
    getCenter() { return { lng: 0, lat: 0 }; }
    getZoom() { return 12; }
    isStyleLoaded() { return false; }
  }
  return { default: { Map: FakeMap, NavigationControl: class {} } };
});
vi.mock("../map/basemap", () => ({ osmStyle: {}, addSatelliteToggle: () => {} }));
vi.mock("../map/MapView", () => ({ renderHarborLayers: () => {} }));

// A tiny external store so the mock's startEdit can trigger a React re-render with a target.
let editorTarget: { kind: string; id: string } | null = null;
let capturedFeatures: Record<string, { onUpdate: (id: string, geom: unknown) => Promise<void> }> = {};
const subscribers = new Set<() => void>();
function setTarget(t: typeof editorTarget) {
  editorTarget = t;
  subscribers.forEach((fn) => fn());
}
vi.mock("../map/useMapEditor", async () => {
  const { useState, useEffect } = await import("react");
  return {
    useMapEditor: (opts: { features: typeof capturedFeatures }) => {
      capturedFeatures = opts.features;
      const [, force] = useState(0);
      useEffect(() => {
        const fn = () => force((n) => n + 1);
        subscribers.add(fn);
        return () => { subscribers.delete(fn); };
      }, []);
      return {
        target: editorTarget,
        coordText: "",
        setCoordText: () => {},
        startDraw: () => {},
        startEdit: (kind: string, id: string) => setTarget({ kind, id }),
        exitEdit: () => setTarget(null),
        // saveDragged invokes the captured onUpdate for the active kind with a stub geometry,
        // exercising the real PUT the page wired (reading the mooring-edit form state).
        saveDragged: async () => {
          if (editorTarget) await capturedFeatures[editorTarget.kind].onUpdate(editorTarget.id, { type: "Point", coordinates: [-70.18, 42.05] });
          return true;
        },
        applyCoordText: async () => true,
      };
    },
  };
});

const mapData = {
  settings: {
    centerLng: -70.2, centerLat: 41.05, defaultZoom: 13, defaultReservedRadiusM: 15,
    ownershipVisibility: "occupancy_only", mooringSwingAllowanceM: 5, depthSafetyMarginM: 0.5, hasDepthSurvey: false,
  },
  harbors: { type: "FeatureCollection", features: [] },
  restrictedAreas: { type: "FeatureCollection", features: [] },
  mooringFields: { type: "FeatureCollection", features: [] },
  moorings: {
    type: "FeatureCollection",
    features: [
      { type: "Feature", geometry: { type: "Point", coordinates: [-70.18, 42.05] }, properties: { id: "m1", label: "Mooring 1", status: "expired" } },
    ],
  },
};

function baseHandlers() {
  server.use(
    http.get("*/api/v1/map", () => HttpResponse.json(mapData)),
    http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
    http.get("*/api/v1/admin/harbors", () => HttpResponse.json([])),
    http.get("*/api/v1/admin/depth-survey", () => new HttpResponse(null, { status: 404 })),
    http.get("*/api/v1/admin/survey-layer/:kind", () => new HttpResponse(null, { status: 404 })),
  );
}

describe("AdminHarbor — mooring status selector (slice 3b)", () => {
  beforeEach(() => {
    editorTarget = null;
    capturedFeatures = {};
    baseHandlers();
  });

  it("offers Removed / Derelict / Available and PUTs the chosen status", async () => {
    let putBody: Record<string, unknown> | null = null;
    server.use(
      http.put("*/api/v1/admin/moorings/:id", async ({ request, params }) => {
        putBody = (await request.json()) as Record<string, unknown>;
        (putBody as Record<string, unknown>).__id = params.id;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = renderWithProviders(<AdminHarbor />);

    // Open the mooring's edit panel from its list row.
    const moorings = await screen.findByText(/Moorings \(1\)/);
    const list = moorings.parentElement!; // the FeatureList container (title + <ul>)
    await user.click(within(list).getByRole("button", { name: /^edit$/i }));

    // The status selector renders the full set with friendly labels.
    const select = await screen.findByLabelText(/^Status$/i);
    const options = within(select as HTMLSelectElement).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(expect.arrayContaining(["Available", "Removed", "Derelict", "Expired", "Expired – reserved"]));

    // Choose "Removed" (value="removed") and Save.
    await user.selectOptions(select, "removed");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody).toMatchObject({ __id: "m1", status: "removed" });
  });
});
