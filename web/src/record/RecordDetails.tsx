import { useState } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { apiPath } from "../lib/appBase";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { DetailGrid, DetailItem } from "../ui/DetailGrid";
import { formatPeriod } from "../lib/format";
import { waitlistRank } from "../lib/queueLane";
import { DynamicField, type DynField, type FieldKind } from "../ui/DynamicField";
import { PermitStatusBadge, StatusBadge } from "../pages/MyApplications";
import { InsuranceSummary } from "../people/InsuranceSummary";
import { formatValue } from "../people/display";
import { fmtDate } from "./format";

type PermitView = components["schemas"]["PermitView"];
type Detail = components["schemas"]["AdminApplicationDetail"];
type OutstandingItem = components["schemas"]["OutstandingItem"];

// A custom field's label and type, from the permit-type catalog (field ids are global UUIDs).
export type FieldDef = { label: string; type: string };

// RecordHeader is the top of a record: the permit number (granted) or the application
// reference, the status and the conditional flag. The admin also reads who applied and when.
export function RecordHeader({ view, detail, brand }: { view: PermitView; detail?: Detail | null; brand: string }) {
  const granted = view.phase === "granted";
  return (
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
            <div className="text-2xl font-semibold text-slate-700">{view.reference || detail?.reference || "In review"}</div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {view.conditional && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Conditional</span>
          )}
          {granted ? <PermitStatusBadge status={view.status} /> : <StatusBadge status={view.status} />}
        </div>
      </div>
      {detail && (
        <p className="mt-2 text-sm text-slate-500">
          Submitted {fmtDate(detail.createdAt)} · {detail.applicant.displayName || detail.applicant.email}
        </p>
      )}
    </div>
  );
}

// RecordDetails lists what the record is: type, term, dates, holder, vessel, location and the
// custom-field answers. The same facts in both contexts; a document answer links to the file
// through the context's own endpoint.
export function RecordDetails({
  view,
  detail,
  fieldDefs,
  asAdmin,
}: {
  view: PermitView;
  detail?: Detail | null;
  fieldDefs: Map<string, FieldDef>;
  asAdmin: boolean;
}) {
  const granted = view.phase === "granted";
  const waitlist = view.phase === "application" ? waitlistRank(view.waitlistPosition, view.waitlistSize) : null;
  const vesselSub = [view.vesselType, view.vesselLoaFt != null ? `${view.vesselLoaFt} ft` : undefined].filter(Boolean).join(" · ");
  // A granted permit's values include the harbormaster-assigned ones; the application's
  // values are the applicant's. Show both.
  const values = { ...(detail?.fieldValues ?? {}), ...(view.fieldValues ?? {}) } as Record<string, unknown>;
  const fieldEntries = Object.entries(values).filter(([, v]) => v !== null && v !== undefined && v !== "");
  const applied = view.appliedAt ? new Date(view.appliedAt) : null;
  return (
    <div className="mb-6">
      <DetailGrid title="Details">
        <DetailItem label="Permit type">{view.permitTypeName}</DetailItem>
        <DetailItem label="Period">{formatPeriod(view.periodStart, view.periodEnd)}</DetailItem>
        {waitlist && <DetailItem label="Waitlist position">{waitlist}</DetailItem>}
        {view.holderName || view.holderEmail ? (
          <DetailItem label="Owner" sub={view.holderName ? view.holderEmail : undefined}>
            {view.holderName || view.holderEmail}
          </DetailItem>
        ) : null}
        {view.vesselName || vesselSub ? (
          <DetailItem label="Vessel" sub={view.vesselName ? vesselSub : undefined}>
            {view.vesselName || vesselSub}
          </DetailItem>
        ) : null}
        {applied && (
          <DetailItem label="Applied" title={applied.toLocaleString()}>
            {applied.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
          </DetailItem>
        )}
        {granted && view.approvedByName && <DetailItem label="Approved by">{view.approvedByName}</DetailItem>}
        {view.location && view.location.kind !== "none" && view.location.label && (
          <DetailItem label={view.location.kind === "mooring" ? "Mooring" : "Spot"}>{view.location.label}</DetailItem>
        )}
        {detail?.kind && <DetailItem label="Kind">{detail.kind}</DetailItem>}
        {fieldEntries.map(([k, v]) => {
          const def = fieldDefs.get(k);
          return (
            <DetailItem key={k} label={def?.label ?? k}>
              {def?.type === "document" ? <DocumentLinks value={v} asAdmin={asAdmin} /> : formatValue(v)}
            </DetailItem>
          );
        })}
        {detail?.note && (
          <DetailItem label="Note from the applicant" wide>
            <span className="font-normal text-slate-700">“{detail.note}”</span>
          </DetailItem>
        )}
      </DetailGrid>
    </div>
  );
}

// RecordConditions displays non-empty standard and special conditions on a permit record.
// Empty blocks stay hidden.
export function RecordConditions({ view }: { view: PermitView }) {
  const std = view.standardConditions?.trim();
  const spc = view.specialConditions?.trim();
  if (!std && !spc) return null;
  return (
    <section className="rounded-xl border bg-white p-5 mb-6 space-y-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Conditions</h2>
      {std && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-slate-400">Standard conditions</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{std}</p>
        </div>
      )}
      {spc && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-slate-400">Special conditions</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{spc}</p>
        </div>
      )}
    </section>
  );
}

// InsuranceSection is the insurance policy linked to the record's vessel.
export function InsuranceSection({ view, asAdmin = false }: { view: PermitView; asAdmin?: boolean }) {
  if (!view.insurance) return null;
  return (
    <section className="rounded-xl border bg-white p-4 mb-6">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Insurance</h2>
      <InsuranceSummary ins={view.insurance} mode={asAdmin ? "admin" : "personal"} />
    </section>
  );
}

// DocumentLinks renders an uploaded document answer (one id or several) as download links:
// the owner's own endpoint in the personal view, the usage-link admin endpoint in the admin view.
export function DocumentLinks({ value, asAdmin }: { value: unknown; asAdmin: boolean }) {
  const ids = (typeof value === "string" ? (value ? [value] : []) : Array.isArray(value) ? value : []).filter(
    (x): x is string => typeof x === "string" && !!x,
  );
  if (ids.length === 0) return <span className="text-slate-400">— not provided</span>;
  const base = apiPath(asAdmin ? "/admin/documents/" : "/documents/");
  return (
    <span className="space-x-2">
      {ids.map((id, i) => (
        <a key={id} href={`${base}${id}`} target="_blank" rel="noreferrer" className="text-sky-700 underline">
          View{ids.length > 1 ? ` ${i + 1}` : ""}
        </a>
      ))}
    </span>
  );
}

// OutstandingRequirements lists what the applicant must still provide before approval. The
// applicant fixes each item here (PUT /me/profile); the admin reads the list.
export function OutstandingRequirements({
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
      <h2 className="text-sm font-semibold uppercase tracking-wide text-amber-800 mb-1">Outstanding requirements</h2>
      <p className="text-sm text-amber-700 mb-3">
        {editable ? "A few items are needed before your permit can be approved." : "The applicant still needs to provide:"}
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
            className="rounded-sm px-4 py-2 text-white text-sm font-medium disabled:opacity-40"
            style={{ background: brand }}
          >
            {saving ? "Submitting…" : "Submit requirements"}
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

// ReviewYourInfo (the applicant's own application) points to the pages that edit the details
// the harbormaster reviews: the boat and its insurance, and the contact details.
export function ReviewYourInfo({ view, brand }: { view: PermitView; brand: string }) {
  const vesselParts = [view.vesselName, view.vesselType, view.vesselLoaFt != null ? `${view.vesselLoaFt} ft` : undefined].filter(
    Boolean,
  );
  return (
    <section className="rounded-xl border bg-white p-5 mb-6">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-1">Review your information</h2>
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
          No insurance is on file for this boat. Open <span className="font-medium">Edit boat &amp; insurance</span> to add a
          policy so the harbormaster can approve your permit.
        </p>
      )}
    </section>
  );
}
