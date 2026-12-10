import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { FormShell } from "../ui/FormShell";
import {
  VesselCard,
  canLinkTenderTarget,
  formatTenderDates,
  tenderSourceLabel,
  verifiedVesselRoles,
  type VesselLike,
  type VesselRoleEntry,
  type VesselTenderLink,
  type VesselTenderLinkSourceKind,
  type VesselTenderLinks,
} from "../people/VesselCard";
import { vesselPagePath, type VesselMode } from "../vessels/photoUrl";
import { DetailsCard } from "./DetailsLayout";
import { StateGlyph } from "./StateGlyph";

type Vessel = components["schemas"]["Vessel"];
type AdminVessel = components["schemas"]["AdminVessel"];
type Policy = components["schemas"]["InsurancePolicy"];

export type VesselsBoxVessel = VesselLike & {
  insurancePolicyId?: string | null;
  insurance?: Policy | null;
};

export type VesselsBoxProps = (
  | {
      /** Person page mode: flat list of VesselCards with roles and optional admin tender links. */
      vessels: readonly VesselsBoxVessel[];
      vessel?: undefined;
      policies?: readonly Policy[];
      emptyMessage?: string;
      onHeroChanged?: () => void;
    }
  | {
      /** Vessel page mode: one vessel's verified roles and (in admin mode) tender links. */
      vessel: Vessel | AdminVessel;
      vessels?: undefined;
      policies?: undefined;
      emptyMessage?: string;
      onHeroChanged?: undefined;
    }
) & {
  mode: VesselMode;
  title?: string;
  headingId?: string;
  action?: ReactNode;
  onChanged?: () => void;
  /** Set true when mounted inside an outer <form> so FormShell renders a <div>. */
  embedded?: boolean;
  /** Optional explicit allowlist of accessible vessel IDs in this municipality. */
  accessibleVesselIds?: ReadonlySet<string>;
  /** Optional explicit denylist of inaccessible target vessel IDs. */
  inaccessibleVesselIds?: ReadonlySet<string>;
  className?: string;
};

const SOURCE_OPTIONS: readonly { value: VesselTenderLinkSourceKind; label: string }[] = [
  { value: "staff_entry", label: "Staff entry" },
  { value: "application", label: "Application" },
  { value: "document_evidence", label: "Document evidence" },
  { value: "import_migration", label: "Import migration" },
  { value: "self_service", label: "Self-service" },
];

const PRIMARY_BTN_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg bg-tideline-magenta px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50 sm:min-h-10 motion-reduce:transition-none";

const SECONDARY_BTN_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3 py-1.5 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50 sm:min-h-9 motion-reduce:transition-none";

const INPUT_CLASS =
  "min-h-11 w-full rounded-lg border bg-tideline-paper px-3 py-2 text-sm text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-10";

const TARGET_LINK_CLASS =
  "inline-flex min-h-11 items-center rounded-xs font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-3 transition-colors hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-0 motion-reduce:transition-none";

function vesselOptionLabel(v: AdminVessel): string {
  const owner = v.ownerName || v.ownerEmail;
  const base = `${v.name} (${v.typeName} · ${v.lengthFt} ft)`;
  return owner ? `${base} — ${owner}` : base;
}

function fieldInputBorder(hasError: boolean): string {
  return hasError ? "border-tideline-magenta" : "border-tideline-line";
}

function RoleBadgesRow({
  roles,
  mode,
}: {
  roles: readonly VesselRoleEntry[];
  mode: VesselMode;
}) {
  if (!roles.length) return null;
  return (
    <div className="space-y-1.5" aria-label="Verified vessel roles">
      <div className="text-xs font-semibold uppercase tracking-wide text-tideline-muted">
        Verified roles
      </div>
      <ul className="flex flex-wrap gap-2">
        {roles.map((entry) => {
          const personText = entry.displayName || entry.email;
          return (
            <li
              key={`${entry.role}:${entry.identityId}`}
              className="inline-flex min-h-9 flex-wrap items-center gap-2 rounded-lg border border-tideline-line bg-tideline-deep px-2.5 py-1 text-xs"
            >
              <span className="inline-flex items-center rounded-full border border-tideline-line bg-tideline-paper px-2 py-0.5 font-medium text-tideline-abyss">
                {entry.role}
              </span>
              {personText &&
                (mode === "admin" && entry.userId ? (
                  <Link
                    to={`/console/users/${entry.userId}`}
                    className={TARGET_LINK_CLASS}
                  >
                    {personText}
                  </Link>
                ) : (
                  <span className="text-tideline-slate">{personText}</span>
                ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Shared Tideline VesselsBox for Person Details and Vessel Details.
 * Renders verified Manager/Associate role badges (never Owner) and, in admin mode,
 * reads/creates/ends #209 vessel tender links inside FormShell without nested forms.
 */
export function VesselsBox(props: VesselsBoxProps) {
  const {
    mode,
    title,
    headingId,
    action,
    onChanged,
    embedded = false,
    accessibleVesselIds,
    inaccessibleVesselIds,
    className,
  } = props;
  const asAdmin = mode === "admin";
  const flash = useFlash();
  const baseId = useId();
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const addFormRef = useRef<HTMLDivElement>(null);
  const endDateRef = useRef<HTMLInputElement>(null);
  const restoreAddFocus = useRef(false);

  const isSingleVessel = Boolean(props.vessel);
  const singleVessel = props.vessel;
  const vesselList = props.vessels;
  const policies = props.policies;

  const targetVesselIds = useMemo(() => {
    if (singleVessel) return [singleVessel.id];
    return (vesselList ?? []).map((v) => v.id);
  }, [singleVessel, vesselList]);

  const targetIdsKey = targetVesselIds.join(",");

  const [linksByVessel, setLinksByVessel] = useState<
    Record<string, VesselTenderLinks>
  >({});
  const [linksLoading, setLinksLoading] = useState(false);
  const [linksError, setLinksError] = useState(false);
  const loadVersion = useRef(0);

  // Picker state for + Link tender
  const [adding, setAdding] = useState(false);
  const [availableVessels, setAvailableVessels] = useState<AdminVessel[] | null>(
    null,
  );
  const [availableLoading, setAvailableLoading] = useState(false);
  const [availableError, setAvailableError] = useState(false);
  const [selectedParentId, setSelectedParentId] = useState("");
  const [tenderVesselId, setTenderVesselId] = useState("");
  const [startAt, setStartAt] = useState("");
  const [sourceKind, setSourceKind] =
    useState<VesselTenderLinkSourceKind>("staff_entry");
  const [sourceRef, setSourceRef] = useState("");
  const [savingCreate, setSavingCreate] = useState(false);
  const [createFormError, setCreateFormError] = useState<string | null>(null);
  const createErrors = useFormErrors();

  // Inline end-link confirmation state
  const [endingTarget, setEndingTarget] = useState<{
    vesselId: string;
    link: VesselTenderLink;
  } | null>(null);
  const [endAt, setEndAt] = useState("");
  const [savingEnd, setSavingEnd] = useState(false);
  const [endFormError, setEndFormError] = useState<string | null>(null);
  const endErrors = useFormErrors();

  const effectiveAccessibleIds = useMemo(() => {
    if (accessibleVesselIds) return accessibleVesselIds;
    if (availableVessels) return new Set(availableVessels.map((v) => v.id));
    return undefined;
  }, [accessibleVesselIds, availableVessels]);

  const fetchTenderLinks = useCallback(async () => {
    if (!asAdmin || targetVesselIds.length === 0) {
      setLinksByVessel({});
      setLinksLoading(false);
      setLinksError(false);
      return;
    }
    const version = ++loadVersion.current;
    setLinksLoading(true);
    setLinksError(false);
    try {
      const results = await Promise.all(
        targetVesselIds.map((vid) =>
          api.GET("/admin/vessels/{id}/tender-links", {
            params: { path: { id: vid }, query: { status: "all" } },
          }),
        ),
      );
      if (version !== loadVersion.current) return;
      const next: Record<string, VesselTenderLinks> = {};
      let anyFailed = false;
      for (let i = 0; i < targetVesselIds.length; i++) {
        const vid = targetVesselIds[i];
        const res = results[i];
        if (res.response.ok && res.data) {
          next[vid] = res.data;
        } else if (res.response.status === 404) {
          next[vid] = { vesselId: vid, tenders: [], parentVessels: [] };
        } else {
          anyFailed = true;
        }
      }
      setLinksByVessel(next);
      setLinksError(anyFailed);
      setLinksLoading(false);
    } catch {
      if (version !== loadVersion.current) return;
      setLinksError(true);
      setLinksLoading(false);
    }
  }, [asAdmin, targetIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void fetchTenderLinks();
    return () => {
      ++loadVersion.current;
    };
  }, [fetchTenderLinks]);

  const loadAvailableVessels = useCallback(async () => {
    if (!asAdmin) return;
    setAvailableLoading(true);
    setAvailableError(false);
    try {
      const res = await api.GET("/admin/vessels");
      if (res.response.ok && res.data) {
        setAvailableVessels(res.data);
      } else {
        setAvailableError(true);
      }
    } catch {
      setAvailableError(true);
    } finally {
      setAvailableLoading(false);
    }
  }, [asAdmin]);

  function openAddForm() {
    const defaultParent = singleVessel?.id ?? vesselList?.[0]?.id ?? "";
    setSelectedParentId(defaultParent);
    setTenderVesselId("");
    setStartAt("");
    setSourceKind("staff_entry");
    setSourceRef("");
    setCreateFormError(null);
    createErrors.clearAll();
    restoreAddFocus.current = false;
    setAdding(true);
    if (!availableVessels && !availableLoading) {
      void loadAvailableVessels();
    }
  }

  function closeAddForm() {
    restoreAddFocus.current = true;
    setAdding(false);
    setCreateFormError(null);
    createErrors.clearAll();
  }

  useEffect(() => {
    if (adding) {
      addFormRef.current?.focus();
    } else if (restoreAddFocus.current) {
      restoreAddFocus.current = false;
      addTriggerRef.current?.focus();
    }
  }, [adding]);

  useEffect(() => {
    if (endingTarget) {
      endDateRef.current?.focus();
    }
  }, [endingTarget]);

  async function handleCreateSubmit(e?: FormEvent) {
    e?.preventDefault();
    if (!asAdmin || savingCreate) return;
    const parentId = singleVessel?.id ?? selectedParentId;
    if (!parentId) {
      createErrors.setFieldError("id", "Choose a parent vessel.");
      return;
    }
    if (!tenderVesselId) {
      createErrors.setFieldError("tenderVesselId", "Choose a tender vessel.");
      return;
    }
    setSavingCreate(true);
    setCreateFormError(null);
    createErrors.clearAll();
    try {
      const res = await api.POST("/admin/vessels/{id}/tender-links", {
        params: { path: { id: parentId } },
        body: {
          tenderVesselId,
          startAt: startAt || undefined,
          sourceKind,
          sourceRef: sourceRef.trim() ? sourceRef.trim() : undefined,
        },
      });
      if (!res.response.ok) {
        const msg = serverMessage(res.error) ?? "Could not link tender.";
        const field = serverField(res.error);
        const knownCreateFields = new Set([
          "id",
          "tenderVesselId",
          "startAt",
          "sourceKind",
          "sourceRef",
        ]);
        if (field && knownCreateFields.has(field)) {
          createErrors.setFieldError(field, msg);
        } else {
          setCreateFormError(msg);
        }
        return;
      }
      setAdding(false);
      setTenderVesselId("");
      setStartAt("");
      setSourceRef("");
      flash.success("Tender linked.");
      await fetchTenderLinks();
      onChanged?.();
    } catch {
      setCreateFormError("Could not link tender.");
    } finally {
      setSavingCreate(false);
    }
  }

  function openEndForm(vesselId: string, link: VesselTenderLink) {
    setEndingTarget({ vesselId, link });
    setEndAt("");
    setEndFormError(null);
    endErrors.clearAll();
  }

  function closeEndForm() {
    setEndingTarget(null);
    setEndAt("");
    setEndFormError(null);
    endErrors.clearAll();
  }

  async function handleEndSubmit(e?: FormEvent) {
    e?.preventDefault();
    if (!asAdmin || !endingTarget || savingEnd) return;
    setSavingEnd(true);
    setEndFormError(null);
    endErrors.clearAll();
    try {
      const res = await api.POST(
        "/admin/vessels/{id}/tender-links/{linkId}/end",
        {
          params: {
            path: { id: endingTarget.vesselId, linkId: endingTarget.link.id },
          },
          body: endAt ? { endAt } : {},
        },
      );
      if (!res.response.ok) {
        const msg = serverMessage(res.error) ?? "Could not end tender link.";
        const field = serverField(res.error);
        if (field === "endAt") {
          endErrors.setFieldError(field, msg);
        } else {
          setEndFormError(msg);
        }
        return;
      }
      closeEndForm();
      flash.success("Tender link ended.");
      await fetchTenderLinks();
      onChanged?.();
    } catch {
      setEndFormError("Could not end tender link.");
    } finally {
      setSavingEnd(false);
    }
  }

  function handleFormKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.stopPropagation();
      if (endingTarget) closeEndForm();
      else if (adding) closeAddForm();
    }
  }

  const activeParentId = singleVessel?.id ?? selectedParentId;
  const pickerCandidates = useMemo(
    () =>
      (availableVessels ?? []).filter(
        (cand) => cand.id !== activeParentId && !cand.removedAt,
      ),
    [activeParentId, availableVessels],
  );

  const linkTenderForm = adding && asAdmin && (
    <div
      ref={addFormRef}
      tabIndex={-1}
      onKeyDown={handleFormKeyDown}
      className="rounded-xl border border-tideline-line bg-tideline-deep p-3.5 focus:outline-none"
    >
      <FormShell
        embedded={embedded}
        onSubmit={handleCreateSubmit}
        className="space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-tideline-muted">
            Link tender
          </h3>
          <button
            type="button"
            onClick={closeAddForm}
            className={SECONDARY_BTN_CLASS}
          >
            Cancel
          </button>
        </div>

        {createFormError && (
          <p role="alert" className="text-xs font-medium text-tideline-magenta">
            {createFormError}
          </p>
        )}

        {!singleVessel && (vesselList?.length ?? 0) > 1 && (
          <div className="space-y-1">
            <label
              htmlFor={`${baseId}-parent-vessel`}
              className="block text-xs font-medium text-tideline-slate"
            >
              Parent vessel
            </label>
            <select
              id={`${baseId}-parent-vessel`}
              value={selectedParentId}
              onChange={(e) => {
                setSelectedParentId(e.target.value);
                createErrors.clearField("id");
                if (tenderVesselId === e.target.value) setTenderVesselId("");
              }}
              aria-invalid={Boolean(createErrors.errors.id)}
              aria-describedby={
                createErrors.errors.id ? `${baseId}-parent-error` : undefined
              }
              className={`${INPUT_CLASS} ${fieldInputBorder(Boolean(createErrors.errors.id))}`}
            >
              {(vesselList ?? []).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.typeName} · {v.lengthFt} ft)
                </option>
              ))}
            </select>
            {createErrors.errors.id && (
              <p
                id={`${baseId}-parent-error`}
                role="alert"
                className="text-xs text-tideline-magenta"
              >
                {createErrors.errors.id}
              </p>
            )}
          </div>
        )}

        {availableLoading ? (
          <p role="status" className="text-xs text-tideline-slate">
            Loading vessels…
          </p>
        ) : availableError ? (
          <div role="alert" className="space-y-2 text-xs text-tideline-abyss">
            <p>Vessels could not be loaded.</p>
            <button
              type="button"
              onClick={() => void loadAvailableVessels()}
              className={SECONDARY_BTN_CLASS}
            >
              Retry vessels
            </button>
          </div>
        ) : (
          <div className="space-y-1">
            <label
              htmlFor={`${baseId}-tender-vessel`}
              className="block text-xs font-medium text-tideline-slate"
            >
              Tender vessel
            </label>
            <select
              id={`${baseId}-tender-vessel`}
              value={tenderVesselId}
              onChange={(e) => {
                setTenderVesselId(e.target.value);
                createErrors.clearField("tenderVesselId");
              }}
              aria-invalid={Boolean(createErrors.errors.tenderVesselId)}
              aria-describedby={
                createErrors.errors.tenderVesselId
                  ? `${baseId}-tender-error`
                  : undefined
              }
              className={`${INPUT_CLASS} ${fieldInputBorder(Boolean(createErrors.errors.tenderVesselId))}`}
            >
              <option value="">Choose a tender vessel…</option>
              {pickerCandidates.map((cand) => (
                <option key={cand.id} value={cand.id}>
                  {vesselOptionLabel(cand)}
                </option>
              ))}
            </select>
            {createErrors.errors.tenderVesselId && (
              <p
                id={`${baseId}-tender-error`}
                role="alert"
                className="text-xs text-tideline-magenta"
              >
                {createErrors.errors.tenderVesselId}
              </p>
            )}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label
              htmlFor={`${baseId}-start-at`}
              className="block text-xs font-medium text-tideline-slate"
            >
              Start date
            </label>
            <input
              id={`${baseId}-start-at`}
              type="date"
              value={startAt}
              onChange={(e) => {
                setStartAt(e.target.value);
                createErrors.clearField("startAt");
              }}
              aria-invalid={Boolean(createErrors.errors.startAt)}
              aria-describedby={
                createErrors.errors.startAt ? `${baseId}-start-error` : undefined
              }
              className={`${INPUT_CLASS} tideline-tabular ${fieldInputBorder(Boolean(createErrors.errors.startAt))}`}
            />
            {createErrors.errors.startAt && (
              <p
                id={`${baseId}-start-error`}
                role="alert"
                className="text-xs text-tideline-magenta"
              >
                {createErrors.errors.startAt}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label
              htmlFor={`${baseId}-source-kind`}
              className="block text-xs font-medium text-tideline-slate"
            >
              Source
            </label>
            <select
              id={`${baseId}-source-kind`}
              value={sourceKind}
              onChange={(e) => {
                setSourceKind(e.target.value as VesselTenderLinkSourceKind);
                createErrors.clearField("sourceKind");
              }}
              aria-invalid={Boolean(createErrors.errors.sourceKind)}
              aria-describedby={
                createErrors.errors.sourceKind
                  ? `${baseId}-source-error`
                  : undefined
              }
              className={`${INPUT_CLASS} ${fieldInputBorder(Boolean(createErrors.errors.sourceKind))}`}
            >
              {SOURCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {createErrors.errors.sourceKind && (
              <p
                id={`${baseId}-source-error`}
                role="alert"
                className="text-xs text-tideline-magenta"
              >
                {createErrors.errors.sourceKind}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <label
            htmlFor={`${baseId}-source-ref`}
            className="block text-xs font-medium text-tideline-slate"
          >
            Source reference
          </label>
          <input
            id={`${baseId}-source-ref`}
            type="text"
            maxLength={200}
            value={sourceRef}
            onChange={(e) => {
              setSourceRef(e.target.value);
              createErrors.clearField("sourceRef");
            }}
            placeholder="Optional permit or log reference"
            aria-invalid={Boolean(createErrors.errors.sourceRef)}
            aria-describedby={
              createErrors.errors.sourceRef ? `${baseId}-ref-error` : undefined
            }
            className={`${INPUT_CLASS} tideline-mono ${fieldInputBorder(Boolean(createErrors.errors.sourceRef))}`}
          />
          {createErrors.errors.sourceRef && (
            <p
              id={`${baseId}-ref-error`}
              role="alert"
              className="text-xs text-tideline-magenta"
            >
              {createErrors.errors.sourceRef}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type={embedded ? "button" : "submit"}
            onClick={embedded ? () => void handleCreateSubmit() : undefined}
            disabled={savingCreate || availableLoading}
            className={PRIMARY_BTN_CLASS}
          >
            {savingCreate ? "Linking…" : "Link tender"}
          </button>
          <button
            type="button"
            onClick={closeAddForm}
            disabled={savingCreate}
            className={SECONDARY_BTN_CLASS}
          >
            Cancel
          </button>
        </div>
      </FormShell>
    </div>
  );

  const endTenderForm = endingTarget && asAdmin && (
    <div
      onKeyDown={handleFormKeyDown}
      className="rounded-xl border border-tideline-line bg-tideline-deep p-3.5"
    >
      <FormShell
        embedded={embedded}
        onSubmit={handleEndSubmit}
        className="space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-tideline-abyss">
            End tender link: {endingTarget.link.tenderVesselName} →{" "}
            {endingTarget.link.parentVesselName}
          </p>
          <button
            type="button"
            onClick={closeEndForm}
            className={SECONDARY_BTN_CLASS}
          >
            Cancel
          </button>
        </div>

        {endFormError && (
          <p role="alert" className="text-xs font-medium text-tideline-magenta">
            {endFormError}
          </p>
        )}

        <div className="space-y-1">
          <label
            htmlFor={`${baseId}-end-at`}
            className="block text-xs font-medium text-tideline-slate"
          >
            End date
          </label>
          <input
            ref={endDateRef}
            id={`${baseId}-end-at`}
            type="date"
            value={endAt}
            onChange={(e) => {
              setEndAt(e.target.value);
              endErrors.clearField("endAt");
            }}
            aria-invalid={Boolean(endErrors.errors.endAt)}
            aria-describedby={
              endErrors.errors.endAt ? `${baseId}-end-error` : undefined
            }
            className={`${INPUT_CLASS} tideline-tabular ${fieldInputBorder(Boolean(endErrors.errors.endAt))}`}
          />
          {endErrors.errors.endAt && (
            <p
              id={`${baseId}-end-error`}
              role="alert"
              className="text-xs text-tideline-magenta"
            >
              {endErrors.errors.endAt}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type={embedded ? "button" : "submit"}
            onClick={embedded ? () => void handleEndSubmit() : undefined}
            disabled={savingEnd}
            className={PRIMARY_BTN_CLASS}
          >
            {savingEnd ? "Ending…" : "Confirm end"}
          </button>
          <button
            type="button"
            onClick={closeEndForm}
            disabled={savingEnd}
            className={SECONDARY_BTN_CLASS}
          >
            Cancel
          </button>
        </div>
      </FormShell>
    </div>
  );

  const addButton = asAdmin && targetVesselIds.length > 0 && !adding && (
    <button
      ref={addTriggerRef}
      type="button"
      onClick={openAddForm}
      className={SECONDARY_BTN_CLASS}
    >
      + Link tender
    </button>
  );

  // Single-vessel view (VesselPage)
  if (singleVessel) {
    const roles = verifiedVesselRoles(singleVessel.roles);
    const links = linksByVessel[singleVessel.id];
    const tenders = links?.tenders ?? [];
    const parentVessels = links?.parentVessels ?? [];
    const cardTitle = title ?? "Tender links";

    const renderGroup = (
      heading: string,
      items: readonly VesselTenderLink[],
      direction: "tender" | "parent",
    ) => (
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-tideline-muted">
          {heading}
        </h3>
        {items.length === 0 ? (
          <p className="text-xs text-tideline-slate">
            {direction === "tender"
              ? "No linked tenders."
              : "Not linked as a tender to another vessel."}
          </p>
        ) : (
          <ul className="space-y-2" aria-label={heading}>
            {items.map((link) => {
              const targetId =
                direction === "tender"
                  ? link.tenderVesselId
                  : link.parentVesselId;
              const targetName =
                direction === "tender"
                  ? link.tenderVesselName
                  : link.parentVesselName;
              const targetTypeName =
                direction === "tender"
                  ? link.tenderVesselTypeName
                  : link.parentVesselTypeName;
              const targetLengthFt =
                direction === "tender"
                  ? link.tenderVesselLengthFt
                  : link.parentVesselLengthFt;
              const targetRemovedAt =
                direction === "tender"
                  ? link.tenderVesselRemovedAt
                  : link.parentVesselRemovedAt;
              const linkable = canLinkTenderTarget({
                mode,
                active: link.active,
                targetId,
                targetRemovedAt,
                accessibleVesselIds: effectiveAccessibleIds,
                inaccessibleVesselIds,
              });

              return (
                <li
                  key={link.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-tideline-line bg-tideline-deep p-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {linkable ? (
                        <Link
                          to={vesselPagePath("admin", targetId)}
                          className={TARGET_LINK_CLASS}
                        >
                          {targetName || targetTypeName}
                        </Link>
                      ) : (
                        <span className="font-medium text-tideline-abyss">
                          {targetName || targetTypeName}
                        </span>
                      )}
                      <span className="tideline-tabular text-tideline-slate">
                        {targetTypeName} · {targetLengthFt} ft
                      </span>
                      <StateGlyph
                        state={link.active ? "held" : "open"}
                        label={link.active ? "Active" : "Ended"}
                        size="sm"
                      />
                      {targetRemovedAt && (
                        <StateGlyph
                          state="in_grace"
                          label="Removed"
                          size="sm"
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-tideline-muted">
                      <span className="tideline-tabular">
                        {formatTenderDates(link.startAt, link.endAt)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{tenderSourceLabel(link.sourceKind)}</span>
                      {link.sourceRef && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tideline-mono">{link.sourceRef}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {asAdmin && link.active && (
                    <button
                      type="button"
                      onClick={() => openEndForm(singleVessel.id, link)}
                      className={SECONDARY_BTN_CLASS}
                    >
                      End link
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );

    return (
      <DetailsCard
        title={cardTitle}
        headingId={headingId}
        action={action ?? addButton}
        status={
          asAdmin && linksLoading && !links
            ? "loading"
            : asAdmin && linksError && !links
              ? "error"
              : "ready"
        }
        loadingMessage="Loading tender links…"
        errorMessage="Tender links could not be loaded."
        retryLabel="Retry"
        onRetry={() => void fetchTenderLinks()}
        className={className}
      >
        <div className="space-y-4">
          <RoleBadgesRow roles={roles} mode={mode} />
          {linkTenderForm}
          {endTenderForm}
          {asAdmin && (
            <>
              {renderGroup("Tenders", tenders, "tender")}
              {renderGroup("Parent vessels", parentVessels, "parent")}
            </>
          )}
        </div>
      </DetailsCard>
    );
  }

  // List view (PersonPage)
  const list = vesselList ?? [];
  const cardTitle = title ?? "Vessels";
  const headerAction =
    action || addButton ? (
      <div className="flex flex-wrap items-center gap-2">
        {action}
        {addButton}
      </div>
    ) : undefined;

  return (
    <DetailsCard
      title={cardTitle}
      headingId={headingId}
      action={headerAction}
      status={list.length === 0 ? "empty" : "ready"}
      emptyMessage={props.emptyMessage ?? "No vessels."}
      className={className}
    >
      <div className="space-y-3">
        {asAdmin && linksLoading && Object.keys(linksByVessel).length === 0 && (
          <p role="status" className="text-xs text-tideline-slate">
            Loading tender links…
          </p>
        )}
        {asAdmin && linksError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-tideline-line bg-tideline-deep p-3 text-xs text-tideline-abyss"
          >
            <span>Tender links could not be loaded.</span>
            <button
              type="button"
              onClick={() => void fetchTenderLinks()}
              className={SECONDARY_BTN_CLASS}
            >
              Retry
            </button>
          </div>
        )}
        {linkTenderForm}
        {endTenderForm}
        {list.map((v) => {
          const matchedPolicy =
            v.insurance !== undefined
              ? v.insurance
              : v.insurancePolicyId
                ? (policies?.find((pol) => pol.id === v.insurancePolicyId) ??
                    undefined)
                : null;
          return (
            <VesselCard
              key={v.id}
              v={v}
              mode={mode}
              onHeroChanged={asAdmin ? undefined : props.onHeroChanged}
              insurance={matchedPolicy}
              tenderLinks={asAdmin ? linksByVessel[v.id] : undefined}
              accessibleVesselIds={effectiveAccessibleIds}
              inaccessibleVesselIds={inaccessibleVesselIds}
              onEndLink={asAdmin ? (link) => openEndForm(v.id, link) : undefined}
              endingLinkId={savingEnd ? endingTarget?.link.id : null}
            />
          );
        })}
      </div>
    </DetailsCard>
  );
}
