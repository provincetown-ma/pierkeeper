import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { isTownAdmin } from "../auth/permissions";
import { useBrand } from "../auth/ui";
import { useMapData } from "../map/useMapData";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { DetailRow } from "../ui/DetailRow";
import { VesselCard } from "../people/VesselCard";
import { RecordPermitPanel } from "./RecordPermitPanel";
import { RecordHistory } from "./RecordHistory";
import type { SubjectKind, SubjectPill, SubjectScope } from "../activity/SubjectPills";
import { AdminReview, type HMField } from "./AdminReview";
import { ApplicantCard } from "./ApplicantCard";
import { RecordCost, RenewPanel, LocationMap } from "./RecordCost";
import {
  InsuranceSection,
  OutstandingRequirements,
  RecordConditions,
  RecordDetails,
  RecordHeader,
  ReviewYourInfo,
  type FieldDef,
} from "./RecordDetails";
import { parsePoint } from "../lib/geojson";
import { actionItemsChanged } from "../nav/useActionItems";

type PermitView = components["schemas"]["PermitView"];
type Detail = components["schemas"]["AdminApplicationDetail"];
type ProfileField = components["schemas"]["ProfileField"];
type TypeWithFields = { name?: string; fields?: (HMField & { hmAssigned?: boolean })[] };

export type RecordMode = "personal" | "admin";

// PermitRecord is THE page for one permit record, at every stage from application to permit.
// One page, two contexts, and the URL decides which (convention #20):
//   personal (/permits/:key)       — the holder's own record: details, cost and payment,
//                                    renewal, their correspondence and the activity.
//   admin    (/admin/permits/:key, /admin/applications/:id)
//                                  — the same record with the harbormaster's data and actions:
//                                    the decision, the permit and its invoices, the applicant,
//                                    the vessel, and email delivery in the History.
// The sections both contexts share (header, details, and the History — messages and events as
// one conversation) render once here; each context adds its own. In the personal view an admin who is not the holder sees
// a notice with a link to the admin view, never the record.
export default function PermitRecord({ mode }: { mode: RecordMode }) {
  const params = useParams();
  const key = params.key ?? params.id ?? "";
  const asAdmin = mode === "admin";
  const brand = useBrand();
  const { me } = useAuth();

  const [view, setView] = useState<PermitView | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [fieldDefs, setFieldDefs] = useState<Map<string, FieldDef>>(new Map());
  const [hmFields, setHmFields] = useState<HMField[]>([]);
  const [profileFields, setProfileFields] = useState<ProfileField[]>([]);
  // The harbor, for the placement map (admin, a mooring) and the locator map.
  const { data: mapData } = useMapData();
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);

  const title = view
    ? view.phase === "granted"
      ? view.permitNumber
        ? `Permit ${view.permitNumber}`
        : "Permit"
      : `Application ${view.reference || detail?.reference || ""}`.trim()
    : "Permit";
  usePageTitle(title);

  const isAdminHere = isTownAdmin(me);
  // The server sends holderEmail to every viewer it lets in (the holder or an admin), so "the
  // viewer is the holder" is one exact comparison. In the admin view nobody is the holder.
  const viewerIsHolder = !asAdmin && !!me && !!view?.holderEmail && me.email === view.holderEmail;

  const load = useCallback(async () => {
    const res = await api.GET("/permits/view/{key}", { params: { path: { key } } });
    if (!res.response.ok || !res.data) {
      setNotFound(true);
      setLoaded(true);
      return;
    }
    const v = res.data;
    setView(v);

    const defs = new Map<string, FieldDef>();
    const addDefs = (types: TypeWithFields[]) => {
      for (const t of types) for (const f of t.fields ?? []) if (f.id) defs.set(f.id, { label: f.label, type: f.type });
    };

    if (!asAdmin) {
      const { data: types } = await api.GET("/apply/permit-types");
      addDefs((types ?? []) as TypeWithFields[]);
      setFieldDefs(defs);
      setLoaded(true);
      return;
    }

    const appId = v.applicationId;
    const [typesRes, profileRes, detailRes] = await Promise.all([
      api.GET("/admin/permit-types"),
      api.GET("/admin/profile-fields"),
      appId ? api.GET("/admin/applications/{id}", { params: { path: { id: appId } } }) : Promise.resolve(null),
    ]);
    const types = (typesRes.data ?? []) as TypeWithFields[];
    addDefs(types);
    setFieldDefs(defs);
    setProfileFields((profileRes.data?.fields as ProfileField[]) ?? []);
    const d = detailRes?.data ?? null;
    setDetail(d);
    if (d) {
      const myType = types.find((t) => t.name === d.permitTypeName);
      setHmFields((myType?.fields ?? []).filter((f) => f.id && f.hmAssigned));
    }
    setLoaded(true);
  }, [key, asAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  // Opening the record reads its messages: mark the thread read for the viewer, in the
  // viewer's context, so the bell's unread-message item clears (and tell the bell at once).
  // Only the holder marks their own; an admin marks their own admin read.
  const readAppId = view?.applicationId;
  const canMarkRead = !!readAppId && (asAdmin || viewerIsHolder);
  useEffect(() => {
    if (!canMarkRead || !readAppId) return;
    const req = asAdmin
      ? api.POST("/admin/applications/{id}/read", { params: { path: { id: readAppId } } })
      : api.POST("/applications/{id}/read", { params: { path: { id: readAppId } } });
    void req.then(() => actionItemsChanged()).catch(() => {});
  }, [canMarkRead, readAppId, asAdmin, view?.activity?.length]);

  const back = asAdmin
    ? { to: "/console/permits?tab=queue", label: "Permits & applications" }
    : { to: "/applications", label: "My permits & applications" };

  if (!loaded) {
    return (
      <PageShell title="Permit" backLink={back}>
        <p className="text-slate-400">Loading…</p>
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

  // The personal view of someone else's record: say so, and offer the admin view as a
  // deliberate, labeled step instead of switching context on the click.
  if (!asAdmin && isAdminHere && !viewerIsHolder) {
    const adminKey = view.permitNumber || view.applicationId || view.permitId;
    return (
      <PageShell title={title} subtitle={view.permitTypeName} backLink={back}>
        <div className="rounded-xl border bg-white p-6 text-sm text-slate-600 space-y-2">
          <p>
            This record belongs to {view.holderName || view.holderEmail}. Your personal pages show only your own permits.
          </p>
          <Link to={`/console/permits/${adminKey}`} className="inline-block font-medium hover:underline" style={{ color: brand }}>
            Open it in the admin view →
          </Link>
        </div>
      </PageShell>
    );
  }

  const granted = view.phase === "granted";
  const locPoint = parsePoint(view.location?.point);

  const recordScope: SubjectScope | undefined = view.permitId
    ? { kind: "permit", id: view.permitId }
    : view.applicationId
      ? { kind: "application", id: view.applicationId }
      : undefined;

  const recordOmitIds: Partial<Record<SubjectKind, string[]>> = {
    permit: [view.permitId, view.applicationId, view.permitNumber].filter((x): x is string => Boolean(x)),
    application: [view.applicationId, view.reference].filter((x): x is string => Boolean(x)),
  };

  const recordSubjects: SubjectPill[] = [];
  if (asAdmin && detail) {
    if (detail.applicant?.userId) {
      recordSubjects.push({
        kind: "person",
        id: detail.applicant.userId,
        label: detail.applicant.displayName || view.holderName || detail.applicant.email,
        link: `/console/users/${detail.applicant.userId}`,
      });
    }
    if (detail.vessel?.id) {
      recordSubjects.push({
        kind: "vessel",
        id: detail.vessel.id,
        label: detail.vessel.name || view.vesselName || undefined,
        link: `/console/vessels/${detail.vessel.id}`,
      });
    }
    if (detail.mooringId) {
      recordSubjects.push({
        kind: "mooring",
        id: detail.mooringId,
        label: view.location?.kind === "mooring" ? view.location.label : undefined,
        link: `/console/moorings/${detail.mooringId}`,
      });
    }
  }
  const seenInvoices = new Set<string>();
  for (const charge of view.charges ?? []) {
    if (!charge.invoiceId || seenInvoices.has(charge.invoiceId)) continue;
    seenInvoices.add(charge.invoiceId);
    if (asAdmin) {
      recordSubjects.push({
        kind: "invoice",
        id: charge.invoiceId,
        link: `/console/invoices/${charge.invoiceId}`,
      });
    } else if (viewerIsHolder) {
      recordSubjects.push({
        kind: "invoice",
        id: charge.invoiceId,
        link: `/invoices/${charge.invoiceId}`,
      });
    }
  }

  return (
    <PageShell title={title} subtitle={view.permitTypeName} backLink={back} maxWidth={asAdmin ? "max-w-4xl" : "max-w-2xl"}>
      {/* An admin reading their own record can still open it as the harbormaster. */}
      {!asAdmin && isAdminHere && viewerIsHolder && view.applicationId && (
        <p className="mb-4 text-sm">
          <Link to={`/console/permits/${view.permitNumber || view.applicationId}`} className="hover:underline" style={{ color: brand }}>
            Open the admin view of this record →
          </Link>
        </p>
      )}

      <RecordHeader view={view} detail={detail} brand={brand} />

      {asAdmin && detail && (
        <AdminReview
          detail={detail}
          mapData={mapData}
          hmFields={hmFields}
          brand={brand}
          onChanged={() => void load()}
          onEditProfile={() => setEditingProfile(true)}
        />
      )}
      {asAdmin && <RecordPermitPanel view={view} brand={brand} onChanged={load} />}

      {view.phase === "application" && (view.outstanding?.length ?? 0) > 0 && (
        <OutstandingRequirements
          items={view.outstanding ?? []}
          editable={viewerIsHolder}
          brand={brand}
          onSaved={() => void load()}
        />
      )}

      <RecordDetails view={view} detail={detail} fieldDefs={fieldDefs} asAdmin={asAdmin} />
      <RecordConditions view={view} />

      {asAdmin && detail ? (
        <div className="grid gap-5 md:grid-cols-2 mb-6">
          <ApplicantCard
            applicant={detail.applicant}
            profileFields={profileFields}
            editing={editingProfile}
            onEdit={() => setEditingProfile(true)}
            onCancel={() => setEditingProfile(false)}
            onSaved={() => void load()}
            brand={brand}
          />
          {detail.vessel ? (
            <VesselCard v={detail.vessel} insurance={detail.vessel.insurance ?? null} mode={mode} defaultOpen />
          ) : (
            <Card className="p-4 space-y-2">
              <h2 className="text-sm font-semibold text-slate-500">Vessel</h2>
              <div className="font-medium text-slate-800">{detail.vesselSnapshot?.name || "—"}</div>
              <dl className="text-sm space-y-1">
                {detail.vesselSnapshot?.type && <DetailRow label="Type" value={detail.vesselSnapshot.type} />}
                {detail.vesselSnapshot?.loaFt != null && <DetailRow label="LOA" value={`${detail.vesselSnapshot.loaFt} ft`} />}
                {detail.vesselSnapshot?.draftFt != null && <DetailRow label="Draft" value={`${detail.vesselSnapshot.draftFt} ft`} />}
              </dl>
              <div className="text-xs text-slate-400">Submitted details (no linked vessel).</div>
            </Card>
          )}
        </div>
      ) : (
        <InsuranceSection view={view} asAdmin={asAdmin} />
      )}

      {!asAdmin && view.phase === "application" && viewerIsHolder && <ReviewYourInfo view={view} brand={brand} />}

      {!asAdmin && granted && locPoint && (
        <section className="mb-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Location</h2>
          <LocationMap lng={locPoint.lng} lat={locPoint.lat} brand={brand} data={mapData} />
        </section>
      )}

      {!asAdmin && <RenewPanel view={view} brand={brand} onRenewed={() => void load()} />}
      {!asAdmin && <RecordCost view={view} brand={brand} onPaid={() => void load()} />}

      {/* One conversation: messages, status changes, payments, refunds and emails. */}
      <RecordHistory
        activity={view.activity ?? []}
        mode={mode}
        applicationId={view.applicationId}
        viewerIsHolder={viewerIsHolder}
        holderName={view.holderName}
        awaitingApplicant={view.status === "awaiting_applicant"}
        scope={recordScope}
        omitIds={recordOmitIds}
        subjects={recordSubjects}
        onPosted={() => void load()}
      />
    </PageShell>
  );
}
