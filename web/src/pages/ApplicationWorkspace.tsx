import { useCallback, useEffect, useRef, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useParams } from "react-router-dom";
import maplibregl from "maplibre-gl";
import { osmStyle, addSatelliteToggle } from "../map/basemap";
import { renderHarborLayers } from "../map/MapView";
import type { MapData } from "../map/useMapData";
import type { components } from "@harbor/core";
import { useBrand } from "../auth/ui";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { geo, parsePoint, type Point } from "../lib/geojson";
import { circlePolygon } from "../lib/circle";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { TextField } from "../ui/TextField";

type ValidateRequest = components["schemas"]["ValidateRequest"];
type ProposeRequest = components["schemas"]["ProposeRequest"];
type AssignRequest = components["schemas"]["AssignRequest"];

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

// Simple transitions carry an empty body; assign/propose are handled separately
// because they carry the moved point + permit number. `verb` is a closed union so
// the action dispatch hits real, typed endpoints (no blanket path cast).
type SimpleVerb = "start-review" | "reject";
const SIMPLE: Record<string, { label: string; verb: SimpleVerb }[]> = {
  submitted: [{ label: "Start review", verb: "start-review" }, { label: "Reject", verb: "reject" }],
  under_review: [{ label: "Reject", verb: "reject" }],
  approved: [{ label: "Reject", verb: "reject" }],
};

export default function ApplicationWorkspace() {
  usePageTitle("Application review");
  const { id = "" } = useParams();
  const nav = useNavigate();
  const brand = useBrand();
  const flash = useFlash();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const proposedMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [detail, setDetail] = useState<Detail | null>(null);
  const [mapData, setMapData] = useState<MapData | null>(null);
  const [proposed, setProposed] = useState<{ lng: number; lat: number } | null>(null);
  const [validity, setValidity] = useState<{ valid: boolean; reasons: string[] } | null>(null);
  const [permit, setPermit] = useState("");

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
    const point: Point = { type: "Point", coordinates: [lng, lat] };
    const body: ValidateRequest = { point: geo(point) };
    const { data } = await api.POST("/moorings/validate", { body });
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

  // The candidate/proposed swing circle: a preview sized by the application's vessel LOA +
  // the harbor's swing allowance, recolored by the live placement validity. Preview only —
  // the server is authoritative at grant. The workspace /moorings/validate carries no
  // vesselId, so the response has no radiusM; the local compute is the reliable source here.
  const radiusM =
    detail?.vessel?.loaFt != null
      ? detail.vessel.loaFt * 0.3048 + (mapData?.settings.mooringSwingAllowanceM ?? 5)
      : null;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    const color = validity == null ? brand : validity.valid ? "#16a34a" : "#dc2626";
    const circle = proposed && radiusM ? circlePolygon(proposed.lng, proposed.lat, radiusM) : null;
    const fc: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: circle ? [circle] : [] };

    const src = map.getSource("proposed-circle") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(fc as GeoJSON.GeoJSON);
    else map.addSource("proposed-circle", { type: "geojson", data: fc as GeoJSON.GeoJSON });

    if (!map.getLayer("proposed-circle-fill"))
      map.addLayer({ id: "proposed-circle-fill", type: "fill", source: "proposed-circle", paint: { "fill-color": color, "fill-opacity": 0.15 } });
    else map.setPaintProperty("proposed-circle-fill", "fill-color", color);
    if (!map.getLayer("proposed-circle-line"))
      map.addLayer({ id: "proposed-circle-line", type: "line", source: "proposed-circle", paint: { "line-color": color, "line-width": 2 } });
    else map.setPaintProperty("proposed-circle-line", "line-color", color);
  }, [proposed, validity, radiusM, brand]);

  // Typed dispatch for the simple, empty-body transitions — each verb maps to its
  // own generated endpoint (no blanket path cast).
  function simpleCall(verb: SimpleVerb) {
    switch (verb) {
      case "start-review":
        return api.POST("/admin/applications/{id}/start-review", { params: { path: { id } }, body: {} });
      case "reject":
        return api.POST("/admin/applications/{id}/reject", { params: { path: { id } }, body: {} });
    }
  }

  async function simpleAction(verb: SimpleVerb) {
    await apiCall(() => simpleCall(verb), {
      flash,
      errors: { 409: "That action isn't allowed from the current status." },
      onSuccess: () => {
        if (verb === "reject") nav("/admin/applications");
        else void load();
      },
    });
  }

  async function approve() {
    await apiCall(() => api.POST("/admin/applications/{id}/approve", { params: { path: { id } }, body: {} }), {
      flash,
      success: "Approved — you can now assign.",
      errors: { 409: "Can't approve from here." },
      onSuccess: () => void load(),
    });
  }

  async function propose() {
    if (!proposed) {
      flash.error("Drag the pin to the spot you want to propose.");
      return;
    }
    const point: Point = { type: "Point", coordinates: [proposed.lng, proposed.lat] };
    const body: ProposeRequest = { point: geo(point), permitNumber: permit || undefined };
    await apiCall(() => api.POST("/admin/applications/{id}/propose", { params: { path: { id } }, body }), {
      flash,
      errors: {
        422: "That location isn't allowed — move the pin to valid water.",
        409: "Can't propose from the current status.",
      },
      onSuccess: () => nav("/admin/applications"),
    });
  }

  async function assign() {
    const point: Point | null = proposed ? { type: "Point", coordinates: [proposed.lng, proposed.lat] } : null;
    const body: AssignRequest = { permitNumber: permit || undefined, point: point ? geo(point) : undefined };
    await apiCall(() => api.POST("/admin/applications/{id}/grant", { params: { path: { id } }, body }), {
      flash,
      errors: {
        422: "That location isn't allowed — move the pin to valid water.",
        409: "Approve the application first, or the spot is already taken.",
      },
      onSuccess: () => nav("/admin/applications"),
    });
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

        <Card className="p-3 space-y-1">
          <div className="font-medium text-slate-800">{detail.applicantName || detail.applicantEmail}</div>
          <div className="text-slate-500">{detail.applicantEmail}{detail.phone ? ` · ${detail.phone}` : ""}</div>
          {v?.name && <div className="text-slate-600">🛥 {v.name} · {v.type}{v.loaFt ? ` · ${v.loaFt} ft` : ""}</div>}
          <div className="text-xs text-slate-400">{detail.kind} · status: <b>{detail.status}</b></div>
          {detail.note && <div className="text-slate-500">“{detail.note}”</div>}
          {proposed && <div className="text-xs text-slate-500">Proposed: {proposed.lat.toFixed(5)}, {proposed.lng.toFixed(5)}</div>}
          {/* Persistent placement-validity display stays INLINE (carve-out — not flashed). */}
          {validity && (
            <div className={`text-xs ${validity.valid ? "text-green-600" : "text-red-600"}`}>
              {validity.valid ? "✓ valid location" : `✗ ${validity.reasons.join(", ") || "invalid"}`}
            </div>
          )}
        </Card>

        {detail.point ? (
          <p className="text-xs text-slate-400">Drag the pin to move the mooring before assigning. Placement is re-checked on assign.</p>
        ) : (
          <p className="text-xs text-slate-400">This is a claim of an existing mooring; assigning keeps its location.</p>
        )}

        <TextField
          label="Permit number (optional)"
          value={permit}
          onChange={(e) => setPermit(e.target.value)}
          placeholder="e.g. PT-2026-014"
        />

        <div className="flex flex-wrap gap-2 border-t pt-3">
          {(SIMPLE[detail.status] ?? []).map((a) => (
            <Button key={a.verb} variant="secondary" onClick={() => void simpleAction(a.verb)}>{a.label}</Button>
          ))}
          {(detail.status === "submitted" || detail.status === "under_review") && (
            <Button onClick={() => void approve()}>Approve</Button>
          )}
          {detail.status === "approved" && (
            <Button onClick={() => void assign()}>Assign here</Button>
          )}
          {detail.point && ["submitted", "under_review", "approved"].includes(detail.status) && (
            <Button variant="secondary" onClick={() => void propose()}>Propose this spot</Button>
          )}
          {detail.status === "proposed" && <span className="text-sm text-slate-500 self-center">Proposed — awaiting the applicant's response.</span>}
        </div>
      </aside>
    </div>
  );
}

