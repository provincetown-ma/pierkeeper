import { describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import type { components } from "@harbor/core";
import AdminHarbor from "./AdminHarbor";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// MapLibre can't render in jsdom (convention #17's documented carve-out), so we stub it; the
// "Survey data" card (plain DOM, in the sidebar) is the testable surface. Mirrors
// AdminHarbor.depth.test.tsx.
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
vi.mock("../map/useMapEditor", () => ({
  useMapEditor: () => ({
    target: null,
    coordText: "",
    setCoordText: () => {},
    startDraw: () => {},
    startEdit: () => {},
    exitEdit: () => {},
    saveDragged: async () => true,
    applyCoordText: async () => true,
  }),
}));

const mapData = {
  settings: {
    centerLng: -70.2,
    centerLat: 41.05,
    defaultZoom: 13,
    defaultReservedRadiusM: 15,
    ownershipVisibility: "occupancy_only",
    mooringSwingAllowanceM: 5,
    depthSafetyMarginM: 0.5,
    hasDepthSurvey: false,
    hasSonarSurvey: false,
  },
  harbors: { type: "FeatureCollection", features: [] },
  restrictedAreas: { type: "FeatureCollection", features: [] },
  moorings: { type: "FeatureCollection", features: [] },
  mooringFields: { type: "FeatureCollection", features: [] },
};

const sonar: components["schemas"]["SonarSurvey"] = {
  id: "snr1",
  name: "Sonar A",
  sourceSrid: 6348,
  createdAt: "2024-01-01T00:00:00Z",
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

describe("AdminHarbor — sonar async ingest", () => {
  beforeEach(() => baseHandlers());

  it("uploads sonar (202 job), shows ingest progress, then the survey on success", async () => {
    // No survey/job at mount; flips to present once the upload's job succeeds.
    let sonarExists = false;
    server.use(
      http.get("*/api/v1/admin/sonar-survey", () =>
        sonarExists ? HttpResponse.json(sonar) : new HttpResponse(null, { status: 404 }),
      ),
      // The job poll resolves straight to "succeeded" (the windowed worker finished).
      http.get("*/api/v1/admin/sonar-survey/job", () =>
        sonarExists
          ? HttpResponse.json({ id: "job1", kind: "sonar", status: "succeeded", windowsTotal: 4, windowsDone: 4, error: "" })
          : new HttpResponse(null, { status: 404 }),
      ),
    );

    // The multipart upload goes through plain `fetch` (undici's File-body streaming hangs under
    // jsdom — same carve-out as depth), so spy at the fetch boundary: assert the FormData + CSRF
    // header, return a 202 pending job, and flip sonarExists so the poll/refetch see the survey.
    let uploaded: { hasFile: boolean; name: string | null; csrf: string | null } | null = null;
    const realFetch = global.fetch;
    const fetchSpy = vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/admin/sonar-survey") && (init?.method ?? "GET").toUpperCase() === "POST") {
        const fd = init!.body as FormData;
        uploaded = {
          hasFile: fd.get("file") instanceof File,
          name: fd.get("name") as string | null,
          csrf: new Headers(init!.headers).get("X-CSRF-Token"),
        };
        sonarExists = true;
        return new Response(
          JSON.stringify({ id: "job1", kind: "sonar", status: "pending", windowsTotal: 0, windowsDone: 0, error: "" }),
          { status: 202, headers: { "Content-Type": "application/json" } },
        );
      }
      return realFetch(input, init);
    });

    const { user } = renderWithProviders(<AdminHarbor />);
    await screen.findByText("Survey data");

    const fileInput = screen.getByLabelText(/sonar geotiff/i) as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "sonar.tif", { type: "image/tiff" });
    await user.upload(fileInput, file);
    await user.type(screen.getByLabelText(/^name$/i), "Sonar A");

    await user.click(screen.getByRole("button", { name: /upload sonar/i }));

    // Immediately after the 202, the button reflects the in-flight ingest.
    await waitFor(() => expect(screen.getByRole("button", { name: /ingesting/i })).toBeInTheDocument());

    // The poll resolves to succeeded → success flash + the survey summary renders.
    await screen.findByText(/Sonar imagery ingested/i, undefined, { timeout: 5000 });
    await screen.findByText(/Sonar A/, undefined, { timeout: 5000 });
    expect(screen.getByText(/SRID:\s*6348/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /remove sonar/i })).toBeInTheDocument();

    expect(uploaded).toMatchObject({ hasFile: true, name: "Sonar A", csrf: "test-csrf" });
    fetchSpy.mockRestore();
  });

  it("shows an existing sonar survey on mount", async () => {
    server.use(http.get("*/api/v1/admin/sonar-survey", () => HttpResponse.json(sonar)));

    renderWithProviders(<AdminHarbor />);

    await screen.findByText(/Sonar A/);
    await waitFor(() => expect(screen.getByRole("button", { name: /remove sonar/i })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /replace sonar/i })).toBeInTheDocument();
  });
});
