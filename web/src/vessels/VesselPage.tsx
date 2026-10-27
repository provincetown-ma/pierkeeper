import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { formatDay } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";
import { VesselForm } from "../account/VesselForm";
import { VesselAvatar } from "./VesselAvatar";
import { ProfilePhotoPicker } from "./ProfilePhotoPicker";
import { VesselPhotos, type VesselPhotoController } from "./VesselPhotos";
import { VesselConversation } from "./VesselConversation";
import { VesselHeader } from "./VesselHeader";
import { VesselFacts } from "./VesselFacts";
import { VesselPeople, useVesselOwnerContact } from "./VesselPeople";
import { VesselInsurance, policySummary } from "./VesselInsurance";
import { VesselPermits, VesselLocation, useVesselRecords, vesselPermitSummary, vesselLocations } from "./VesselPermits";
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
  const [policyLoadFailed, setPolicyLoadFailed] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [editing, setEditing] = useState(false);
  const photoUpload = useRef<HTMLInputElement>(null);
  const photoController = useRef<VesselPhotoController>(null);
  const addPhotosButton = useRef<HTMLButtonElement>(null);
  const [addingPhotos, setAddingPhotos] = useState(false);
  const [visiblePhotos, setVisiblePhotos] = useState<components["schemas"]["VesselPhoto"][]>([]);
  const ownerContact = useVesselOwnerContact(asAdmin ? adminVessel?.ownerMemberId : null);
  const permitRecords = useVesselRecords(id, mode);
  // Refresh the photo manager after a composer or profile upload.
  const [photosKey, setPhotosKey] = useState(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const loadVersion = useRef(0);
  const hasLoaded = useRef(false);
  useEffect(() => {
    if (addingPhotos) { photoUpload.current?.scrollIntoView({ block: "center" }); photoUpload.current?.focus(); }
  }, [addingPhotos]);

  const name = (asAdmin ? adminVessel?.name : vessel?.name) ?? "";
  usePageTitle(name || "Vessel");

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    const failed = (status?: number) => {
      if (status === 403 || status === 404) setState("missing");
      else if (hasLoaded.current) flash.error("Vessel details could not be refreshed.");
      else setState("error");
    };
    try {
      if (asAdmin) {
        const [res, t] = await Promise.all([
          api.GET("/admin/vessels/{id}", { params: { path: { id } } }),
          api.GET("/vessel-types"),
        ]);
        if (version !== loadVersion.current) return;
        if (!res.response.ok || !res.data) {
          failed(res.response.status);
          return;
        }
        setAdminVessel(res.data as AdminVessel);
        setTypes(t.data ?? []);
        hasLoaded.current = true;
        setState("ready");
        return;
      }
      const [v, t, p] = await Promise.all([
        api.GET("/vessels/{id}", { params: { path: { id } } }),
        api.GET("/vessel-types"),
        api.GET("/insurance-policies/mine"),
      ]);
      if (version !== loadVersion.current) return;
      if (!v.response.ok || !v.data) {
        failed(v.response.status);
        return;
      }
      setVessel(v.data as Vessel);
      setTypes((t.data as VesselType[] | undefined) ?? []);
      setPolicies((p.data as InsurancePolicy[] | undefined) ?? []);
      setPolicyLoadFailed(!p.response.ok);
      hasLoaded.current = true;
      setState("ready");
    } catch { if (version === loadVersion.current) failed(); }
  }, [asAdmin, id]);

  useEffect(() => {
    hasLoaded.current = false;
    setState("loading");
    setAdminVessel(null);
    setVessel(null);
    setVisiblePhotos([]);
    setEditing(false);
    setConfirmRemove(false);
    setAddingPhotos(false);
    void load();
    return () => { ++loadVersion.current; };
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
      <PageShell title="Vessel" backLink={backLink} maxWidth="max-w-7xl">
        <p className="text-sm text-slate-500">Loading…</p>
      </PageShell>
    );
  }
  if (state === "missing") {
    return (
      <PageShell title="Vessel" backLink={backLink} maxWidth="max-w-7xl">
        <p className="text-sm text-slate-500">We could not find this vessel.</p>
      </PageShell>
    );
  }
  if (state === "error") {
    return <PageShell title="Vessel" backLink={backLink} maxWidth="max-w-7xl">
      <p className="mb-3 text-sm text-slate-700">Vessel details could not be loaded.</p>
      <Button variant="secondary" onClick={() => { setState("loading"); void load(); }}>Try again</Button>
    </PageShell>;
  }

  const avatarVessel = asAdmin ? adminVessel! : vessel!;
  const type = types.find((t) => t.id === avatarVessel.vesselTypeId);
  const insurance = asAdmin ? adminVessel?.insurance : policies.find((p) => p.id === vessel?.insurancePolicyId);
  const missingPolicy = !!avatarVessel.insurancePolicyId && (!insurance || (!asAdmin && policyLoadFailed));
  const removedAt = asAdmin ? adminVessel!.removedAt : null;
  const locations = vesselLocations(permitRecords.records);

  return (
    <PageShell title={name || "(unnamed)"} backLink={backLink} maxWidth="max-w-7xl">
      <div className="space-y-6">
        {removedAt && (
          <div role="note" aria-label="Removed vessel" className="rounded-lg border border-slate-200 bg-slate-100 p-4 text-sm text-slate-700">
            <p className="font-semibold">Removed by the owner on {formatDay(removedAt.slice(0, 10))}</p>
            <p>The owner no longer sees this vessel. Its permits, photos and messages stay here.</p>
          </div>
        )}
        <VesselHeader
          vessel={avatarVessel}
          type={type}
          summaries={<div className="space-y-1 text-sm text-slate-700">
            <p>{permitRecords.loading ? "Loading permits…" : permitRecords.error ? "Permit details unavailable" : vesselPermitSummary(permitRecords.records)}</p>
            {locations.length > 1 && <p>{locations.length} permitted locations</p>}
            <p>{missingPolicy ? "Policy details unavailable" : policySummary(insurance)}</p>
          </div>}
          locationPreview={locations.length === 1 ? <VesselLocation location={locations[0]} /> : undefined}
          onAddPhotos={() => {
            setAddingPhotos(true);
            photoUpload.current?.scrollIntoView({ block: "center" });
            photoUpload.current?.focus();
          }}
          addPhotosRef={addPhotosButton}
          photo={asAdmin ? (
            avatarVessel.heroPhotoId ? <button type="button" aria-label="Open vessel photo" onClick={(event) => void photoController.current?.openPhoto(avatarVessel.heroPhotoId!, event.currentTarget)}>
              <VesselAvatar vessel={{ id, name, heroPhotoId: avatarVessel.heroPhotoId }} mode="admin" size="lg" />
            </button> : <VesselAvatar vessel={{ id, name, heroPhotoId: avatarVessel.heroPhotoId }} mode="admin" size="lg" />
          ) : (
            <ProfilePhotoPicker
              vessel={{ id, name, heroPhotoId: avatarVessel.heroPhotoId }}
              onOpenPhoto={(photoId, invoker) => void photoController.current?.openPhoto(photoId, invoker)}
              size="lg"
              onChanged={(heroPhotoId) => {
                setVessel((cur) => (cur ? { ...cur, heroPhotoId } : cur));
                setPhotosKey((k) => k + 1);
              }}
            />
          )}
          owner={asAdmin && adminVessel && (
              <div className="text-sm text-slate-700">
                Owner:{" "}
                {adminVessel.ownerMemberId ? (
                  <Link to={`/admin/users/${adminVessel.ownerMemberId}`} className="hover:underline" style={{ color: brand }}>
                    {adminVessel.ownerName || adminVessel.ownerEmail}
                  </Link>
                ) : (
                  <span>{adminVessel.ownerName || adminVessel.ownerEmail || "Unknown"}</span>
                )}
                {adminVessel.ownerEmail && <div className="mt-1"><a className="underline" href={`mailto:${adminVessel.ownerEmail}`}>{adminVessel.ownerEmail}</a></div>}
                {ownerContact.phone && <div className="mt-1"><a className="underline" href={`tel:${ownerContact.phone}`}>{ownerContact.phone}</a></div>}
              </div>
          )}
        />

        <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(20rem,0.85fr)_minmax(0,1.4fr)]">
          <div className="min-w-0 space-y-6">
            <section className="space-y-3" aria-labelledby="vessel-details-heading">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="vessel-details-heading" className="text-lg font-semibold text-slate-800">Vessel details</h2>
                {!asAdmin && !editing && <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>Edit vessel details</Button>}
              </div>
              {!asAdmin && editing && vessel ? (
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
                  setEditing(false);
                }}
                onCancel={() => setEditing(false)}
              />
              ) : <VesselFacts vessel={avatarVessel} type={type} />}
              {asAdmin && <p className="text-sm text-slate-500">{adminVessel?.userId ? "The owner manages these vessel details." : "No owner is assigned. Vessel details cannot be edited here."}</p>}
            </section>

            <VesselPeople vessel={asAdmin ? adminVessel : undefined} contact={ownerContact} insurance={insurance} />
            <VesselPermits data={permitRecords} mode={mode} vesselId={id} ownerMemberId={adminVessel?.ownerMemberId} removed={!!removedAt} />
            <VesselInsurance policy={insurance} mode={mode} loadFailed={missingPolicy} />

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

          <div className="min-w-0 space-y-6">
            <VesselPhotos key={photosKey} vesselId={id} mode={mode} ownerUnknown={asAdmin && !adminVessel?.userId}
              uploadInputRef={photoUpload} controllerRef={photoController} returnFocusRef={addPhotosButton}
              showGallery={false} showUpload={addingPhotos} onPhotosLoaded={setVisiblePhotos}
              onChanged={() => { void load(); setHistoryRevision((n) => n + 1); }} />
            <VesselConversation
              key={id}
              vesselId={id}
              mode={mode}
              ownerUnknown={asAdmin && !adminVessel?.userId}
              disabledReason={removedAt ? "The owner removed this vessel. You cannot send a message." : undefined}
              refreshKey={historyRevision}
              photos={visiblePhotos}
              onPhotosChanged={() => setPhotosKey((k) => k + 1)}
              onHistoryRefreshed={() => void photoController.current?.refresh()}
              onOpenPhoto={(photoId, invoker) => void photoController.current?.openPhoto(photoId, invoker)}
            />
          </div>
        </div>
      </div>
    </PageShell>
  );
}
