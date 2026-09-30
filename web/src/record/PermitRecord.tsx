import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useBrand } from "../auth/ui";
import type { MapData } from "../map/useMapData";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { DetailRow } from "../ui/DetailRow";
import { ActivityList } from "../ui/ActivityList";
import { VesselCard } from "../people/VesselCard";
import { RecordPermitPanel } from "./RecordPermitPanel";
import { RecordThread } from "./RecordThread";
import { EmailActivity } from "./EmailActivity";
import { AdminReview, type HMField } from "./AdminReview";
import { ApplicantCard } from "./ApplicantCard";
import { RecordCost, RenewPanel, LocationMap } from "./RecordCost";
import {
  InsuranceSection,
  OutstandingRequirements,
  RecordDetails,
  RecordHeader,
  ReviewYourInfo,
  type FieldDef,
} from "./RecordDetails";
import { parsePointText } from "./format";

type PermitView = components["schemas"]["PermitView"];
type Detail = components["schemas"]["AdminApplicationDetail"];
type EmailRecord = components["schemas"]["EmailRecord"];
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
//                                    the vessel, email delivery.
// The sections both contexts share (header, details, correspondence, activity) render once
// here; each context adds its own. In the personal view an admin who is not the holder sees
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
  const [mapData, setMapData] = useState<MapData | null>(null);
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

  const isAdminHere = !!me && (me.role === "admin" || me.isPlatformAdmin);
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
      if (d.kind) {
        const { data: md } = await api.GET("/map");
        if (md) setMapData(md as MapData);
      }
    }
    setLoaded(true);
  }, [key, asAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const back = asAdmin
    ? { to: "/admin/permits?tab=queue", label: "Permits & applications" }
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
          <Link to={`/admin/permits/${adminKey}`} className="inline-block font-medium hover:underline" style={{ color: brand }}>
            Open it in the admin view →
          </Link>
        </div>
      </PageShell>
    );
  }

  const granted = view.phase === "granted";
  const locPoint = parsePointText(view.location?.point);
  const emailActivity = detail?.emailActivity ?? [];
  const emailByMessage = new Map<string, EmailRecord>(
    emailActivity.filter((e) => e.applicationMessageId).map((e) => [e.applicationMessageId as string, e]),
  );

  return (
    <PageShell title={title} subtitle={view.permitTypeName} backLink={back} maxWidth={asAdmin ? "max-w-4xl" : "max-w-2xl"}>
      {/* An admin reading their own record can still open it as the harbormaster. */}
      {!asAdmin && isAdminHere && viewerIsHolder && view.applicationId && (
        <p className="mb-4 text-sm">
          <Link to={`/admin/permits/${view.permitNumber || view.applicationId}`} className="hover:underline" style={{ color: brand }}>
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

      {asAdmin && detail ? (
        <div className="grid gap-5 md:grid-cols-2 mb-6">
          <ApplicantCard
            applicant={detail.applicant}
            profileFields={profileFields}
            editing={editingProfile}
            onEdit={() => setEditingProfile(true)}
            onCancel={() => setEditingProfile(false)}
            onSaved={() => {
              setEditingProfile(false);
              void load();
            }}
            brand={brand}
          />
          {detail.vessel ? (
            <VesselCard v={detail.vessel} insurance={detail.vessel.insurance ?? null} defaultOpen />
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
        <InsuranceSection view={view} />
      )}

      {!asAdmin && view.phase === "application" && viewerIsHolder && <ReviewYourInfo view={view} brand={brand} />}

      {!asAdmin && granted && locPoint && (
        <section className="mb-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Location</h2>
          <LocationMap lng={locPoint[0]} lat={locPoint[1]} color={brand} />
        </section>
      )}

      {view.applicationId &&
        (asAdmin ? (
          detail && (
            <RecordThread
              mode="admin"
              applicationId={view.applicationId}
              messages={detail.messages}
              emailByMessage={emailByMessage}
              onPosted={() => void load()}
            />
          )
        ) : (
          <div className="mb-6">
            <RecordThread
              mode="personal"
              applicationId={view.applicationId}
              emphasize={view.status === "awaiting_applicant"}
              onPosted={() => void load()}
            />
          </div>
        ))}

      {!asAdmin && <RenewPanel view={view} brand={brand} onRenewed={() => void load()} />}
      {!asAdmin && <RecordCost view={view} brand={brand} />}

      <ActivityList
        activity={view.activity ?? []}
        viewerIsHolder={viewerIsHolder}
        holderName={view.holderName}
        className={asAdmin ? "mt-5 rounded-xl border bg-white p-4" : undefined}
      />

      {asAdmin && detail && <EmailActivity records={emailActivity} recipient={detail.applicant.email} />}
    </PageShell>
  );
}
