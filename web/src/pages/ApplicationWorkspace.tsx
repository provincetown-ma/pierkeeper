import { useCallback, useEffect, useRef, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useParams } from "react-router-dom";
import maplibregl from "maplibre-gl";
import { osmStyle, addSatelliteToggle } from "../map/basemap";
import { renderHarborLayers } from "../map/MapView";
import type { MapData } from "../map/useMapData";
import { useBrand } from "../auth/ui";
import { api } from "../auth/csrf";

type Detail = {
  id: string;
  kind: string;
  status: string;
  note?: string;
  point?: string; // GeoJSON text of the requested point ("" for claim_existing)
  mooringId?: string | null;
  applicantEmail: string;
  applicantName?: string | null;
  phone?: string;
  vessel?: { name?: string; type?: string; loaFt?: number };
};

// Actions available per status (start-review/approve/reject are simple transitions;
// assign is handled separately because it carries the moved point + permit number).
const SIMPLE: Record<string, { label: string; verb: string }[]> = {
  submitted: [{ label: "Start review", verb: "start-review" }, { label: "Reject", verb: "reject" }],
  under_review: [{ label: "Reject", verb: "reject" }],
  approved: [{ label: "Reject", verb: "reject" }],
};

export default function ApplicationWorkspace() {
  usePageTitle("Application review");
  const { id = "" } = useParams();
  const nav = useNavigate();
  const brand = useBrand();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const proposedMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [detail, setDetail] = useState<Detail | null>(null);
  const [mapData, setMapData] = useState<MapData | null>(null);
  const [proposed, setProposed] = useState<{ lng: number; lat: number } | null>(null);
  const [validity, setValidity] = useState<{ valid: boolean; reasons: string[] } | null>(null);
  const [permit, setPermit] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const [{ data: d }, { data: md }] = await Promise.all([
      api.GET("/admin/applications/{id}", { params: { path: { id } } }),
      api.GET("/map"),
    ]);
    if (d) {
      setDetail(d as Detail);
      const pt = parsePoint((d as Detail).point);
      if (pt) setProposed(pt);
    }
    if (md) setMapData(md as MapData);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const validate = useCallback(async (lng: number, lat: number) => {
    const { data } = await api.POST("/moorings/validate", { body: { point: { type: "Point", coordinates: [lng, lat] } } as never });
    if (data) setValidity(data as { valid: boolean; reasons: string[] });
  }, []);

  // Create the map once, after both detail + mapData are loaded.
  const ready = detail != null && mapData != null;
  useEffect(() => {
    if (!containerRef.current || mapRef.current || !ready) return;
    const requested = proposed; // initial proposed = requested point (if any)
    const center: [number, number] = requested
      ? [requested.lng, requested.lat]
      : [mapData!.settings.centerLng ?? -70.5, mapData!.settings.centerLat ?? 42.3];
    const map = new maplibregl.Map({ container: containerRef.current, style: osmStyle, center, zoom: mapData!.settings.defaultZoom ?? 14 });
    map.addControl(new maplibregl.NavigationControl({}), "top-right");
    mapRef.current = map;
    map.on("load", () => {
      addSatelliteToggle(map);
      renderHarborLayers(map, mapData!, brand);
      if (requested) {
        const m = new maplibregl.Marker({ color: brand, draggable: true }).setLngLat([requested.lng, requested.lat]).addTo(map);
        m.on("dragend", () => {
          const ll = m.getLngLat();
          setProposed({ lng: ll.lng, lat: ll.lat });
          void validate(ll.lng, ll.lat);
        });
        proposedMarkerRef.current = m;
        void validate(requested.lng, requested.lat);
      }
    });
    return () => {
      map.remove();
      mapRef.current = null;
      proposedMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  async function simpleAction(verb: string) {
    setMsg("");
    const { response } = await api.POST(`/admin/applications/{id}/${verb}` as never, { params: { path: { id } }, body: {} } as never);
    if (response.status === 204) {
      if (verb === "reject") nav("/admin/applications");
      else await load();
    } else if (response.status === 409) {
      setMsg("That action isn't allowed from the current status.");
    } else {
      setMsg("Action failed.");
    }
  }

  async function approve() {
    setMsg("");
    const { response } = await api.POST("/admin/applications/{id}/approve", { params: { path: { id } }, body: {} });
    setMsg(response.status === 204 ? "Approved — you can now assign." : response.status === 409 ? "Can't approve from here." : "Approve failed.");
    if (response.status === 204) await load();
  }

  async function propose() {
    setMsg("");
    if (!proposed) {
      setMsg("Drag the pin to the spot you want to propose.");
      return;
    }
    const { response } = await api.POST("/admin/applications/{id}/propose", {
      params: { path: { id } },
      body: { point: { type: "Point", coordinates: [proposed.lng, proposed.lat] }, permitNumber: permit || undefined } as never,
    });
    if (response.status === 204) nav("/admin/applications");
    else if (response.status === 422) setMsg("That location isn't allowed — move the pin to valid water.");
    else if (response.status === 409) setMsg("Can't propose from the current status.");
    else setMsg("Propose failed.");
  }

  async function assign() {
    setMsg("");
    const body: Record<string, unknown> = { permitNumber: permit || undefined };
    if (proposed) body.point = { type: "Point", coordinates: [proposed.lng, proposed.lat] };
    const { response } = await api.POST("/admin/applications/{id}/grant", { params: { path: { id } }, body: body as never });
    if (response.status === 204) nav("/admin/applications");
    else if (response.status === 422) setMsg("That location isn't allowed — move the pin to valid water.");
    else if (response.status === 409) setMsg("Approve the application first, or the spot is already taken.");
    else setMsg("Grant failed.");
  }

  if (!detail || !mapData) {
    return <main className="min-h-screen grid place-items-center text-slate-400">Loading…</main>;
  }

  const v = detail.vessel;
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex" }}>
      <div ref={containerRef} style={{ position: "relative", flex: 1 }} />
      <aside className="w-96 max-w-[45vw] h-full overflow-y-auto bg-white border-l p-4 space-y-4 text-sm">
        <Link to="/admin/applications" className="text-xs text-slate-400 hover:text-slate-600">← Review queue</Link>
        <h1 className="text-lg font-bold" style={{ color: brand }}>Application</h1>
        {msg && <div className="rounded bg-slate-100 px-2 py-1 text-slate-700">{msg}</div>}

        <div className="space-y-1">
          <div className="font-medium text-slate-800">{detail.applicantName || detail.applicantEmail}</div>
          <div className="text-slate-500">{detail.applicantEmail}{detail.phone ? ` · ${detail.phone}` : ""}</div>
          {v?.name && <div className="text-slate-600">🛥 {v.name} · {v.type}{v.loaFt ? ` · ${v.loaFt} ft` : ""}</div>}
          <div className="text-xs text-slate-400">{detail.kind} · status: <b>{detail.status}</b></div>
          {detail.note && <div className="text-slate-500">“{detail.note}”</div>}
          {proposed && <div className="text-xs text-slate-500">Proposed: {proposed.lat.toFixed(5)}, {proposed.lng.toFixed(5)}</div>}
          {validity && (
            <div className={`text-xs ${validity.valid ? "text-green-600" : "text-red-600"}`}>
              {validity.valid ? "✓ valid location" : `✗ ${validity.reasons.join(", ") || "invalid"}`}
            </div>
          )}
        </div>

        {detail.point ? (
          <p className="text-xs text-slate-400">Drag the pin to move the mooring before assigning. Placement is re-checked on assign.</p>
        ) : (
          <p className="text-xs text-slate-400">This is a claim of an existing mooring; assigning keeps its location.</p>
        )}

        <label className="block">
          <span className="block text-slate-600 mb-1">Permit number (optional)</span>
          <input className="w-full border rounded px-2 py-1" value={permit} onChange={(e) => setPermit(e.target.value)} placeholder="e.g. PT-2026-014" />
        </label>

        <div className="flex flex-wrap gap-2 border-t pt-3">
          {(SIMPLE[detail.status] ?? []).map((a) => (
            <button key={a.verb} onClick={() => void simpleAction(a.verb)} className="rounded border px-3 py-1.5" style={{ color: brand, borderColor: brand }}>{a.label}</button>
          ))}
          {(detail.status === "submitted" || detail.status === "under_review") && (
            <button onClick={() => void approve()} className="rounded px-3 py-1.5 text-white" style={{ background: brand }}>Approve</button>
          )}
          {detail.status === "approved" && (
            <button onClick={() => void assign()} className="rounded px-3 py-1.5 text-white" style={{ background: brand }}>Assign here</button>
          )}
          {detail.point && ["submitted", "under_review", "approved"].includes(detail.status) && (
            <button onClick={() => void propose()} className="rounded border px-3 py-1.5" style={{ color: brand, borderColor: brand }}>Propose this spot</button>
          )}
          {detail.status === "proposed" && <span className="text-sm text-slate-500 self-center">Proposed — awaiting the applicant's response.</span>}
        </div>
      </aside>
    </div>
  );
}

function parsePoint(geojson?: string): { lng: number; lat: number } | null {
  if (!geojson) return null;
  try {
    const g = JSON.parse(geojson) as { type: string; coordinates: [number, number] };
    if (g.type === "Point" && Array.isArray(g.coordinates)) return { lng: g.coordinates[0], lat: g.coordinates[1] };
  } catch {
    /* empty / non-JSON */
  }
  return null;
}
