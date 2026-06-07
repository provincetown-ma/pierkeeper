import { useCallback, useEffect, useRef, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import maplibregl from "maplibre-gl";
import { TerraDraw, TerraDrawPolygonMode, TerraDrawPointMode, TerraDrawSelectMode } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import { osmStyle, addSatelliteToggle } from "../map/basemap";
import { renderHarborLayers } from "../map/MapView";
import type { MapData } from "../map/useMapData";
import { useTenant } from "../tenant/TenantThemeProvider";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { geo, type Polygon } from "../lib/geojson";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

type Target = "harbor" | "restricted" | "mooring-field" | "mooring";
// Human-friendly label for a draw target (matches the draw-button mapping).
const targetLabel = (t: Target): string => (t === "mooring-field" ? "mooring field" : t);
type PickerUser = { id: string; email: string; displayName?: string | null };
type Harbor = { id: string; name: string; geom?: { type: string; coordinates: unknown } };

// firstRing extracts the exterior ring [[lng,lat],…] of a (Multi)Polygon's first polygon.
function firstRing(geom: Harbor["geom"]): number[][] {
  if (!geom) return [];
  const c = geom.coordinates as number[][][] | number[][][][];
  if (geom.type === "MultiPolygon") return ((c as number[][][][])[0]?.[0]) ?? [];
  return ((c as number[][][])[0]) ?? []; // Polygon
}
// ringToText: drop the closing duplicate; one "lat, lng" per line (human-friendly order).
function ringToText(ring: number[][]): string {
  const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  return pts.map(([lng, lat]) => `${lat}, ${lng}`).join("\n");
}
// parseRingText: "lat, lng" lines → a closed GeoJSON Polygon, or null if invalid.
function parseRingText(text: string): Polygon | null {
  const ring: number[][] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const m = t.split(/[, \t]+/).map(Number);
    if (m.length < 2 || m.some(Number.isNaN)) return null;
    ring.push([m[1], m[0]]); // input "lat, lng" → GeoJSON [lng, lat]
  }
  if (ring.length < 3) return null;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]); // close
  return { type: "Polygon", coordinates: [ring] };
}

export default function AdminHarbor() {
  usePageTitle("Manage harbor");
  const tenant = useTenant();
  const brand = tenant?.theme.primaryColor ?? "#0f172a";
  const flash = useFlash();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const drawRef = useRef<TerraDraw | null>(null);
  const targetRef = useRef<Target>("mooring");
  const mooringOptsRef = useRef({ status: "available", ownerUserId: "", reservedRadiusM: "" });
  const newHarborNameRef = useRef("");
  const editHarborIdRef = useRef<string | null>(null);
  const editFeatureIdRef = useRef<string | null>(null);

  const [data, setData] = useState<MapData | null>(null);
  const [users, setUsers] = useState<PickerUser[]>([]);
  const [harbors, setHarbors] = useState<Harbor[]>([]);
  const [newHarborName, setNewHarborName] = useState("");
  const [editHarborId, setEditHarborId] = useState<string | null>(null);
  const [coordText, setCoordText] = useState("");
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
  useEffect(() => {
    editHarborIdRef.current = editHarborId;
  }, [editHarborId]);

  // Load picker users + initial map data.
  useEffect(() => {
    void api.GET("/admin/harbor/users").then(({ data }) => setUsers((data as PickerUser[]) ?? []));
    void refetch();
  }, [refetch]);

  // Save a drawn geometry to the right endpoint.
  const saveGeom = useCallback(async (geom: unknown) => {
    const t = targetRef.current;
    try {
      if (t === "harbor") {
        const id = editHarborIdRef.current;
        if (id) {
          // TerraDraw geometry boundary — see lib/geojson
          await api.PUT("/admin/harbors/{id}", { params: { path: { id } }, body: { geom } as never });
        } else {
          const name = newHarborNameRef.current.trim() || "Harbor";
          // TerraDraw geometry boundary — see lib/geojson
          await api.POST("/admin/harbors", { body: { name, geom } as never });
        }
        setEditHarborId(null);
        setNewHarborName("");
      } else if (t === "restricted") {
        // TerraDraw geometry boundary — see lib/geojson
        await api.POST("/admin/restricted-areas", { body: { geom, name: effectiveDrawNameRef.current } as never });
      } else if (t === "mooring-field") {
        // TerraDraw geometry boundary — see lib/geojson
        await api.POST("/admin/mooring-fields", { body: { geom, name: effectiveDrawNameRef.current } as never });
      } else {
        const o = mooringOptsRef.current;
        await api.POST("/admin/moorings", {
          // TerraDraw geometry boundary — see lib/geojson
          body: {
            geom,
            status: o.status,
            ownerUserId: o.ownerUserId || undefined,
            reservedRadiusM: o.reservedRadiusM ? Number(o.reservedRadiusM) : undefined,
            label: effectiveDrawNameRef.current,
          } as never,
        });
      }
      flash.success(`Saved ${targetLabel(t)}.`);
      setDrawNameOverride(null); // revert to the (now incremented) suggested default
      await refetch();
    } catch (e) {
      flash.error(`Failed to save ${targetLabel(t)}.`);
    }
  }, [refetch, flash]);

  // Latest data/brand/saveGeom for the map handlers, so the map is created ONCE and
  // never torn down on data changes (recreating it reset the view to the start position).
  const dataRef = useRef<MapData | null>(null);
  dataRef.current = data;
  const brandRef = useRef(brand);
  brandRef.current = brand;
  const saveGeomRef = useRef(saveGeom);
  saveGeomRef.current = saveGeom;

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
      const brandHex = brandRef.current as `#${string}`;
      const draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [
          new TerraDrawPolygonMode(),
          new TerraDrawPointMode(),
          // Edit existing boundaries. Vertices (white dots) drag to reshape; the
          // orange midpoint handle on every edge can be dragged OUT to add a node in
          // one motion ("pull and morph" for complex shapes); right-click a vertex to
          // delete it. Handles are sized up so they're visible on the satellite basemap.
          new TerraDrawSelectMode({
            styles: {
              selectedPolygonColor: brandHex,
              selectedPolygonFillOpacity: 0.08,
              selectedPolygonOutlineColor: brandHex,
              selectedPolygonOutlineWidth: 2,
              selectionPointColor: "#ffffff",
              selectionPointOutlineColor: brandHex,
              selectionPointOutlineWidth: 2,
              selectionPointWidth: 7,
              midPointColor: "#f97316",
              midPointOutlineColor: "#ffffff",
              midPointOutlineWidth: 1,
              midPointWidth: 5,
            },
            flags: {
              polygon: {
                feature: {
                  draggable: true,
                  coordinates: { midpoints: { draggable: true }, draggable: true, deletable: true },
                },
              },
            },
          }),
        ],
      });
      draw.start();
      draw.setMode("point");
      // `finish` fires in TWO situations: (1) a NEW shape is completed in a drawing
      // mode (polygon/point) — we auto-save it and clear the scratch feature; (2) EVERY
      // edit in select mode (vertex drag, midpoint insert, whole-shape drag) emits
      // `finish` too. Select-mode editing is committed explicitly via "Save boundary",
      // so those events must NOT auto-save or clear — clearing wiped the in-progress
      // edit, which made vertices appear un-draggable and dropped the polygon out of
      // edit mode on release.
      draw.on("finish", (id, context) => {
        if (context.mode === "select") return;
        const f = draw.getSnapshot().find((x) => x.id === id);
        if (f) void saveGeomRef.current(f.geometry);
        draw.clear();
      });
      // While editing in select mode, mirror live vertex/midpoint edits back into the
      // lat/long textarea so it never goes stale — otherwise "Apply lat/long" would
      // revert the shape the HM just dragged.
      draw.on("change", (ids) => {
        if (draw.getMode() !== "select") return;
        const fid = editFeatureIdRef.current;
        if (!fid || !ids.map(String).includes(fid)) return;
        const f = draw.getSnapshot().find((x) => String(x.id) === fid);
        if (f && f.geometry.type === "Polygon") {
          setCoordText(ringToText(firstRing(f.geometry as unknown as Harbor["geom"])));
        }
      });
      drawRef.current = draw;
    });
    return () => {
      drawRef.current?.stop();
      map.remove();
      mapRef.current = null;
      drawRef.current = null;
    };
  }, [dataReady]);

  function chooseTarget(t: Target) {
    if (editFeatureIdRef.current) {
      drawRef.current?.clear();
      editFeatureIdRef.current = null;
      setEditHarborId(null);
      setCoordText("");
    }
    targetRef.current = t;
    setActive(t);
    setDrawNameOverride(null); // show the fresh suggested default for the new target
    drawRef.current?.setMode(t === "mooring" ? "point" : "polygon");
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
    await api.PUT("/admin/moorings/{id}", { params: { path: { id } }, body: { label } as never });
    await refetch();
  }

  async function addMooringByLatLng() {
    const lat = Number(latlng.lat);
    const lng = Number(latlng.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      flash.error("Enter valid lat/lng.");
      return;
    }
    targetRef.current = "mooring";
    await saveGeom({ type: "Point", coordinates: [lng, lat] });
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
    await api.PUT("/admin/harbors/{id}", { params: { path: { id } }, body: { name } as never });
    await refetch();
  }
  async function deleteHarbor(id: string) {
    await api.DELETE("/admin/harbors/{id}", { params: { path: { id } } });
    await refetch();
  }
  function startNewHarbor() {
    setEditHarborId(null);
    chooseTarget("harbor");
    setHint(`Draw the boundary for "${newHarborName.trim() || "new harbor"}" (click vertices, double-click to finish).`);
  }
  // startEdit loads a harbor's boundary into Terra Draw's select/edit mode (drag the
  // shape, drag/add/delete vertices) and mirrors it into the lat/long textarea.
  function startEdit(h: Harbor) {
    const ring = firstRing(h.geom);
    setEditHarborId(h.id);
    setActive("harbor");
    targetRef.current = "harbor";
    setCoordText(ringToText(ring));
    const draw = drawRef.current;
    if (!draw || ring.length < 3) {
      setHint(ring.length < 3 ? "This harbor has no boundary to edit yet — use the lat/long box or redraw." : "");
      return;
    }
    draw.clear();
    draw.setMode("select");
    // TerraDraw geometry boundary — see lib/geojson
    draw.addFeatures([{ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: { mode: "polygon" } } as never]);
    const snap = draw.getSnapshot();
    const fid = snap.length ? String(snap[snap.length - 1].id) : null;
    editFeatureIdRef.current = fid;
    if (fid) draw.selectFeature(fid);
    setHint(`Editing "${h.name}" — drag a vertex, click a midpoint to add a point, drag the shape, or edit lat/long below.`);
  }

  function exitEdit() {
    const draw = drawRef.current;
    if (draw) {
      draw.clear();
      draw.setMode("point");
    }
    editFeatureIdRef.current = null;
    setEditHarborId(null);
    setCoordText("");
    setActive("mooring");
    targetRef.current = "mooring";
    setHint(""); // the editing instruction no longer applies
  }

  // Save the boundary as edited on the map (the dragged Terra Draw feature).
  async function saveDraggedBoundary() {
    const id = editHarborId;
    const fid = editFeatureIdRef.current;
    const f = drawRef.current?.getSnapshot().find((x) => String(x.id) === fid);
    if (!id || !f) {
      flash.error("Nothing to save — drag the boundary first, or use the lat/long box.");
      return;
    }
    // TerraDraw geometry boundary — see lib/geojson
    await api.PUT("/admin/harbors/{id}", { params: { path: { id } }, body: { geom: f.geometry } as never });
    flash.success("Boundary saved.");
    exitEdit();
    await refetch();
  }

  // Save the boundary from the lat/long textarea.
  async function applyCoordText() {
    const id = editHarborId;
    if (!id) return;
    const poly = parseRingText(coordText);
    if (!poly) {
      flash.error("Invalid coordinates — one 'lat, lng' per line, at least 3 points.");
      return;
    }
    // poly is a STRICT source-typed Polygon → the single geo() seam. (This is NOT the
    // TerraDraw path; saveDraggedBoundary keeps its map-draw cast as-is.)
    await apiCall(() => api.PUT("/admin/harbors/{id}", { params: { path: { id } }, body: { geom: geo(poly) } }), {
      flash,
      success: "Boundary updated from coordinates.",
      onSuccess: () => {
        exitEdit();
        void refetch();
      },
    });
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

          {editHarborId && (
            <Card className="border-sky-300 bg-sky-50 p-2 mb-2 space-y-2">
              <div className="text-xs text-slate-600">
                Drag vertices / midpoints on the map, then <b>Save boundary</b> — or edit the
                points below (one <code>lat, lng</code> per line) and <b>Apply</b>.
              </div>
              <textarea
                className="w-full border rounded px-2 py-1 font-mono text-xs h-32"
                value={coordText}
                onChange={(e) => setCoordText(e.target.value)}
                spellCheck={false}
              />
              <div className="flex gap-2">
                <Button onClick={() => void saveDraggedBoundary()} className="px-2 py-1 text-xs">Save boundary</Button>
                <Button variant="secondary" onClick={() => void applyCoordText()} className="px-2 py-1 text-xs">Apply lat/long</Button>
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

        <div className="border-t pt-3">
          <Button onClick={() => void saveSettings()} className="px-2 py-1">
            Save map start view + settings
          </Button>
        </div>

        <FeatureList title={`Moorings (${moorings.length})`} items={moorings} nameKey="label" noun="mooring"
          onRename={(id, name) => void renameMooring(id, name)} onDelete={(id) => void del("moorings", id)} />
        <FeatureList title={`Restricted areas (${restricted.length})`} items={restricted} nameKey="name" noun="restricted area"
          onRename={(id, name) => void renameArea("restricted-areas", id, name)} onDelete={(id) => void del("restricted-areas", id)} />
        <FeatureList title={`Mooring fields (${mooringFields.length})`} items={mooringFields} nameKey="name" noun="mooring field"
          onRename={(id, name) => void renameArea("mooring-fields", id, name)} onDelete={(id) => void del("mooring-fields", id)} />
      </aside>
    </div>
  );
}

type Feat = { properties?: Record<string, unknown> };
function featuresOf(fc: unknown): Feat[] {
  return ((fc as { features?: Feat[] })?.features) ?? [];
}

function FeatureList({ title, items, nameKey, noun, onRename, onDelete }: {
  title: string;
  items: Feat[];
  nameKey?: "name" | "label";
  noun?: string;
  onRename?: (id: string, name: string) => void;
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
              {id && <button onClick={() => onDelete(id)} className="text-red-600 text-xs hover:underline shrink-0">delete</button>}
            </li>
          );
        })}
        {items.length === 0 && <li className="text-slate-400 text-xs">none yet</li>}
      </ul>
    </div>
  );
}
