import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { PageShell } from "../ui/PageShell";
import { StatusBadge } from "./MyApplications";

type Detail = components["schemas"]["AdminApplicationDetail"];
type ProposeRequest = components["schemas"]["ProposeRequest"];
type AssignRequest = components["schemas"]["AssignRequest"];
type MessageRequest = components["schemas"]["MessageRequest"];

// The permit-type catalog supplies labels for the application's custom-field
// answers (field ids are globally-unique UUIDs — flatten every type's fields).
type PermitField = { id?: string; label: string; type: string };

const TODAY = () => new Date().toISOString().slice(0, 10);

const fmtDate = (s?: string | null): string =>
  s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—";

const fmtDateTime = (s?: string | null): string =>
  s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";

function fmtValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

// Title-case a snake_case field_key (e.g. "registration_number" → "Registration number")
// for the vessel's free-form fieldValues, which are keyed by field_key (not a UUID).
const humanizeKey = (k: string): string => {
  const s = k.replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// A mooring application has a non-empty kind (point / claim_existing); other
// permit types have an empty/absent kind and render no map.
const isMooring = (d: Detail) => !!d.kind;

export default function ApplicationDetail() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const brand = useBrand();
  const flash = useFlash();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const proposedMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [detail, setDetail] = useState<Detail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [fieldLabels, setFieldLabels] = useState<Map<string, PermitField>>(new Map());
  const [mapData, setMapData] = useState<MapData | null>(null);
  const [proposed, setProposed] = useState<{ lng: number; lat: number } | null>(null);
  const [validity, setValidity] = useState<{ valid: boolean; reasons: string[] } | null>(null);
  const [permit, setPermit] = useState("");
  const [message, setMessage] = useState("");

  usePageTitle("Application review");

  const load = useCallback(async () => {
    const { data: d, response } = await api.GET("/admin/applications/{id}", { params: { path: { id } } });
    if (response.status === 404 || !d) {
      setNotFound(true);
      return;
    }
    setDetail(d);
    const pt = parsePoint(d.point);
    if (pt) setProposed(pt);

    // Resolve custom-field labels by flattening every permit type's fields.
    const { data: ptData } = await api.GET("/admin/permit-types");
    const m = new Map<string, PermitField>();
    for (const t of (ptData as { fields?: PermitField[] }[]) ?? []) {
      for (const f of t.fields ?? []) if (f.id) m.set(f.id, f);
    }
    setFieldLabels(m);

    // The map is only needed for mooring applications.
    if (d.kind) {
      const { data: md } = await api.GET("/map");
      if (md) setMapData(md as MapData);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const validate = useCallback(async (lng: number, lat: number) => {
    const point: Point = { type: "Point", coordinates: [lng, lat] };
    const { data } = await api.POST("/moorings/validate", { body: { point: geo(point) } });
    if (data) setValidity(data as { valid: boolean; reasons: string[] });
  }, []);

  // Create the mooring map once, after detail + mapData are loaded.
  const mooring = detail != null && isMooring(detail);
  const ready = mooring && mapData != null;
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
  // the server is authoritative at grant.
  const loaFt = detail?.vessel?.lengthFt ?? detail?.vesselSnapshot?.loaFt ?? null;
  const radiusM = loaFt != null ? loaFt * 0.3048 + (mapData?.settings.mooringSwingAllowanceM ?? 5) : null;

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

  // ── Actions ────────────────────────────────────────────────────────────────
  // Simple, empty-body transitions each map to their own typed endpoint.
  type SimpleVerb = "start-review" | "approve" | "reject" | "waitlist";
  function simpleCall(verb: SimpleVerb) {
    switch (verb) {
      case "start-review":
        return api.POST("/admin/applications/{id}/start-review", { params: { path: { id } }, body: {} });
      case "approve":
        return api.POST("/admin/applications/{id}/approve", { params: { path: { id } }, body: {} });
      case "reject":
        return api.POST("/admin/applications/{id}/reject", { params: { path: { id } }, body: {} });
      case "waitlist":
        return api.POST("/admin/applications/{id}/waitlist", { params: { path: { id } }, body: {} });
    }
  }

  async function simpleAction(verb: SimpleVerb, successMsg: string) {
    await apiCall(() => simpleCall(verb), {
      flash,
      success: successMsg,
      errors: { 409: "That action isn't allowed from the current status." },
      onSuccess: () => {
        if (verb === "reject") nav("/admin/applications");
        else void load();
      },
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
      success: "Proposal sent to the applicant.",
      errors: {
        422: "That location isn't allowed — move the pin to valid water.",
        409: "Can't propose from the current status.",
      },
      onSuccess: () => void load(),
    });
  }

  // Grant — mooring apps assign at the pin (optional moved point); non-mooring apps
  // grant with just a permit number.
  async function grant() {
    const point: Point | null =
      mooring && proposed ? { type: "Point", coordinates: [proposed.lng, proposed.lat] } : null;
    const body: AssignRequest = { permitNumber: permit || undefined, point: point ? geo(point) : undefined };
    await apiCall(() => api.POST("/admin/applications/{id}/grant", { params: { path: { id } }, body }), {
      flash,
      success: "Permit granted.",
      errors: {
        422: "That location isn't allowed — move the pin to valid water.",
        409: "Approve the application first, or the spot is already taken.",
      },
      onSuccess: () => nav("/admin/applications"),
    });
  }

  function revoke() {
    // The AdminApplicationDetail shape doesn't carry the granted permit id, and
    // revoke is keyed on the permit (POST /admin/permits/{id}/revoke). Route the
    // HM to the queue's Granted-permits list where the permit-scoped Revoke lives.
    nav("/admin/applications#granted");
  }

  async function send() {
    const body = message.trim();
    if (!body) {
      flash.error("Write a message first.");
      return;
    }
    const req: MessageRequest = { body };
    await apiCall(() => api.POST("/admin/applications/{id}/messages", { params: { path: { id } }, body: req }), {
      flash,
      success: "Message sent.",
      onSuccess: () => {
        setMessage("");
        void load();
      },
    });
  }

  async function requestInfo() {
    const body = message.trim();
    if (!body) {
      flash.error("Write what you need from the applicant first.");
      return;
    }
    const req: MessageRequest = { body };
    await apiCall(() => api.POST("/admin/applications/{id}/request-info", { params: { path: { id } }, body: req }), {
      flash,
      success: "Requested more info — the applicant has been notified.",
      errors: { 409: "Can't request info from the current status." },
      onSuccess: () => {
        setMessage("");
        void load();
      },
    });
  }

  // Resolve the application's custom-field answers to labeled rows.
  const fieldRows = useMemo(() => {
    const fv = detail?.fieldValues ?? {};
    return Object.entries(fv).map(([fid, val]) => ({
      label: fieldLabels.get(fid)?.label ?? fid,
      value: fmtValue(val),
    }));
  }, [detail?.fieldValues, fieldLabels]);

  if (notFound) {
    return (
      <main className="min-h-screen grid place-items-center bg-slate-50 text-slate-400">Application not found.</main>
    );
  }
  if (!detail) {
    return <main className="min-h-screen grid place-items-center bg-slate-50 text-slate-400">Loading…</main>;
  }

  const a = detail.applicant;
  const v = detail.vessel;
  const snap = detail.vesselSnapshot;
  const status = detail.status;
  const requestedText = proposed ? `${proposed.lat.toFixed(5)}, ${proposed.lng.toFixed(5)}` : null;

  return (
    <PageShell
      title={detail.permitTypeName || (mooring ? "Mooring application" : "Permit application")}
      backLink={{ to: "/admin/applications", label: "Review queue" }}
      maxWidth="max-w-4xl"
    >
      {/* Header line */}
      <div className="-mt-2 mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
        <StatusBadge status={status} />
        <span>Submitted {fmtDate(detail.createdAt)}</span>
        <span>·</span>
        <span className="text-slate-700">{a.displayName || a.email}</span>
      </div>

      {/* Action bar */}
      <Card className="p-4 mb-5">
        <div className="flex flex-wrap items-center gap-2">
          {status === "submitted" && (
            <Button onClick={() => void simpleAction("start-review", "Now under review.")}>Start review</Button>
          )}
          {(status === "submitted" || status === "under_review" || status === "awaiting_applicant") && (
            <>
              <Button onClick={() => void simpleAction("approve", "Approved — you can now grant.")}>Approve</Button>
              <Button variant="secondary" onClick={() => void simpleAction("reject", "Rejected.")}>Reject</Button>
            </>
          )}
          {(status === "submitted" || status === "under_review") && (
            <Button variant="secondary" onClick={() => void simpleAction("waitlist", "Moved to the waitlist.")}>
              Waitlist
            </Button>
          )}
          {mooring && ["under_review", "approved", "awaiting_applicant"].includes(status) && (
            <Button variant="secondary" onClick={() => void propose()}>Propose this spot</Button>
          )}
          {status === "approved" &&
            (mooring ? (
              <Button onClick={() => void grant()}>Assign at pin</Button>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <TextField
                  label="Permit number (optional)"
                  value={permit}
                  onChange={(e) => setPermit(e.target.value)}
                  placeholder="e.g. KR-2026-014"
                />
                <Button onClick={() => void grant()}>Grant</Button>
              </div>
            ))}
          {status === "granted" && (
            <Button variant="secondary" onClick={() => revoke()}>Revoke</Button>
          )}
          {status === "proposed" && (
            <span className="text-sm text-slate-500">Proposed — awaiting the applicant's response.</span>
          )}
        </div>
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        {/* Applicant */}
        <Card className="p-4 space-y-2">
          <h2 className="text-sm font-semibold text-slate-500">Applicant</h2>
          <div className="font-medium text-slate-800">{a.displayName || a.email}</div>
          <dl className="text-sm space-y-1">
            <Row label="Email" value={a.email} />
            {a.phone && <Row label="Phone" value={a.phone} />}
            <div className="flex justify-between">
              <dt className="text-slate-400">Account</dt>
              <dd>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                    a.accountStatus === "active" ? "bg-green-100 text-green-800" : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {a.accountStatus}
                </span>
              </dd>
            </div>
            <Row label="Email verified" value={a.emailVerified ? "verified" : "unverified"} />
            <Row label="Member since" value={fmtDate(a.createdAt)} />
          </dl>
          <Link to={`/admin/users/${a.userId}`} className="inline-block text-sm hover:underline" style={{ color: brand }}>
            View user →
          </Link>
        </Card>

        {/* Vessel */}
        <Card className="p-4 space-y-2">
          <h2 className="text-sm font-semibold text-slate-500">Vessel</h2>
          {v ? (
            <>
              <div className="flex items-center gap-2">
                <span className="font-medium text-slate-800">{v.name}</span>
                {v.commercial && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">commercial</span>
                )}
              </div>
              <dl className="text-sm space-y-1">
                <Row label="Type" value={v.typeName} />
                <Row label="LOA" value={`${v.lengthFt} ft`} />
                {Object.entries(v.fieldValues ?? {}).map(([k, val]) => (
                  <Row key={k} label={humanizeKey(k)} value={fmtValue(val)} />
                ))}
              </dl>
              {v.insurance ? (
                <InsuranceBlock ins={v.insurance} />
              ) : (
                <div className="text-xs text-slate-400">No insurance on file.</div>
              )}
            </>
          ) : (
            <>
              <div className="font-medium text-slate-800">{snap?.name || "—"}</div>
              <dl className="text-sm space-y-1">
                {snap?.type && <Row label="Type" value={snap.type} />}
                {snap?.loaFt != null && <Row label="LOA" value={`${snap.loaFt} ft`} />}
                {snap?.draftFt != null && <Row label="Draft" value={`${snap.draftFt} ft`} />}
              </dl>
              <div className="text-xs text-slate-400">Submitted details (no linked vessel).</div>
            </>
          )}
        </Card>

        {/* Application */}
        <Card className="p-4 space-y-2">
          <h2 className="text-sm font-semibold text-slate-500">Application</h2>
          <dl className="text-sm space-y-1">
            {mooring && <Row label="Kind" value={detail.kind} />}
            {fieldRows.map((f, i) => (
              <Row key={i} label={f.label} value={f.value} />
            ))}
            {detail.permitNumber && <Row label="Permit #" value={detail.permitNumber} />}
            {requestedText && <Row label="Requested location" value={requestedText} />}
          </dl>
          {detail.note && <div className="text-sm text-slate-500">“{detail.note}”</div>}
          {validity && (
            <div className={`text-xs ${validity.valid ? "text-green-600" : "text-red-600"}`}>
              {validity.valid ? "✓ valid location" : `✗ ${validity.reasons.join(", ") || "invalid"}`}
            </div>
          )}
        </Card>

        {/* History */}
        <Card className="p-4 space-y-2">
          <h2 className="text-sm font-semibold text-slate-500">History</h2>
          {detail.events.length === 0 ? (
            <p className="text-sm text-slate-400">No history yet.</p>
          ) : (
            <ul className="text-sm space-y-1.5">
              {detail.events.map((e, i) => (
                <li key={i} className="border-l-2 border-slate-200 pl-3">
                  <div className="text-slate-700">
                    {(e.fromStatus ?? "—").replace("_", " ")} → {e.toStatus.replace("_", " ")}
                  </div>
                  <div className="text-xs text-slate-400">
                    {e.actorName || e.actorKind} · {fmtDateTime(e.createdAt)}
                  </div>
                  {e.note && <div className="text-xs text-slate-500">{e.note}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Placement map (mooring apps only) */}
      {mooring && (
        <Card className="mt-5 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-500">Placement</h2>
          <p className="text-xs text-slate-400">
            {detail.point
              ? "Drag the pin to move the mooring before granting. Placement is re-checked on grant."
              : "This is a claim of an existing mooring; granting keeps its location."}
          </p>
          <div ref={containerRef} className="h-[420px] w-full overflow-hidden rounded-lg border" />
        </Card>
      )}

      {/* Correspondence */}
      <Card className="mt-5 p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-500">Correspondence</h2>
        {detail.messages.length === 0 ? (
          <p className="text-sm text-slate-400">No messages yet.</p>
        ) : (
          <ul className="space-y-3">
            {detail.messages.map((m) => (
              <li key={m.id} className="rounded-lg border bg-slate-50 p-3">
                <div className="mb-1 flex items-center gap-2 text-xs">
                  <span
                    className={`rounded-full px-2 py-0.5 font-medium ${
                      m.authorRole === "admin"
                        ? "bg-blue-100 text-blue-800"
                        : m.authorRole === "system"
                        ? "bg-slate-200 text-slate-600"
                        : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {m.authorRole === "admin" ? "HM" : m.authorRole === "system" ? "System" : "Applicant"}
                  </span>
                  <span className="text-slate-500">{m.authorName}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-400">{fmtDateTime(m.createdAt)}</span>
                </div>
                <div className="whitespace-pre-wrap text-sm text-slate-700">{m.body}</div>
              </li>
            ))}
          </ul>
        )}
        <textarea
          className="w-full rounded-lg border border-slate-300 p-2 text-sm"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Write a message to the applicant…"
        />
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void send()}>Send</Button>
          <Button variant="secondary" onClick={() => void requestInfo()}>Request info</Button>
        </div>
      </Card>
    </PageShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-slate-800 text-right">{value}</dd>
    </div>
  );
}

function InsuranceBlock({ ins }: { ins: components["schemas"]["InsuranceDetail"] }) {
  const expired = !!ins.expiryDate && ins.expiryDate < TODAY();
  const range =
    ins.effectiveDate || ins.expiryDate ? `${ins.effectiveDate || "?"} – ${ins.expiryDate || "?"}` : "—";
  return (
    <div className="mt-2 rounded-lg border bg-slate-50 p-3 text-sm">
      <div className="flex items-center gap-2">
        <span className="font-medium text-slate-700">Insurance</span>
        {expired && (
          <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700">Expired</span>
        )}
      </div>
      <dl className="mt-1 space-y-0.5 text-slate-600">
        <Row label="Insured" value={ins.insuredName} />
        {ins.provider && <Row label="Provider" value={ins.provider} />}
        {ins.policyNumber && <Row label="Policy #" value={ins.policyNumber} />}
        <Row label="Coverage" value={range} />
      </dl>
    </div>
  );
}
