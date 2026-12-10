import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { Logbook } from "../activity/Logbook";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { depthUnitOf, formatDepth } from "../lib/depthUnits";
import { formatDay } from "../lib/format";
import { FieldError, useFormErrors } from "../lib/formErrors";
import { useAutosave } from "../lib/useAutosave";
import { useMapData } from "../map/useMapData";
import {
  MOORING_PHYSICAL_STATE_LABELS,
  MOORING_PHYSICAL_STATE_OPTIONS,
  MOORING_STATUS_LABELS,
  mooringPhysicalStateLabel,
  type MooringPhysicalState,
} from "../map/featureStyles";
import { DetailsCard, DetailsLayout } from "../tideline/DetailsLayout";
import {
  FactsBox,
  type FactsBoxContact,
  type FactsBoxFact,
  type FactsBoxStatusItem,
} from "../tideline/FactsBox";
import {
  StateBannerGroup,
  useDetailsCapabilities,
  type StateBannerAction,
  type StateBannerItem,
} from "../tideline/StateBanner";
import { stateForDomainStatus, type TidelineState } from "../tideline/StateGlyph";
import { SaveStatus } from "../ui/SaveStatus";
import {
  InspectionForm,
  type MooringInspection,
  type MooringInspectionSummary,
} from "./InspectionForm";
import {
  MooringLogbookHistory,
  inspectionSummaryDisplay,
} from "./MooringLogbookHistory";
import { MooringFields } from "./MooringFields";
import { MooringPhotos, type MooringPhotoController } from "./MooringPhotos";
import { mooringPhotoUrl, type MooringPhoto } from "./uploadMooringPhoto";

type Mooring = components["schemas"]["Mooring"];

function extractPointCoords(geom: Record<string, unknown> | undefined): { lng: number; lat: number } | null {
  if (!geom || geom.type !== "Point" || !Array.isArray(geom.coordinates)) return null;
  const [lng, lat] = geom.coordinates as unknown[];
  if (typeof lng !== "number" || typeof lat !== "number") return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return { lng, lat };
}

function mooringStatusLabel(status: string): string {
  return status in MOORING_STATUS_LABELS
    ? MOORING_STATUS_LABELS[status as keyof typeof MOORING_STATUS_LABELS]
    : status || MOORING_STATUS_LABELS.default;
}

function mooringTidelineState(status: string): TidelineState {
  const mapped = stateForDomainStatus(status);
  if (mapped) return mapped;
  switch (status) {
    case "applied_for":
      return "asked_for";
    case "expired_reserved":
      return "in_grace";
    case "expired":
    case "derelict":
      return "lapses_soon";
    case "inactive":
    case "removed":
    default:
      return "open";
  }
}

function mooringPhysicalTidelineState(physicalState: string): TidelineState {
  switch (physicalState) {
    case "set_in_service":
      return "held";
    case "out_of_water":
      return "in_grace";
    case "damaged":
    case "derelict":
      return "lapses_soon";
    case "planned":
    case "removed":
    case "unknown":
    default:
      return "open";
  }
}

function normalizePhysicalState(value: unknown): MooringPhysicalState {
  const key = String(value ?? "");
  return key in MOORING_PHYSICAL_STATE_LABELS ? (key as MooringPhysicalState) : "unknown";
}

function isUnpermittedStatus(status: string): boolean {
  return status === "available" || status === "expired" || status === "inactive";
}

/**
 * MooringPage shows one mooring record in the Tideline Details layout for Admins.
 */
export default function MooringPage() {
  usePageTitle("Mooring");
  const { id = "" } = useParams<{ id: string }>();
  const flash = useFlash();
  const capabilities = useDetailsCapabilities();
  const { data: mapData, refetch: refetchMap } = useMapData();
  const unit = depthUnitOf(mapData?.settings.depthUnit);

  const [mooring, setMooring] = useState<Mooring | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [physicalStateDraft, setPhysicalStateDraft] = useState<MooringPhysicalState>("unknown");
  const physicalStateDraftRef = useRef<MooringPhysicalState>("unknown");
  const photoController = useRef<MooringPhotoController>(null);
  const addPhotosButton = useRef<HTMLButtonElement>(null);
  const [photos, setPhotos] = useState<MooringPhoto[]>([]);
  const [feedRevision, setFeedRevision] = useState(0);
  const [inspectionSummary, setInspectionSummary] = useState<MooringInspectionSummary | null>(null);
  const [inspections, setInspections] = useState<MooringInspection[]>([]);
  const [inspectionsStatus, setInspectionsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [inspectionFormMode, setInspectionFormMode] = useState<
    { kind: "create" } | { kind: "correct"; inspection: MooringInspection } | null
  >(null);
  const fieldErrors = useFormErrors();
  const loadVersion = useRef(0);
  const inspectionsLoadVersion = useRef(0);
  const hasLoaded = useRef(false);

  const savePhysicalState = useCallback(async () => {
    if (!id) return { ok: false, error: "Could not save physical state." };
    const nextPhysicalState = physicalStateDraftRef.current;
    const res = await api.PUT("/admin/moorings/{id}", {
      params: { path: { id } },
      body: { physicalState: nextPhysicalState },
    });
    if (!res.response.ok) {
      const msg = serverMessage(res.error) ?? "Could not save physical state.";
      const field = serverField(res.error);
      if (field === "physicalState") {
        fieldErrors.setFieldError("physicalState", msg);
        return { ok: false, error: "Could not save physical state." };
      }
      if (field) fieldErrors.setFieldError(field, msg);
      return { ok: false, error: msg };
    }
    fieldErrors.clearAll();
    setMooring((prev) => (prev ? { ...prev, physicalState: nextPhysicalState } : prev));
    void refetchMap();
    return { ok: true };
  }, [fieldErrors, id, refetchMap]);

  const physicalStateAutosave = useAutosave({
    save: savePhysicalState,
  });
  const resetAutosaveRef = useRef(physicalStateAutosave.reset);
  resetAutosaveRef.current = physicalStateAutosave.reset;
  const clearErrorsRef = useRef(fieldErrors.clearAll);
  clearErrorsRef.current = fieldErrors.clearAll;

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    if (!id) {
      setState("missing");
      return;
    }
    const failed = (status?: number) => {
      if (status === 403 || status === 404) setState("missing");
      else if (hasLoaded.current) flash.error("Mooring details could not be refreshed.");
      else setState("error");
    };
    try {
      const res = await api.GET("/admin/moorings/{id}", {
        params: { path: { id } },
      });
      if (version !== loadVersion.current) return;
      if (!res.response.ok || !res.data) {
        failed(res.response.status);
        return;
      }
      const nextPhysical = normalizePhysicalState(res.data.physicalState);
      setMooring(res.data);
      setPhysicalStateDraft(nextPhysical);
      physicalStateDraftRef.current = nextPhysical;
      clearErrorsRef.current();
      resetAutosaveRef.current();
      hasLoaded.current = true;
      setState("ready");
    } catch {
      if (version === loadVersion.current) failed();
    }
  }, [flash, id]);

  const loadInspections = useCallback(async () => {
    const version = ++inspectionsLoadVersion.current;
    if (!id || !capabilities.isTownAdmin) {
      setInspectionSummary(null);
      setInspections([]);
      setInspectionsStatus("ready");
      return;
    }
    setInspectionsStatus((prev) => (prev === "error" ? "loading" : prev));
    try {
      const res = await api.GET("/admin/moorings/{id}/inspections", {
        params: { path: { id }, query: { includeSuperseded: true } },
      });
      if (version !== inspectionsLoadVersion.current) return;
      if (!res.response.ok || !res.data) {
        setInspectionsStatus("error");
        return;
      }
      setInspectionSummary(res.data.summary);
      setInspections(res.data.inspections);
      setInspectionsStatus("ready");
    } catch {
      if (version === inspectionsLoadVersion.current) {
        setInspectionsStatus("error");
      }
    }
  }, [capabilities.isTownAdmin, id]);

  useEffect(() => {
    hasLoaded.current = false;
    setState("loading");
    setMooring(null);
    setPhotos([]);
    setFeedRevision(0);
    setPhysicalStateDraft("unknown");
    physicalStateDraftRef.current = "unknown";
    setInspectionFormMode(null);
    clearErrorsRef.current();
    resetAutosaveRef.current();
    void load();
    return () => {
      ++loadVersion.current;
    };
  }, [load]);

  useEffect(() => {
    setInspectionSummary(null);
    setInspections([]);
    setInspectionsStatus(capabilities.isTownAdmin ? "loading" : "ready");
    void loadInspections();
    return () => {
      ++inspectionsLoadVersion.current;
    };
  }, [capabilities.isTownAdmin, loadInspections]);

  const backLink = { to: "/console/harbor", label: "Harbor settings" };

  if (state === "loading") {
    return (
      <DetailsLayout
        backLink={backLink}
        factsBox={
          <FactsBox
            ariaLabel="Mooring overview"
            status="loading"
            title="Mooring"
            loadingMessage="Loading mooring details…"
          />
        }
      />
    );
  }

  if (state === "missing") {
    return (
      <DetailsLayout
        backLink={backLink}
        factsBox={
          <FactsBox
            ariaLabel="Mooring overview"
            status="empty"
            title="Mooring"
            emptyMessage="We could not find this mooring."
          />
        }
      />
    );
  }

  if (state === "error" || !mooring) {
    return (
      <DetailsLayout
        backLink={backLink}
        factsBox={
          <FactsBox
            ariaLabel="Mooring overview"
            status="error"
            title="Mooring"
            errorMessage="Mooring details could not be loaded."
            retryLabel="Try again"
            onRetry={() => {
              setState("loading");
              void load();
            }}
          />
        }
      />
    );
  }

  const displayLabel = mooring.label?.trim() || "Mooring";
  const coords = extractPointCoords(mooring.geom);
  const coordsText = coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : "—";
  const radiusText =
    mooring.reservedRadiusM != null ? formatDepth(mooring.reservedRadiusM, unit) : "—";
  const statusLabel = mooringStatusLabel(mooring.status);
  const physicalLabel = mooringPhysicalStateLabel(mooring.physicalState) ?? "Unknown";
  const openMapTo = coords
    ? `/?lng=${encodeURIComponent(String(coords.lng))}&lat=${encodeURIComponent(String(coords.lat))}`
    : "/";

  const banners: StateBannerItem[] = [];
  if (mooring.removedAt) {
    banners.push({
      id: "removed-mooring",
      tone: "neutral",
      role: "note",
      ariaLabel: "Archived mooring",
      title: `Archived on ${formatDay(mooring.removedAt.slice(0, 10))}`,
      description: "This mooring is archived and does not show on active maps.",
    });
  } else if (isUnpermittedStatus(mooring.status)) {
    const availabilityActions: StateBannerAction[] = [];
    if (capabilities.permitsEnabled) {
      availabilityActions.push({
        label: "Issue a permit",
        to: `/console/issue?mooring=${encodeURIComponent(mooring.id)}`,
        variant: "primary",
      });
    }
    if (capabilities.waitlistsEnabled) {
      availabilityActions.push({
        label: "Offer",
        to: "/console/permits?tab=waitlists",
        variant: capabilities.permitsEnabled ? "secondary" : "primary",
      });
    }
    banners.push({
      id: "mooring-available",
      tone: "action",
      role: "note",
      ariaLabel: "Mooring availability",
      glyphState: "open",
      title: mooring.status === "available" ? "Available for a permit" : "No active permit",
      description: "This mooring has no active permit. Issue a permit or offer it from the waitlist.",
      actions: availabilityActions,
    });
  }

  const inspectionDisplay = inspectionSummary
    ? inspectionSummaryDisplay(inspectionSummary)
    : null;
  const nextInspectionDueText = inspectionDisplay
    ? inspectionDisplay.nextDueText
    : inspectionsStatus === "loading"
      ? "Loading…"
      : "—";

  const facts: FactsBoxFact[] = [
    { key: "label", label: "Label:", value: displayLabel, mono: true },
    { key: "coordinates", label: "Coordinates:", value: coordsText, tabular: true },
    { key: "radius", label: "Reserved radius:", value: radiusText, tabular: true },
    ...(capabilities.isTownAdmin
      ? [
          {
            key: "nextInspectionDue",
            label: "Next inspection due:",
            value: nextInspectionDueText,
            tabular: true,
          },
        ]
      : []),
  ];

  const contacts: FactsBoxContact[] | undefined = mooring.ownerUserId
    ? [
        {
          key: "holder",
          label: "Holder",
          text: "View person record",
          kind: "link",
          to: `/console/users/${mooring.ownerUserId}`,
        },
      ]
    : undefined;

  const physicalError = fieldErrors.errors.physicalState;
  const canEditFields = capabilities.isTownAdmin && !mooring.removedAt;
  const photoMode = capabilities.isTownAdmin ? "admin" : "personal";
  const leadPhoto = photos[0] ?? null;

  const statusGlyphs: FactsBoxStatusItem[] = [
    {
      key: "status",
      state: mooringTidelineState(mooring.status),
      label: statusLabel,
    },
    {
      key: "physicalState",
      state: mooringPhysicalTidelineState(mooring.physicalState),
      label: `Physical: ${physicalLabel}`,
    },
    ...(capabilities.isTownAdmin && inspectionDisplay
      ? [
          {
            key: "inspection",
            state: inspectionDisplay.state,
            label: inspectionDisplay.label,
          },
        ]
      : []),
  ];

  return (
    <DetailsLayout
      backLink={backLink}
      actions={
        <Link
          to={openMapTo}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-transparent bg-tideline-magenta px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none"
        >
          Open map
        </Link>
      }
      banner={
        <StateBannerGroup
          includeSupportBanner
          items={banners}
          capabilities={capabilities}
        />
      }
      factsBox={
        <FactsBox
          ariaLabel="Mooring overview"
          title={displayLabel}
          subtitle={mooring.useClass?.trim() || undefined}
          photo={
            leadPhoto ? (
              <button
                type="button"
                aria-label={`Open mooring photo${leadPhoto.caption ? `: ${leadPhoto.caption}` : ""}`}
                className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta"
                onClick={(event) =>
                  void photoController.current?.openPhoto(leadPhoto.id, event.currentTarget)
                }
              >
                <img
                  src={mooringPhotoUrl(photoMode, id, leadPhoto.id, "thumb")}
                  alt={leadPhoto.caption || `Photo of ${displayLabel}`}
                  className="h-40 w-40 shrink-0 rounded-lg border border-tideline-line bg-tideline-fog object-cover"
                />
              </button>
            ) : (
              <div
                role="img"
                aria-label={`No photo of ${displayLabel}`}
                className="flex h-40 w-40 shrink-0 items-center justify-center rounded-lg border border-tideline-line bg-tideline-deep text-tideline-muted"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-10 w-10"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
              </div>
            )
          }
          photoAction={
            canEditFields ? (
              <button
                ref={addPhotosButton}
                type="button"
                aria-haspopup="dialog"
                onClick={(event) => photoController.current?.openUpload(event.currentTarget)}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent bg-tideline-magenta px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none"
              >
                + Add photos
              </button>
            ) : undefined
          }
          facts={facts}
          contacts={contacts}
          statusGlyphs={statusGlyphs}
          headerActions={
            canEditFields && inspectionFormMode?.kind !== "create" ? (
              <button
                type="button"
                onClick={() => setInspectionFormMode({ kind: "create" })}
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-transparent bg-tideline-magenta px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none"
              >
                Log inspection
              </button>
            ) : undefined
          }
          summarySlot={
            capabilities.isTownAdmin && inspectionsStatus === "error" ? (
              <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-red-700">
                <span>Inspection status unavailable.</span>
                <button
                  type="button"
                  onClick={() => void loadInspections()}
                  className="inline-flex min-h-9 items-center rounded-md border border-tideline-line bg-tideline-paper px-2.5 py-1 text-xs font-medium text-tideline-abyss hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta"
                >
                  Retry
                </button>
              </div>
            ) : undefined
          }
        />
      }
      left={
        <DetailsCard title="Mooring details">
          {capabilities.isTownAdmin && (
            <div className="mb-3 border-b border-tideline-line pb-3">
              <label
                htmlFor="mooring-physical-state"
                className="block text-xs font-medium text-tideline-slate"
              >
                Physical state
              </label>
              <select
                id="mooring-physical-state"
                disabled={Boolean(mooring.removedAt)}
                aria-invalid={Boolean(physicalError)}
                className={`mt-1.5 min-h-11 w-full rounded-lg border ${physicalError ? "border-red-400" : "border-tideline-line"} bg-tideline-paper px-3 py-2 text-sm font-medium text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50`}
                value={physicalStateDraft}
                onChange={(e) => {
                  const next = normalizePhysicalState(e.target.value);
                  setPhysicalStateDraft(next);
                  physicalStateDraftRef.current = next;
                  fieldErrors.clearField("physicalState");
                  void physicalStateAutosave.saveNow();
                }}
              >
                {MOORING_PHYSICAL_STATE_OPTIONS.map((ps) => (
                  <option key={ps} value={ps}>
                    {MOORING_PHYSICAL_STATE_LABELS[ps]}
                  </option>
                ))}
              </select>
              <FieldError msg={physicalError} />
              <div className="mt-1.5">
                <SaveStatus
                  status={physicalStateAutosave.status}
                  error={physicalStateAutosave.error}
                  onRetry={() => void physicalStateAutosave.retry()}
                />
              </div>
            </div>
          )}

          <dl className="space-y-2.5 text-sm">
            {!capabilities.isTownAdmin && (
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-tideline-muted">Physical state</dt>
                <dd className="font-medium text-tideline-abyss">{physicalLabel}</dd>
              </div>
            )}
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Permit status</dt>
              <dd className="font-medium text-tideline-abyss">{statusLabel}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Coordinates</dt>
              <dd className="tideline-tabular font-medium text-tideline-abyss">{coordsText}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Reserved radius</dt>
              <dd className="tideline-tabular font-medium text-tideline-abyss">{radiusText}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Rated capacity</dt>
              <dd className="tideline-tabular font-medium text-tideline-abyss">
                {mooring.ratedCapacityFt != null ? `${mooring.ratedCapacityFt} ft` : "—"}
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Use class</dt>
              <dd className="font-medium text-tideline-abyss">{mooring.useClass?.trim() || "—"}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Season</dt>
              <dd className="font-medium text-tideline-abyss">{mooring.season?.trim() || "—"}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Transient use</dt>
              <dd className="font-medium text-tideline-abyss">
                {mooring.transientUse === true ? "Yes" : mooring.transientUse === false ? "No" : "—"}
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Mooring ID</dt>
              <dd className="tideline-mono text-xs font-medium text-tideline-slate break-all">
                {mooring.id}
              </dd>
            </div>
          </dl>
        </DetailsCard>
      }
      right={
        <>
          <MooringFields
            mooring={mooring}
            canEdit={canEditFields}
            onSaved={(nextFieldValues) => {
              setMooring((prev) => (prev ? { ...prev, fieldValues: nextFieldValues } : prev));
              void refetchMap();
              setFeedRevision((n) => n + 1);
            }}
          />
          <MooringPhotos
            mooringId={id}
            mode={photoMode}
            readOnly={!canEditFields}
            showAddButton={false}
            controllerRef={photoController}
            returnFocusRef={addPhotosButton}
            onPhotosLoaded={setPhotos}
            onChanged={() => {
              setFeedRevision((n) => n + 1);
            }}
          />
          {capabilities.isTownAdmin && (
            <Logbook
              key={id}
              scope={{ kind: "mooring", id }}
              refreshKey={feedRevision || undefined}
              showPeople={false}
              before={
                inspectionFormMode ? (
                  <div className="mb-4">
                    <InspectionForm
                      key={
                        inspectionFormMode.kind === "correct"
                          ? `correct-${inspectionFormMode.inspection.id}`
                          : "create"
                      }
                      mooringId={id}
                      mode={inspectionFormMode.kind}
                      initialInspection={
                        inspectionFormMode.kind === "correct"
                          ? inspectionFormMode.inspection
                          : undefined
                      }
                      onSaved={(record) => {
                        const priorId =
                          inspectionFormMode.kind === "correct"
                            ? inspectionFormMode.inspection.id
                            : null;
                        setInspectionSummary(record.summary);
                        setInspections((prev) => {
                          const updated = prev.map((item) =>
                            priorId && item.id === priorId
                              ? {
                                  ...item,
                                  supersededAt: record.inspection.createdAt,
                                  supersededById: record.inspection.id,
                                }
                              : item,
                          );
                          return [
                            record.inspection,
                            ...updated.filter((item) => item.id !== record.inspection.id),
                          ];
                        });
                        setInspectionFormMode(null);
                        setFeedRevision((n) => n + 1);
                        void loadInspections();
                      }}
                      onCancel={() => setInspectionFormMode(null)}
                    />
                  </div>
                ) : undefined
              }
              renderItems={(items, filters) => (
                <MooringLogbookHistory
                  mooringId={id}
                  inspections={inspections}
                  inspectionsStatus={inspectionsStatus}
                  onRetryInspections={() => void loadInspections()}
                  activities={items}
                  filters={filters}
                  isTownAdmin={capabilities.isTownAdmin}
                  canCorrect={canEditFields}
                  correctingId={
                    inspectionFormMode?.kind === "correct"
                      ? inspectionFormMode.inspection.id
                      : null
                  }
                  onCorrect={(inspection) =>
                    setInspectionFormMode({ kind: "correct", inspection })
                  }
                />
              )}
            />
          )}
        </>
      }
    />
  );
}
