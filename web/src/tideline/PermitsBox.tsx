import { useEffect, type ReactNode } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { formatDay, formatPeriod } from "../lib/format";
import { queueLane, waitlistRank } from "../lib/queueLane";
import type { HMRecord } from "../lib/records";
import { RecordCard } from "../ui/RecordCard";
import { locationHref } from "../vessels/VesselPermits";
import { DetailsCard } from "./DetailsLayout";
import { useDetailsCapabilities } from "./StateBanner";
import { TIDELINE_COLORS } from "./tokens";

type VesselPermitRecord = components["schemas"]["VesselPermitRecord"];

export interface PermitsBoxItem {
  record: HMRecord;
  needsAction?: boolean;
  locationHref?: string | null;
  locationLabel?: string | null;
}

const PRIMARY_ISSUE_ACTION_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg bg-tideline-magenta px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-10 motion-reduce:transition-none";

const LOCATION_LINK_CLASS =
  "mt-2 inline-flex min-h-11 items-center rounded-xs tideline-mono text-xs font-medium text-tideline-slate underline decoration-tideline-line underline-offset-3 transition-colors hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-0 motion-reduce:transition-none";

function personalNext(
  r: VesselPermitRecord["record"],
): { next: string; needsAction: boolean } {
  if (r.phase === "granted") {
    if (r.status === "active" && r.balanceCents > 0) {
      return { next: "", needsAction: true };
    }
    if (r.status === "active" && r.conditional) {
      return {
        next: "Complete your profile to finalize this permit.",
        needsAction: true,
      };
    }
    if (r.status === "active" && !r.permitNumber) {
      return {
        next: "The harbormaster will assign your permit number.",
        needsAction: false,
      };
    }
    if (r.status === "active") {
      return {
        next: r.periodEnd ? `Valid until ${formatDay(r.periodEnd)}.` : "No expiry.",
        needsAction: false,
      };
    }
    if (r.status === "expired") {
      return {
        next: r.periodEnd ? `Expired ${formatDay(r.periodEnd)}.` : "Expired.",
        needsAction: false,
      };
    }
    if (r.status === "revoked") {
      return { next: "Revoked by the harbormaster.", needsAction: false };
    }
    return { next: "", needsAction: false };
  }

  switch (r.status) {
    case "awaiting_applicant":
      return {
        next: "The harbormaster asked for more information. Reply below.",
        needsAction: true,
      };
    case "proposed":
      return {
        next: "Accept or decline the proposed location.",
        needsAction: true,
      };
    case "offered":
      return {
        next: "A spot is available. Accept or decline it.",
        needsAction: true,
      };
    case "waitlisted": {
      const rank = waitlistRank(r.waitlistPosition, r.waitlistSize);
      return {
        next: `On the waitlist${rank ? ` (${rank})` : ""}.`,
        needsAction: false,
      };
    }
    case "approved":
      return {
        next: "Approved. The harbormaster will issue your permit.",
        needsAction: false,
      };
    case "rejected":
      return { next: "Not approved.", needsAction: false };
    case "withdrawn":
      return { next: "Withdrawn.", needsAction: false };
    default:
      return {
        next: "The harbormaster is reviewing your application.",
        needsAction: false,
      };
  }
}

/**
 * Adapt a VesselPermitRecord into the shared HMRecord shape used by RecordCard and PermitsBox.
 */
export function vesselPermitToHMRecord(
  item: VesselPermitRecord,
  mode: "admin" | "personal",
): PermitsBoxItem {
  const { key, record: r, paymentState } = item;
  const granted = r.phase === "granted";
  const charges = r.charges ?? [];
  const feeCharges = charges.filter(
    (c) => c.kind !== "convenience_fee" && (c.status === "owed" || c.status === "paid"),
  );
  const paidCents = feeCharges
    .filter((c) => c.status === "paid")
    .reduce((sum, c) => sum + c.amountCents, 0);
  const feeCents =
    feeCharges.length > 0
      ? feeCharges.reduce((sum, c) => sum + c.amountCents, 0)
      : (r.estimatedFeeCents ?? null);
  const feeEstimated = feeCharges.length === 0 && r.estimatedFeeCents != null;
  const balanceCents = r.balanceCents ?? 0;

  let lane: HMRecord["lane"] = "done";
  let next = "";
  let needsAction = false;

  if (mode === "admin") {
    const q = queueLane({
      status: granted ? "granted" : r.status,
      permitNumber: r.permitNumber,
      permitStatus: granted ? r.status : null,
      paymentState,
      balanceCents,
      paidCents,
      waitlistPosition: r.waitlistPosition,
      waitlistSize: r.waitlistSize,
    });
    lane = q.lane;
    next = q.next;
    needsAction =
      lane === "action" ||
      paymentState === "open" ||
      balanceCents > 0 ||
      !!r.conditional;
  } else {
    const p = personalNext(r);
    next = p.next;
    needsAction = p.needsAction || paymentState === "open" || balanceCents > 0;
    lane = needsAction ? "action" : granted ? "done" : "waiting";
  }

  const locHref = r.location ? locationHref(r.location) : null;
  const spotLabel =
    r.location && r.location.kind !== "none" ? r.location.label || null : null;

  return {
    record: {
      key,
      href: `${mode === "admin" ? "/console" : ""}/permits/${key}`,
      applicationId: r.applicationId ?? undefined,
      permitId: r.permitId ?? undefined,
      who: r.holderName || r.holderEmail || "—",
      typeName: r.permitTypeName,
      reference: r.reference || undefined,
      permitNumber: r.permitNumber || undefined,
      status: r.status,
      statusKind: granted ? "permit" : "application",
      conditional: !!r.conditional,
      paymentState,
      balanceCents,
      feeCents,
      feeEstimated,
      paidCents,
      paymentFailed: false,
      year:
        (r.periodStart || r.periodEnd || "").slice(0, 4) ||
        (r.reference ? r.reference.slice(0, 4) : null),
      period:
        r.periodStart || r.periodEnd
          ? formatPeriod(r.periodStart, r.periodEnd)
          : undefined,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      spotLabel,
      lane,
      next,
      waitlistPosition: r.waitlistPosition ?? null,
      waitlistSize: r.waitlistSize ?? null,
    },
    needsAction,
    locationHref: locHref,
    locationLabel: r.location?.label || "Open permitted location",
  };
}

export interface PermitsBoxProps {
  items: readonly PermitsBoxItem[];
  totalCount?: number;
  mode: "admin" | "personal";
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  onRefresh?: () => void;
  loadingMessage?: string;
  emptyMessage?: string;
  emptyContent?: ReactNode;
  filteredEmptyMessage?: string;
  errorMessage?: string;
  retryLabel?: string;
  missingOwnerMessage?: string | null;
  issueHref?: string | null;
  headerAction?: ReactNode;
  toolbar?: ReactNode;
  renderExtra?: (item: PermitsBoxItem) => ReactNode;
}

/**
 * Shared Tideline Permits & waitlists card for Person and Vessel details pages.
 */
export function PermitsBox({
  items,
  totalCount = items.length,
  mode,
  loading = false,
  error = false,
  onRetry,
  onRefresh,
  loadingMessage = "Loading permits & waitlists…",
  emptyMessage = "No permits or applications in this municipality.",
  emptyContent,
  filteredEmptyMessage = "No matching permits or waitlists.",
  errorMessage = "Permits and waitlists could not be loaded.",
  retryLabel = "Try again",
  missingOwnerMessage,
  issueHref,
  headerAction,
  toolbar,
  renderExtra,
}: PermitsBoxProps) {
  const capabilities = useDetailsCapabilities();
  const showIssueAction =
    mode === "admin" && capabilities.canIssuePermits && Boolean(issueHref);

  useEffect(() => {
    if (!onRefresh) return;
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) onRefresh();
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, [onRefresh]);

  const cardAction = showIssueAction && issueHref ? (
    <Link to={issueHref} className={PRIMARY_ISSUE_ACTION_CLASS}>
      + Issue a permit
    </Link>
  ) : (
    headerAction
  );

  const cardStatus: "loading" | "error" | "empty" | "ready" = loading
    ? "loading"
    : error
      ? "error"
      : totalCount === 0 && !missingOwnerMessage && !emptyContent
        ? "empty"
        : "ready";

  return (
    <DetailsCard
      title="Permits & waitlists"
      action={cardAction}
      status={cardStatus}
      loadingMessage={loadingMessage}
      emptyMessage={emptyMessage}
      errorMessage={errorMessage}
      retryLabel={retryLabel}
      onRetry={onRetry}
    >
      {missingOwnerMessage && (
        <p
          role="note"
          className="mb-3 rounded-lg border border-tideline-line bg-tideline-fog/60 px-3 py-2 text-sm text-tideline-slate"
        >
          {missingOwnerMessage}
        </p>
      )}
      {totalCount > 0 && toolbar}
      {totalCount === 0 ? (
        emptyContent ?? <p className="text-sm text-tideline-slate">{emptyMessage}</p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-sm text-tideline-slate">{filteredEmptyMessage}</p>
      ) : (
        <ul
          className={toolbar ? "mt-3 space-y-3" : "space-y-3"}
          aria-label="Permits and waitlists"
        >
          {items.map((item) => {
            const { record } = item;
            const rank =
              record.statusKind === "application" &&
              record.status === "offered" &&
              record.waitlistPosition != null
                ? waitlistRank(record.waitlistPosition, record.waitlistSize)
                : null;
            const extra = renderExtra?.(item);
            return (
              <RecordCard
                key={record.key}
                record={record}
                brand={TIDELINE_COLORS.magenta}
                mode={mode}
                titleKind="type"
                needsAction={!!item.needsAction}
                footer={
                  item.locationHref ? (
                    <Link to={item.locationHref} className={LOCATION_LINK_CLASS}>
                      {item.locationLabel || "Open permitted location"}
                    </Link>
                  ) : undefined
                }
              >
                {extra ??
                  (rank ? (
                    <div className="mt-1 tideline-tabular text-xs text-tideline-muted">
                      Waitlist <span className="tideline-mono">{rank}</span>
                    </div>
                  ) : null)}
              </RecordCard>
            );
          })}
        </ul>
      )}
    </DetailsCard>
  );
}
