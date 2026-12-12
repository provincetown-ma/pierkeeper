import { useState } from "react";
import { apiPath } from "../lib/appBase";
import { Card } from "../ui/Card";
import { DetailRow } from "../ui/DetailRow";
import { money } from "../lib/format";
import { StateGlyph } from "../tideline/StateGlyph";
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

function ExpiredGlyphPill() {
  return (
    <span className="inline-flex items-center rounded-full border border-tideline-magenta/30 bg-tideline-magenta/10 px-2 py-0.5">
      <StateGlyph state="lapses_soon" label="Expired" size="sm" />
    </span>
  );
}

// InsuranceSummary is the read-only detail of one insurance policy.
export function InsuranceSummary({ ins, mode }: { ins: InsuranceLike; mode: Mode }) {
  const expired = isPast(ins.expiryDate);
  return (
    <dl className="space-y-1.5 text-sm [&_dd]:font-medium [&_dd]:text-tideline-abyss [&_dt]:text-tideline-muted">
      <DetailRow
        label="Insured name"
        value={
          <span className="inline-flex items-center gap-2">
            {ins.insuredName || "—"}
            {expired && <ExpiredGlyphPill />}
          </span>
        }
      />
      <DetailRow label="Provider" value={ins.provider || "—"} />
      <DetailRow label="Policy number" value={<span className="tideline-mono">{ins.policyNumber || "—"}</span>} />
      <DetailRow label="Effective date" value={<span className="tideline-tabular">{ins.effectiveDate || "—"}</span>} />
      <DetailRow label="Expiry date" value={<span className="tideline-tabular">{ins.expiryDate || "—"}</span>} />
      {ins.liabilityLimitCents != null && <DetailRow label="Liability limit" value={<span className="tideline-tabular">{money(ins.liabilityLimitCents)}</span>} />}
      {ins.vesselName && <DetailRow label="Vessel" value={ins.vesselName} />}
      {ins.hullId && <DetailRow label="Hull ID" value={<span className="tideline-mono">{ins.hullId}</span>} />}
      {(ins.agentName || ins.agentPhone || ins.agentEmail) && (
        <DetailRow label="Agent" value={[ins.agentName, ins.agentPhone, ins.agentEmail].filter(Boolean).join(" · ")} />
      )}
      {ins.documentId && (
        <DetailRow
          label="Certificate"
          value={
            <a
              className="inline-flex min-h-11 items-center rounded-xs font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-3 hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-0"
              href={certificateUrl(mode, ins.documentId)}
              target="_blank"
              rel="noreferrer"
              aria-label="Open the certificate"
            >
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
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="min-h-11 w-full rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-medium text-tideline-abyss truncate">{ins.insuredName}</span>
              {expired && <ExpiredGlyphPill />}
            </div>
            {detail && <div className="mt-1 tideline-mono text-sm text-tideline-slate">{detail}</div>}
            <div className="mt-1 tideline-tabular text-xs text-tideline-muted">{range}</div>
          </div>
          <div className="shrink-0 text-xs text-tideline-muted">{open ? "Hide ▲" : "Details ▼"}</div>
        </div>
      </button>
      {open && (
        <div className="mt-3 border-t border-tideline-line pt-3">
          <InsuranceSummary ins={ins} mode={mode} />
        </div>
      )}
    </Card>
  );
}
