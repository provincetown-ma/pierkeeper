import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import maplibregl from "maplibre-gl";
import { TerraDraw, TerraDrawPolygonMode, TerraDrawPointMode } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import { osmStyle, addSatelliteToggle } from "../map/basemap";
import { renderHarborLayers } from "../map/MapView";
import type { MapData } from "../map/useMapData";
import { useTenant } from "../tenant/TenantThemeProvider";
import { api } from "../auth/csrf";

type Target = "harbor" | "restricted" | "claim" | "mooring";
type PickerUser = { id: string; email: string; displayName?: string | null };
type Harbor = { id: string; name: string };

export default function AdminHarbor() {
  const tenant = useTenant();
  const brand = tenant?.theme.primaryColor ?? "#0f172a";

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const drawRef = useRef<TerraDraw | null>(null);
  const targetRef = useRef<Target>("mooring");
  const mooringOptsRef = useRef({ status: "available", ownerUserId: "", reservedRadiusM: "" });
  const newHarborNameRef = useRef("");
  const editHarborIdRef = useRef<string | null>(null);

  const [data, setData] = useState<MapData | null>(null);
  const [users, setUsers] = useState<PickerUser[]>([]);
  const [harbors, setHarbors] = useState<Harbor[]>([]);
  const [newHarborName, setNewHarborName] = useState("");
  const [editHarborId, setEditHarborId] = useState<string | null>(null);
  const [active, setActive] = useState<Target>("mooring");
  const [msg, setMsg] = useState("");
  const [mooringOpts, setMooringOpts] = useState({ status: "available", ownerUserId: "", reservedRadiusM: "" });
  const [latlng, setLatLng] = useState({ lat: "", lng: "" });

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
          await api.PUT("/admin/harbors/{id}", { params: { path: { id } }, body: { geom } as never });
        } else {
          const name = newHarborNameRef.current.trim() || "Harbor";
          await api.POST("/admin/harbors", { body: { name, geom } as never });
        }
        setEditHarborId(null);
        setNewHarborName("");
      } else if (t === "restricted") {
        await api.POST("/admin/restricted-areas", { body: { geom } as never });
      } else if (t === "claim") {
        await api.POST("/admin/claim-boxes", { body: { geom } as never });
      } else {
        const o = mooringOptsRef.current;
        await api.POST("/admin/moorings", {
          body: {
            geom,
            status: o.status,
            ownerUserId: o.ownerUserId || undefined,
            reservedRadiusM: o.reservedRadiusM ? Number(o.reservedRadiusM) : undefined,
          } as never,
        });
      }
      setMsg(`Saved ${t}.`);
      await refetch();
    } catch (e) {
      setMsg(`Failed to save ${t}.`);
    }
  }, [refetch]);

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
      const draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [new TerraDrawPolygonMode(), new TerraDrawPointMode()],
      });
      draw.start();
      draw.setMode("point");
      draw.on("finish", (id) => {
        const f = draw.getSnapshot().find((x) => x.id === id);
        if (f) void saveGeomRef.current(f.geometry);
        draw.clear();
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
    targetRef.current = t;
    setActive(t);
    drawRef.current?.setMode(t === "mooring" ? "point" : "polygon");
  }

  async function addMooringByLatLng() {
    const lat = Number(latlng.lat);
    const lng = Number(latlng.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      setMsg("Enter valid lat/lng.");
      return;
    }
    targetRef.current = "mooring";
    await saveGeom({ type: "Point", coordinates: [lng, lat] });
    setLatLng({ lat: "", lng: "" });
  }

  async function del(kind: "restricted-areas" | "claim-boxes" | "moorings", id: string) {
    await api.DELETE(`/admin/${kind}/{id}` as never, { params: { path: { id } } } as never);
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
    setMsg(`Draw the boundary for "${newHarborName.trim() || "new harbor"}" (click vertices, double-click to finish).`);
  }
  function editHarborBoundary(id: string) {
    setEditHarborId(id);
    chooseTarget("harbor");
    setMsg("Draw a new boundary to replace this harbor's.");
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
      } as never,
    });
    setMsg("Saved harbor settings (map start view updated).");
    await refetch();
  }

  const moorings = featuresOf(data?.moorings);
  const restricted = featuresOf(data?.restrictedAreas);
  const claims = featuresOf(data?.claimBoxes);

  return (
    <div style={{ position: "absolute", inset: 0, display: "flex" }}>
      <div ref={containerRef} style={{ position: "relative", flex: 1 }} />

      <aside className="w-80 max-w-[40vw] h-full overflow-y-auto bg-white border-l p-4 space-y-4 text-sm">
        <Link to="/" className="text-xs text-slate-400 hover:text-slate-600">← Back to map</Link>
        <h1 className="text-lg font-bold" style={{ color: brand }}>Manage harbor</h1>
        {msg && <div className="rounded bg-slate-100 px-2 py-1 text-slate-600">{msg}</div>}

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
                  <button onClick={() => editHarborBoundary(h.id)} className="hover:underline" style={{ color: brand }}>redraw</button>
                  <button onClick={() => void deleteHarbor(h.id)} className="text-red-600 hover:underline">delete</button>
                </span>
              </li>
            ))}
            {harbors.length === 0 && <li className="px-2 py-1.5 text-slate-400 text-xs">No harbors yet.</li>}
          </ul>
          <div className="flex gap-1 items-end">
            <input className="flex-1 border rounded px-2 py-1" placeholder="New harbor name (e.g. West Neck)" value={newHarborName} onChange={(e) => setNewHarborName(e.target.value)} />
            <button onClick={startNewHarbor} className="rounded px-2 py-1 text-white" style={{ background: brand }}>Draw</button>
          </div>
          {active === "harbor" && <p className="text-xs text-slate-500 mt-1">{editHarborId ? "Redrawing a harbor boundary" : "Drawing a new harbor"} — click vertices, double-click to finish.</p>}
        </div>

        <div className="border-t pt-3">
          <div className="font-medium text-slate-700 mb-1">Draw on the map</div>
          <div className="grid grid-cols-3 gap-2">
            {(["restricted", "claim", "mooring"] as Target[]).map((t) => (
              <button key={t} onClick={() => chooseTarget(t)}
                className="rounded border px-2 py-1 capitalize"
                style={active === t ? { background: brand, color: "#fff", borderColor: brand } : {}}>
                {t}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {active === "mooring" ? "Click the map to place a mooring." : "Click to add vertices; double-click to finish the polygon."}
          </p>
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
            <button onClick={() => void addMooringByLatLng()} className="rounded px-2 py-1 text-white" style={{ background: brand }}>Add</button>
          </div>
        </div>

        <div className="border-t pt-3">
          <button onClick={() => void saveSettings()} className="rounded px-2 py-1 text-white" style={{ background: brand }}>
            Save map start view + settings
          </button>
        </div>

        <FeatureList title={`Moorings (${moorings.length})`} items={moorings} onDelete={(id) => void del("moorings", id)} />
        <FeatureList title={`Restricted areas (${restricted.length})`} items={restricted} onDelete={(id) => void del("restricted-areas", id)} />
        <FeatureList title={`Claim boxes (${claims.length})`} items={claims} onDelete={(id) => void del("claim-boxes", id)} />
      </aside>
    </div>
  );
}

type Feat = { properties?: Record<string, unknown> };
function featuresOf(fc: unknown): Feat[] {
  return ((fc as { features?: Feat[] })?.features) ?? [];
}

function FeatureList({ title, items, onDelete }: { title: string; items: Feat[]; onDelete: (id: string) => void }) {
  return (
    <div className="border-t pt-3">
      <div className="font-medium text-slate-700 mb-1">{title}</div>
      <ul className="space-y-1">
        {items.map((f, i) => {
          const id = String(f.properties?.id ?? "");
          const label = String(f.properties?.label ?? f.properties?.name ?? id.slice(0, 8));
          return (
            <li key={id || i} className="flex justify-between items-center">
              <span className="truncate">{label}</span>
              {id && <button onClick={() => onDelete(id)} className="text-red-600 text-xs hover:underline">delete</button>}
            </li>
          );
        })}
        {items.length === 0 && <li className="text-slate-400 text-xs">none yet</li>}
      </ul>
    </div>
  );
}
