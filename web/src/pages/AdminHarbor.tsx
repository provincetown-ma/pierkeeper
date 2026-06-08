import { useCallback, useEffect, useRef, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import maplibregl from "maplibre-gl";
import { osmStyle, addSatelliteToggle } from "../map/basemap";
import { renderHarborLayers } from "../map/MapView";
import type { MapData } from "../map/useMapData";
import { useTenant } from "../tenant/TenantThemeProvider";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { geo, type Geometry } from "../lib/geojson";
import { useMapEditor } from "../map/useMapEditor";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

type Target = "harbor" | "restricted" | "mooring-field" | "mooring";
// Human-friendly label for a draw target (matches the draw-button mapping).
const targetLabel = (t: Target): string => (t === "mooring-field" ? "mooring field" : t);
type PickerUser = { id: string; email: string; displayName?: string | null };
type Harbor = { id: string; name: string; geom?: { type: string; coordinates: unknown } };

export default function AdminHarbor() {
  usePageTitle("Manage harbor");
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
  const [editHarborId, setEditHarborId] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [active, setActive] = useState<Target>("mooring");
  // Persistent step-by-step mapping guidance shown while drawing/editing a boundary.
  // Stays inline (NOT flashed) so it remains visible while the HM maps.
  const [hint, setHint] = useState("");
  const [mooringOpts, setMooringOpts] = useState({ status: "available", ownerUserId: "", reservedRadiusM: "" });
  const [latlng, setLatLng] = useState({ lat: "", lng: "" });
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
    await api.POST("/admin/moorings", { body: { geom: geo(geom), status: o.status, ownerUserId: o.ownerUserId || undefined, reservedRadiusM: o.reservedRadiusM ? Number(o.reservedRadiusM) : undefined, label: effectiveDrawNameRef.current } as never });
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
          await api.PUT("/admin/harbors/{id}", { params: { path: { id } }, body: { geom: geo(geom) } as never });
          flash.success("Boundary saved.");
          await refetch();
        },
      },
      restricted: {
        kind: "restricted", geometry: "polygon",
        onCreate: async (geom) => { await api.POST("/admin/restricted-areas", { body: { geom: geo(geom), name: effectiveDrawNameRef.current } as never }); setDrawNameOverride(null); flash.success("Saved restricted area."); await refetch(); },
        onUpdate: async (id, geom) => { await api.PUT("/admin/restricted-areas/{id}", { params: { path: { id } }, body: { geom: geo(geom) } as never }); flash.success("Saved restricted area."); await refetch(); },
      },
      "mooring-field": {
        kind: "mooring-field", geometry: "polygon",
        onCreate: async (geom) => { await api.POST("/admin/mooring-fields", { body: { geom: geo(geom), name: effectiveDrawNameRef.current } as never }); setDrawNameOverride(null); flash.success("Saved mooring field."); await refetch(); },
        onUpdate: async (id, geom) => { await api.PUT("/admin/mooring-fields/{id}", { params: { path: { id } }, body: { geom: geo(geom) } as never }); flash.success("Saved mooring field."); await refetch(); },
      },
      mooring: {
        kind: "mooring", geometry: "point",
        onCreate: createMooringAt,
        onUpdate: async (id, geom) => { const m = mooringEditRef.current; await api.PUT("/admin/moorings/{id}", { params: { path: { id } }, body: { geom: geo(geom), status: m.status, ownerUserId: m.ownerUserId || undefined, reservedRadiusM: m.reservedRadiusM ? Number(m.reservedRadiusM) : undefined, label: m.label || undefined } as never }); flash.success("Saved mooring."); await refetch(); },
      },
    },
  });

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

  async function renameArea(kind: "restricted-areas" | "mooring-fields", id: string, name: string) {
    const renameDispatch: Record<typeof kind, (id: string, name: string) => Promise<unknown>> = {
      "restricted-areas": (id, name) => api.PUT("/admin/restricted-areas/{id}", { params: { path: { id } }, body: { name } }),
      "mooring-fields":   (id, name) => api.PUT("/admin/mooring-fields/{id}",   { params: { path: { id } }, body: { name } }),
    };
    await renameDispatch[kind](id, name);
    await refetch();
  }
  async function renameMooring(id: string, label: string) {
    await api.PUT("/admin/moorings/{id}", { params: { path: { id } }, body: { label } });
    await refetch();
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

  async function renameHarbor(id: string, name: string) {
    await api.PUT("/admin/harbors/{id}", { params: { path: { id } }, body: { name } });
    await refetch();
  }
  async function deleteHarbor(id: string) {
    await api.DELETE("/admin/harbors/{id}", { params: { path: { id } } });
    await refetch();
  }
  function startNewHarbor() {
    setEditHarborId(null);
    editor.startDraw("harbor");
    setHint(`Draw the boundary for "${newHarborName.trim() || "new harbor"}" (click vertices, double-click to finish).`);
  }
  // startEdit loads a harbor's boundary into Terra Draw's select/edit mode (drag the
  // shape, drag/add/delete vertices) and mirrors it into the lat/long textarea.
  function startEdit(h: Harbor) {
    editor.startEdit("harbor", h.id, h.geom as Geometry);
    setEditHarborId(h.id);
    setActive("harbor");
    setHint(`Editing "${h.name}" — drag a vertex, click a midpoint to add a point, drag the shape, or edit lat/long below.`);
  }

  // startEditFeature loads an existing polygon feature (restricted area / mooring field)
  // into the shared editor's select/edit mode, reusing the same flow as harbor editing.
  function startEditFeature(kind: "restricted" | "mooring-field", f: Feat, label: string) {
    const id = String(f.properties?.id ?? "");
    if (!id || !f.geometry) return;
    editor.startEdit(kind, id, f.geometry as Geometry);
    setActive(kind as Target);
    setHint(`Editing "${label}" — drag a vertex, pull a midpoint to add a point, drag the shape, or edit lat/long below.`);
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
      reservedRadiusM: p.reservedRadiusM != null ? String(p.reservedRadiusM) : "",
      label: String(p.label ?? ""),
    });
    editor.startEdit("mooring", id, f.geometry as Geometry);
    setActive("mooring");
    setHint(`Editing mooring "${String(p.label ?? id.slice(0, 8))}" — drag the point on the map, set its details, then Save.`);
  }

  function exitEdit() {
    editor.exitEdit();
    setEditHarborId(null);
    setActive("mooring");
    setHint(""); // the editing instruction no longer applies
  }

  // Save the mooring edit as dragged on the map (geom + the form fields, via the mooring
  // onUpdate PUT), then exit. (Reserved-radius circle feedback on the map is deferred — YAGNI.)
  async function saveMooringEdit() {
    if (!(await editor.saveDragged())) {
      flash.error("Nothing to save — drag the mooring first, or use the lat/lng box.");
      return;
    }
    exitEdit();
  }
  // Save the mooring edit from the lat/lng box (parse one point → onUpdate), then exit.
  async function applyMooringCoord() {
    if (!(await editor.applyCoordText())) {
      flash.error("Invalid coordinates — enter one 'lat, lng'.");
      return;
    }
    exitEdit();
  }

  // Save the boundary as edited on the map (the dragged Terra Draw feature).
  async function saveDraggedBoundary() {
    if (!(await editor.saveDragged())) {
      flash.error("Nothing to save — drag the boundary first, or use the lat/long box.");
      return;
    }
    exitEdit(); // reset editHarborId + hint + active (hook already exited; idempotent)
  }

  // Save the boundary from the lat/long textarea.
  async function applyCoordText() {
    if (!(await editor.applyCoordText())) {
      flash.error("Invalid coordinates — one 'lat, lng' per line, at least 3 points.");
      return;
    }
    exitEdit(); // reset editHarborId + hint + active (hook already exited; idempotent)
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

  return (
    <div style={{ position: "absolute", inset: 0, display: "flex" }}>
      <div ref={containerRef} style={{ position: "relative", flex: 1 }} />

      <aside className="w-80 max-w-[40vw] h-full overflow-y-auto bg-white border-l p-4 space-y-4 text-sm">
        <Link to="/" className="text-xs text-slate-400 hover:text-slate-600">← Back to map</Link>
        <h1 className="text-lg font-bold" style={{ color: brand }}>Manage harbor</h1>
        {hint && <div className="rounded bg-slate-100 px-2 py-1 text-slate-600">{hint}</div>}

        {/* Harbors */}
        <div>
          <div className="font-medium text-slate-700 mb-1">Harbors</div>
          <ul className="divide-y border rounded mb-2">
            {harbors.map((h) => (
              <li key={h.id} className="px-2 py-1.5 flex items-center justify-between gap-2">
                <input
                  className="flex-1 min-w-0 bg-transparent outline-none"
                  defaultValue={h.name}
                  onBlur={(e) => { if (e.target.value.trim() && e.target.value !== h.name) void renameHarbor(h.id, e.target.value.trim()); }}
                />
                <span className="flex gap-2 text-xs shrink-0">
                  <button onClick={() => startEdit(h)} className="hover:underline" style={{ color: brand }}>edit</button>
                  <button onClick={() => void deleteHarbor(h.id)} className="text-red-600 hover:underline">delete</button>
                </span>
              </li>
            ))}
            {harbors.length === 0 && <li className="px-2 py-1.5 text-slate-400 text-xs">No harbors yet.</li>}
          </ul>

          {editor.target && editor.target.kind !== "mooring" && (
            <Card className="border-sky-300 bg-sky-50 p-2 mb-2 space-y-2">
              <div className="text-xs text-slate-600">
                Drag vertices / midpoints on the map, then <b>Save boundary</b> — or edit the
                points below (one <code>lat, lng</code> per line) and <b>Apply</b>.
              </div>
              <textarea
                className="w-full border rounded px-2 py-1 font-mono text-xs h-32"
                value={editor.coordText}
                onChange={(e) => editor.setCoordText(e.target.value)}
                spellCheck={false}
              />
              <div className="flex gap-2">
                <Button onClick={() => void saveDraggedBoundary()} className="px-2 py-1 text-xs">Save boundary</Button>
                <Button variant="secondary" onClick={() => void applyCoordText()} className="px-2 py-1 text-xs">Apply lat/long</Button>
                <Button variant="secondary" onClick={exitEdit} className="px-2 py-1 text-xs">Cancel</Button>
              </div>
            </Card>
          )}

          {/* Mooring edit form — shown ONLY while editing a mooring (its own panel,
              distinct from the polygon boundary Card above). Drag the point on the map
              and/or edit the lat/lng box; the geom + these fields save together. */}
          {editor.target?.kind === "mooring" && (
            <Card className="border-sky-300 bg-sky-50 p-2 mb-2 space-y-2">
              <div className="text-xs text-slate-600">Editing a mooring — drag the point on the map (or edit the lat/lng below), set its details, then <b>Save</b>.</div>
              <label className="block text-xs">Status
                <select className="w-full border rounded px-2 py-1" value={mooringEdit.status}
                  onChange={(e) => setMooringEdit({ ...mooringEdit, status: e.target.value })}>
                  {["available", "assigned", "applied_for", "inactive"].map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
              <label className="block text-xs">Owner
                <select className="w-full border rounded px-2 py-1" value={mooringEdit.ownerUserId}
                  onChange={(e) => setMooringEdit({ ...mooringEdit, ownerUserId: e.target.value })}>
                  <option value="">— none —</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.displayName || u.email}</option>)}
                </select>
                <span className="block text-[11px] text-slate-400 mt-0.5">To remove an owner, contact support.</span>
              </label>
              <label className="block text-xs">Reserved radius (m, optional)
                <input className="w-full border rounded px-2 py-1" value={mooringEdit.reservedRadiusM}
                  onChange={(e) => setMooringEdit({ ...mooringEdit, reservedRadiusM: e.target.value })} />
              </label>
              <label className="block text-xs">Label
                <input className="w-full border rounded px-2 py-1" value={mooringEdit.label}
                  onChange={(e) => setMooringEdit({ ...mooringEdit, label: e.target.value })} />
              </label>
              <textarea
                className="w-full border rounded px-2 py-1 font-mono text-xs h-12"
                value={editor.coordText}
                onChange={(e) => editor.setCoordText(e.target.value)}
                spellCheck={false}
              />
              <div className="flex gap-2">
                <Button onClick={() => void saveMooringEdit()} className="px-2 py-1 text-xs">Save</Button>
                <Button variant="secondary" onClick={() => void applyMooringCoord()} className="px-2 py-1 text-xs">Apply lat/lng</Button>
                <Button variant="secondary" onClick={exitEdit} className="px-2 py-1 text-xs">Cancel</Button>
              </div>
            </Card>
          )}
          <div className="flex gap-1 items-end">
            <input className="flex-1 border rounded px-2 py-1" placeholder="New harbor name (e.g. West Neck)" value={newHarborName} onChange={(e) => setNewHarborName(e.target.value)} />
            <Button onClick={startNewHarbor} className="px-2 py-1">Draw</Button>
          </div>
          {active === "harbor" && <p className="text-xs text-slate-500 mt-1">{editHarborId ? "Redrawing a harbor boundary" : "Drawing a new harbor"} — click vertices, double-click to finish.</p>}
        </div>

        {/* The draw/create affordances are hidden while editing an existing feature, so
            the edit Card/form is the only active panel (no overlapping create fields). */}
        {!editor.target && <>
        <div className="border-t pt-3">
          <div className="font-medium text-slate-700 mb-1">Draw on the map</div>
          <div className="grid grid-cols-3 gap-2">
            {(["restricted", "mooring-field", "mooring"] as Target[]).map((t) => (
              <button key={t} onClick={() => chooseTarget(t)}
                className="rounded border px-2 py-1 capitalize"
                style={active === t ? { background: brand, color: "#fff", borderColor: brand } : {}}>
                {t === "mooring-field" ? "Mooring field" : t}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {active === "mooring" ? "Click the map to place a mooring." : "Click to add vertices; double-click to finish the polygon."}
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

        <div className="border-t pt-3">
          <div className="font-medium text-slate-700 mb-1">New mooring options</div>
          <label className="block mb-1">Status
            <select className="w-full border rounded px-2 py-1" value={mooringOpts.status}
              onChange={(e) => setMooringOpts({ ...mooringOpts, status: e.target.value })}>
              {["available", "assigned", "applied_for", "inactive"].map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <label className="block mb-1">Owner
            <select className="w-full border rounded px-2 py-1" value={mooringOpts.ownerUserId}
              onChange={(e) => setMooringOpts({ ...mooringOpts, ownerUserId: e.target.value })}>
              <option value="">— none —</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.displayName || u.email}</option>)}
            </select>
          </label>
          <label className="block">Reserved radius (m, optional)
            <input className="w-full border rounded px-2 py-1" value={mooringOpts.reservedRadiusM}
              onChange={(e) => setMooringOpts({ ...mooringOpts, reservedRadiusM: e.target.value })} />
          </label>
          <div className="mt-2 flex gap-1 items-end">
            <label className="flex-1">Lat<input className="w-full border rounded px-1 py-1" value={latlng.lat} onChange={(e) => setLatLng({ ...latlng, lat: e.target.value })} /></label>
            <label className="flex-1">Lng<input className="w-full border rounded px-1 py-1" value={latlng.lng} onChange={(e) => setLatLng({ ...latlng, lng: e.target.value })} /></label>
            <Button onClick={() => void addMooringByLatLng()} className="px-2 py-1">Add</Button>
          </div>
        </div>
        </>}

        <div className="border-t pt-3">
          <Button onClick={() => void saveSettings()} className="px-2 py-1">
            Save map start view + settings
          </Button>
        </div>

        <FeatureList title={`Moorings (${moorings.length})`} items={moorings} nameKey="label" noun="mooring"
          onRename={(id, name) => void renameMooring(id, name)}
          onEdit={(id) => startEditMooring(id)}
          onDelete={(id) => void del("moorings", id)} />
        <FeatureList title={`Restricted areas (${restricted.length})`} items={restricted} nameKey="name" noun="restricted area"
          onRename={(id, name) => void renameArea("restricted-areas", id, name)}
          onEdit={(id) => { const f = restricted.find((x) => String(x.properties?.id) === id); if (f) startEditFeature("restricted", f, String(f.properties?.name ?? "restricted area")); }}
          onDelete={(id) => void del("restricted-areas", id)} />
        <FeatureList title={`Mooring fields (${mooringFields.length})`} items={mooringFields} nameKey="name" noun="mooring field"
          onRename={(id, name) => void renameArea("mooring-fields", id, name)}
          onEdit={(id) => { const f = mooringFields.find((x) => String(x.properties?.id) === id); if (f) startEditFeature("mooring-field", f, String(f.properties?.name ?? "mooring field")); }}
          onDelete={(id) => void del("mooring-fields", id)} />
      </aside>
    </div>
  );
}

type Feat = { properties?: Record<string, unknown>; geometry?: { type: string; coordinates: unknown } };
function featuresOf(fc: unknown): Feat[] {
  return ((fc as { features?: Feat[] })?.features) ?? [];
}

function FeatureList({ title, items, nameKey, noun, onRename, onEdit, onDelete }: {
  title: string;
  items: Feat[];
  nameKey?: "name" | "label";
  noun?: string;
  onRename?: (id: string, name: string) => void;
  onEdit?: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="border-t pt-3">
      <div className="font-medium text-slate-700 mb-1">{title}</div>
      <ul className="space-y-1">
        {items.map((f, i) => {
          const id = String(f.properties?.id ?? "");
          const current = nameKey ? String(f.properties?.[nameKey] ?? "") : "";
          const fallback = String(f.properties?.label ?? f.properties?.name ?? id.slice(0, 8));
          return (
            <li key={id || i} className="flex justify-between items-center gap-2">
              {onRename && nameKey ? (
                <input
                  key={`${id}:${current}`}
                  className="flex-1 min-w-0 bg-transparent outline-none border-b border-transparent hover:border-slate-200 focus:border-slate-300"
                  defaultValue={current}
                  placeholder={`Name this ${noun ?? "item"}`}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v !== current) onRename(id, v); }}
                />
              ) : (
                <span className="truncate">{fallback}</span>
              )}
              {id && onEdit && <button onClick={() => onEdit(id)} className="text-xs text-slate-500 hover:underline shrink-0">edit</button>}
              {id && <button onClick={() => onDelete(id)} className="text-red-600 text-xs hover:underline shrink-0">delete</button>}
            </li>
          );
        })}
        {items.length === 0 && <li className="text-slate-400 text-xs">none yet</li>}
      </ul>
    </div>
  );
}
