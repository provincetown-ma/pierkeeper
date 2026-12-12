import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { money } from "../lib/format";
import type { HMRecord } from "../lib/records";
import { StatusBadge, PermitStatusBadge } from "../pages/MyApplications";
import { StateGlyph, type TidelineState } from "../tideline/StateGlyph";
import { TIDELINE_COLORS } from "../tideline/tokens";

// What a record's charges amount to, as one badge. Four of the five states have a zero
// balance, so the badge reads paymentState and never the balance alone.
const PAYMENT_BADGE: Record<
  string,
  { state: TidelineState; label: (cents: number) => string; cls: string; tabular?: boolean }
> = {
  unbilled: {
    state: "open",
    label: () => "Not billed",
    cls: "border border-tideline-line bg-tideline-fog",
  },
  open: {
    state: "lapses_soon",
    label: (c) => `${money(c)} due`,
    cls: "border border-tideline-magenta/30 bg-tideline-magenta/10",
    tabular: true,
  },
  paid: {
    state: "held",
    label: () => "Paid",
    cls: "border border-tideline-line bg-tideline-paper",
  },
  refunded: {
    state: "in_grace",
    label: () => "Refunded",
    cls: "border border-tideline-line bg-tideline-fog",
  },
  void: {
    state: "open",
    label: () => "Cancelled",
    cls: "border border-tideline-line bg-tideline-fog",
  },
};

export function PaymentBadge({ state, balanceCents }: { state?: string; balanceCents: number }) {
  if (!state) return null;
  const b = PAYMENT_BADGE[state] ?? PAYMENT_BADGE.unbilled;
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${b.cls}`}>
      <StateGlyph
        state={b.state}
        label={b.label(balanceCents)}
        size="sm"
        className={b.tabular ? "tideline-tabular" : undefined}
      />
    </span>
  );
}

// RecordCard is the ONE card for a permit record at every stage: an application in review,
// an approved permit, a rejected or revoked one. The admin console (queue, Permits tab) and the
// person's own My permits page both render it, so a record looks the same everywhere.
//   mode "admin"    — the heading is the person (unless titleKind="type"); admin badges show.
//   mode "personal" — the person is the reader, so the heading is the permit type.
// The whole card links to the record's page (a stretched link covers it). `actions` and
// `footer` sit above that link, so buttons, inputs and a thread act without navigating;
// `children` adds read-only details below the next step.
export function RecordCard({
  record,
  brand = TIDELINE_COLORS.magenta,
  mode = "admin",
  titleKind,
  needsAction = false,
  actions,
  footer,
  children,
}: {
  record: HMRecord;
  brand?: string;
  mode?: "admin" | "personal";
  titleKind?: "person" | "type";
  needsAction?: boolean;
  actions?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const r = record;
  const pendingNumber = r.statusKind === "permit" && r.status === "active" && !r.permitNumber;
  const personal = mode === "personal";
  const typeFirst = (titleKind ?? (personal ? "type" : "person")) === "type";
  const facts: { key: string; node: ReactNode }[] = [];
  if (!typeFirst && r.typeName) {
    facts.push({ key: "type", node: r.typeName });
  }
  if (r.reference) {
    facts.push({ key: "ref", node: <span className="tideline-mono">{r.reference}</span> });
  }
  if (r.permitNumber) {
    facts.push({
      key: "permit",
      node: <span className="tideline-mono">{`Permit #${r.permitNumber}`}</span>,
    });
  } else if (typeFirst && pendingNumber) {
    facts.push({ key: "permit-pending", node: "Permit # pending" });
  }
  if (r.period) {
    facts.push({ key: "period", node: <span className="tideline-tabular">{r.period}</span> });
  }
  if (r.spotLabel) {
    facts.push({ key: "spot", node: <span className="tideline-mono">{r.spotLabel}</span> });
  }
  const name = typeFirst ? r.typeName : r.who;
  const useMagentaHighlight = needsAction && brand.toLowerCase() === TIDELINE_COLORS.magenta.toLowerCase();
  const cardBorder = useMagentaHighlight
    ? "border-tideline-magenta/40 border-l-[3px] border-l-tideline-magenta"
    : "border-tideline-line";

  return (
    <li className={`relative rounded-xl border ${cardBorder} bg-tideline-paper p-4 shadow-xs transition-colors hover:border-tideline-slate/40 hover:shadow-sm motion-reduce:transition-none`}>
      <Link
        to={r.href}
        aria-label={`Open ${r.typeName} ${r.permitNumber || r.reference || ""}${typeFirst ? "" : ` for ${r.who}`}`.replace(/\s+/g, " ").trim()}
        className="absolute inset-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta"
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={typeFirst ? "text-base font-semibold text-tideline-abyss" : "font-medium text-tideline-abyss"}>{name}</div>
          {facts.length > 0 && (
            <div className={typeFirst ? "mt-0.5 text-sm text-tideline-slate" : "text-xs text-tideline-muted"}>
              {facts.map((fact, idx) => (
                <Fragment key={fact.key}>
                  {idx > 0 && <span aria-hidden="true"> · </span>}
                  {fact.node}
                </Fragment>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {r.statusKind === "permit" ? <PermitStatusBadge status={r.status} /> : <StatusBadge status={r.status} />}
          {pendingNumber && !personal && (
            <span className="inline-flex items-center rounded-full border border-tideline-magenta/30 bg-tideline-magenta/10 px-2 py-0.5 text-xs font-medium">
              <StateGlyph state="asked_for" label="Pending #" size="sm" />
            </span>
          )}
          {r.conditional && (
            <span className="inline-flex items-center rounded-full border border-tideline-magenta/30 bg-tideline-magenta/10 px-2 py-0.5 text-xs font-medium">
              <StateGlyph state="asked_for" label="Conditional" size="sm" />
            </span>
          )}
          <PaymentBadge state={r.paymentState} balanceCents={r.balanceCents} />
        </div>
      </div>

      <FeeLine record={r} />

      {r.next && (
        <div
          className={`mt-2 text-sm font-medium ${
            useMagentaHighlight ? "text-tideline-magenta" : needsAction ? "" : "text-tideline-slate"
          }`}
          style={needsAction && !useMagentaHighlight ? { color: brand } : undefined}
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
  return <div className="mt-1 tideline-tabular text-sm text-tideline-slate">{parts.join(" · ")}</div>;
}
