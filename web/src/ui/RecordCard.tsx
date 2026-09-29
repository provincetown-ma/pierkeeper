import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { money } from "../lib/format";
import type { HMRecord } from "../lib/records";
import { StatusBadge, PermitStatusBadge } from "../pages/MyApplications";

// What a record's charges amount to, as one badge. Four of the five states have a zero
// balance, so the badge reads paymentState and never the balance alone.
const PAYMENT_BADGE: Record<string, { label: (cents: number) => string; cls: string }> = {
  unbilled: { label: () => "Not billed", cls: "bg-slate-100 text-slate-600" },
  open: { label: (c) => `${money(c)} due`, cls: "bg-amber-100 text-amber-800" },
  paid: { label: () => "Paid", cls: "bg-green-100 text-green-800" },
  refunded: { label: () => "Refunded", cls: "bg-slate-200 text-slate-700" },
  void: { label: () => "Cancelled", cls: "bg-slate-100 text-slate-500" },
};

export function PaymentBadge({ state, balanceCents }: { state?: string; balanceCents: number }) {
  if (!state) return null;
  const b = PAYMENT_BADGE[state] ?? PAYMENT_BADGE.unbilled;
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${b.cls}`}>{b.label(balanceCents)}</span>;
}

// RecordCard is the ONE card for a permit record at every stage: an application in review,
// an approved permit, a rejected or revoked one. The queue and the Permits tab both render
// it, so a record looks the same wherever the harbormaster meets it. The whole card links
// to the record's one page (a stretched link covers it). `actions` sit above that link, so
// buttons and inputs act without navigating. `children` adds details below the next step.
export function RecordCard({
  record,
  brand,
  needsAction = false,
  actions,
  children,
}: {
  record: HMRecord;
  brand: string;
  needsAction?: boolean;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const r = record;
  const pendingNumber = r.statusKind === "permit" && r.status === "active" && !r.permitNumber;
  return (
    <li className="relative rounded-xl border bg-white p-4 hover:border-slate-300 hover:shadow-sm">
      <Link
        to={r.href}
        aria-label={`Open ${r.typeName} ${r.permitNumber || r.reference || ""} for ${r.who}`.replace(/\s+/g, " ")}
        className="absolute inset-0 rounded-xl"
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium text-slate-800">{r.who}</div>
          <div className="text-xs text-slate-400">
            {r.typeName}
            {r.reference ? ` · ${r.reference}` : ""}
            {r.permitNumber ? ` · Permit #${r.permitNumber}` : ""}
            {r.period ? ` · ${r.period}` : ""}
            {r.spotLabel ? ` · ${r.spotLabel}` : ""}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {r.statusKind === "permit" ? <PermitStatusBadge status={r.status} /> : <StatusBadge status={r.status} />}
          {pendingNumber && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Pending #</span>
          )}
          {r.conditional && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Conditional</span>
          )}
          <PaymentBadge state={r.paymentState} balanceCents={r.balanceCents} />
        </div>
      </div>

      <FeeLine record={r} />

      <div
        className={`mt-2 text-sm font-medium ${needsAction ? "" : "text-slate-600"}`}
        style={needsAction ? { color: brand } : undefined}
      >
        {needsAction ? "Next: " : ""}
        {r.next}
      </div>

      {children}

      {/* The actions row wraps, so an ActionMenu (basis-full) opens on its own line, inside
          the card, and pushes the card taller rather than floating over its neighbors. */}
      {actions && <div className="relative z-10 mt-3 flex flex-wrap items-center gap-2">{actions}</div>}
    </li>
  );
}

// FeeLine states the money at a glance: the permit fee, and for a part-paid permit what is
// paid and what is still due. Before billing it is labeled as an estimate.
function FeeLine({ record: r }: { record: HMRecord }) {
  if (r.feeCents == null) return null;
  const parts = [`${r.feeEstimated ? "Estimated fee" : "Fee"} ${money(r.feeCents)}`];
  if (!r.feeEstimated && r.paidCents > 0 && r.paymentState === "open") {
    parts.push(`${money(r.paidCents)} paid`, `${money(r.balanceCents)} due`);
  }
  return <div className="mt-1 text-sm tabular-nums text-slate-700">{parts.join(" · ")}</div>;
}
