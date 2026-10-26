import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { components } from "@harbor/core";
import { Logbook } from "../activity/Logbook";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { formatDay } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";
import { DetailGrid, DetailItem } from "../ui/DetailGrid";
import { VesselForm } from "../account/VesselForm";
import { InsuranceSummary } from "../people/InsuranceSummary";
import { formatValue, humanizeKey } from "../people/display";
import { VesselAvatar } from "./VesselAvatar";
import { ProfilePhotoPicker } from "./ProfilePhotoPicker";
import { VesselPhotos } from "./VesselPhotos";
import { VesselConversation } from "./VesselConversation";
import type { VesselMode } from "./photoUrl";

type Vessel = components["schemas"]["Vessel"];
type AdminVessel = components["schemas"]["AdminVessel"];
type VesselType = components["schemas"]["VesselType"];
type InsurancePolicy = components["schemas"]["InsurancePolicy"];

/**
 * VesselPage is ONE page per vessel in both areas (convention #20): `/account/vessels/:id`
 * for the owner (edit the details in place, manage photos, remove the vessel) and
 * `/admin/vessels/:id` for the harbormaster (read the details, manage the municipality's
 * photos). The owner reaches only their own, not-removed vessels; the harbormaster only
 * vessels used at this municipality, removed or not.
 */
export default function VesselPage({ mode }: { mode: VesselMode }) {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const brand = useBrand();
  const flash = useFlash();
  const asAdmin = mode === "admin";

  const [vessel, setVessel] = useState<Vessel | null>(null);
  const [adminVessel, setAdminVessel] = useState<AdminVessel | null>(null);
  const [types, setTypes] = useState<VesselType[]>([]);
  const [policies, setPolicies] = useState<InsurancePolicy[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");
  const [confirmRemove, setConfirmRemove] = useState(false);
  // Bumped when the header's picker adds a photo, so the gallery below reads again.
  const [photosKey, setPhotosKey] = useState(0);

  const name = (asAdmin ? adminVessel?.name : vessel?.name) ?? "";
  usePageTitle(name || "Vessel");

  const load = useCallback(async () => {
    if (asAdmin) {
      const res = await api.GET("/admin/vessels/{id}", { params: { path: { id } } });
      if (!res.response.ok || !res.data) {
        setState("missing");
        return;
      }
      setAdminVessel(res.data as AdminVessel);
      setState("ready");
      return;
    }
    const [v, t, p] = await Promise.all([
      api.GET("/vessels/{id}", { params: { path: { id } } }),
      api.GET("/vessel-types"),
      api.GET("/insurance-policies/mine"),
    ]);
    if (!v.response.ok || !v.data) {
      setState("missing");
      return;
    }
    setVessel(v.data as Vessel);
    setTypes((t.data as VesselType[] | undefined) ?? []);
    setPolicies((p.data as InsurancePolicy[] | undefined) ?? []);
    setState("ready");
  }, [asAdmin, id]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadPolicies = useCallback(async () => {
    const res = await api.GET("/insurance-policies/mine");
    setPolicies((res.data as InsurancePolicy[] | undefined) ?? []);
  }, []);

  async function removeVessel() {
    await apiCall(() => api.DELETE("/vessels/{id}", { params: { path: { id } } }), {
      flash,
      success: "Vessel removed.",
      onSuccess: () => navigate("/account/vessels"),
    });
  }

  const backLink = asAdmin ? { to: "/admin/vessels", label: "All vessels" } : { to: "/account/vessels", label: "My vessels" };

  if (state === "loading") {
    return (
      <PageShell title="Vessel" backLink={backLink} maxWidth="max-w-4xl">
        <p className="text-sm text-slate-400">Loading…</p>
      </PageShell>
    );
  }
  if (state === "missing") {
    return (
      <PageShell title="Vessel" backLink={backLink} maxWidth="max-w-4xl">
        <p className="text-sm text-slate-500">We could not find this vessel.</p>
      </PageShell>
    );
  }

  const avatarVessel = asAdmin ? adminVessel! : vessel!;
  const typeName = asAdmin ? adminVessel!.typeName : vessel!.typeName;
  const lengthFt = asAdmin ? adminVessel!.lengthFt : vessel!.lengthFt;
  const commercial = asAdmin ? adminVessel!.commercial : vessel!.commercial;
  const removedAt = asAdmin ? adminVessel!.removedAt : null;

  return (
    <PageShell title={name || "(unnamed)"} backLink={backLink} maxWidth="max-w-4xl">
      <div className="space-y-6">
        <div className="flex items-start gap-4">
          {asAdmin ? (
            <VesselAvatar vessel={{ id, name, heroPhotoId: avatarVessel.heroPhotoId }} mode="admin" size="lg" />
          ) : (
            <ProfilePhotoPicker
              vessel={{ id, name, heroPhotoId: avatarVessel.heroPhotoId }}
              size="lg"
              onChanged={(heroPhotoId) => {
                setVessel((cur) => (cur ? { ...cur, heroPhotoId } : cur));
                setPhotosKey((k) => k + 1);
              }}
            />
          )}
          <div className="min-w-0 space-y-1">
            <div className="text-slate-700">
              {typeName} · {lengthFt} ft
              {commercial && (
                <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 text-amber-800 text-xs font-medium px-2 py-0.5">
                  commercial
                </span>
              )}
            </div>
            {asAdmin && adminVessel && (
              <div className="text-sm text-slate-600">
                Owner:{" "}
                {adminVessel.ownerMemberId ? (
                  <Link to={`/admin/users/${adminVessel.ownerMemberId}`} className="hover:underline" style={{ color: brand }}>
                    {adminVessel.ownerName || adminVessel.ownerEmail}
                  </Link>
                ) : (
                  <span>{adminVessel.ownerName || adminVessel.ownerEmail || "Unknown"}</span>
                )}
              </div>
            )}
            {removedAt && (
              <div className="inline-flex items-center rounded-full bg-slate-200 text-slate-700 text-xs font-medium px-2 py-0.5">
                Removed by the owner on {formatDay(removedAt.slice(0, 10))}
              </div>
            )}
          </div>
        </div>

        <VesselConversation vesselId={id} mode={mode} ownerUnknown={asAdmin && !adminVessel?.userId} onPhotosChanged={() => setPhotosKey((k) => k + 1)} />

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-800">Details</h2>
          {asAdmin && adminVessel ? (
            <Card className="p-4 space-y-4">
              <DetailGrid>
                <DetailItem label="Type">{adminVessel.typeName}</DetailItem>
                <DetailItem label="Length">{adminVessel.lengthFt} ft</DetailItem>
                <DetailItem label="Commercial">{adminVessel.commercial ? "Yes" : "No"}</DetailItem>
                {Object.entries(adminVessel.fieldValues ?? {}).map(([k, val]) => (
                  <DetailItem key={k} label={humanizeKey(k)}>
                    {formatValue(val)}
                  </DetailItem>
                ))}
              </DetailGrid>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">Insurance</div>
                {adminVessel.insurance ? (
                  <div className="mt-1.5">
                    <InsuranceSummary ins={adminVessel.insurance} mode="admin" />
                  </div>
                ) : (
                  <div className="mt-1 text-sm text-slate-400">No insurance policy linked.</div>
                )}
              </div>
            </Card>
          ) : (
            vessel && (
              <VesselForm
                key={vessel.id}
                types={types}
                policies={policies}
                editing={vessel}
                brand={brand}
                onPolicyAdded={(p) => setPolicies((ps) => [p, ...ps])}
                reloadPolicies={loadPolicies}
                onSaved={(saved) => {
                  if (saved) setVessel(saved);
                  else void load();
                }}
                onCancel={() => void load()}
              />
            )
          )}
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-800">Photos</h2>
          <VesselPhotos key={photosKey} vesselId={id} mode={mode} ownerUnknown={asAdmin && !adminVessel?.userId} onChanged={() => void load()} />
        </section>

        {asAdmin && <Logbook key={id} scope={{ kind: "vessel", id }} />}

        {!asAdmin && (
          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-800">Remove this vessel</h2>
            {confirmRemove ? (
              <Card className="p-4 space-y-2">
                <p className="text-sm text-slate-700">
                  This vessel leaves your account. The harbormaster keeps its record, its permits and its photos.
                </p>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => void removeVessel()}>
                    Yes, remove it
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setConfirmRemove(false)}>
                    Keep it
                  </Button>
                </div>
              </Card>
            ) : (
              <Button variant="secondary" onClick={() => setConfirmRemove(true)}>
                Remove this vessel
              </Button>
            )}
          </section>
        )}
      </div>
    </PageShell>
  );
}
