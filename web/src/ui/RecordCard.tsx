import type { ReactNode } from "react";
import { Link } from "react-router";
import { money } from "../lib/format";
import type { HMRecord } from "../lib/records";
import { StatusBadge, PermitStatusBadge } from "../pages/MyApplications";

// What a record's charges amount to, as one badge. Four of the five states have a zero
// balance, so the badge reads paymentState and never the balance alone.
const PAYMENT_BADGE: Record<string, { label: (cents: number) => string; cls: string }> = {
  unbilled: { label: () => "Not billed", cls: "border border-tideline-line bg-tideline-fog text-tideline-slate" },
  open: { label: (c) => `${money(c)} due`, cls: "border border-tideline-magenta/30 bg-tideline-magenta/10 text-tideline-magenta" },
  paid: { label: () => "Paid", cls: "border border-tideline-line bg-tideline-paper text-tideline-abyss" },
  refunded: { label: () => "Refunded", cls: "border border-tideline-line bg-tideline-fog text-tideline-slate" },
  void: { label: () => "Cancelled", cls: "border border-tideline-line bg-tideline-fog text-tideline-muted" },
};

export function PaymentBadge({ state, balanceCents }: { state?: string; balanceCents: number }) {
  if (!state) return null;
  const b = PAYMENT_BADGE[state] ?? PAYMENT_BADGE.unbilled;
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${b.cls}`}>{b.label(balanceCents)}</span>;
}

// RecordCard is the ONE card for a permit record at every stage: an application in review,
// an approved permit, a rejected or revoked one. The admin console (queue, Permits tab) and the
// person's own My permits page both render it, so a record looks the same everywhere.
//   mode "admin"    — the heading is the person; the type and numbers are below it.
//   mode "personal" — the person is the reader, so the heading is the permit type.
// The whole card links to the record's page (a stretched link covers it). `actions` and
// `footer` sit above that link, so buttons, inputs and a thread act without navigating;
// `children` adds read-only details below the next step.
export function RecordCard({
  record,
  brand,
  mode = "admin",
  needsAction = false,
  actions,
  footer,
  children,
}: {
  record: HMRecord;
  brand: string;
  mode?: "admin" | "personal";
  needsAction?: boolean;
  actions?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const r = record;
  const pendingNumber = r.statusKind === "permit" && r.status === "active" && !r.permitNumber;
  const personal = mode === "personal";
  const facts = [
    personal ? null : r.typeName,
    r.reference,
    r.permitNumber ? `Permit #${r.permitNumber}` : personal && pendingNumber ? "Permit # pending" : null,
    r.period,
    r.spotLabel,
  ].filter(Boolean);
  const name = personal ? r.typeName : r.who;
  return (
    <li className="relative rounded-xl border border-tideline-line bg-tideline-paper p-4 shadow-xs hover:border-tideline-slate/40 hover:shadow-sm">
      <Link
        to={r.href}
        aria-label={`Open ${r.typeName} ${r.permitNumber || r.reference || ""}${personal ? "" : ` for ${r.who}`}`.replace(/\s+/g, " ").trim()}
        className="absolute inset-0 rounded-xl"
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={personal ? "text-base font-semibold text-tideline-abyss" : "font-medium text-tideline-abyss"}>{name}</div>
          {facts.length > 0 && <div className={personal ? "tideline-tabular mt-0.5 text-sm text-tideline-slate" : "tideline-tabular text-xs text-tideline-muted"}>{facts.join(" · ")}</div>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {r.statusKind === "permit" ? <PermitStatusBadge status={r.status} /> : <StatusBadge status={r.status} />}
          {pendingNumber && !personal && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Pending #</span>
          )}
          {r.conditional && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Conditional</span>
          )}
          <PaymentBadge state={r.paymentState} balanceCents={r.balanceCents} />
        </div>
      </div>

      <FeeLine record={r} />

      {r.next && (
        <div
          className={`mt-2 text-sm font-medium ${needsAction ? "" : "text-slate-600"}`}
          style={needsAction ? { color: brand } : undefined}
        >
          {needsAction && !personal ? "Next: " : ""}
          {r.next}
        </div>
      )}

      {children}

      {footer && <div className="relative z-10">{footer}</div>}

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
