import type { components } from "@harbor/core";
import { queueLane, queueWaitlist, type QueueLane } from "./queueLane";
import { formatPeriod } from "./format";

type QueueApp = components["schemas"]["QueueApplication"];
type Permit = components["schemas"]["Permit"];

// An HMRecord is ONE permit record as the harbormaster sees it, from application to
// expiry. An application is a permit that is not approved yet: the same record changes
// state, gets a permit number when approved, and carries its payments. The console builds
// every card from this one shape, so the queue and the Permits tab can never disagree.
export type HMRecord = {
  key: string;
  // The record's admin URL: /admin/permits/{permit number, else id}, which always opens the
  // admin record page; a permit with no source application (a pre-0025 backfill) shows its
  // read-only record.
  href: string;
  applicationId?: string;
  permitId?: string;
  who: string;
  holderUserId?: string | null;
  typeName: string;
  reference?: string;
  permitNumber?: string;
  // Display status: the permit's status once granted (active/expired/revoked), else the
  // application's status. statusKind says which badge vocabulary it uses.
  status: string;
  statusKind: "application" | "permit";
  conditional: boolean;
  // undefined = the ledger state is not known for this record (a backfilled permit).
  paymentState?: string;
  balanceCents: number;
  // The permit fee (billed, or estimated before billing) and what has been paid toward it.
  feeCents?: number | null;
  feeEstimated?: boolean;
  paidCents: number;
  // A bank payment on the record failed and its fee is owed again (cleared by a later payment).
  paymentFailed: boolean;
  year: string | null;
  period?: string;
  // The permit's term as YYYY-MM-DD (for the year filter); absent before a grant.
  periodStart?: string | null;
  periodEnd?: string | null;
  spotLabel?: string | null;
  lane: QueueLane;
  next: string;
  waitlistPosition?: number | null;
  waitlistSize?: number | null;
  waitlistedAt?: string | null;
  // The application itself, for queue actions and card details.
  app?: QueueApp;
};

export function buildRecords(apps: QueueApp[], permits: Permit[]): HMRecord[] {
  const permitByApp = new Map<string, Permit>();
  for (const p of permits) if (p.applicationId) permitByApp.set(p.applicationId, p);

  const out: HMRecord[] = apps.map((a) => {
    const p = permitByApp.get(a.id);
    const granted = !!a.permitStatus;
    const { lane, next } = queueLane(a);
    const wl = granted ? null : queueWaitlist(a);
    return {
      key: a.id,
      // The record's admin URL: its permit number once it has one, else the application id.
      // /admin/permits/:key always opens the admin record page, even for the admin's own permit.
      href: `/console/permits/${a.permitNumber || a.id}`,
      applicationId: a.id,
      permitId: p?.id,
      who: a.applicantName || a.applicantEmail,
      holderUserId: p?.holderUserId,
      typeName: a.permitTypeName ?? (a.kind ? "Mooring" : "Permit"),
      reference: a.reference,
      permitNumber: a.permitNumber ?? undefined,
      status: granted ? (a.permitStatus as string) : a.status,
      statusKind: granted ? "permit" : "application",
      conditional: !!p?.conditional,
      paymentState: a.paymentState ?? "unbilled",
      balanceCents: a.balanceCents ?? 0,
      feeCents: a.feeCents,
      feeEstimated: !!a.feeEstimated,
      paidCents: a.paidCents ?? 0,
      paymentFailed: !!a.paymentFailed,
      year: (p && permitYear(p)) || (a.reference ? a.reference.slice(0, 4) : null),
      period: p ? periodLabel(p) : undefined,
      periodStart: p?.periodStart,
      periodEnd: p?.periodEnd,
      spotLabel: p?.spotLabel,
      lane,
      next,
      waitlistPosition: wl?.position ?? null,
      waitlistSize: wl?.size ?? null,
      waitlistedAt: wl?.waitlistedAt ?? null,
      app: a,
    };
  });

  // A permit with no source application still belongs in the registry.
  for (const p of permits) {
    if (p.applicationId) continue;
    const pendingNumber = p.status === "active" && !p.permitNumber;
    out.push({
      key: `permit-${p.id}`,
      href: `/console/permits/${p.permitNumber || p.id}`,
      permitId: p.id,
      who: p.holderName || p.holderEmail || "—",
      holderUserId: p.holderUserId,
      typeName: p.permitTypeName,
      permitNumber: p.permitNumber ?? undefined,
      status: p.status,
      statusKind: "permit",
      conditional: !!p.conditional,
      balanceCents: 0,
      paidCents: 0,
      paymentFailed: false,
      year: permitYear(p),
      period: periodLabel(p),
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      spotLabel: p.spotLabel,
      lane: pendingNumber ? "action" : "done",
      next: pendingNumber ? "Assign a permit number" : "Permit issued",
    });
  }
  return out;
}

function permitYear(p: Permit): string | null {
  const d = p.periodStart || p.periodEnd;
  return d ? d.slice(0, 4) : null;
}

function periodLabel(p: Permit): string | undefined {
  if (!p.periodStart && !p.periodEnd) return undefined;
  return formatPeriod(p.periodStart, p.periodEnd);
}

// The Permits tab's status filter. Each facet names the records it matches.
export const RECORD_FILTERS = [
  { key: "all", label: "All", match: () => true },
  { key: "in_review", label: "In review", match: (r: HMRecord) => r.statusKind === "application" && ["submitted", "under_review", "approved", "awaiting_applicant", "proposed"].includes(r.status) },
  { key: "waitlisted", label: "Waitlisted", match: (r: HMRecord) => r.statusKind === "application" && ["waitlisted", "offered"].includes(r.status) },
  { key: "active", label: "Active", match: (r: HMRecord) => r.statusKind === "permit" && r.status === "active" },
  { key: "pending_number", label: "Pending #", match: (r: HMRecord) => r.statusKind === "permit" && r.status === "active" && !r.permitNumber },
  { key: "payment_required", label: "Payment required", match: (r: HMRecord) => r.paymentState === "open" },
  { key: "payment_failed", label: "Payment failed", match: (r: HMRecord) => r.paymentFailed },
  { key: "conditional", label: "Conditional", match: (r: HMRecord) => r.conditional },
  { key: "expired", label: "Expired", match: (r: HMRecord) => r.statusKind === "permit" && r.status === "expired" },
  { key: "revoked", label: "Revoked", match: (r: HMRecord) => r.statusKind === "permit" && r.status === "revoked" },
  { key: "rejected", label: "Rejected", match: (r: HMRecord) => r.status === "rejected" },
  { key: "withdrawn", label: "Withdrawn", match: (r: HMRecord) => r.status === "withdrawn" },
] as const;

export type RecordFilterKey = (typeof RECORD_FILTERS)[number]["key"];
