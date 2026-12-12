import { describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import type { components } from "@harbor/core";

vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);

type PositionCheck = components["schemas"]["PositionCheck"];

import MooringPage from "./MooringPage";
import { PositionCheckForm } from "./PositionCheckForm";
import { layerId, OBSERVED_POSITION_POINT_LAYER, OBSERVED_POSITION_SOURCE } from "../map/harborLayers";
import { mapMock } from "../test/maplibreMock";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

const MOORING_ID = "11111111-1111-1111-1111-111111111111";

const sampleMooring = {
  id: MOORING_ID,
  geom: { type: "Point", coordinates: [-70.18456, 42.05123] },
  reservedRadiusM: 15,
  status: "assigned",
  physicalState: "set_in_service",
  ownerUserId: "22222222-2222-2222-2222-222222222222",
  label: "M-114",
  useClass: "Commercial",
  season: "Apr 15 – Nov 15",
  ratedCapacityFt: 36,
  transientUse: false,
  fieldValues: {},
  removedAt: null,
};

function makeMapData(depthUnit: "ft" | "m" = "ft") {
  return {
    settings: {
      defaultZoom: 13,
      defaultReservedRadiusM: 15,
      ownershipVisibility: "occupancy_only",
      depthUnit,
    },
    restrictedAreas: { type: "FeatureCollection", features: [] },
    mooringFields: { type: "FeatureCollection", features: [] },
    moorings: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [-70.18456, 42.05123] },
          properties: { id: MOORING_ID, label: "M-114", status: "assigned" },
        },
      ],
    },
  };
}

const onPositionCheck = {
  id: "chk-on-1",
  mooringId: MOORING_ID,
  inspectionId: null,
  observedGeom: { type: "Point", coordinates: [-70.18458, 42.05125] },
  accuracyM: 1.5,
  observedAt: "2026-12-08T14:30:00Z",
  source: "gps" as const,
  distanceM: 2.8,
  toleranceM: 10.0,
  offPosition: false,
  adoptedAt: null,
  adoptedByUserId: null,
  adoptedByIdentityId: null,
  recordedByUserId: "00000000-0000-0000-0000-000000000001",
  recordedByIdentityId: "00000000-0000-0000-0000-000000000001",
  notes: "Within swing tolerance",
  createdAt: "2026-12-08T14:30:05Z",
};

const offPositionNullAccuracyCheck = {
  id: "chk-off-2",
  mooringId: MOORING_ID,
  inspectionId: null,
  observedGeom: { type: "Point", coordinates: [-70.1849, 42.0514] },
  accuracyM: null,
  observedAt: "2026-12-09T16:15:00Z",
  source: "dive" as const,
  distanceM: 33.8,
  toleranceM: 10.0,
  offPosition: true,
  adoptedAt: null,
  adoptedByUserId: null,
  adoptedByIdentityId: null,
  recordedByUserId: "00000000-0000-0000-0000-000000000001",
  recordedByIdentityId: "00000000-0000-0000-0000-000000000001",
  notes: "Anchor dragged west",
  createdAt: "2026-12-09T16:15:05Z",
};

describe("Mooring position checks & PositionCheckForm", () => {
  beforeEach(() => {
    mapMock.reset();
    server.use(
      http.get("*/api/v1/admin/moorings/:id", () => HttpResponse.json(sampleMooring)),
      http.get("*/api/v1/map", () => HttpResponse.json(makeMapData("ft"))),
    );
  });

  it("displays on-position StateGlyph, Authority unit distance in FactsBox & Logbook, and updates on off-position + null accuracy", async () => {
    const positionLogEntry = {
      id: 91,
      occurredAt: "2026-12-08T14:30:00Z",
      recordedAt: "2026-12-08T14:30:05Z",
      kind: "mooring.position_checked",
      category: "setup",
      prominence: "major",
      actorKind: "staff",
      actorUserId: "00000000-0000-0000-0000-000000000001",
      actorName: "Test Admin",
      subjectName: "",
      vesselName: "",
      mooringId: MOORING_ID,
      summary: "checked the position of mooring M-114 (2.8 m from permitted)",
      link: `/console/moorings/${MOORING_ID}`,
      detail: {
        check_id: onPositionCheck.id,
        distance_m: 2.8,
        tolerance_m: 10.0,
        off_position: false,
      },
    };

    server.use(
      http.get("*/api/v1/admin/moorings/:id/position-checks", () =>
        HttpResponse.json([onPositionCheck]),
      ),
      http.get("*/api/v1/admin/activity", () =>
        HttpResponse.json({
          items: [positionLogEntry],
          latestRecordedAt: "2026-12-08T14:30:05Z",
        }),
      ),
    );

    const view = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    const banner = await screen.findByRole("banner", { name: "Mooring overview" });
    await within(banner).findByText("On position");
    expect(banner.querySelector('svg[data-state="held"][data-shape="dot"]')).toBeInTheDocument();

    // 2.8 m -> 9.2 ft (2.8 m) in default ft Authority unit with .tideline-tabular
    const offsetReadout = within(banner).getByText("9.2 ft (2.8 m)");
    expect(offsetReadout).toHaveClass("tideline-tabular");

    // Logbook renders mooring.position_checked with StateGlyph and .tideline-tabular distance in ft
    const logbook = await screen.findByRole("region", { name: "Logbook" });
    const logRow = await within(logbook).findByTestId("activity-91");
    expect(within(logRow).getByText("On position")).toBeInTheDocument();
    const logDistance = within(logRow).getByText("9.2 ft (2.8 m)");
    expect(logDistance).toHaveClass("tideline-tabular");

    view.unmount();
    mapMock.reset();

    // Now verify off-position with null accuracy and metric unit
    server.use(
      http.get("*/api/v1/map", () => HttpResponse.json(makeMapData("m"))),
      http.get("*/api/v1/admin/moorings/:id/position-checks", () =>
        HttpResponse.json([offPositionNullAccuracyCheck, onPositionCheck]),
      ),
      http.get("*/api/v1/admin/activity", () =>
        HttpResponse.json({
          items: [
            {
              ...positionLogEntry,
              id: 92,
              summary: "flagged mooring M-114 as off position (33.8 m vs 10.0 m tolerance)",
              detail: {
                check_id: offPositionNullAccuracyCheck.id,
                distance_m: 33.8,
                tolerance_m: 10.0,
                off_position: true,
              },
            },
          ],
          latestRecordedAt: "2026-12-09T16:15:05Z",
        }),
      ),
    );

    renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    const offBanner = await screen.findByRole("banner", { name: "Mooring overview" });
    await within(offBanner).findByText("Off position");
    expect(offBanner.querySelector('svg[data-state="lapses_soon"][data-shape="ringed-dot"]')).toBeInTheDocument();
    expect(within(offBanner).getByText("33.8 m")).toHaveClass("tideline-tabular");

    const checksCard = screen.getByRole("region", { name: "Position checks" });
    expect(within(checksCard).getByText("Accuracy: Not recorded")).toBeInTheDocument();
    const coordEls = within(checksCard).getAllByText("42.05140, -70.18490");
    expect(coordEls.length).toBeGreaterThanOrEqual(1);
    for (const el of coordEls) {
      expect(el).toHaveClass("tideline-mono");
    }

    const offLogRow = await within(screen.getByRole("region", { name: "Logbook" })).findByTestId("activity-92");
    expect(within(offLogRow).getByText("Off position")).toBeInTheDocument();
    expect(within(offLogRow).getByText("33.8 m")).toHaveClass("tideline-tabular");
  });

  it("renders separate observed-point layer on HarborMap, supports overlay toggle, and keeps moorings.geom unchanged", async () => {
    server.use(
      http.get("*/api/v1/admin/moorings/:id/position-checks", () =>
        HttpResponse.json([offPositionNullAccuracyCheck, onPositionCheck]),
      ),
    );

    const { user } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    const checksCard = await screen.findByRole("region", { name: "Position checks" });
    await within(checksCard).findByText("Anchor dragged west");

    await waitFor(() => {
      const map = mapMock.last();
      expect(map.getLayer(OBSERVED_POSITION_POINT_LAYER)).toBeTruthy();
    });

    const map = mapMock.last();
    const obsSource = () => map.getSource(OBSERVED_POSITION_SOURCE)?.data as GeoJSON.FeatureCollection | undefined;
    const mooringsSource = () => map.getSource(layerId("", "moorings"))?.data as GeoJSON.FeatureCollection | undefined;

    expect((obsSource()?.features[0]?.geometry as GeoJSON.Point).coordinates).toEqual([-70.1849, 42.0514]);
    expect(map.getLayer(OBSERVED_POSITION_POINT_LAYER)?.paint).toMatchObject({
      "circle-stroke-color": "#C8197C",
    });
    expect((mooringsSource()?.features[0]?.geometry as GeoJSON.Point).coordinates).toEqual([-70.18456, 42.05123]);

    // Toggle overlay off via checkbox -> observed layer removed, moorings.geom unchanged
    const toggle = within(checksCard).getByRole("checkbox", { name: "Show observed point on map" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(map.getLayer(OBSERVED_POSITION_POINT_LAYER)).toBeUndefined();
    expect((mooringsSource()?.features[0]?.geometry as GeoJSON.Point).coordinates).toEqual([-70.18456, 42.05123]);

    // Inspect the earlier on-position check -> observed layer switches to that check's coordinates
    const olderRow = checksCard.querySelector(`[data-position-check-id="${onPositionCheck.id}"]`) as HTMLElement;
    await user.click(within(olderRow).getByRole("button", { name: "Inspect on map" }));
    expect(toggle).toBeChecked();
    expect(map.getLayer(OBSERVED_POSITION_POINT_LAYER)).toBeTruthy();
    expect((obsSource()?.features[0]?.geometry as GeoJSON.Point).coordinates).toEqual([-70.18458, 42.05125]);
    expect(map.getLayer(OBSERVED_POSITION_POINT_LAYER)?.paint).toMatchObject({
      "circle-stroke-color": "#0D1B1E",
    });
    expect((mooringsSource()?.features[0]?.geometry as GeoJSON.Point).coordinates).toEqual([-70.18456, 42.05123]);
  });

  it("submits PositionCheckForm with null accuracyM, never alters moorings.geom, and refreshes FactsBox, HarborMap, and Logbook", async () => {
    const postedBodies: Array<Record<string, unknown>> = [];
    const putMooringSpy = vi.fn();
    let checks: PositionCheck[] = [];
    let activityItems: Array<Record<string, unknown>> = [];

    const newCreatedCheck = {
      ...offPositionNullAccuracyCheck,
      id: "chk-created-3",
      observedGeom: { type: "Point", coordinates: [-70.18495, 42.05145] },
      accuracyM: null,
      observedAt: "2026-12-09T10:15:00.000Z",
      source: "gps" as const,
      distanceM: 40.4,
      toleranceM: 10.0,
      offPosition: true,
      notes: "Observed south-west of block",
    };

    server.use(
      http.get("*/api/v1/admin/moorings/:id/position-checks", () => HttpResponse.json(checks)),
      http.put("*/api/v1/admin/moorings/:id", () => {
        putMooringSpy();
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/admin/moorings/:id/position-checks", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        postedBodies.push(body);
        checks = [newCreatedCheck];
        activityItems = [
          {
            id: 501,
            occurredAt: newCreatedCheck.observedAt,
            recordedAt: "2026-12-09T10:15:05Z",
            kind: "mooring.position_checked",
            category: "setup",
            prominence: "major",
            actorKind: "staff",
            actorUserId: "00000000-0000-0000-0000-000000000001",
            actorName: "Test Admin",
            subjectName: "",
            vesselName: "",
            mooringId: MOORING_ID,
            summary: "flagged mooring M-114 as off position (40.4 m vs 10.0 m tolerance)",
            link: `/console/moorings/${MOORING_ID}`,
            detail: {
              check_id: newCreatedCheck.id,
              distance_m: 40.4,
              tolerance_m: 10.0,
              off_position: true,
            },
          },
        ];
        return HttpResponse.json(newCreatedCheck);
      }),
      http.get("*/api/v1/admin/activity", () =>
        HttpResponse.json({
          items: activityItems,
          latestRecordedAt: "2026-12-09T10:15:05Z",
        }),
      ),
    );

    const { user } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    const banner = await screen.findByRole("banner", { name: "Mooring overview" });
    await within(banner).findByText("Position: Unchecked");

    const openFormBtn = screen.getByRole("button", { name: "Record position check" });
    expect(openFormBtn).toHaveClass("bg-tideline-magenta", "min-h-11", "text-white");
    await user.click(openFormBtn);

    const formSection = screen.getByRole("region", { name: "Record position check" });
    expect(formSection).toHaveClass("tideline-glass-task");
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    const latInput = within(formSection).getByLabelText("Observed latitude");
    const lngInput = within(formSection).getByLabelText("Observed longitude");
    const accuracyInput = within(formSection).getByLabelText("GPS accuracy (m)");
    const observedAtInput = within(formSection).getByLabelText("Observed at");
    const sourceSelect = within(formSection).getByLabelText("Source");
    const notesInput = within(formSection).getByLabelText("Notes (optional)");

    expect(latInput).toHaveClass("tideline-mono", "min-h-11");
    expect(lngInput).toHaveClass("tideline-mono", "min-h-11");
    expect(accuracyInput).toHaveClass("tideline-mono", "min-h-11");
    expect(accuracyInput).toHaveValue("");

    await user.type(latInput, "42.05145");
    await user.type(lngInput, "-70.18495");
    await user.clear(observedAtInput);
    await user.type(observedAtInput, "2026-12-09T10:15");
    await user.selectOptions(sourceSelect, "gps");
    await user.type(notesInput, "Observed south-west of block");

    const submitBtn = within(formSection).getByRole("button", { name: "Record position check" });
    expect(submitBtn).toHaveClass("bg-tideline-magenta", "min-h-11", "text-white");
    await user.click(submitBtn);

    await waitFor(() => {
      expect(postedBodies).toHaveLength(1);
    });
    expect(postedBodies[0]).toMatchObject({
      observedGeom: { type: "Point", coordinates: [-70.18495, 42.05145] },
      accuracyM: null,
      source: "gps",
      notes: "Observed south-west of block",
    });
    expect(putMooringSpy).not.toHaveBeenCalled();

    // Form collapses after save
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Record position check" })).not.toBeInTheDocument();
    });

    // FactsBox refreshes
    expect(await within(banner).findByText("Off position")).toBeInTheDocument();
    expect(within(banner).getByText("132.5 ft (40.4 m)")).toHaveClass("tideline-tabular");

    // HarborMap refreshes with observed point without moving moorings.geom
    const map = mapMock.last();
    await waitFor(() => {
      const obs = map.getSource(OBSERVED_POSITION_SOURCE)?.data as GeoJSON.FeatureCollection | undefined;
      expect((obs?.features[0]?.geometry as GeoJSON.Point).coordinates).toEqual([-70.18495, 42.05145]);
    });
    const mooringsData = map.getSource(layerId("", "moorings"))?.data as GeoJSON.FeatureCollection;
    expect((mooringsData.features[0]?.geometry as GeoJSON.Point).coordinates).toEqual([-70.18456, 42.05123]);

    // Logbook refreshes with mooring.position_checked
    const logbook = screen.getByRole("region", { name: "Logbook" });
    const freshLog = await within(logbook).findByTestId("activity-501");
    expect(within(freshLog).getByText("Off position")).toBeInTheDocument();
    expect(within(freshLog).getByText("132.5 ft (40.4 m)")).toHaveClass("tideline-tabular");
  });

  it("shows inline ErrorResponse field errors and server retry while keeping draft inputs intact", async () => {
    let attempt = 0;
    let checks: Array<typeof onPositionCheck> = [];
    server.use(
      http.get("*/api/v1/admin/moorings/:id/position-checks", () => HttpResponse.json(checks)),
      http.post("*/api/v1/admin/moorings/:id/position-checks", async () => {
        attempt += 1;
        if (attempt === 1) {
          return HttpResponse.json(
            { message: "The observation date cannot be in the future.", field: "observedAt" },
            { status: 400 },
          );
        }
        if (attempt === 2) {
          return HttpResponse.json({ message: "Temporary server failure" }, { status: 500 });
        }
        checks = [onPositionCheck];
        return HttpResponse.json(onPositionCheck);
      }),
    );

    const { user } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    await user.click(await screen.findByRole("button", { name: "Record position check" }));

    const formSection = screen.getByRole("region", { name: "Record position check" });
    const latInput = within(formSection).getByLabelText("Observed latitude");
    const lngInput = within(formSection).getByLabelText("Observed longitude");
    const accInput = within(formSection).getByLabelText("GPS accuracy (m)");
    const obsAtInput = within(formSection).getByLabelText("Observed at");
    const notesInput = within(formSection).getByLabelText("Notes (optional)");

    await user.type(latInput, "42.05125");
    await user.type(lngInput, "-70.18458");
    await user.type(accInput, "1.5");
    await user.clear(obsAtInput);
    await user.type(obsAtInput, "2028-01-01T10:00");
    await user.type(notesInput, "Keep my draft");

    // 1. Field-level ErrorResponse
    await user.click(within(formSection).getByRole("button", { name: "Record position check" }));

    expect(
      await within(formSection).findByText("The observation date cannot be in the future."),
    ).toBeInTheDocument();
    expect(obsAtInput).toHaveAttribute("aria-invalid", "true");
    expect(obsAtInput).toHaveClass("border-red-400");
    expect(latInput).toHaveValue("42.05125");
    expect(lngInput).toHaveValue("-70.18458");
    expect(accInput).toHaveValue("1.5");
    expect(notesInput).toHaveValue("Keep my draft");

    // 2. Fix date -> 500 error shows inline Retry alert and preserves draft
    await user.clear(obsAtInput);
    await user.type(obsAtInput, "2026-12-08T14:30");
    await user.click(within(formSection).getByRole("button", { name: "Record position check" }));

    const alert = await within(formSection).findByRole("alert");
    expect(alert).toHaveTextContent("Temporary server failure");
    expect(latInput).toHaveValue("42.05125");
    expect(notesInput).toHaveValue("Keep my draft");

    // 3. Click Retry -> succeeds
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Record position check" })).not.toBeInTheDocument();
    });
    expect(await within(screen.getByRole("banner", { name: "Mooring overview" })).findByText("On position")).toBeInTheDocument();
  });

  it("recovers via Try again when initial position checks read fails and supports embedded FormShell without nested forms", async () => {
    let checkReads = 0;
    server.use(
      http.get("*/api/v1/admin/moorings/:id/position-checks", () => {
        checkReads += 1;
        if (checkReads === 1) {
          return HttpResponse.json({ message: "Database unavailable" }, { status: 500 });
        }
        return HttpResponse.json([onPositionCheck]);
      }),
    );

    const { user, unmount } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    const checksCard = await screen.findByRole("region", { name: "Position checks" });
    expect(await within(checksCard).findByRole("alert")).toHaveTextContent(
      "Position checks could not be loaded.",
    );

    await user.click(within(checksCard).getByRole("button", { name: "Try again" }));
    expect(await within(checksCard).findByText("Within swing tolerance")).toBeInTheDocument();
    unmount();

    // Embedded FormShell inside an outer <form> renders zero nested <form> elements
    renderWithProviders(
      <form aria-label="Outer wrapper">
        <PositionCheckForm
          mooringId={MOORING_ID}
          mooringLabel="M-114"
          unit="ft"
          embedded
          onRecorded={vi.fn()}
        />
      </form>,
    );
    expect(document.querySelectorAll("form")).toHaveLength(1);
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Record position check" })).toHaveAttribute("type", "button");
  });

  it("renders cleanly at 1440 px and 390 px with 44 px targets and zero nested forms", async () => {
    server.use(
      http.get("*/api/v1/admin/moorings/:id/position-checks", () =>
        HttpResponse.json([offPositionNullAccuracyCheck]),
      ),
    );

    const prevWidth = window.innerWidth;
    try {
      for (const width of [1440, 390]) {
        Object.defineProperty(window, "innerWidth", { value: width, writable: true, configurable: true });
        window.dispatchEvent(new Event("resize"));

        const view = renderWithProviders(<MooringPage />, {
          route: `/console/moorings/${MOORING_ID}`,
          path: "/console/moorings/:id",
        });

        const banner = await screen.findByRole("banner", { name: "Mooring overview" });
        await within(banner).findByText("Off position");

        const grid = view.container.querySelector('[data-details-grid="two-column"]');
        expect(grid).toHaveClass("grid-cols-1", "lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]");

        const openFormBtn = screen.getByRole("button", { name: "Record position check" });
        expect(openFormBtn).toHaveClass("min-h-11", "bg-tideline-magenta");

        const checksCard = screen.getByRole("region", { name: "Position checks" });
        const inspectBtn = await within(checksCard).findByRole("button", { name: "Hide on map" });
        expect(inspectBtn).toHaveClass("min-h-11");

        await view.user.click(openFormBtn);
        expect(screen.getByLabelText("Observed latitude")).toHaveClass("min-h-11", "tideline-mono");
        expect(document.querySelectorAll("form form")).toHaveLength(0);

        view.unmount();
      }
    } finally {
      Object.defineProperty(window, "innerWidth", { value: prevWidth, writable: true, configurable: true });
      window.dispatchEvent(new Event("resize"));
    }
  });
});
