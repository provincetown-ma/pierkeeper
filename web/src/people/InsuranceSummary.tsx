import { useState } from "react";
import { apiPath } from "../lib/appBase";
import { Card } from "../ui/Card";
import { DetailRow, ExpiredBadge } from "../ui/DetailRow";
import { money } from "../lib/format";
import { isPast } from "./display";

// The fields every insurance shape shares (the policy, the vessel's linked policy, and the
// policy on a permit record).
export type InsuranceLike = {
  insuredName: string;
  provider?: string | null;
  policyNumber?: string | null;
  effectiveDate?: string | null;
  expiryDate?: string | null;
  documentId?: string | null;
  liabilityLimitCents?: number | null;
  vesselName?: string | null;
  hullId?: string | null;
  agentName?: string | null;
  agentPhone?: string | null;
  agentEmail?: string | null;
};

type Mode = "personal" | "admin";

// The certificate opens through the viewer's own area (convention #20).
export function certificateUrl(mode: Mode, documentId: string): string {
  return apiPath(mode === "admin" ? `/admin/documents/${documentId}` : `/documents/${documentId}`);
}

// InsuranceSummary is the read-only detail of one insurance policy.
export function InsuranceSummary({ ins, mode }: { ins: InsuranceLike; mode: Mode }) {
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
      {ins.liabilityLimitCents != null && <DetailRow label="Liability limit" value={money(ins.liabilityLimitCents)} />}
      {ins.vesselName && <DetailRow label="Vessel" value={ins.vesselName} />}
      {ins.hullId && <DetailRow label="Hull ID" value={ins.hullId} />}
      {(ins.agentName || ins.agentPhone || ins.agentEmail) && (
        <DetailRow label="Agent" value={[ins.agentName, ins.agentPhone, ins.agentEmail].filter(Boolean).join(" · ")} />
      )}
      {ins.documentId && (
        <DetailRow
          label="Certificate"
          value={
            <a className="underline" href={certificateUrl(mode, ins.documentId)} target="_blank" rel="noreferrer" aria-label="Open the certificate">
              Open
            </a>
          }
        />
      )}
    </dl>
  );
}

// InsuranceCard is one policy as a card that opens to its full detail.
export function InsuranceCard({ ins, mode }: { ins: InsuranceLike; mode: Mode }) {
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
          <InsuranceSummary ins={ins} mode={mode} />
        </div>
      )}
    </Card>
  );
}
