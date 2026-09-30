import { useState } from "react";
import { Card } from "../ui/Card";
import { DetailRow, ExpiredBadge } from "../ui/DetailRow";
import { isPast } from "./display";

// The fields every insurance shape shares (the policy, the vessel's linked policy, and the
// policy on a permit record).
export type InsuranceLike = {
  insuredName: string;
  provider?: string | null;
  policyNumber?: string | null;
  effectiveDate?: string | null;
  expiryDate?: string | null;
};

// InsuranceSummary is the read-only detail of one insurance policy.
export function InsuranceSummary({ ins }: { ins: InsuranceLike }) {
  const expired = isPast(ins.expiryDate);
  return (
    <dl className="space-y-1.5 text-sm">
      <DetailRow
        label="Insured name"
        value={
          <span className="inline-flex items-center gap-2">
            {ins.insuredName || "—"}
            {expired && <ExpiredBadge />}
          </span>
        }
      />
      <DetailRow label="Provider" value={ins.provider || "—"} />
      <DetailRow label="Policy number" value={ins.policyNumber || "—"} />
      <DetailRow label="Effective date" value={ins.effectiveDate || "—"} />
      <DetailRow label="Expiry date" value={ins.expiryDate || "—"} />
    </dl>
  );
}

// InsuranceCard is one policy as a card that opens to its full detail.
export function InsuranceCard({ ins }: { ins: InsuranceLike }) {
  const [open, setOpen] = useState(false);
  const expired = isPast(ins.expiryDate);
  const detail = [ins.provider, ins.policyNumber].filter(Boolean).join(" · ");
  const range = ins.effectiveDate || ins.expiryDate ? `${ins.effectiveDate || "?"} – ${ins.expiryDate || "?"}` : "—";
  return (
    <Card className="p-4">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="w-full text-left">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-800 truncate">{ins.insuredName}</span>
              {expired && <ExpiredBadge />}
            </div>
            {detail && <div className="mt-1 text-sm text-slate-500">{detail}</div>}
            <div className="mt-1 text-xs text-slate-400">{range}</div>
          </div>
          <div className="shrink-0 text-xs text-slate-400">{open ? "Hide ▲" : "Details ▼"}</div>
        </div>
      </button>
      {open && (
        <div className="mt-3 border-t border-slate-100 pt-3">
          <InsuranceSummary ins={ins} />
        </div>
      )}
    </Card>
  );
}
