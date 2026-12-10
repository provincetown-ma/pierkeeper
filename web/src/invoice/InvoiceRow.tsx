import { Link } from "react-router";
import type { components } from "@harbor/core";
import { money } from "../lib/format";
import { StateGlyph, type TidelineState } from "../tideline/StateGlyph";
import { InvoiceStatusBadge } from "./InvoiceStatusBadge";
import { InvoiceAdminActions } from "./InvoiceAdminActions";

type Invoice = components["schemas"]["Invoice"];

const TIDELINE_INVOICE_STATE: Record<Invoice["status"], { state: TidelineState; label: string; needsAction: boolean }> = {
  open: { state: "lapses_soon", label: "Open", needsAction: true },
  paid: { state: "held", label: "Paid", needsAction: false },
  void: { state: "open", label: "Void", needsAction: false },
  refunded: { state: "in_grace", label: "Refunded", needsAction: false },
};

// InvoiceRow is one invoice in an admin list (the Payments tab, the permit record): its
// summary, a link to the admin invoice page, and the shared harbormaster actions.
export function InvoiceRow({
  invoice,
  onChange,
  tideline = false,
}: {
  invoice: Invoice;
  onChange: () => Promise<void> | void;
  tideline?: boolean;
}) {
  const holder = invoice.holderName || invoice.holderEmail || "—";
  if (tideline) {
    const invState = TIDELINE_INVOICE_STATE[invoice.status] ?? TIDELINE_INVOICE_STATE.open;
    return (
      <li className="space-y-2 rounded-xl border border-tideline-line bg-tideline-paper p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link
              to={`/console/invoices/${invoice.id}`}
              className="tideline-mono font-semibold text-tideline-abyss underline-offset-3 hover:text-tideline-magenta-hover hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta rounded-xs"
            >
              {invoice.reference}
            </Link>
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 ${
                invState.needsAction
                  ? "border-tideline-magenta/30 bg-tideline-magenta/10"
                  : "border-tideline-line bg-tideline-fog"
              }`}
            >
              <StateGlyph state={invState.state} label={invState.label} size="sm" />
            </span>
            <span className="truncate text-tideline-slate">{holder}</span>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            {invoice.balanceCents > 0 && (
              <span className="tideline-tabular font-semibold text-tideline-magenta">
                {money(invoice.balanceCents)} due
              </span>
            )}
            <span className="tideline-tabular font-medium text-tideline-abyss">{money(invoice.totalCents)}</span>
            <span className="tideline-tabular text-xs text-tideline-muted">
              {new Date(invoice.issuedAt).toLocaleDateString()}
            </span>
          </div>
        </div>
        {invoice.memo && <div className="text-xs text-tideline-slate">{invoice.memo}</div>}
        <InvoiceAdminActions invoice={invoice} onChange={onChange} />
      </li>
    );
  }
  return (
    <li className="rounded-lg border bg-white p-3 text-sm space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Link to={`/console/invoices/${invoice.id}`} className="font-mono font-medium hover:underline">
            {invoice.reference}
          </Link>
          <InvoiceStatusBadge status={invoice.status} />
          <span className="text-slate-500 truncate">{holder}</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {invoice.balanceCents > 0 && <span className="text-amber-700 font-medium">{money(invoice.balanceCents)} due</span>}
          <span className="tabular-nums font-medium">{money(invoice.totalCents)}</span>
          <span className="text-slate-400">{new Date(invoice.issuedAt).toLocaleDateString()}</span>
        </div>
      </div>
      {invoice.memo && <div className="text-slate-500">{invoice.memo}</div>}
      <InvoiceAdminActions invoice={invoice} onChange={onChange} />
    </li>
  );
}
