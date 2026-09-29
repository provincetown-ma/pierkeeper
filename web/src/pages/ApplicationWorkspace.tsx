import { requiredAtSubmit } from "../lib/fieldRequirement";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useParams } from "react-router-dom";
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
import { DynamicField, type FieldKind, type AddressValue } from "../ui/DynamicField";
import { useFormErrors } from "../lib/formErrors";
import { isEmptyProfileValue, coerceProfileValues, serializeProfileValues } from "../lib/profile";
import { StatusBadge } from "./MyApplications";
import { RecordPermitPanel } from "./RecordPermitPanel";
import { ActivityList } from "../ui/ActivityList";

type Detail = components["schemas"]["AdminApplicationDetail"];
type PermitView = components["schemas"]["PermitView"];
type EmailRecord = components["schemas"]["EmailRecord"];
type ProposeRequest = components["schemas"]["ProposeRequest"];
type AssignRequest = components["schemas"]["AssignRequest"];
type MessageRequest = components["schemas"]["MessageRequest"];
type ProfileField = components["schemas"]["ProfileField"];

// The permit-type catalog supplies labels for the application's custom-field
// answers (field ids are globally-unique UUIDs — flatten every type's fields).
type PermitField = { id?: string; label: string; type: string; requirement?: string; options?: string[]; config?: Record<string, unknown>; hmAssigned?: boolean };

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

// Render a profile field value for display — an address collapses to a one-line
// "street, city, state zip"; scalars use fmtValue.
function fmtProfileValue(type: ProfileField["type"], v: unknown): string {
  if (type === "address") {
    const a = (v as AddressValue | undefined) ?? {};
    const parts = [a.street, a.street2, a.city, [a.state, a.zip].filter(Boolean).join(" ")].filter(
      (p) => p && String(p).trim(),
    );
    return parts.length ? parts.join(", ") : "—";
  }
  return fmtValue(v);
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

// ApplicationDetail is the harbormaster's page for ONE permit record at every stage: the
// review, the permit, its payments and its activity. It is reached at /admin/applications/:id
// and, for an admin, at the record's own URL /permits/:key (PermitShow hands it the resolved
// application id), so a permit number is a link an admin can type.
export default function ApplicationDetail({ applicationId }: { applicationId?: string } = {}) {
  const params = useParams();
  const id = applicationId ?? params.id ?? "";
  const brand = useBrand();
  const flash = useFlash();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const proposedMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [detail, setDetail] = useState<Detail | null>(null);
  // The same record as the boater's permit page: the permit, its charges, and the activity.
  const [record, setRecord] = useState<PermitView | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [fieldLabels, setFieldLabels] = useState<Map<string, PermitField>>(new Map());
  const [profileFields, setProfileFields] = useState<ProfileField[]>([]);
  const [editingProfile, setEditingProfile] = useState(false);
  const [grantPrompt, setGrantPrompt] = useState(false);
  const [mapData, setMapData] = useState<MapData | null>(null);
  const [proposed, setProposed] = useState<{ lng: number; lat: number } | null>(null);
  const [validity, setValidity] = useState<{ valid: boolean; reasons: string[] } | null>(null);
  const [permit, setPermit] = useState("");
  const [message, setMessage] = useState("");
  // HM-assigned fields for this application's permit type (the HM fills them at grant) +
  // the values the HM enters, keyed by field id (sent as AssignRequest.fieldValues).
  const [hmFields, setHmFields] = useState<PermitField[]>([]);
  const [hmValues, setHmValues] = useState<Record<string, unknown>>({});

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
    const types = (ptData as { name?: string; fields?: PermitField[] }[]) ?? [];
    const m = new Map<string, PermitField>();
    for (const t of types) {
      for (const f of t.fields ?? []) if (f.id) m.set(f.id, f);
    }
    setFieldLabels(m);

    // The HM-assigned fields for THIS application's permit type — the HM fills them at grant.
    const myType = types.find((t) => t.name === d.permitTypeName);
    setHmFields((myType?.fields ?? []).filter((f) => f.id && f.hmAssigned));

    // The tenant's applicant-profile schema — used to label the applicant's stored
    // values + compute which required fields are still missing for the indicator.
    const { data: psData } = await api.GET("/admin/profile-fields");
    setProfileFields((psData?.fields as ProfileField[]) ?? []);

    // The map is only needed for mooring applications.
    if (d.kind) {
      const { data: md } = await api.GET("/map");
      if (md) setMapData(md as MapData);
    }

    // The same record the boater's permit page reads: the permit, its charges, and the
    // activity. Read last, so the review above never waits on it.
    const { data: rv } = await api.GET("/permits/view/{key}", { params: { path: { key: id } } });
    setRecord(rv ?? null);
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
  // Simple, empty-body transitions each map to their own typed endpoint. (Approve is
  // no longer a simple transition — it now grants directly; see `grant()`.)
  type SimpleVerb = "reject" | "waitlist";
  function simpleCall(verb: SimpleVerb) {
    switch (verb) {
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
      // Stay on the record: it is the one page for this permit at every stage.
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
      success: "Proposal sent to the applicant.",
      errors: {
        422: "That location isn't allowed — move the pin to valid water.",
        409: "Can't propose from the current status.",
      },
      onSuccess: () => void load(),
    });
  }

  // Grant — mooring apps assign at the pin (optional moved point); non-mooring apps
  // grant with just a permit number. `conditional` grants despite an incomplete
  // applicant profile (the permit is flagged conditional, clearing when they finish).
  async function grant(conditional = false) {
    // Every permit carries a number the HM assigns at grant (it's also the mooring's map name).
    if (!permit.trim()) {
      flash.error("Assign a permit number before granting.");
      return;
    }
    const point: Point | null =
      mooring && proposed ? { type: "Point", coordinates: [proposed.lng, proposed.lat] } : null;
    const body: AssignRequest = { permitNumber: permit.trim(), point: point ? geo(point) : undefined };
    if (conditional) body.conditional = true;
    if (hmFields.length > 0) body.fieldValues = hmValues;

    const { response } = await api.POST("/admin/applications/{id}/grant", { params: { path: { id } }, body });
    if (response.status === 200 || response.status === 204) {
      flash.success(
        conditional ? "Granted conditionally — the applicant must complete their profile." : "Permit granted.",
      );
      // Stay on the record: the new permit number, its invoice and the activity appear here.
      void load();
      return;
    }
    if (response.status === 422) {
      flash.error("That location isn't allowed — move the pin to valid water.");
      return;
    }
    if (response.status === 400) {
      flash.error("Fill in the required harbormaster-assigned fields.");
      return;
    }
    if (response.status === 409) {
      // A non-conditional grant on an incomplete profile is refused — surface the
      // choice to grant conditionally or fill the applicant's info in first.
      if (!conditional && profileComplete === false) {
        setGrantPrompt(true);
        return;
      }
      flash.error("Approve the application first, or the spot is already taken.");
      return;
    }
    flash.error("Could not grant the permit.");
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
    return Object.entries(fv).map(([fid, val]) => {
      const meta = fieldLabels.get(fid);
      return {
        label: meta?.label ?? fid,
        value: meta?.type === "document" ? <DocumentLinks value={val} /> : fmtValue(val),
      };
    });
  }, [detail?.fieldValues, fieldLabels]);

  // Applicant profile completeness: the server-computed flag drives the grant gate;
  // the schema cross-reference names the still-missing required fields for the HM.
  const profileValues = (detail?.applicant.profileValues ?? {}) as Record<string, unknown>;
  const profileComplete = detail?.applicant.profileComplete;
  const missingProfile = useMemo(
    () =>
      profileFields.filter(
        (f) => requiredAtSubmit(f.requirement) && isEmptyProfileValue(f.type, profileValues[f.key]),
      ),
    [profileFields, profileValues],
  );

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
  const emailActivity = detail.emailActivity ?? [];
  const emailByMessage = new Map<string, EmailRecord>(
    emailActivity.filter((e) => e.applicationMessageId).map((e) => [e.applicationMessageId as string, e]),
  );
  const status = detail.status;
  // Pending = the HM may still act (approve/propose/reject/waitlist). `approved` is
  // retained only as the waitlist offer-accept landing state, but it's still actionable.
  const isPending = ["submitted", "under_review", "approved", "awaiting_applicant"].includes(status);
  const requestedText = proposed ? `${proposed.lat.toFixed(5)}, ${proposed.lng.toFixed(5)}` : null;

  return (
    <PageShell
      title={detail.permitTypeName || (mooring ? "Mooring application" : "Permit application")}
      backLink={{ to: "/admin/permits?tab=queue", label: "Permits & applications" }}
      maxWidth="max-w-4xl"
    >
      {/* Header line */}
      <div className="-mt-2 mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
        {detail.reference && (
          <>
            <span className="font-medium text-slate-700">Application {detail.reference}</span>
            <span>·</span>
          </>
        )}
        <StatusBadge status={status} />
        <span>Submitted {fmtDate(detail.createdAt)}</span>
        <span>·</span>
        <span className="text-slate-700">{a.displayName || a.email}</span>
      </div>

      {/* Action bar */}
      <Card className="p-4 mb-5">
        <div className="flex flex-wrap items-end gap-2">
          {/* Pending statuses: Approve is the single terminal action (= grant). For a
              mooring it places/assigns at the current pin (requested, or HM-dragged =
              "approve with changes"); for a non-mooring it issues the permit with an
              optional permit number. No separate Start-review / Approve-then-grant step. */}
          {isPending && (
            <>
              <TextField
                label={mooring ? "Permit number (required — the mooring's name)" : "Permit number (required)"}
                value={permit}
                onChange={(e) => setPermit(e.target.value)}
                placeholder={mooring ? "e.g. M-2026-014" : "e.g. KR-2026-014"}
              />
              <Button onClick={() => void grant()}>
                {mooring ? "Approve & place mooring" : "Approve & issue permit"}
              </Button>
              {profileComplete === false && (
                <Button variant="secondary" onClick={() => void grant(true)}>Grant conditionally</Button>
              )}
              {mooring && (
                <Button variant="secondary" onClick={() => void propose()}>Propose changes</Button>
              )}
              <Button variant="secondary" onClick={() => void simpleAction("reject", "Rejected.")}>Reject</Button>
              {(status === "submitted" || status === "under_review") && (
                <Button variant="secondary" onClick={() => void simpleAction("waitlist", "Moved to the waitlist.")}>
                  Waitlist
                </Button>
              )}
            </>
          )}
          {status === "granted" && (
            <span className="text-sm text-slate-500">Permit issued. Its number, payments and revoke are below.</span>
          )}
          {status === "proposed" && (
            <span className="text-sm text-slate-500">Proposed — awaiting the applicant's response.</span>
          )}
        </div>
        {isPending && hmFields.length > 0 && (
          <div className="mt-3 space-y-2 border-t pt-3">
            <p className="text-sm font-medium text-slate-700">Harbormaster-assigned fields</p>
            {hmFields.map((f) => (
              <DynamicField
                key={f.id}
                field={{
                  key: f.id!,
                  label: f.label,
                  type: f.type as FieldKind,
                  required: requiredAtSubmit(f.requirement),
                  options: f.options ?? undefined,
                }}
                value={hmValues[f.id!]}
                onChange={(v) => setHmValues((prev) => ({ ...prev, [f.id!]: v }))}
                idPrefix="hm-field"
              />
            ))}
          </div>
        )}
        {grantPrompt && (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-medium">The applicant's profile is incomplete.</p>
            <p className="mt-0.5">
              Grant conditionally (they must finish their profile to finalize the permit), or fill in
              their info below first.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button onClick={() => { setGrantPrompt(false); void grant(true); }}>Grant conditionally</Button>
              <Button
                variant="secondary"
                onClick={() => { setGrantPrompt(false); setEditingProfile(true); }}
              >
                Fill in their info
              </Button>
            </div>
          </div>
        )}
      </Card>

      {record && <RecordPermitPanel view={record} brand={brand} onChanged={load} />}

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

          {/* Applicant profile (Phase 4): completeness indicator + stored values +
              an inline HM fill-in form. */}
          {profileFields.length > 0 && (
            <div className="rounded-lg border bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-2">
                {profileComplete ? (
                  <span className="text-xs font-medium text-green-700">Profile complete ✓</span>
                ) : (
                  <span className="text-xs font-medium text-amber-700">
                    Profile incomplete — missing: {missingProfile.map((f) => f.label).join(", ") || "—"}
                  </span>
                )}
                {!editingProfile && (
                  <button
                    onClick={() => setEditingProfile(true)}
                    className="text-xs hover:underline"
                    style={{ color: brand }}
                  >
                    {profileComplete ? "Edit profile" : "Fill in"}
                  </button>
                )}
              </div>

              {editingProfile ? (
                <ProfileEditForm
                  userId={a.userId}
                  fields={profileFields}
                  initial={profileValues}
                  onCancel={() => setEditingProfile(false)}
                  onSaved={() => {
                    setEditingProfile(false);
                    void load();
                  }}
                />
              ) : (
                <dl className="mt-2 space-y-1 text-sm">
                  {profileFields.map((f) => (
                    <Row key={f.key} label={f.label} value={fmtProfileValue(f.type, profileValues[f.key])} />
                  ))}
                </dl>
              )}
            </div>
          )}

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

        {/* Activity: the same composed timeline the boater sees, with the admin-only detail
            (email telemetry, the harbormaster's notes). Payments and refunds are on it too. */}
        <ActivityList
          activity={record?.activity ?? []}
          viewerIsHolder={false}
          holderName={record?.holderName}
          className="rounded-xl border bg-white p-4"
        />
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
            {detail.messages.map((m) => {
              const rec = emailByMessage.get(m.id ?? "");
              return (
                <li key={m.id} className="rounded-lg border bg-slate-50 p-3">
                  {/* Message left, delivery timeline beside it on desktop / stacked below on mobile. */}
                  <div className={`flex flex-col gap-3 ${rec ? "sm:flex-row sm:items-start sm:gap-4" : ""}`}>
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center gap-2 text-xs">
                        <span
                          className={`rounded-full px-2 py-0.5 font-medium ${
                            m.authorRole === "hm"
                              ? "bg-blue-100 text-blue-800"
                              : m.authorRole === "system"
                              ? "bg-slate-200 text-slate-600"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {m.authorRole === "hm" ? "HM" : m.authorRole === "system" ? "System" : "Applicant"}
                        </span>
                        <span className="text-slate-500">{m.authorName}</span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-400">{fmtDateTime(m.createdAt)}</span>
                      </div>
                      <div className="whitespace-pre-wrap text-sm text-slate-700">{m.body}</div>
                    </div>
                    {rec && (
                      <div className="shrink-0 border-t border-slate-200 pt-3 sm:w-40 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
                        <EmailStatusTimeline rec={rec} />
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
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

      {/* Email activity — delivery/open/click audit trail for every notice sent to the applicant. */}
      <Card className="mt-5 p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-500">Email activity</h2>
          <p className="text-xs text-slate-400">
            Delivery, opens, and link clicks for emails sent to {a.email}. Open tracking can be blocked by some mail apps,
            so “not opened” isn’t proof it wasn’t read.
          </p>
        </div>
        {emailActivity.length === 0 ? (
          <p className="text-sm text-slate-400">No emails sent yet.</p>
        ) : (
          <ul className="space-y-2">
            {emailActivity.map((rec) => (
              <li key={rec.id} className="rounded-lg border bg-slate-50 p-3">
                {/* Header left, delivery timeline beside it on desktop / stacked below on mobile. */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span className="font-medium text-slate-700">{emailKindLabel(rec.kind)}</span>
                    </div>
                    <div className="text-xs text-slate-500 break-words">{rec.subject}</div>
                  </div>
                  <div className="shrink-0 border-t border-slate-200 pt-3 sm:w-40 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
                    <EmailStatusTimeline rec={rec} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageShell>
  );
}

// emailKindLabel maps an email_messages.kind to a friendly HM-facing label.
function emailKindLabel(kind: string): string {
  const map: Record<string, string> = {
    application_received: "Application received",
    waitlisted: "Waitlist confirmation",
    hm_message: "Message to applicant",
    info_requested: "Request for information",
    status_approved: "Approved",
    status_rejected: "Not approved",
    status_granted: "Permit granted",
    status_proposed: "Location proposed",
    status_offered: "Waitlist offer",
    status_waitlisted: "Waitlisted",
  };
  return map[kind] ?? kind.replace(/_/g, " ");
}

// Per-stage colors for the email timeline (full classnames so Tailwind keeps them). A reached
// stage gets its color; pending stages + their leading line stay muted.
const TL_COLORS: Record<string, { dot: string; line: string; text: string }> = {
  sent: { dot: "bg-slate-400", line: "bg-slate-300", text: "text-slate-600" },
  delivered: { dot: "bg-sky-500", line: "bg-sky-400", text: "text-sky-700" },
  opened: { dot: "bg-blue-500", line: "bg-blue-400", text: "text-blue-700" },
  clicked: { dot: "bg-emerald-500", line: "bg-emerald-400", text: "text-emerald-700" },
  bounced: { dot: "bg-red-500", line: "bg-red-400", text: "text-red-700" },
};
const TL_PENDING = { dot: "bg-slate-200 ring-1 ring-slate-300", line: "bg-slate-200", text: "text-slate-400" };

// EmailStatusTimeline renders one sent email's lifecycle as a vertical dots-and-line timeline:
// Sent → Delivered → Opened → Clicked (or Sent → Bounced). Stages that have happened are colored +
// dated; pending stages are muted, so the harbormaster reads delivery at a glance. HM-only (this is
// delivery telemetry). Compact enough to sit beside a message on desktop and stack below on mobile.
function EmailStatusTimeline({ rec }: { rec: EmailRecord }) {
  // Collapsed by default: a one-line summary of the furthest stage reached + an expand caret.
  // Clicking reveals the full Sent → Delivered → Opened → Clicked (or Sent → Bounced) timeline.
  const [open, setOpen] = useState(false);
  const clickedUrl = rec.events?.find((e) => e.type === "clicked" && e.clickedUrl)?.clickedUrl;
  type Stage = { key: string; label: string; at?: string | null; sub?: string | null; done: boolean };
  const stages: Stage[] = rec.bouncedAt
    ? [
        { key: "sent", label: "Sent", at: rec.createdAt, done: true },
        { key: "bounced", label: "Bounced", at: rec.bouncedAt, done: true },
      ]
    : [
        { key: "sent", label: "Sent", at: rec.createdAt, done: true },
        { key: "delivered", label: "Delivered", at: rec.deliveredAt, done: !!rec.deliveredAt },
        { key: "opened", label: rec.openCount > 1 ? `Opened ×${rec.openCount}` : "Opened", at: rec.lastOpenedAt, done: rec.openCount > 0 },
        { key: "clicked", label: rec.clickCount > 1 ? `Clicked ×${rec.clickCount}` : "Clicked", at: rec.lastClickedAt, sub: clickedUrl, done: rec.clickCount > 0 },
      ];
  // The summary shows the furthest stage that has happened.
  const furthest = [...stages].reverse().find((s) => s.done) ?? stages[0];
  const fStyle = TL_COLORS[furthest.key] ?? TL_COLORS.sent;

  return (
    <div className="text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="-mx-1 flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-slate-100"
      >
        <svg
          viewBox="0 0 16 16"
          className={`h-3 w-3 shrink-0 text-slate-400 transition-transform ${open ? "rotate-90" : ""}`}
          fill="currentColor"
          aria-hidden
        >
          <path d="M6 4l4 4-4 4V4z" />
        </svg>
        <span className={`font-medium ${fStyle.text}`}>{furthest.label}</span>
        {furthest.at && <span className="text-slate-400">{fmtDateTime(furthest.at)}</span>}
      </button>
      {open && (
        <ol className="mt-2">
          {stages.map((s, i) => {
            const style = s.done ? TL_COLORS[s.key] ?? TL_COLORS.sent : TL_PENDING;
            const last = i === stages.length - 1;
            const next = stages[i + 1];
            const lineCls = !last ? (next.done ? (TL_COLORS[next.key] ?? TL_COLORS.sent).line : TL_PENDING.line) : "";
            return (
              <li key={s.key} className="flex gap-2">
                <div className="flex flex-col items-center self-stretch">
                  <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${style.dot}`} />
                  {!last && <span className={`my-0.5 w-px flex-1 ${lineCls}`} />}
                </div>
                <div className={last ? "" : "pb-2"}>
                  <div className={`font-medium leading-tight ${style.text}`}>{s.label}</div>
                  {s.done && s.at && <div className="text-[11px] text-slate-400">{fmtDateTime(s.at)}</div>}
                  {s.done && s.sub && <div className="text-[11px] text-slate-400 break-all">{s.sub}</div>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-slate-800 text-right">{value}</dd>
    </div>
  );
}

// DocumentLinks renders an applicant's uploaded document field value as HM-downloadable links
// (via the usage-link admin endpoint). Handles a single doc-id or an array of them.
function DocumentLinks({ value }: { value: unknown }) {
  const ids = (typeof value === "string" ? (value ? [value] : []) : Array.isArray(value) ? value : []).filter(
    (x): x is string => typeof x === "string" && !!x,
  );
  if (ids.length === 0) return <span className="text-slate-400">— not provided</span>;
  return (
    <span className="space-x-2">
      {ids.map((id, i) => (
        <a key={id} href={`/api/v1/admin/documents/${id}`} target="_blank" rel="noreferrer" className="text-sky-700 underline">
          View{ids.length > 1 ? ` ${i + 1}` : ""}
        </a>
      ))}
    </span>
  );
}

// The HM's inline applicant-profile fill-in form: renders ALL of the tenant's
// profile fields (prefilled with the applicant's stored values) and PUTs the merged
// values to /admin/users/{id}/profile, then refetches the detail. Required-field
// validation reuses the shared profile helpers (server is still the source of truth).
function ProfileEditForm({
  userId,
  fields,
  initial,
  onCancel,
  onSaved,
}: {
  userId: string;
  fields: ProfileField[];
  initial: Record<string, unknown>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const [values, setValues] = useState<Record<string, unknown>>(() => coerceProfileValues(fields, initial));
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    fe.clearAll();
    let firstErr: string | null = null;
    for (const f of fields) {
      if (requiredAtSubmit(f.requirement) && isEmptyProfileValue(f.type, values[f.key])) {
        const k = `field.${f.key}`;
        fe.setFieldError(k, "This field is required.");
        if (!firstErr) firstErr = k;
      }
    }
    if (firstErr) {
      flash.error("Please fill in the required profile fields.");
      return;
    }

    setBusy(true);
    await apiCall(
      () => api.PUT("/admin/users/{id}/profile", { params: { path: { id: userId } }, body: { values: serializeProfileValues(fields, values) } }),
      {
        flash,
        success: "Applicant profile updated.",
        errors: { 400: "Please check the required fields and try again." },
        onSuccess: onSaved,
      },
    );
    setBusy(false);
  }

  return (
    <div className="mt-2 space-y-3 text-sm">
      {fields.map((f) => (
        <DynamicField
          key={f.key}
          field={{
            key: f.key,
            label: f.label,
            type: f.type as FieldKind,
            required: requiredAtSubmit(f.requirement),
            options: f.options,
          }}
          value={values[f.key]}
          onChange={(val) => {
            fe.clearField(`field.${f.key}`);
            setValues((s) => ({ ...s, [f.key]: val }));
          }}
          error={fe.errors[`field.${f.key}`]}
          idPrefix="hm-profile"
        />
      ))}
      <div className="flex gap-2">
        <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save profile"}</Button>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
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
