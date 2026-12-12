import { describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import type { components } from "@harbor/core";
import AdminHarbor from "./AdminHarbor";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// MapLibre can't render in jsdom (convention #17's documented carve-out), so we stub the
// module to a no-op map. The "Survey data" card lives in the sidebar (plain DOM) and is the
// testable surface here.
vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);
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
    draggedGeometry: () => null,
    parseCoordText: () => null,
    setFeatureGeometry: () => true,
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
  },
  harbors: { type: "FeatureCollection", features: [] },
  restrictedAreas: { type: "FeatureCollection", features: [] },
  moorings: { type: "FeatureCollection", features: [] },
  mooringFields: { type: "FeatureCollection", features: [] },
};

const survey: components["schemas"]["DepthSurvey"] = {
  id: "s1",
  name: "Provincetown 2024",
  srid: 26919,
  verticalDatum: "NAVD88",
  lowWaterOffsetM: -1.45,
  pixelSizeM: 1,
  minDepthM: 0.8,
  maxDepthM: 12.3,
  createdAt: "2024-01-01T00:00:00Z",
};

function baseHandlers() {
  server.use(
    http.get("*/api/v1/map", () => HttpResponse.json(mapData)),
    http.get("*/api/v1/admin/harbor/users", () => HttpResponse.json([])),
    http.get("*/api/v1/admin/harbors", () => HttpResponse.json([])),
    http.put("*/api/v1/admin/harbor/settings", () => new HttpResponse(null, { status: 204 })),
    // Survey display layers default to "none" (404); individual tests override.
    http.get("*/api/v1/admin/survey-layer/:kind", () => new HttpResponse(null, { status: 404 })),
    // (The sonar-survey "none" default lives in the global MSW handlers — see test/server.ts.)
  );
}

describe("AdminHarbor — Survey data", () => {
  beforeEach(() => baseHandlers());

  it("uploads a bathymetry GeoTIFF (multipart) and renders the survey summary", async () => {
    server.use(http.get("*/api/v1/admin/depth-survey", () => new HttpResponse(null, { status: 404 })));

    // The multipart upload goes through plain `fetch` with a File body. undici's fetch (MSW's
    // node interceptor) hangs streaming a File body under jsdom — a documented environment
    // carve-out (same family as MapLibre). So we spy on the multipart POST at the fetch
    // boundary (asserting the exact FormData + CSRF header the component built) and delegate
    // every other request back to MSW's patched fetch.
    let uploaded: { hasFile: boolean; name: string | null; offset: string | null; datum: string | null; csrf: string | null } | null = null;
    const realFetch = global.fetch;
    const fetchSpy = vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/admin/depth-survey") && (init?.method ?? "GET").toUpperCase() === "POST") {
        const fd = init!.body as FormData;
        const file = fd.get("file");
        uploaded = {
          hasFile: file instanceof File,
          name: fd.get("name") as string | null,
          offset: fd.get("lowWaterOffsetM") as string | null,
          datum: fd.get("verticalDatum") as string | null,
          csrf: new Headers(init!.headers).get("X-CSRF-Token"),
        };
        return new Response(JSON.stringify(survey), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return realFetch(input, init);
    });

    const { user } = renderWithProviders(<AdminHarbor />);

    // The Survey-data card renders once /map + /admin/depth-survey resolve.
    await screen.findByText("Survey data");

    const fileInput = screen.getByLabelText(/bathymetry geotiff/i) as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "harbor.tif", { type: "image/tiff" });
    await user.upload(fileInput, file);
    await user.clear(screen.getByLabelText(/survey name/i));
    await user.type(screen.getByLabelText(/survey name/i), "Provincetown 2024");
    await user.clear(screen.getByLabelText(/low-water offset/i));
    await user.type(screen.getByLabelText(/low-water offset/i), "-1.45");

    await user.click(screen.getByRole("button", { name: /^upload$/i }));

    // The returned summary renders.
    await screen.findByText(/Provincetown 2024/);
    expect(screen.getByText(/26919/)).toBeInTheDocument();
    expect(screen.getByText(/NAVD88/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /remove survey/i })).toBeInTheDocument();

    expect(uploaded).toMatchObject({
      hasFile: true,
      name: "Provincetown 2024",
      offset: "-1.45",
      datum: "NAVD88",
      csrf: "test-csrf",
    });
    fetchSpy.mockRestore();
  });

  it("shows an existing survey on mount", async () => {
    server.use(http.get("*/api/v1/admin/depth-survey", () => HttpResponse.json(survey)));

    renderWithProviders(<AdminHarbor />);

    await screen.findByText(/Provincetown 2024/);
    await waitFor(() => expect(screen.getByRole("button", { name: /remove survey/i })).toBeInTheDocument());
    // Replace-in-place: the upload form stays available without removing first, and the upload
    // button reads "Replace survey".
    expect(screen.getByLabelText(/bathymetry geotiff/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /replace survey/i })).toBeInTheDocument();
  });

  it("imports an eelgrass GeoJSON layer via the JSON api client", async () => {
    server.use(http.get("*/api/v1/admin/depth-survey", () => new HttpResponse(null, { status: 404 })));

    // JSON FC body goes through the openapi-fetch `api` client (a JSON string body), so —
    // unlike the multipart File upload — it works under MSW's node interceptor with no hang.
    const fc = {
      type: "FeatureCollection",
      features: [{ type: "Feature", geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] }, properties: {} }],
    };
    let postedBody: unknown = null;
    server.use(
      http.post("*/api/v1/admin/survey-layer/eelgrass", async ({ request }) => {
        postedBody = await request.json();
        return HttpResponse.json({ kind: "eelgrass", featureCount: 9 });
      }),
    );

    const { user } = renderWithProviders(<AdminHarbor />);

    await screen.findByText("Survey data");

    const input = screen.getByLabelText(/eelgrass beds geojson/i) as HTMLInputElement;
    const file = new File([JSON.stringify(fc)], "eelgrass.geojson", { type: "application/geo+json" });
    await user.upload(input, file);

    // The success flash + the post-import count both render "9".
    await waitFor(() => expect(screen.getByText(/Imported 9 eelgrass features/i)).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText(/9 eelgrass features imported/i)).toBeInTheDocument());

    // The POST body is the parsed FeatureCollection (not a string).
    expect(postedBody).toEqual(fc);
  });

  it("shows in-flight 'Importing…' + disables the input while a GeoJSON import is pending", async () => {
    server.use(http.get("*/api/v1/admin/depth-survey", () => new HttpResponse(null, { status: 404 })));

    // A deferred handler: the POST won't resolve until we call release(), so we can assert
    // the in-flight affordance while it's pending.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    server.use(
      http.post("*/api/v1/admin/survey-layer/eelgrass", async () => {
        await gate;
        return HttpResponse.json({ kind: "eelgrass", featureCount: 4 });
      }),
    );

    const { user } = renderWithProviders(<AdminHarbor />);
    await screen.findByText("Survey data");

    const input = screen.getByLabelText(/eelgrass beds geojson/i) as HTMLInputElement;
    const file = new File([JSON.stringify({ type: "FeatureCollection", features: [] })], "e.geojson", { type: "application/geo+json" });
    await user.upload(input, file);

    // In-flight: the control shows "Importing…" and the file input is disabled.
    await waitFor(() => expect(screen.getByText(/Importing…/i)).toBeInTheDocument());
    expect((screen.getByLabelText(/eelgrass beds geojson/i) as HTMLInputElement).disabled).toBe(true);

    // Resolve the import → the count renders, the in-flight affordance clears.
    release();
    await waitFor(() => expect(screen.getByText(/4 eelgrass features imported/i)).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText(/Importing…/i)).not.toBeInTheDocument());
    expect((screen.getByLabelText(/eelgrass beds geojson/i) as HTMLInputElement).disabled).toBe(false);
  });

  it("shows in-flight 'Uploading…' + disables the button while the bathymetry POST is pending", async () => {
    server.use(http.get("*/api/v1/admin/depth-survey", () => new HttpResponse(null, { status: 404 })));

    // The multipart POST goes through plain fetch (undici hangs streaming a File under
    // jsdom — the documented carve-out), so we spy at the fetch boundary and gate the
    // response on a deferred promise to observe the in-flight state.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const realFetch = global.fetch;
    const fetchSpy = vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/admin/depth-survey") && (init?.method ?? "GET").toUpperCase() === "POST") {
        await gate;
        return new Response(JSON.stringify(survey), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return realFetch(input, init);
    });

    const { user } = renderWithProviders(<AdminHarbor />);
    await screen.findByText("Survey data");

    const fileInput = screen.getByLabelText(/bathymetry geotiff/i) as HTMLInputElement;
    await user.upload(fileInput, new File([new Uint8Array([1, 2, 3])], "h.tif", { type: "image/tiff" }));
    await user.clear(screen.getByLabelText(/low-water offset/i));
    await user.type(screen.getByLabelText(/low-water offset/i), "-1.45");
    await user.click(screen.getByRole("button", { name: /^upload$/i }));

    // In-flight: the button reads "Uploading…" and is disabled.
    const btn = await screen.findByRole("button", { name: /uploading…/i });
    expect(btn).toBeDisabled();

    // Resolve → the survey summary renders, the in-flight button is gone.
    release();
    await screen.findByText(/Provincetown 2024/);
    fetchSpy.mockRestore();
  });
});

describe("AdminHarbor — measurement units and autosave settings", () => {
  beforeEach(() => {
    baseHandlers();
    server.use(http.get("*/api/v1/admin/depth-survey", () => new HttpResponse(null, { status: 404 })));
  });

  it("shows swing allowance + keel clearance in the municipality's unit (feet by default), re-converts on switch, and saves immediately", async () => {
    let putBody: Record<string, unknown> | null = null;
    server.use(
      http.put("*/api/v1/admin/harbor/settings", async ({ request }) => {
        putBody = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = renderWithProviders(<AdminHarbor />);

    // Default unit = feet (no settings.depthUnit). 5 m → 16.4 ft, 0.5 m → 1.64 ft.
    const swing = (await screen.findByLabelText(/Swing allowance/)) as HTMLInputElement;
    const keel = screen.getByLabelText(/Keel clearance/) as HTMLInputElement;
    await waitFor(() => expect(swing.value).toBe("16.4"));
    expect(keel.value).toBe("1.64");
    expect((screen.getByLabelText(/Measurement units/) as HTMLSelectElement).value).toBe("ft");

    // Switch to meters → the same stored values re-display in meters and save at once,
    // preserving existing start view coordinates instead of overwriting them.
    await user.selectOptions(screen.getByLabelText(/Measurement units/), "m");
    await waitFor(() => expect((screen.getByLabelText(/Swing allowance/) as HTMLInputElement).value).toBe("5"));
    expect((screen.getByLabelText(/Keel clearance/) as HTMLInputElement).value).toBe("0.5");
    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody).toMatchObject({
      depthUnit: "m",
      mooringSwingAllowanceM: 5,
      depthSafetyMarginM: 0.5,
      defaultZoom: 13,
      centerLng: -70.2,
      centerLat: 41.05,
    });
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
  });

  it("validates numeric settings inline, flushes on blur, and sets map start view explicitly", async () => {
    const puts: Array<Record<string, unknown>> = [];
    server.use(
      http.put("*/api/v1/admin/harbor/settings", async ({ request }) => {
        puts.push((await request.json()) as Record<string, unknown>);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = renderWithProviders(<AdminHarbor />);
    const swing = (await screen.findByLabelText(/Swing allowance/)) as HTMLInputElement;
    await waitFor(() => expect(swing.value).toBe("16.4"));

    // Invalid negative value pauses autosave and shows inline error.
    await user.clear(swing);
    await user.type(swing, "-1");
    expect(screen.getByText("Enter a number that is 0 or more.")).toBeInTheDocument();
    await user.tab();
    expect(puts).toHaveLength(0);

    // Valid value flushes on blur.
    await user.clear(swing);
    await user.type(swing, "20");
    await user.tab();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ depthUnit: "ft", defaultZoom: 13, centerLng: -70.2, centerLat: 41.05 });

    // Keel clearance validates and flushes on blur too.
    const keel = screen.getByLabelText(/Keel clearance/) as HTMLInputElement;
    await user.clear(keel);
    await user.type(keel, "-0.5");
    expect(screen.getByText("Enter a number that is 0 or more.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Set map start view" }));
    expect(puts).toHaveLength(1);

    await user.clear(keel);
    await user.type(keel, "2");
    await user.tab();
    await waitFor(() => expect(puts).toHaveLength(2));

    // Explicit Set map start view button saves current map view and shows confirmation.
    await user.click(screen.getByRole("button", { name: "Set map start view" }));
    await waitFor(() => expect(puts).toHaveLength(3));
    expect(await screen.findByText("Map start view updated.")).toBeInTheDocument();
  });

  it("seeds public harbor card fields, validates max length inline, and autosaves trimmed values", async () => {
    const puts: Array<Record<string, unknown>> = [];
    server.use(
      http.get("*/api/v1/map", () =>
        HttpResponse.json({
          ...mapData,
          settings: {
            ...mapData.settings,
            description: "Existing overview",
            season: "May 1 – Oct 15",
            vhfChannel: "16",
          },
        }),
      ),
      http.put("*/api/v1/admin/harbor/settings", async ({ request }) => {
        puts.push((await request.json()) as Record<string, unknown>);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = renderWithProviders(<AdminHarbor />);

    const description = (await screen.findByLabelText(/Short description/)) as HTMLTextAreaElement;
    const season = screen.getByLabelText(/^Season$/) as HTMLInputElement;
    const vhf = screen.getByLabelText(/Harbormaster VHF channel/) as HTMLInputElement;

    await waitFor(() => expect(description.value).toBe("Existing overview"));
    expect(season.value).toBe("May 1 – Oct 15");
    expect(vhf.value).toBe("16");

    await user.clear(vhf);
    await user.type(vhf, "1".repeat(41));
    expect(screen.getByText("Enter at most 40 characters.")).toBeInTheDocument();
    await user.tab();
    expect(puts).toHaveLength(0);

    await user.clear(vhf);
    await user.type(vhf, "  12  ");
    await user.clear(season);
    await user.type(season, "  Apr 15 – Nov 15  ");
    await user.clear(description);
    await user.type(description, "  Protected outer harbor.  ");
    await user.tab();

    await waitFor(() => expect(puts.length).toBeGreaterThanOrEqual(1));
    expect(puts.at(-1)).toMatchObject({
      description: "Protected outer harbor.",
      season: "Apr 15 – Nov 15",
      vhfChannel: "12",
    });
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
  });

  it("enforces single-file selection on all harbor survey and layer pickers", async () => {
    server.use(
      http.get("*/api/v1/admin/depth-survey", () => new HttpResponse(null, { status: 404 })),
    );
    renderWithProviders(<AdminHarbor />);
    await screen.findByText("Survey data");

    const inputs = [
      screen.getByLabelText(/bathymetry geotiff/i),
      screen.getByLabelText(/sonar geotiff/i),
      screen.getByLabelText(/eelgrass beds geojson/i),
      screen.getByLabelText(/mooring blocks geojson/i),
    ] as HTMLInputElement[];

    for (const input of inputs) {
      expect(input.type).toBe("file");
      expect(input.multiple).toBe(false);
    }
  });

  it("shows archived depth surveys and vector layers and restores them", async () => {
    let activeSurvey: components["schemas"]["DepthSurvey"] | null = null;
    let archivedSurveys: components["schemas"]["DepthSurvey"][] = [
      { ...survey, removedAt: "2026-12-09T15:00:00Z" },
    ];
    let eelgrassFeatures: unknown[] = [];
    let archivedLayers: components["schemas"]["ArchivedSurveyLayer"][] = [
      { kind: "eelgrass", featureCount: 3, removedAt: "2026-12-09T15:05:00Z" },
    ];

    server.use(
      http.get("*/api/v1/admin/depth-survey", () =>
        activeSurvey ? HttpResponse.json(activeSurvey) : new HttpResponse(null, { status: 404 }),
      ),
      http.get("*/api/v1/admin/depth-survey/archived", () => HttpResponse.json(archivedSurveys)),
      http.post("*/api/v1/admin/depth-survey/:id/restore", ({ params }) => {
        const found = archivedSurveys.find((s) => s.id === params.id);
        if (!found) return HttpResponse.json({ message: "Not found." }, { status: 404 });
        activeSurvey = { ...found, removedAt: null };
        archivedSurveys = archivedSurveys.filter((s) => s.id !== params.id);
        return HttpResponse.json(activeSurvey);
      }),
      http.get("*/api/v1/admin/survey-layer/:kind", ({ params }) =>
        HttpResponse.json({
          type: "FeatureCollection",
          features: params.kind === "eelgrass" ? eelgrassFeatures : [],
        }),
      ),
      http.get("*/api/v1/admin/survey-layers/archived", () => HttpResponse.json(archivedLayers)),
      http.post("*/api/v1/admin/survey-layer/:kind/restore", ({ params }) => {
        const found = archivedLayers.find((l) => l.kind === params.kind);
        if (!found) return HttpResponse.json({ message: "Not found." }, { status: 404 });
        eelgrassFeatures = [{ type: "Feature" }, { type: "Feature" }, { type: "Feature" }];
        archivedLayers = archivedLayers.filter((l) => l.kind !== params.kind);
        return HttpResponse.json({ kind: found.kind, featureCount: found.featureCount });
      }),
    );

    const { user } = renderWithProviders(<AdminHarbor />);
    await screen.findByText("Survey data");

    await user.click(screen.getByRole("button", { name: "Show archive" }));
    expect(await screen.findByText("Provincetown 2024")).toBeInTheDocument();
    expect(await screen.findByText(/3 features/)).toBeInTheDocument();

    const restoreBtns = screen.getAllByRole("button", { name: "Restore" });
    await user.click(restoreBtns[0]);
    expect(await screen.findByText("Depth survey restored.")).toBeInTheDocument();
    expect(await screen.findByText("Provincetown 2024")).toBeInTheDocument();

    const remainingRestore = screen.getByRole("button", { name: "Restore" });
    await user.click(remainingRestore);
    expect(await screen.findByText("Restored 3 eelgrass features.")).toBeInTheDocument();
    expect(await screen.findByText("No archived surveys or layers.")).toBeInTheDocument();
  });
});
