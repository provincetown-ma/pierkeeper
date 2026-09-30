import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import maplibregl from "maplibre-gl";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { money, paymentMethodLabel, periodLabel } from "../lib/format";
import { apiCall } from "../lib/apiCall";
import { useFlash } from "../flash/FlashProvider";
import { PageShell } from "../ui/PageShell";
import { osmStyle } from "../map/basemap";
import { ApplicationThread } from "../account/ApplicationThread";
import { PermitStatusBadge, ChargeStatusBadge } from "./MyApplications";
import { useAuth } from "../auth/AuthProvider";
import { ActivityList } from "../ui/ActivityList";
import ApplicationDetail from "./ApplicationWorkspace";
import { DynamicField, type FieldKind, type DynField } from "../ui/DynamicField";

type PermitView = components["schemas"]["PermitView"];
type OutstandingItem = components["schemas"]["OutstandingItem"];
type Charge = components["schemas"]["Charge"];
type PermitField = components["schemas"]["PermitField"];

// PermitShow is the canonical read-only show page for a single permit record, reachable from
// anywhere a permit or permit number appears. It resolves the record by permit number or UUID
// (granted or in-progress application phase) via GET /permits/view/{key}, holder-or-admin
// scoped. The only mutating affordance is the holder's Renew button (granted + renewable).
type PayState = "unbilled" | "open" | "paid" | "refunded" | "void";

// What a zero balance MEANS. Four of these five states show $0.00 and only one of them is
// "paid" — which is why the page must read paymentState and never the balance alone.
const BALANCE_LABEL: Record<PayState, string> = {
  open: "Balance due",
  paid: "Balance",
  refunded: "Refunded",
  void: "Cancelled",
  unbilled: "Nothing due yet",
};
const BALANCE_VALUE: Record<PayState, string> = {
  open: "$0.00",
  paid: "Paid up — $0.00",
  refunded: "Refunded in full",
  void: "$0.00",
  unbilled: "$0.00",
};
const BALANCE_COLOR: Record<PayState, string> = {
  open: "#b45309", // amber: money is owed
  paid: "#15803d", // green: settled
  refunded: "#475569",
  void: "#475569",
  unbilled: "#475569",
};

// PermitShow is the one record page, in two contexts. The URL decides the context, never who
// the viewer is, so a click never moves a person between their own work and admin work:
//   /permits/:key        (resident) — the holder's own view. An admin who is not the holder
//                         gets a notice with a link to the admin URL, not the admin data.
//   /admin/permits/:key  (`asAdmin`) — the admin record page, the admin's own record included.
export default function PermitShow({ asAdmin = false }: { asAdmin?: boolean }) {
  const { key = "" } = useParams<{ key: string }>();
  const brand = useBrand();
  const flash = useFlash();
  const { me } = useAuth();
  const location = useLocation();

  const [view, setView] = useState<PermitView | null>(null);
  const [fieldLabels, setFieldLabels] = useState<Map<string, string>>(new Map());
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [renewing, setRenewing] = useState(false);

  // Title: the permit number when granted, the reference when an application, else generic.
  const title = view
    ? view.phase === "granted"
      ? view.permitNumber
        ? `Permit ${view.permitNumber}`
        : "Permit"
      : `Application ${view.reference ?? ""}`.trim()
    : "Permit";
  usePageTitle(title);
  const isAdminHere = !!me && (me.role === "admin" || me.isPlatformAdmin);
  // The server sends holderEmail to every viewer it lets in (the holder or an admin), so
  // "the viewer is the holder" is one exact comparison. In the admin view nobody is the
  // holder: the page shows admin data only, even on the admin's own record.
  const viewerIsHolder = !asAdmin && !!me && !!view?.holderEmail && me.email === view.holderEmail;

  const load = useCallback(async () => {
    const [viewRes, typesRes] = await Promise.all([
      api.GET("/permits/view/{key}", { params: { path: { key } } }),
      api.GET("/apply/permit-types"),
    ]);
    if (!viewRes.response.ok || !viewRes.data) {
      setNotFound(true);
      setLoaded(true);
      return;
    }
    setView(viewRes.data);
    // Resolve custom-field labels from the public permit-type catalog (globally unique by id).
    const m = new Map<string, string>();
    for (const pt of typesRes.data ?? []) {
      for (const f of (pt.fields ?? []) as PermitField[]) {
        if (f.id) m.set(f.id, f.label);
      }
    }
    setFieldLabels(m);
    setLoaded(true);
  }, [key]);

  useEffect(() => {
    void load();
  }, [load]);

  async function renew() {
    if (!view?.permitId) return;
    setRenewing(true);
    await apiCall(() => api.POST("/permits/{id}/renew", { params: { path: { id: view.permitId as string } } }), {
      flash,
      success: "Renewed — your harbormaster will assign your new permit number.",
      errors: { 409: "This permit can't be renewed right now (the renewal window is closed)." },
      onSuccess: () => void load(),
    });
    setRenewing(false);
  }

  const back = asAdmin
    ? { to: "/admin/permits?tab=permits", label: "Permits & applications" }
    : { to: "/applications", label: "My permits & applications" };

  if (!loaded) {
    return (
      <PageShell title="Permit" backLink={back}>
        <p className="text-slate-400">Loading…</p>
      </PageShell>
    );
  }
  // The admin record page: the same record, with every harbormaster action and the
  // admin-only detail. A backfilled permit with no application falls through to the
  // read-only page below, with no holder controls.
  if (asAdmin && view?.applicationId) {
    return <ApplicationDetail applicationId={view.applicationId} />;
  }

  // The personal view of someone else's record: say so, and offer the admin view as a
  // deliberate, labeled step instead of switching context on the click.
  if (!asAdmin && view && isAdminHere && !viewerIsHolder) {
    const adminKey = view.permitNumber || view.applicationId || view.permitId;
    return (
      <PageShell title={title} subtitle={view.permitTypeName} backLink={back}>
        <div className="rounded-xl border bg-white p-6 text-sm text-slate-600 space-y-2">
          <p>
            This record belongs to {view.holderName || view.holderEmail}. Your personal pages show only your own
            permits.
          </p>
          <Link to={`/admin/permits/${adminKey}`} className="inline-block font-medium hover:underline" style={{ color: brand }}>
            Open it in the admin view →
          </Link>
        </div>
      </PageShell>
    );
  }

  if (notFound || !view) {
    return (
      <PageShell title="Permit not found" backLink={back}>
        <p className="text-slate-500">We couldn't find that permit, or you don't have access to it.</p>
      </PageShell>
    );
  }

  const granted = view.phase === "granted";
  const period =
    view.periodStart || view.periodEnd
      ? `${view.periodStart ?? "—"} → ${view.periodEnd ?? "No expiry"}`
      : "No expiry";
  const vesselParts = [
    view.vesselName,
    view.vesselType,
    view.vesselLoaFt != null ? `${view.vesselLoaFt} ft` : undefined,
  ].filter(Boolean);
  const fieldEntries = Object.entries(view.fieldValues ?? {}).filter(
    ([, v]) => v !== null && v !== undefined && v !== "",
  );
  const charges = view.charges ?? [];
  // Fall back to "unbilled" only when the server sent no state: a record with no charges
  // has not been paid, which is the safe reading if the field is ever missing.
  const payState: PayState = (view.paymentState as PayState | undefined) ?? "unbilled";
  const locPoint = parsePoint(view.location?.point);
  const activity = view.activity ?? [];

  return (
    <PageShell title={title} subtitle={view.permitTypeName} backLink={back}>
      {/* An admin reading their own record can still open it as the harbormaster. */}
      {isAdminHere && !asAdmin && viewerIsHolder && view.applicationId && (
        <p className="mb-4 text-sm">
          <Link to={`/admin/permits/${view.permitNumber || view.applicationId}`} className="hover:underline" style={{ color: brand }}>
            Open the admin view of this record →
          </Link>
        </p>
      )}
      {/* Header: permit number (granted) or application reference. */}
      <div className="rounded-xl border bg-white p-5 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              {granted ? "Permit number" : "Application"}
            </div>
            {granted ? (
              view.permitNumber ? (
                <div className="text-3xl font-bold" style={{ color: brand }}>
                  #{view.permitNumber}
                </div>
              ) : (
                <div className="text-2xl font-semibold text-slate-400">Permit # pending</div>
              )
            ) : (
              <div className="text-2xl font-semibold text-slate-700">{view.reference || "In review"}</div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {view.conditional && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                Conditional
              </span>
            )}
            <PermitStatusBadge status={view.status} />
          </div>
        </div>
      </div>

      {/* Outstanding requirements (application phase, the holder's own view): fix inline. */}
      {view.phase === "application" && (view.outstanding?.length ?? 0) > 0 && (
        <OutstandingRequirements
          items={view.outstanding ?? []}
          editable={viewerIsHolder}
          brand={brand}
          onSaved={() => void load()}
        />
      )}

      <section className="rounded-xl border bg-white divide-y mb-6">
        <Row label="Permit type" value={view.permitTypeName} />
        {view.appliedAt && <Row label="Applied" value={new Date(view.appliedAt).toLocaleString()} />}
        <Row label="Period" value={period} />
        {view.holderName && <Row label="Owner" value={view.holderName} />}
        {view.holderEmail && <Row label="Owner email" value={view.holderEmail} />}
        {granted && view.approvedByName && <Row label="Approved by" value={view.approvedByName} />}
        {vesselParts.length > 0 && <Row label="Vessel" value={vesselParts.join(" · ")} />}
        {view.location && view.location.kind !== "none" && view.location.label && (
          <Row label={view.location.kind === "mooring" ? "Mooring" : "Spot"} value={view.location.label} />
        )}
        {fieldEntries.map(([k, v]) => (
          <Row key={k} label={fieldLabels.get(k) ?? k} value={String(v)} />
        ))}
      </section>

      {/* Insurance linked to the vessel on this application (provider · policy # · dates). */}
      {view.insurance && (
        <section className="rounded-xl border bg-white divide-y mb-6">
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Insurance</h2>
            {insExpired(view.insurance.expiryDate) && (
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">Expired</span>
            )}
          </div>
          {view.insurance.provider && <Row label="Provider" value={view.insurance.provider} />}
          {view.insurance.insuredName && <Row label="Insured" value={view.insurance.insuredName} />}
          {view.insurance.policyNumber && <Row label="Policy #" value={view.insurance.policyNumber} />}
          {(view.insurance.effectiveDate || view.insurance.expiryDate) && (
            <Row
              label="Coverage"
              value={`${view.insurance.effectiveDate || "—"} → ${view.insurance.expiryDate || "—"}`}
            />
          )}
        </section>
      )}

      {/* Review & update (application phase, the holder's own view): verify auto-filled details and
          jump to the editors. Vessel + insurance + contact info live on dedicated self-service pages
          (the rich, schema-driven editors), so this links out rather than re-embedding them. */}
      {view.phase === "application" && viewerIsHolder && (
        <section className="rounded-xl border bg-white p-5 mb-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-1">
            Review your information
          </h2>
          <p className="text-sm text-slate-500 mb-3">
            Make sure everything's correct — the harbormaster reviews these with your application.
          </p>
          <ul className="divide-y text-sm">
            <li className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="text-slate-700">
                  Boat: <span className="font-medium">{vesselParts.join(" · ") || "—"}</span>
                </span>
                <span className="block text-xs">
                  Insurance:{" "}
                  {view.insurance ? (
                    <span className="text-slate-500">{view.insurance.provider || "on file"}</span>
                  ) : (
                    <span className="text-amber-700">none on file</span>
                  )}
                </span>
              </span>
              <Link to="/account/vessels" className="shrink-0 font-medium hover:underline" style={{ color: brand }}>
                Edit boat &amp; insurance →
              </Link>
            </li>
            <li className="flex items-center justify-between gap-3 py-2">
              <span className="text-slate-700">Your contact details</span>
              <Link to="/account/profile" className="shrink-0 font-medium hover:underline" style={{ color: brand }}>
                Update →
              </Link>
            </li>
          </ul>
          {!view.insurance && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
              No insurance is on file for this boat. Open <span className="font-medium">Edit boat &amp;
              insurance</span> to add a policy so the harbormaster can approve your permit.
            </p>
          )}
        </section>
      )}

      {/* Correspondence with the harbormaster about this record (read + reply). Present whenever
          there's a linked application — the in-progress application itself or a granted permit's
          source — so an email "view & reply" link lands here. */}
      {view.applicationId && (
        <div className="mb-6">
          <ApplicationThread
            applicationId={view.applicationId}
            emphasize={view.status === "awaiting_applicant"}
            onPosted={() => void load()}
          />
        </div>
      )}

      {/* Read-only locator map (granted permits with a location point). */}
      {granted && locPoint && (
        <section className="mb-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Location</h2>
          <PermitLocationMap lng={locPoint[0]} lat={locPoint[1]} color={brand} />
        </section>
      )}

      {/* Renew (holder + renewable granted permit). */}
      {granted && view.renewable && (
        <div className="rounded-xl border bg-white p-5 mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-600">
            {view.periodEnd ? `Expires ${view.periodEnd}.` : "No expiry."} Renewing extends your term;
            your harbormaster then assigns a new permit number.
          </div>
          <div className="flex flex-col items-end gap-1">
            <button
              onClick={() => void renew()}
              disabled={!view.renewableNow || renewing}
              className="rounded px-4 py-2 text-white text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ background: brand }}
            >
              {renewing ? "Renewing…" : "Renew"}
            </button>
            {!view.renewableNow && (
              <span className="text-xs text-slate-400">
                {view.periodEnd ? "Renewal window closed" : "Renewal opens near expiry"}
              </span>
            )}
          </div>
        </div>
      )}

      <section>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Cost</h2>
        <div className="rounded-xl border bg-white">
          {/* What this permit costs. The server computes it: on a per-foot type priceCents is
              the RATE, so rendering it here showed a 90 ft boat "$8.00" for a $720 permit.
              Charges (below) are raised at grant. */}
          {view.estimatedFeeCents != null && view.estimatedFeeCents > 0 && (
            <div className="flex items-baseline justify-between px-4 py-3 border-b">
              <span className="text-sm font-medium text-slate-600">{granted ? "Permit fee" : "Estimated cost"}</span>
              <span className="text-right">
                <span className="block text-sm font-semibold text-slate-800">
                  {money(view.estimatedFeeCents)}
                  {view.billingPeriod ? ` / ${periodLabel(view.billingPeriod)}` : ""}
                </span>
                {view.pricingMode === "per_foot" && view.priceCents != null && (
                  <span className="block text-xs text-slate-500">
                    {money(view.priceCents)} per foot
                    {view.vesselLoaFt != null ? ` × ${view.vesselLoaFt} ft` : ""}
                    {view.minimumChargeCents != null && view.minimumChargeCents > 0
                      ? ` · minimum ${money(view.minimumChargeCents)}`
                      : ""}
                  </span>
                )}
              </span>
            </div>
          )}
          <div className="flex items-baseline justify-between px-4 py-3 border-b">
            <span className="text-sm font-medium text-slate-600">
              {/* Driven by paymentState, NOT by the balance. A refunded fee and a fee that
                  was never raised both leave a zero balance, and neither has been paid.
                  The server derives the state with the same precedence the invoice uses. */}
              {BALANCE_LABEL[payState]}
            </span>
            <span className="text-xl font-bold" style={{ color: BALANCE_COLOR[payState] }}>
              {payState === "open" && view.balanceCents > 0 ? money(view.balanceCents) : BALANCE_VALUE[payState]}
            </span>
          </div>
          {charges.length === 0 ? (
            <p className="px-4 py-3 text-slate-500">
              {granted
                ? "No charges for this permit."
                : "The harbormaster raises this fee when your application is approved. There is nothing to pay yet."}
            </p>
          ) : (
            <ul className="divide-y">
              {charges.map((c: Charge) => (
                <li key={c.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className={`font-medium ${c.status === "void" ? "text-slate-400 line-through" : "text-slate-800"}`}
                    >
                      {c.description}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-slate-700 ${c.status === "void" ? "line-through text-slate-400" : ""}`}>
                        {money(c.amountCents)}
                      </span>
                      <ChargeStatusBadge status={c.status} />
                    </div>
                  </div>
                  {c.status === "owed" && (
                    <div className="mt-1 text-xs text-slate-500">
                      {c.invoiceId ? (
                        <>
                          {/* The invoice offers a way back to this permit. */}
                          <Link
                            to={`/invoices/${c.invoiceId}`}
                            state={{ from: location.pathname + location.search }}
                            className="font-medium underline"
                            style={{ color: brand }}
                          >
                            Open the invoice to pay online
                          </Link>
                          , or pay your harbormaster directly.
                        </>
                      ) : (
                        "Pay your harbormaster directly (check or cash); they'll mark it paid."
                      )}
                    </div>
                  )}
                  {c.status === "paid" && (c.method || c.paidAt) && (
                    <div className="mt-1 text-xs text-slate-500">
                      Paid{c.method ? ` by ${paymentMethodLabel(c.method, c.cardBrand, c.cardLast4)}` : ""}
                      {c.paidAt ? ` on ${new Date(c.paidAt).toLocaleDateString()}` : ""}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <ActivityList activity={activity} viewerIsHolder={viewerIsHolder} holderName={view.holderName} />
    </PageShell>
  );
}

// OutstandingRequirements lists the required-to-approve applicant-profile fields the boater still
// needs to satisfy (e.g. an insurance document) and lets the holder fix them inline — each renders
// through the shared DynamicField; Save PUTs /me/profile and refetches. For an admin viewing
// someone else's application it's read-only (editing would touch the admin's own profile).
function OutstandingRequirements({
  items,
  editable,
  brand,
  onSaved,
}: {
  items: OutstandingItem[];
  editable: boolean;
  brand: string;
  onSaved: () => void;
}) {
  const flash = useFlash();
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    await apiCall(() => api.PUT("/me/profile", { body: { values } }), {
      flash,
      success: "Saved — thanks. We'll review your application.",
      errors: { 400: "Please complete the highlighted fields." },
      onSuccess: onSaved,
    });
    setSaving(false);
  }

  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-5 mb-6">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-amber-800 mb-1">
        Outstanding requirements
      </h2>
      <p className="text-sm text-amber-700 mb-3">
        {editable
          ? "A few items are needed before your permit can be approved."
          : "The applicant still needs to provide:"}
      </p>
      {editable ? (
        <div className="space-y-3">
          {items.map((it) => (
            <DynamicField
              key={it.fieldKey}
              field={
                {
                  key: it.fieldKey,
                  label: it.label,
                  type: it.type as FieldKind,
                  required: true,
                  config: it.config as DynField["config"],
                } as DynField
              }
              value={values[it.fieldKey]}
              onChange={(v) => setValues((s) => ({ ...s, [it.fieldKey]: v }))}
              idPrefix="outstanding"
            />
          ))}
          <button
            onClick={() => void save()}
            disabled={saving}
            className="rounded px-4 py-2 text-white text-sm font-medium disabled:opacity-40"
            style={{ background: brand }}
          >
            {saving ? "Saving…" : "Save & submit"}
          </button>
        </div>
      ) : (
        <ul className="list-disc pl-5 text-sm text-amber-800">
          {items.map((it) => (
            <li key={it.fieldKey}>{it.label}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

// insExpired reports whether an insurance expiry date (YYYY-MM-DD) is in the past.
function insExpired(expiry: string | undefined): boolean {
  if (!expiry) return false;
  const d = new Date(expiry);
  return !Number.isNaN(d.getTime()) && d < new Date();
}

// parsePoint extracts [lng, lat] from a GeoJSON Point string, or null.
function parsePoint(geojson: string | undefined): [number, number] | null {
  if (!geojson) return null;
  try {
    const g = JSON.parse(geojson);
    if (g?.type === "Point" && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
      return [Number(g.coordinates[0]), Number(g.coordinates[1])];
    }
  } catch {
    /* not a point */
  }
  return null;
}

// PermitLocationMap is a small, non-interactive locator map with a single marker at the
// permit's location. MapLibre rendering is the jsdom carve-out (convention #17, manual smoke).
function PermitLocationMap({ lng, lat, color }: { lng: number; lat: number; color: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: osmStyle,
      center: [lng, lat],
      zoom: 15,
      interactive: false,
      attributionControl: false,
    });
    new maplibregl.Marker({ color }).setLngLat([lng, lat]).addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [lng, lat, color]);
  return <div ref={containerRef} className="rounded-xl border overflow-hidden" style={{ height: 240 }} />;
}


function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 px-4 py-3">
      <span className="text-sm text-slate-500">{label}</span>
      <span className="text-sm font-medium text-slate-800 text-right break-words">{value}</span>
    </div>
  );
}
