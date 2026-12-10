import { describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import AdminHarbor from "./AdminHarbor";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import { parsePointText, parseRingText, pointToText, ringToText, firstRing } from "../map/geomText";
import type { Geometry, Point } from "../lib/geojson";
import type { Paton } from "../patons/shared";

vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);

let editorTarget: { kind: string; id: string } | null = null;
let editorCoordText = "";
let editorGeom: Geometry | null = null;
let capturedFeatures: Record<string, { geometry: "point" | "polygon"; onUpdate: (id: string, geom: Geometry) => Promise<void> }> = {};
const subscribers = new Set<() => void>();
function notify() {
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
        coordText: editorCoordText,
        setCoordText: (t: string) => {
          editorCoordText = t;
          notify();
        },
        startDraw: () => {},
        startEdit: (kind: string, id: string, geom: Geometry) => {
          editorTarget = { kind, id };
          editorGeom = geom;
          editorCoordText = geom.type === "Point"
            ? pointToText(geom as Point)
            : ringToText(firstRing(geom as unknown as { type: string; coordinates: unknown }));
          notify();
        },
        exitEdit: () => {
          editorTarget = null;
          editorGeom = null;
          editorCoordText = "";
          notify();
        },
        draggedGeometry: () => editorGeom,
        parseCoordText: (text?: string) => {
          if (!editorTarget) return null;
          const feat = capturedFeatures[editorTarget.kind];
          const raw = text ?? editorCoordText;
          return feat?.geometry === "point" ? parsePointText(raw) : parseRingText(raw);
        },
        setFeatureGeometry: (geom: Geometry) => {
          editorGeom = geom;
          return true;
        },
        saveDragged: async () => true,
        applyCoordText: async () => true,
      };
    },
  };
});

const initialPaton: Paton = {
  id: "paton-1",
  aidName: "West End Buoy 1",
  llnrOrLocalId: "LLNR-13245",
  waterway: "Provincetown Harbor",
  permittedPoint: { type: "Point", coordinates: [-70.18, 42.05] },
  permittedLng: -70.18,
  permittedLat: 42.05,
  structureType: "Can",
  colorAndDaymark: "Green",
  characteristicOrSignal: "Fl G 4s",
  seasonalDates: "May 1 – Oct 31",
  ownerContact: "Harbormaster",
  latestStatus: "off_station",
  latestCheckedAt: "2026-12-09T10:00:00Z",
  latestDistanceM: 18.4,
  checkCount: 1,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-09T10:00:00Z",
};

const baseMapData = {
  settings: {
    centerLng: -70.18,
    centerLat: 42.05,
    defaultZoom: 13,
    defaultReservedRadiusM: 15,
    ownershipVisibility: "occupancy_only",
    mooringSwingAllowanceM: 5,
    depthSafetyMarginM: 0.5,
    depthUnit: "ft",
    hasDepthSurvey: false,
    hasSonarSurvey: false,
  },
  harbors: { type: "FeatureCollection", features: [] },
  restrictedAreas: { type: "FeatureCollection", features: [] },
  mooringFields: { type: "FeatureCollection", features: [] },
  moorings: { type: "FeatureCollection", features: [] },
  patons: {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [-70.18, 42.05] },
        properties: { id: "paton-1", aidName: "West End Buoy 1", latestStatus: "off_station" },
      },
    ],
  },
};

describe("AdminHarbor — PATON placement, editing, and inline errors", () => {
  beforeEach(() => {
    editorTarget = null;
    editorCoordText = "";
    editorGeom = null;
  });

  it("places a PATON with all 9 CG-2554 fields, surfaces 400 field errors, edits via autosave, and deletes", async () => {
    let patons = [initialPaton];
    let createdBody: Record<string, unknown> | null = null;
    let updatedBody: Record<string, unknown> | null = null;

    server.use(
      http.get("*/api/v1/map", () => HttpResponse.json({
        ...baseMapData,
        patons: {
          type: "FeatureCollection",
          features: patons.map((p) => ({
            type: "Feature",
            geometry: p.permittedPoint,
            properties: { id: p.id, aidName: p.aidName, latestStatus: p.latestStatus },
          })),
        },
      })),
      http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/harbors", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/depth-survey", () => new HttpResponse(null, { status: 404 })),
      http.get("*/api/v1/admin/sonar-survey", () => new HttpResponse(null, { status: 404 })),
      http.get("*/api/v1/admin/sonar-survey/job", () => new HttpResponse(null, { status: 404 })),
      http.get("*/api/v1/admin/survey-layer/:kind", () => new HttpResponse(null, { status: 404 })),
      http.get("*/api/v1/admin/patons", () => HttpResponse.json(patons)),
      http.post("*/api/v1/admin/patons", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        if (!String(body.aidName ?? "").trim()) {
          return HttpResponse.json({ message: "Enter an aid name.", field: "aidName" }, { status: 400 });
        }
        createdBody = body;
        const created: Paton = {
          ...initialPaton,
          id: "paton-2",
          aidName: String(body.aidName),
          llnrOrLocalId: String(body.llnrOrLocalId ?? ""),
          waterway: String(body.waterway ?? ""),
          permittedPoint: body.permittedPoint as { type: string; coordinates: number[] },
          permittedLng: (body.permittedPoint as { coordinates: number[] }).coordinates[0],
          permittedLat: (body.permittedPoint as { coordinates: number[] }).coordinates[1],
          structureType: String(body.structureType ?? ""),
          colorAndDaymark: String(body.colorAndDaymark ?? ""),
          characteristicOrSignal: String(body.characteristicOrSignal ?? ""),
          seasonalDates: String(body.seasonalDates ?? ""),
          ownerContact: String(body.ownerContact ?? ""),
          latestStatus: "unchecked",
          latestCheckedAt: null,
          latestDistanceM: null,
          checkCount: 0,
        };
        patons = [...patons, created];
        return HttpResponse.json(created);
      }),
      http.put("*/api/v1/admin/patons/:id", async ({ params, request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        updatedBody = body;
        patons = patons.map((p) => (p.id === params.id ? { ...p, aidName: String(body.aidName), waterway: String(body.waterway ?? "") } : p));
        return HttpResponse.json(patons.find((p) => p.id === params.id));
      }),
      http.delete("*/api/v1/admin/patons/:id", ({ params }) => {
        patons = patons.filter((p) => p.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = renderWithProviders(<AdminHarbor />);
    expect(await screen.findByText("PATONs (1)")).toBeInTheDocument();
    expect(screen.getByText("West End Buoy 1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Field checks →" })).toHaveAttribute("href", "/console/patons");
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    // Switch target to PATON.
    await user.click(screen.getByRole("button", { name: "PATON" }));
    expect(await screen.findByText("New PATON (CG-2554)")).toBeInTheDocument();

    // Submit with blank aidName -> server 400 inline field error.
    await user.type(screen.getByLabelText("Permitted lat"), "42.052");
    await user.type(screen.getByLabelText("Permitted lng"), "-70.182");
    await user.click(screen.getByRole("button", { name: "Add PATON" }));
    const errs = await screen.findAllByText("Enter an aid name.");
    expect(errs.length).toBeGreaterThanOrEqual(1);

    // Fill all 9 CG-2554 fields and create.
    await user.type(screen.getByLabelText("Aid name"), "East Shoal Nun 2");
    await user.type(screen.getByLabelText("LLNR or local ID"), "LLNR-13246");
    await user.type(screen.getByLabelText("Waterway"), "Outer Harbor");
    await user.type(screen.getByLabelText("Structure type"), "Nun");
    await user.type(screen.getByLabelText("Color and daymark"), "Red");
    await user.type(screen.getByLabelText("Characteristic or signal"), "Fl R 4s");
    await user.type(screen.getByLabelText("Seasonal dates"), "May 1 – Oct 31");
    await user.type(screen.getByLabelText("Owner contact"), "Harbormaster");
    await user.click(screen.getByRole("button", { name: "Add PATON" }));

    await waitFor(() => expect(screen.getByText("PATONs (2)")).toBeInTheDocument());
    expect(createdBody).toMatchObject({
      aidName: "East Shoal Nun 2",
      llnrOrLocalId: "LLNR-13246",
      waterway: "Outer Harbor",
      structureType: "Nun",
      colorAndDaymark: "Red",
      characteristicOrSignal: "Fl R 4s",
      seasonalDates: "May 1 – Oct 31",
      ownerContact: "Harbormaster",
      permittedPoint: { type: "Point", coordinates: [-70.182, 42.052] },
    });

    // Edit the first PATON.
    const row = screen.getByText("West End Buoy 1").closest("li")!;
    await user.click(within(row).getByRole("button", { name: "edit" }));
    expect(await screen.findByText("Editing PATON")).toBeInTheDocument();
    const aidInput = screen.getByLabelText("Aid name");
    await user.clear(aidInput);
    await user.type(aidInput, "West End Buoy 1A");
    await user.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => expect(updatedBody).toMatchObject({ aidName: "West End Buoy 1A" }));
    expect(await screen.findByText("West End Buoy 1A")).toBeInTheDocument();

    // Delete the second PATON.
    const row2 = screen.getByText("East Shoal Nun 2").closest("li")!;
    await user.click(within(row2).getByRole("button", { name: "delete" }));
    await waitFor(() => expect(screen.getByText("PATONs (1)")).toBeInTheDocument());
  });

  it("archives and restores waterfront structures and PATONs from the harbor editor", async () => {
    let structures = [
      {
        id: "st-1",
        name: "MacMillan Pier",
        kind: "pier",
        footprint: { type: "Polygon", coordinates: [[[-70.184, 42.050], [-70.183, 42.050], [-70.183, 42.051], [-70.184, 42.051], [-70.184, 42.050]]] },
        heightM: 4,
        elevationM: 0,
        deckHeightM: 2.5,
        color: "#6b7280",
        notes: "",
        createdAt: "2026-12-09T12:00:00Z",
        removedAt: null as string | null,
      },
    ];
    let archivedStructures: typeof structures = [];
    let activePatons: Paton[] = [
      {
        id: "p1",
        aidName: "West End Buoy 1",
        llnrOrLocalId: "LLNR-13245",
        waterway: "Inner Harbor",
        structureType: "Buoy",
        colorAndDaymark: "Green can",
        characteristicOrSignal: "Fl G 2.5s",
        seasonalDates: "May 1 – Nov 1",
        ownerContact: "Harbormaster",
        permittedPoint: { type: "Point", coordinates: [-70.184, 42.050] },
        permittedLng: -70.184,
        permittedLat: 42.050,
        latestStatus: "on_station",
        latestCheckedAt: "2026-12-09T12:00:00Z",
        latestDistanceM: 2.5,
        checkCount: 1,
        createdAt: "2026-12-09T12:00:00Z",
        updatedAt: "2026-12-09T12:00:00Z",
      },
    ];
    let archivedPatons: Paton[] = [];

    server.use(
      http.get("*/api/v1/admin/structures", ({ request }) => {
        const archived = new URL(request.url).searchParams.get("archived") === "true";
        return HttpResponse.json(archived ? archivedStructures : structures);
      }),
      http.delete("*/api/v1/admin/structures/:id", ({ params }) => {
        const target = structures.find((s) => s.id === params.id);
        if (target) {
          structures = structures.filter((s) => s.id !== params.id);
          archivedStructures = [{ ...target, removedAt: "2026-12-09T14:00:00Z" }, ...archivedStructures];
        }
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/admin/structures/:id/restore", ({ params }) => {
        const target = archivedStructures.find((s) => s.id === params.id);
        if (!target) return HttpResponse.json({ message: "Not found." }, { status: 404 });
        const restored = { ...target, removedAt: null };
        archivedStructures = archivedStructures.filter((s) => s.id !== params.id);
        structures = [...structures, restored];
        return HttpResponse.json(restored);
      }),
      http.get("*/api/v1/admin/patons", ({ request }) => {
        const archived = new URL(request.url).searchParams.get("archived") === "true";
        return HttpResponse.json(archived ? archivedPatons : activePatons);
      }),
      http.delete("*/api/v1/admin/patons/:id", ({ params }) => {
        const target = activePatons.find((p) => p.id === params.id);
        if (target) {
          activePatons = activePatons.filter((p) => p.id !== params.id);
          archivedPatons = [{ ...target, removedAt: "2026-12-09T14:05:00Z" }, ...archivedPatons];
        }
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/admin/patons/:id/restore", ({ params }) => {
        const target = archivedPatons.find((p) => p.id === params.id);
        if (!target) return HttpResponse.json({ message: "Not found." }, { status: 404 });
        const restored = { ...target, removedAt: null };
        archivedPatons = archivedPatons.filter((p) => p.id !== params.id);
        activePatons = [...activePatons, restored];
        return HttpResponse.json(restored);
      }),
    );

    const { user } = renderWithProviders(<AdminHarbor />);
    expect(await screen.findByText("Waterfront structures (1)")).toBeInTheDocument();
    expect(screen.getByText("MacMillan Pier")).toBeInTheDocument();

    // Soft-delete waterfront structure, view archived structures, and restore.
    const stRow = screen.getByText("MacMillan Pier").closest("li")!;
    await user.click(within(stRow).getByRole("button", { name: "delete" }));
    await waitFor(() => expect(screen.getByText("Waterfront structures (0)")).toBeInTheDocument());

    const stSection = screen.getByText("Waterfront structures (0)").closest("div")!.parentElement!;
    await user.click(within(stSection).getByRole("button", { name: "Archived" }));
    expect(await within(stSection).findByText("MacMillan Pier")).toBeInTheDocument();
    await user.click(within(stSection).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.getByText("Waterfront structures (1)")).toBeInTheDocument());
    await user.click(within(stSection).getByRole("button", { name: "Active" }));
    expect(await within(stSection).findByText("MacMillan Pier")).toBeInTheDocument();

    // Soft-delete PATON, view archived PATONs in sidebar, and restore.
    expect(await screen.findByText("PATONs (1)")).toBeInTheDocument();
    const pRow = screen.getByText("West End Buoy 1").closest("li")!;
    await user.click(within(pRow).getByRole("button", { name: "delete" }));
    await waitFor(() => expect(screen.getByText("PATONs (0)")).toBeInTheDocument());

    const patonSection = screen.getByText("PATONs (0)").closest("div")!.parentElement!;
    await user.click(within(patonSection).getByRole("button", { name: "Archived" }));
    expect(await within(patonSection).findByText("West End Buoy 1")).toBeInTheDocument();
    await user.click(within(patonSection).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.getByText("PATONs (1)")).toBeInTheDocument());
  });
});
