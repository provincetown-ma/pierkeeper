import { useCallback, useEffect, useRef, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import maplibregl from "maplibre-gl";
import { osmStyle, addSatelliteToggle } from "../map/basemap";
import { renderHarborLayers } from "../map/MapView";
import type { MapData } from "../map/useMapData";
import { useTenant } from "../tenant/TenantThemeProvider";
import { api, csrfToken_ } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { depthUnitOf, metersToUnit, unitToMeters, type DepthUnit } from "../lib/depthUnits";
import type { components } from "@harbor/core";
import { geo, type Geometry } from "../lib/geojson";
import { useMapEditor } from "../map/useMapEditor";
import { FEATURE_STYLES, MOORING_STATUS_OPTIONS, MOORING_STATUS_LABELS } from "../map/featureStyles";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

type Target = "harbor" | "restricted" | "mooring-field" | "mooring";
type DepthSurvey = components["schemas"]["DepthSurvey"];
type SonarSurvey = components["schemas"]["SonarSurvey"];
type IngestJob = components["schemas"]["IngestJob"];
type PickerUser = { id: string; email: string; displayName?: string | null };
type Harbor = { id: string; name: string; geom?: { type: string; coordinates: unknown } };

export default function AdminHarbor() {
  usePageTitle("Harbor settings");
  const tenant = useTenant();
  const brand = tenant?.theme.primaryColor ?? "#0f172a";
  const flash = useFlash();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mooringOptsRef = useRef({ status: "available", ownerUserId: "", reservedRadiusM: "" });
  const newHarborNameRef = useRef("");

  const [data, setData] = useState<MapData | null>(null);
  const [users, setUsers] = useState<PickerUser[]>([]);
  const [harbors, setHarbors] = useState<Harbor[]>([]);
  const [newHarborName, setNewHarborName] = useState("");
  const [mapReady, setMapReady] = useState(false);
  const [active, setActive] = useState<Target>("mooring");
  // Persistent step-by-step mapping guidance shown while drawing/editing a boundary.
  // Stays inline (NOT flashed) so it remains visible while the HM maps.
  const [hint, setHint] = useState("");
  const [mooringOpts, setMooringOpts] = useState({ status: "available", ownerUserId: "", reservedRadiusM: "" });
  const [latlng, setLatLng] = useState({ lat: "", lng: "" });
  // Per-harbor rode/chain swing allowance (m), added to each boat's LOA to size its swing
  // circle. Held locally (seeded from /map once) so the input is controlled; sent on save.
  const [swingAllowance, setSwingAllowance] = useState("");
  // Under-keel safety margin (m) added to a boat's draft for the too-shallow check.
  // Seeded from /map (default 0.5), sent on save like swingAllowance.
  const [keelClearance, setKeelClearance] = useState(""); // in the displayed depth unit
  const [depthUnit, setDepthUnit] = useState<DepthUnit>("ft"); // per-municipality measurement unit, HM-set
  // Ref mirror so the Terra Draw save callbacks (which capture state once) read the live unit.
  const unitRef = useRef(depthUnit);
  unitRef.current = depthUnit;
  // Current bathymetry survey (null = none), the upload form fields, and busy state.
  const [survey, setSurvey] = useState<DepthSurvey | null>(null);
  const [surveyFile, setSurveyFile] = useState<File | null>(null);
  const [surveyName, setSurveyName] = useState("");
  const [lowWaterOffsetM, setLowWaterOffsetM] = useState("");
  const [verticalDatum, setVerticalDatum] = useState("NAVD88");
  const [uploading, setUploading] = useState(false);
  // Current sonar imagery survey (null = none), its upload file, and busy state.
  const [sonar, setSonar] = useState<SonarSurvey | null>(null);
  const [sonarFile, setSonarFile] = useState<File | null>(null);
  const [sonarName, setSonarName] = useState("");
  const [sonarUploading, setSonarUploading] = useState(false);
  // The async sonar-ingest job in flight (null = none). Its windowed ingest runs in the
  // background; we poll its status for the progress display below.
  const [sonarJob, setSonarJob] = useState<IngestJob | null>(null);
  const sonarPollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Current feature counts for the two GeoJSON survey display layers (null = none / not loaded).
  const [eelgrassCount, setEelgrassCount] = useState<number | null>(null);
  const [blockCount, setBlockCount] = useState<number | null>(null);
  // Name for the next drawn feature. null = use the auto-suggested default (next
  // number); a string = the admin's override. Reset after each save / target switch.
  const [drawNameOverride, setDrawNameOverride] = useState<string | null>(null);
  const effectiveDrawNameRef = useRef("");

  const refetch = useCallback(async () => {
    const { data } = await api.GET("/map");
    const md = (data as MapData) ?? null;
    setData(md);
    if (md && mapRef.current && mapRef.current.isStyleLoaded()) renderHarborLayers(mapRef.current, md, brand);
    const { data: hs } = await api.GET("/admin/harbors");
    setHarbors((hs as Harbor[]) ?? []);
  }, [brand]);

  // Seed the swing-allowance input from /map once it arrives (default 5 m when absent),
  // shown in the municipality's measurement unit. Re-seeds if the unit flips.
  const loadedSwing = data?.settings.mooringSwingAllowanceM;
  useEffect(() => {
    if (data) setSwingAllowance(String(Number(metersToUnit(loadedSwing ?? 5, depthUnit).toFixed(2))));
  }, [loadedSwing, data, depthUnit]);

  // Seed the depth unit (per-municipality setting, feet by default) from /map.
  const loadedUnit = data?.settings.depthUnit;
  useEffect(() => {
    if (data) setDepthUnit(depthUnitOf(loadedUnit));
  }, [loadedUnit, data]);

  // Seed the keel-clearance input from /map once it arrives (default 0.5 m when absent),
  // shown in the chosen depth unit (feet by default). Re-seeds if the unit flips.
  const loadedKeel = data?.settings.depthSafetyMarginM;
  useEffect(() => {
    if (data) setKeelClearance(String(Number(metersToUnit(loadedKeel ?? 0.5, depthUnit).toFixed(2))));
  }, [loadedKeel, data, depthUnit]);

  // Load the current bathymetry survey on mount (404 = none).
  const loadSurvey = useCallback(async () => {
    const { data, response } = await api.GET("/admin/depth-survey");
    setSurvey(response.status === 200 ? ((data as DepthSurvey) ?? null) : null);
  }, []);
  useEffect(() => {
    void loadSurvey();
  }, [loadSurvey]);

  // Load the current sonar imagery survey on mount (404 = none).
  const loadSonar = useCallback(async () => {
    const { data, response } = await api.GET("/admin/sonar-survey");
    setSonar(response.status === 200 ? ((data as SonarSurvey) ?? null) : null);
  }, []);

  // Poll the async sonar-ingest job: while pending/running, refresh progress every 2s; on a
  // terminal status, stop and reload the (now-swapped-in) survey + map. Self-scheduling via
  // sonarPollRef so it survives re-renders and is cancellable on unmount. `announce` flashes the
  // terminal outcome; it is false on the FIRST look (the mount resume, where the latest job may
  // be an old, already-finished one) and true for every subsequent scheduled poll — so a job we
  // actually watch run to completion is announced, but a stale finished one on load is not.
  const pollSonarJob = useCallback(async (announce: boolean) => {
    const { data, response } = await api.GET("/admin/sonar-survey/job");
    if (response.status !== 200 || !data) {
      setSonarJob(null);
      return;
    }
    const job = data as IngestJob;
    const active = job.status === "pending" || job.status === "running";
    setSonarJob(active ? job : null);
    if (active) {
      sonarPollRef.current = setTimeout(() => void pollSonarJob(true), 2000);
      return;
    }
    if (!announce) return;
    if (job.status === "succeeded") {
      flash.success("Sonar imagery ingested.");
      await loadSonar();
      await refetch();
    } else {
      flash.error(job.error ? `Sonar ingest failed: ${job.error}` : "Sonar ingest failed.");
    }
  }, [flash, loadSonar, refetch]);

  useEffect(() => {
    void loadSonar();
    // Resume the progress display if an ingest is mid-flight at load (don't announce a stale one).
    void pollSonarJob(false);
    return () => {
      if (sonarPollRef.current) clearTimeout(sonarPollRef.current);
    };
  }, [loadSonar, pollSonarJob]);

  useEffect(() => {
    mooringOptsRef.current = mooringOpts;
  }, [mooringOpts]);
  useEffect(() => {
    newHarborNameRef.current = newHarborName;
  }, [newHarborName]);

  // Load picker users + initial map data.
  useEffect(() => {
    void api.GET("/admin/harbor/users").then(({ data }) => setUsers((data as PickerUser[]) ?? []));
    void refetch();
  }, [refetch]);

  // Latest data/brand for the map handlers, so the map is created ONCE and never torn
  // down on data changes (recreating it reset the view to the start position).
  const dataRef = useRef<MapData | null>(null);
  dataRef.current = data;
  const brandRef = useRef(brand);
  brandRef.current = brand;

  // The mooring-edit form state + its ref mirror are declared HERE (not Task 5) so the
  // mooring onUpdate closure below compiles. Task 5 wires the form UI to it; until then
  // it holds harmless defaults.
  const [mooringEdit, setMooringEdit] = useState({ status: "available", ownerUserId: "", reservedRadiusM: "", label: "" });
  const mooringEditRef = useRef(mooringEdit);
  useEffect(() => { mooringEditRef.current = mooringEdit; }, [mooringEdit]);
  // The name being edited for a harbor / restricted area / mooring field (moorings use
  // mooringEdit.label). Saved together with the geometry by the polygon onUpdate closures.
  const [editName, setEditName] = useState("");
  const editNameRef = useRef(editName);
  useEffect(() => { editNameRef.current = editName; }, [editName]);
  // The pinned "Editing …" panel lives at the top of the sidebar; "edit" can be clicked
  // from a list far down the scroll, so bring the panel into view when an edit begins.
  const editPanelRef = useRef<HTMLDivElement | null>(null);

  const createHarbor = useCallback(async (geom: Geometry) => {
    const name = newHarborNameRef.current.trim() || "Harbor";
    await api.POST("/admin/harbors", { body: { name, geom: geo(geom) } as never });
    setNewHarborName("");
    flash.success("Saved harbor.");
    await refetch();
  }, [flash, refetch]);

  // One mooring-create path, reused by the mooring `onCreate` (draw-finish) AND the
  // lat/lng "Add" button (DRY — replaces today's saveGeom-direct call).
  const createMooringAt = useCallback(async (geom: Geometry) => {
    const o = mooringOptsRef.current;
    await api.POST("/admin/moorings", { body: { geom: geo(geom), status: o.status, ownerUserId: o.ownerUserId || undefined, reservedRadiusM: o.reservedRadiusM ? unitToMeters(Number(o.reservedRadiusM), unitRef.current) : undefined, label: effectiveDrawNameRef.current } as never });
    setDrawNameOverride(null);
    flash.success("Saved mooring.");
    await refetch();
  }, [flash, refetch]);

  const editor = useMapEditor({
    mapRef,
    ready: mapReady,
    brand,
    features: {
      harbor: {
        kind: "harbor", geometry: "polygon",
        onCreate: createHarbor,
        onUpdate: async (id, geom) => {
          await api.PUT("/admin/harbors/{id}", { params: { path: { id } }, body: { geom: geo(geom), name: editNameRef.current.trim() || undefined } as never });
          flash.success("Saved harbor.");
          await refetch();
        },
      },
      restricted: {
        kind: "restricted", geometry: "polygon",
        onCreate: async (geom) => { await api.POST("/admin/restricted-areas", { body: { geom: geo(geom), name: effectiveDrawNameRef.current } as never }); setDrawNameOverride(null); flash.success("Saved restricted area."); await refetch(); },
        onUpdate: async (id, geom) => { await api.PUT("/admin/restricted-areas/{id}", { params: { path: { id } }, body: { geom: geo(geom), name: editNameRef.current.trim() || undefined } as never }); flash.success("Saved restricted area."); await refetch(); },
      },
      "mooring-field": {
        kind: "mooring-field", geometry: "polygon",
        onCreate: async (geom) => { await api.POST("/admin/mooring-fields", { body: { geom: geo(geom), name: effectiveDrawNameRef.current } as never }); setDrawNameOverride(null); flash.success("Saved mooring field."); await refetch(); },
        onUpdate: async (id, geom) => { await api.PUT("/admin/mooring-fields/{id}", { params: { path: { id } }, body: { geom: geo(geom), name: editNameRef.current.trim() || undefined } as never }); flash.success("Saved mooring field."); await refetch(); },
      },
      mooring: {
        kind: "mooring", geometry: "point",
        onCreate: createMooringAt,
        onUpdate: async (id, geom) => { const m = mooringEditRef.current; await api.PUT("/admin/moorings/{id}", { params: { path: { id } }, body: { geom: geo(geom), status: m.status, ownerUserId: m.ownerUserId || undefined, reservedRadiusM: m.reservedRadiusM ? unitToMeters(Number(m.reservedRadiusM), unitRef.current) : undefined, label: m.label || undefined } as never }); flash.success("Saved mooring."); await refetch(); },
      },
    },
  });

  // Bring the pinned edit panel into view whenever an edit begins (it sits at the top of
  // the sidebar, but "edit" may be clicked from a list lower in the scroll).
  const editTarget = editor.target;
  useEffect(() => {
    if (editTarget) editPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [editTarget]);

  // Create the map + Terra Draw once, the first time data is available. Keyed on
  // data-readiness (not `data`) so later edits/refetches don't recreate it.
  const dataReady = data != null;
  useEffect(() => {
    if (!containerRef.current || mapRef.current || !dataReady) return;
    const d = dataRef.current!;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: osmStyle,
      center: [d.settings.centerLng ?? -70.5, d.settings.centerLat ?? 42.3],
      zoom: d.settings.defaultZoom ?? 12,
    });
    map.addControl(new maplibregl.NavigationControl({}), "top-right");
    mapRef.current = map;
    map.on("load", () => {
      addSatelliteToggle(map);
      renderHarborLayers(map, dataRef.current!, brandRef.current);
      setMapReady(true);
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [dataReady]);

  function chooseTarget(t: Target) {
    editor.startDraw(t);
    setActive(t);
    setDrawNameOverride(null); // show the fresh suggested default for the new target
  }

  async function addMooringByLatLng() {
    const lat = Number(latlng.lat);
    const lng = Number(latlng.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      flash.error("Enter valid lat/lng.");
      return;
    }
    await createMooringAt({ type: "Point", coordinates: [lng, lat] });
    setLatLng({ lat: "", lng: "" });
  }

  async function del(kind: "restricted-areas" | "mooring-fields" | "moorings", id: string) {
    const deleteDispatch: Record<typeof kind, (id: string) => Promise<unknown>> = {
      "restricted-areas": (id) => api.DELETE("/admin/restricted-areas/{id}", { params: { path: { id } } }),
      "mooring-fields":   (id) => api.DELETE("/admin/mooring-fields/{id}",   { params: { path: { id } } }),
      "moorings":         (id) => api.DELETE("/admin/moorings/{id}",          { params: { path: { id } } }),
    };
    await deleteDispatch[kind](id);
    await refetch();
  }

  async function deleteHarbor(id: string) {
    await api.DELETE("/admin/harbors/{id}", { params: { path: { id } } });
    await refetch();
  }
  function startNewHarbor() {
    editor.startDraw("harbor");
    setActive("harbor");
    setHint(`Draw the boundary for "${newHarborName.trim() || "new harbor"}" (click vertices, double-click to finish).`);
  }
  // startEdit loads a harbor's boundary into Terra Draw's select/edit mode (drag the
  // shape, drag/add/delete vertices) and seeds the edit panel's Name field.
  function startEdit(h: Harbor) {
    editor.startEdit("harbor", h.id, h.geom as Geometry);
    setActive("harbor");
    setEditName(h.name);
    setHint("");
  }

  // startEditFeature loads an existing polygon feature (restricted area / mooring field)
  // into the shared editor's select/edit mode, reusing the same flow as harbor editing.
  function startEditFeature(kind: "restricted" | "mooring-field", f: Feat, name: string) {
    const id = String(f.properties?.id ?? "");
    if (!id || !f.geometry) return;
    editor.startEdit(kind, id, f.geometry as Geometry);
    setActive(kind as Target);
    setEditName(name);
    setHint("");
  }

  // startEditMooring loads a mooring as a draggable point in the shared editor's select
  // mode and seeds the mooring-edit form with the mooring's current properties, so the
  // dragged point + the form fields save together via the mooring `onUpdate`.
  function startEditMooring(id: string) {
    const f = moorings.find((x) => String(x.properties?.id) === id);
    if (!f || !f.geometry) return;
    const p = f.properties ?? {};
    setMooringEdit({
      status: String(p.status ?? "available"),
      ownerUserId: String(p.ownerUserId ?? ""),
      reservedRadiusM: p.reservedRadiusM != null ? String(Number(metersToUnit(Number(p.reservedRadiusM), unitRef.current).toFixed(2))) : "",
      label: String(p.label ?? ""),
    });
    editor.startEdit("mooring", id, f.geometry as Geometry);
    setActive("mooring");
    setHint("");
  }

  function exitEdit() {
    editor.exitEdit();
    setActive("mooring");
    setEditName("");
    setHint(""); // the editing instruction no longer applies
  }

  // Save the in-progress edit (the shape as dragged on the map + the panel's fields —
  // name for polygons, status/owner/radius/label for moorings), via the kind's onUpdate.
  async function saveEdit() {
    if (!(await editor.saveDragged())) {
      flash.error("Nothing to save — adjust it on the map first, or use the coordinates box.");
      return;
    }
    exitEdit();
  }
  // Save the edit using the coordinates box instead of the dragged shape (polygons parse a
  // ring; moorings parse one point), via the kind's onUpdate.
  async function applyEdit() {
    if (!(await editor.applyCoordText())) {
      flash.error("Invalid coordinates — check the box (polygons need ≥3 'lat, lng' lines; a mooring needs one).");
      return;
    }
    exitEdit();
  }

  // Upload a bathymetry GeoTIFF as multipart/form-data. The openapi-fetch client doesn't
  // model FormData bodies, so this uses plain fetch — same-origin "/api/v1", credentials
  // for the session cookie, and the session CSRF token (csrfToken_, the same token the
  // client's onRequest middleware attaches on unsafe methods).
  async function uploadSurvey() {
    if (!surveyFile) {
      flash.error("Choose a GeoTIFF file first.");
      return;
    }
    const offset = Number(lowWaterOffsetM);
    if (Number.isNaN(offset)) {
      flash.error("Enter a numeric low-water offset (m).");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", surveyFile);
      if (surveyName.trim()) fd.append("name", surveyName.trim());
      fd.append("lowWaterOffsetM", String(offset));
      fd.append("verticalDatum", verticalDatum.trim() || "NAVD88");
      const res = await fetch(`${window.location.origin}/api/v1/admin/depth-survey`, {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": await csrfToken_() },
        body: fd,
      });
      if (res.status === 200) {
        setSurvey((await res.json()) as DepthSurvey);
        setSurveyFile(null);
        flash.success("Depth survey uploaded.");
        await refetch();
      } else if (res.status === 400) {
        flash.error("Couldn't read that survey — the GeoTIFF must use a projected (metric) CRS.");
      } else if (res.status === 413) {
        flash.error("That file is too large to upload.");
      } else {
        flash.error("Couldn't upload the survey.");
      }
    } catch {
      flash.error("Couldn't upload the survey.");
    } finally {
      setUploading(false);
    }
  }

  async function removeSurvey() {
    await api.DELETE("/admin/depth-survey");
    setSurvey(null);
    flash.success("Depth survey removed.");
    await refetch();
  }

  // Upload a side-scan sonar RGB GeoTIFF (display-only backdrop) as multipart/form-data, same
  // plain-fetch + CSRF pattern as uploadSurvey. No datum/offset — it's imagery, not bathymetry.
  // The server STREAMS the (large) file to staging and returns a job (202); a background worker
  // ingests it in windows. We then poll the job for progress + completion (pollSonarJob).
  async function uploadSonar() {
    if (!sonarFile) {
      flash.error("Choose a sonar GeoTIFF file first.");
      return;
    }
    setSonarUploading(true);
    try {
      const fd = new FormData();
      // name BEFORE file: the server streams the file part directly to object storage and reads
      // the name from the part it sees first (see handleSonarSurveyUpload).
      if (sonarName.trim()) fd.append("name", sonarName.trim());
      fd.append("file", sonarFile);
      const res = await fetch(`${window.location.origin}/api/v1/admin/sonar-survey`, {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": await csrfToken_() },
        body: fd,
      });
      if (res.status === 202) {
        setSonarJob((await res.json()) as IngestJob);
        setSonarFile(null);
        flash.info("Sonar upload received — ingesting in the background…");
        if (sonarPollRef.current) clearTimeout(sonarPollRef.current);
        sonarPollRef.current = setTimeout(() => void pollSonarJob(true), 1500);
      } else if (res.status === 413) {
        flash.error("That file is too large to upload.");
      } else {
        flash.error("Couldn't upload the sonar imagery.");
      }
    } catch {
      flash.error("Couldn't upload the sonar imagery.");
    } finally {
      setSonarUploading(false);
    }
  }

  async function removeSonar() {
    await api.DELETE("/admin/sonar-survey");
    setSonar(null);
    flash.success("Sonar imagery removed.");
    await refetch();
  }

  // ── Survey display layers (eelgrass / mooring blocks) — GeoJSON FeatureCollection uploads.
  // Unlike the bathymetry GeoTIFF (multipart), these are JSON so they go through the typed
  // openapi-fetch `api` client. fcCount reads the current layer's feature count (null = none).
  type SurveyKind = "eelgrass" | "mooring_block";
  const setCount = useCallback((kind: SurveyKind, n: number | null) => {
    if (kind === "eelgrass") setEelgrassCount(n);
    else setBlockCount(n);
  }, []);

  const loadSurveyLayer = useCallback(async (kind: SurveyKind) => {
    const { data, response } = await api.GET("/admin/survey-layer/{kind}", { params: { path: { kind } } });
    const fc = response.status === 200 ? (data as { features?: unknown[] } | undefined) : undefined;
    setCount(kind, Array.isArray(fc?.features) ? fc!.features!.length : null);
  }, [setCount]);
  useEffect(() => {
    void loadSurveyLayer("eelgrass");
    void loadSurveyLayer("mooring_block");
  }, [loadSurveyLayer]);

  // Read a chosen GeoJSON file, parse it, and import it (replacing the kind). On success
  // flash the returned featureCount and refresh the map so the new layer renders.
  async function uploadSurveyLayer(kind: SurveyKind, file: File, label: string) {
    let fc: unknown;
    try {
      fc = JSON.parse(await file.text());
    } catch {
      flash.error("Not valid GeoJSON.");
      return;
    }
    const { data, error } = await api.POST("/admin/survey-layer/{kind}", {
      params: { path: { kind } },
      // The contract types SurveyLayerInput as a loose object (additionalProperties); the
      // parsed FeatureCollection satisfies it. Cast to the generated input type, not `any`.
      body: fc as components["schemas"]["SurveyLayerInput"],
    });
    if (error || !data) {
      flash.error(`Couldn't import the ${label}.`);
      return;
    }
    setCount(kind, data.featureCount);
    flash.success(`Imported ${data.featureCount} ${label} features.`);
    await refetch();
  }

  async function removeSurveyLayer(kind: SurveyKind, label: string) {
    await api.DELETE("/admin/survey-layer/{kind}", { params: { path: { kind } } });
    setCount(kind, null);
    flash.success(`Removed ${label}.`);
    await refetch();
  }

  async function saveSettings() {
    const map = mapRef.current;
    const c = map?.getCenter();
    await api.PUT("/admin/harbor/settings", {
      body: {
        defaultReservedRadiusM: data?.settings.defaultReservedRadiusM ?? 15,
        ownershipVisibility: data?.settings.ownershipVisibility ?? "occupancy_only",
        defaultZoom: map?.getZoom() ?? data?.settings.defaultZoom ?? 14,
        centerLng: c?.lng ?? data?.settings.centerLng ?? null,
        centerLat: c?.lat ?? data?.settings.centerLat ?? null,
        mooringSwingAllowanceM: swingAllowance.trim() === "" ? (data?.settings.mooringSwingAllowanceM ?? 5) : unitToMeters(Number(swingAllowance), depthUnit),
        depthSafetyMarginM: keelClearance.trim() === "" ? (data?.settings.depthSafetyMarginM ?? 0.5) : unitToMeters(Number(keelClearance), depthUnit),
        depthUnit,
      },
    });
    flash.success("Saved harbor settings (map start view updated).");
    await refetch();
  }

  const moorings = featuresOf(data?.moorings);
  const restricted = featuresOf(data?.restrictedAreas);
  const mooringFields = featuresOf(data?.mooringFields);

  // Suggested default name for the next drawn feature (next sequential number). The
  // input shows the admin's override if they typed one, else this live default.
  const suggestedName = (t: Target): string => {
    if (t === "restricted") return `Restricted area ${restricted.length + 1}`;
    if (t === "mooring-field") return `Mooring field ${mooringFields.length + 1}`;
    if (t === "mooring") return `Mooring ${moorings.length + 1}`;
    return "";
  };
  const effectiveDrawName = drawNameOverride ?? suggestedName(active);
  effectiveDrawNameRef.current = effectiveDrawName;

  // Type label + accent color for the "Editing …" panel header + the list edit links.
  // Colors come from the shared FEATURE_STYLES (restricted/field) or the tenant brand.
  const kindMeta = (kind: string): { label: string; color: string } => {
    if (kind === "restricted") return { label: "Restricted area", color: FEATURE_STYLES.restricted.color };
    if (kind === "mooring-field") return { label: "Mooring field", color: FEATURE_STYLES["mooring-field"].color };
    if (kind === "mooring") return { label: "Mooring", color: brand };
    return { label: "Harbor", color: brand };
  };
  const editing = editor.target ? { ...editor.target, ...kindMeta(editor.target.kind) } : null;
  const editingMooring = editing?.kind === "mooring";

  return (
    <div style={{ position: "absolute", inset: 0, display: "flex" }}>
      <div ref={containerRef} style={{ position: "relative", flex: 1 }} />

      <aside className="w-80 max-w-[40vw] h-full overflow-y-auto bg-white border-l p-4 space-y-4 text-sm">
        <h1 className="text-lg font-bold" style={{ color: brand }}>Manage harbor</h1>
        {hint && <div className="rounded bg-slate-100 px-2 py-1 text-slate-600">{hint}</div>}

        {/* ── Pinned "Editing …" panel: the ONE place any existing feature is edited.
            Always names the exact feature (color-coded type chip + its name) so it's clear
            what you're changing. Name + shape (+ mooring details) save together. ── */}
        {editing && (
          <div ref={editPanelRef}>
          <Card className="border-2 p-3 space-y-3" style={{ borderColor: editing.color, background: "#f8fafc" }}>
            <div className="flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5 rounded-full shrink-0" style={{ background: editing.color }} />
              <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: editing.color }}>
                Editing {editing.label}
              </span>
            </div>
            <label className="block text-xs font-medium text-slate-600">{editingMooring ? "Label" : "Name"}
              <input
                className="w-full border rounded px-2 py-1 mt-0.5 font-normal text-slate-800"
                value={editingMooring ? mooringEdit.label : editName}
                onChange={(e) => editingMooring ? setMooringEdit({ ...mooringEdit, label: e.target.value }) : setEditName(e.target.value)}
              />
            </label>

            {editingMooring && (
              <>
                <label className="block text-xs font-medium text-slate-600">Status
                  <select className="w-full border rounded px-2 py-1 mt-0.5 font-normal" value={mooringEdit.status}
                    onChange={(e) => setMooringEdit({ ...mooringEdit, status: e.target.value })}>
                    {MOORING_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{MOORING_STATUS_LABELS[s]}</option>)}
                  </select>
                </label>
                {/* The holder comes from the permit. Assigning a mooring to someone is a permit
                    (with its fee and record), so it is done with Issue a permit, not here. */}
                <div className="text-xs font-medium text-slate-600">
                  Holder
                  <div className="mt-0.5 font-normal text-slate-800">
                    {(() => {
                      const u = users.find((x) => x.id === mooringEdit.ownerUserId);
                      return u ? u.displayName || u.email : "None";
                    })()}
                  </div>
                  {!mooringEdit.ownerUserId && editing?.id && (
                    <Link to={`/admin/issue?mooring=${editing.id}`} className="mt-0.5 inline-block font-normal underline" style={{ color: brand }}>
                      Assign it with Issue a permit →
                    </Link>
                  )}
                </div>
                <label className="block text-xs font-medium text-slate-600">Reserved radius ({depthUnit}, optional)
                  <input className="w-full border rounded px-2 py-1 mt-0.5 font-normal" value={mooringEdit.reservedRadiusM}
                    onChange={(e) => setMooringEdit({ ...mooringEdit, reservedRadiusM: e.target.value })} />
                </label>
              </>
            )}

            <div>
              <div className="text-[11px] text-slate-500 mb-1">
                {editingMooring
                  ? "Drag the point on the map, or set its coordinates here (one lat, lng):"
                  : "Drag a vertex, pull an orange midpoint to add a point, right-click a vertex to remove it — or paste the boundary here (one lat, lng per line):"}
              </div>
              <textarea
                className={`w-full border rounded px-2 py-1 font-mono text-xs ${editingMooring ? "h-12" : "h-28"}`}
                value={editor.coordText}
                onChange={(e) => editor.setCoordText(e.target.value)}
                spellCheck={false}
              />
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void saveEdit()} className="text-xs">Save</Button>
              <Button size="sm" variant="secondary" onClick={() => void applyEdit()} className="text-xs">Apply coords</Button>
              <Button size="sm" variant="secondary" onClick={exitEdit} className="text-xs">Cancel</Button>
            </div>
          </Card>
          </div>
        )}

        {/* ── Add to the map (hidden while editing, so the edit panel stands alone) ── */}
        {!editing && (
          <div className="space-y-3">
            <div className="font-medium text-slate-700">Add to the map</div>
            <div className="space-y-1.5">
              <input className="w-full border rounded px-2 py-1.5" placeholder="New harbor name (e.g. West Neck)" value={newHarborName} onChange={(e) => setNewHarborName(e.target.value)} />
              <Button size="sm" onClick={startNewHarbor} className="text-xs">Draw harbor</Button>
            </div>
            <div>
              <div className="text-xs text-slate-500 mb-1">…or draw a zone / mooring:</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(["restricted", "mooring-field", "mooring"] as Target[]).map((t) => (
                  <button key={t} onClick={() => chooseTarget(t)}
                    className="rounded border px-1.5 py-1.5 text-xs leading-tight"
                    style={active === t ? { background: brand, color: "#fff", borderColor: brand } : {}}>
                    {t === "mooring-field" ? "Mooring field" : t === "restricted" ? "Restricted" : "Mooring"}
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {active === "harbor" ? "Click vertices on the map, double-click to finish the boundary."
                  : active === "mooring" ? "Click the map to place a mooring."
                  : "Click to add vertices; double-click to finish the polygon."}
              </p>
              {active !== "harbor" && (
                <label className="block mt-2 text-xs text-slate-600">
                  {active === "mooring" ? "Mooring number (the next one you place)" : "Name (the next one you draw)"}
                  <input
                    className="w-full border rounded px-2 py-1 mt-0.5"
                    value={effectiveDrawName}
                    onChange={(e) => setDrawNameOverride(e.target.value)}
                  />
                </label>
              )}
            </div>

            {/* Mooring placement details — only relevant while placing moorings. */}
            {active === "mooring" && (
              <div className="border-t pt-3 space-y-1">
                <div className="font-medium text-slate-700 mb-1">New mooring details</div>
                <label className="block mb-1">Status
                  <select className="w-full border rounded px-2 py-1" value={mooringOpts.status}
                    onChange={(e) => setMooringOpts({ ...mooringOpts, status: e.target.value })}>
                    {MOORING_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{MOORING_STATUS_LABELS[s]}</option>)}
                  </select>
                </label>
                <label className="block mb-1">Owner
                  <select className="w-full border rounded px-2 py-1" value={mooringOpts.ownerUserId}
                    onChange={(e) => setMooringOpts({ ...mooringOpts, ownerUserId: e.target.value })}>
                    <option value="">— none —</option>
                    {users.map((u) => <option key={u.id} value={u.id}>{u.displayName || u.email}</option>)}
                  </select>
                </label>
                <label className="block">Reserved radius ({depthUnit}, optional)
                  <input className="w-full border rounded px-2 py-1" value={mooringOpts.reservedRadiusM}
                    onChange={(e) => setMooringOpts({ ...mooringOpts, reservedRadiusM: e.target.value })} />
                </label>
                <div className="mt-2 flex gap-1 items-end">
                  <label className="flex-1">Lat<input className="w-full border rounded px-1 py-1" value={latlng.lat} onChange={(e) => setLatLng({ ...latlng, lat: e.target.value })} /></label>
                  <label className="flex-1">Lng<input className="w-full border rounded px-1 py-1" value={latlng.lng} onChange={(e) => setLatLng({ ...latlng, lng: e.target.value })} /></label>
                  <Button size="sm" onClick={() => void addMooringByLatLng()} className="text-xs">Add</Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Existing features (read-only rows; edit ✎ opens the panel above, with the
            color matching that feature's type) ── */}
        <div className="border-t pt-3">
          <div className="font-medium text-slate-700 mb-1">Harbors ({harbors.length})</div>
          <ul className="space-y-1">
            {harbors.map((h) => (
              <li key={h.id} className="flex justify-between items-center gap-2">
                <span className="flex-1 min-w-0 truncate text-slate-700">{h.name}</span>
                <span className="flex gap-2 text-xs shrink-0">
                  <button onClick={() => startEdit(h)} className="hover:underline" style={{ color: brand }}>edit</button>
                  <button onClick={() => void deleteHarbor(h.id)} className="text-red-600 hover:underline">delete</button>
                </span>
              </li>
            ))}
            {harbors.length === 0 && <li className="text-slate-400 text-xs">none yet</li>}
          </ul>
        </div>

        <FeatureList title={`Moorings (${moorings.length})`} items={moorings} nameKey="label" editColor={brand}
          onEdit={(id) => startEditMooring(id)}
          onDelete={(id) => void del("moorings", id)} />
        <FeatureList title={`Restricted areas (${restricted.length})`} items={restricted} nameKey="name" editColor={kindMeta("restricted").color}
          onEdit={(id) => { const f = restricted.find((x) => String(x.properties?.id) === id); if (f) startEditFeature("restricted", f, String(f.properties?.name ?? "restricted area")); }}
          onDelete={(id) => void del("restricted-areas", id)} />
        <FeatureList title={`Mooring fields (${mooringFields.length})`} items={mooringFields} nameKey="name" editColor={kindMeta("mooring-field").color}
          onEdit={(id) => { const f = mooringFields.find((x) => String(x.properties?.id) === id); if (f) startEditFeature("mooring-field", f, String(f.properties?.name ?? "mooring field")); }}
          onDelete={(id) => void del("mooring-fields", id)} />

        {/* ── Survey data: the bathymetry GeoTIFF that drives depth validation ── */}
        <div className="border-t pt-3 space-y-2">
          <div className="font-medium text-slate-700">Survey data</div>
          {survey && (
            <Card className="p-3 space-y-1 text-xs text-slate-600">
              <div className="font-medium text-slate-800">{survey.name || "Bathymetry survey"}</div>
              <div>SRID: {survey.srid}</div>
              <div>Depth range: {survey.minDepthM.toFixed(1)}–{survey.maxDepthM.toFixed(1)} m (MLLW)</div>
              <div>Pixel size: {survey.pixelSizeM} m</div>
              <div>Datum: {survey.verticalDatum}</div>
              <div>Low-water offset: {survey.lowWaterOffsetM} m</div>
              <Button size="sm" variant="secondary" onClick={() => void removeSurvey()} className="text-xs mt-1">
                Remove survey
              </Button>
            </Card>
          )}
          <div className="space-y-2">
            <label className="block text-xs text-slate-600">Bathymetry GeoTIFF
              <input
                type="file"
                accept=".tif,.tiff,image/tiff"
                className="w-full text-xs mt-0.5"
                onChange={(e) => setSurveyFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <label className="block text-xs text-slate-600">Survey name
              <input className="w-full border rounded px-2 py-1 mt-0.5" value={surveyName} onChange={(e) => setSurveyName(e.target.value)} />
            </label>
            <label className="block text-xs text-slate-600">Low-water offset (m, MLLW in survey datum)
              <input
                type="number"
                step="any"
                className="w-full border rounded px-2 py-1 mt-0.5"
                value={lowWaterOffsetM}
                onChange={(e) => setLowWaterOffsetM(e.target.value)}
              />
              <span className="block text-[11px] text-slate-400 mt-0.5">From NOAA VDatum for your harbor — e.g. Provincetown ≈ −1.45</span>
            </label>
            <label className="block text-xs text-slate-600">Vertical datum
              <input className="w-full border rounded px-2 py-1 mt-0.5" value={verticalDatum} onChange={(e) => setVerticalDatum(e.target.value)} />
            </label>
            <Button size="sm" onClick={() => void uploadSurvey()} disabled={uploading} className="text-xs">
              {uploading ? "Uploading…" : survey ? "Replace survey" : "Upload"}
            </Button>
            {survey && <span className="block text-[11px] text-slate-400">Uploading a new file replaces the current survey.</span>}
          </div>

          {/* ── Sonar imagery: a display-only side-scan RGB backdrop (no datum/offset). ── */}
          <div className="border-t pt-2">
            <div className="text-xs font-medium text-slate-700 mb-1">Sonar imagery</div>
            {sonar && (
              <Card className="p-3 space-y-1 text-xs text-slate-600 mb-2">
                <div className="font-medium text-slate-800">{sonar.name || "Sonar mosaic"}</div>
                <div>SRID: {sonar.sourceSrid}</div>
                <Button size="sm" variant="secondary" onClick={() => void removeSonar()} className="text-xs mt-1">
                  Remove sonar
                </Button>
              </Card>
            )}
            <div className="space-y-2">
              <label className="block text-xs text-slate-600">Sonar GeoTIFF (RGB)
                <input
                  type="file"
                  accept=".tif,.tiff,image/tiff"
                  className="w-full text-xs mt-0.5"
                  onChange={(e) => setSonarFile(e.target.files?.[0] ?? null)}
                />
              </label>
              <label className="block text-xs text-slate-600">Name
                <input className="w-full border rounded px-2 py-1 mt-0.5" value={sonarName} onChange={(e) => setSonarName(e.target.value)} />
              </label>
              <Button size="sm" onClick={() => void uploadSonar()} disabled={sonarUploading || sonarJob !== null} className="text-xs">
                {sonarUploading ? "Uploading…" : sonarJob ? "Ingesting…" : sonar ? "Replace sonar" : "Upload sonar"}
              </Button>
              {sonarJob && (
                <div className="text-[11px] text-slate-500" role="status" aria-live="polite">
                  {sonarJob.status === "pending"
                    ? "Queued for ingest…"
                    : sonarJob.windowsTotal > 0
                      ? `Ingesting tiles — ${sonarJob.windowsDone} of ${sonarJob.windowsTotal} windows`
                      : "Ingesting tiles…"}
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded bg-slate-200">
                    <div
                      className="h-full bg-sky-500 transition-[width]"
                      style={{ width: `${sonarJob.windowsTotal > 0 ? Math.round((sonarJob.windowsDone / sonarJob.windowsTotal) * 100) : 5}%` }}
                    />
                  </div>
                  <span className="mt-0.5 block text-slate-400">You can leave this page — ingest continues in the background.</span>
                </div>
              )}
              {sonar && !sonarJob && <span className="block text-[11px] text-slate-400">Uploading a new file replaces the current sonar imagery.</span>}
            </div>
          </div>

          {/* GeoJSON display layers (display-only — not placement gates). */}
          <SurveyLayerControl
            label="Eelgrass beds"
            featureLabel="eelgrass"
            count={eelgrassCount}
            onUpload={(f) => uploadSurveyLayer("eelgrass", f, "eelgrass")}
            onRemove={() => void removeSurveyLayer("eelgrass", "eelgrass")}
          />
          <SurveyLayerControl
            label="Mooring blocks"
            featureLabel="mooring block"
            count={blockCount}
            onUpload={(f) => uploadSurveyLayer("mooring_block", f, "mooring block")}
            onRemove={() => void removeSurveyLayer("mooring_block", "mooring blocks")}
          />
        </div>

        <div className="border-t pt-3 space-y-2">
          <label className="block text-xs text-slate-600">Swing allowance ({depthUnit})
            <input
              type="number"
              min={0}
              step={0.5}
              className="w-full border rounded px-2 py-1 mt-0.5"
              value={swingAllowance}
              onChange={(e) => setSwingAllowance(e.target.value)}
            />
            <span className="block text-[11px] text-slate-400 mt-0.5">Rode/chain reach added to each boat's LOA to size its swing circle.</span>
          </label>
          <label className="block text-xs text-slate-600">Measurement units
            <select
              className="w-full border rounded px-2 py-1 mt-0.5"
              value={depthUnit}
              onChange={(e) => setDepthUnit(e.target.value === "m" ? "m" : "ft")}
            >
              <option value="ft">Feet</option>
              <option value="m">Meters</option>
            </select>
            <span className="block text-[11px] text-slate-400 mt-0.5">Feet or meters for all depths & distances shown across this municipality (feet by default).</span>
          </label>
          <label className="block text-xs text-slate-600">Keel clearance ({depthUnit})
            <input
              type="number"
              min={0}
              step={0.1}
              className="w-full border rounded px-2 py-1 mt-0.5"
              value={keelClearance}
              onChange={(e) => setKeelClearance(e.target.value)}
            />
            <span className="block text-[11px] text-slate-400 mt-0.5">Under-keel safety margin added to a boat's draft for the too-shallow check.</span>
          </label>
          <Button size="sm" onClick={() => void saveSettings()} className="text-xs">
            Save map start view + settings
          </Button>
        </div>
      </aside>
    </div>
  );
}

// SurveyLayerControl is one GeoJSON display-layer uploader (eelgrass / mooring blocks):
// a file picker that reads + imports the FeatureCollection, plus a Remove button + the
// current feature count when a layer is present. Mirrors the bathymetry sub-form's styling.
// While an import is in flight it disables the file input + shows an "Importing…"
// affordance (the GeoJSON parse + POST), so the control never looks frozen.
function SurveyLayerControl({ label, featureLabel, count, onUpload, onRemove }: {
  label: string;
  featureLabel: string;
  count: number | null;
  onUpload: (file: File) => Promise<void>;
  onRemove: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="border-t pt-2 space-y-1">
      <div className="flex justify-between items-center">
        <div className="text-xs font-medium text-slate-700">{label}</div>
        {count != null && !busy && (
          <button onClick={onRemove} className="text-[11px] text-red-600 hover:underline">Remove</button>
        )}
      </div>
      {count != null && (
        <div className="text-[11px] text-slate-500">{count} {featureLabel} feature{count === 1 ? "" : "s"} imported.</div>
      )}
      <label className="block text-xs text-slate-600">{label} GeoJSON
        <input
          type="file"
          disabled={busy}
          accept=".geojson,.json,application/geo+json,application/json"
          className="w-full text-xs mt-0.5 disabled:opacity-50"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = ""; // allow re-selecting the same file
            if (!f) return;
            setBusy(true);
            void onUpload(f).finally(() => setBusy(false));
          }}
        />
      </label>
      {busy && <div className="text-[11px] text-slate-500">Importing…</div>}
    </div>
  );
}

type Feat = { properties?: Record<string, unknown>; geometry?: { type: string; coordinates: unknown } };
function featuresOf(fc: unknown): Feat[] {
  return ((fc as { features?: Feat[] })?.features) ?? [];
}

// FeatureList renders a read-only list of features (name as text). "edit" opens the
// pinned edit panel (where the name + shape are changed together); "delete" removes it.
// `editColor` tints the edit link to match the feature type, echoing the panel's accent.
function FeatureList({ title, items, nameKey, editColor, onEdit, onDelete }: {
  title: string;
  items: Feat[];
  nameKey?: "name" | "label";
  editColor?: string;
  onEdit?: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="border-t pt-3">
      <div className="font-medium text-slate-700 mb-1">{title}</div>
      <ul className="space-y-1">
        {items.map((f, i) => {
          const id = String(f.properties?.id ?? "");
          const name = String((nameKey && f.properties?.[nameKey]) || f.properties?.label || f.properties?.name || (id ? `Untitled (${id.slice(0, 8)})` : "Untitled"));
          return (
            <li key={id || i} className="flex justify-between items-center gap-2">
              <span className="flex-1 min-w-0 truncate text-slate-700">{name}</span>
              <span className="flex gap-2 text-xs shrink-0">
                {id && onEdit && <button onClick={() => onEdit(id)} className="hover:underline" style={editColor ? { color: editColor } : undefined}>edit</button>}
                {id && <button onClick={() => onDelete(id)} className="text-red-600 hover:underline">delete</button>}
              </span>
            </li>
          );
        })}
        {items.length === 0 && <li className="text-slate-400 text-xs">none yet</li>}
      </ul>
    </div>
  );
}
