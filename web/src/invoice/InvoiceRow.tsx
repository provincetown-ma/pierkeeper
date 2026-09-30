import { Link } from "react-router-dom";
import type { components } from "@harbor/core";
import { money } from "../lib/format";
import { InvoiceStatusBadge } from "./InvoiceStatusBadge";
import { InvoiceAdminActions } from "./InvoiceAdminActions";

type Invoice = components["schemas"]["Invoice"];

// InvoiceRow is one invoice in an admin list (the Payments tab, the permit record): its
// summary, a link to the admin invoice page, and the shared harbormaster actions.
export function InvoiceRow({ invoice, onChange }: { invoice: Invoice; onChange: () => Promise<void> | void }) {
  const holder = invoice.holderName || invoice.holderEmail || "—";
  return (
    <li className="rounded-lg border bg-white p-3 text-sm space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Link to={`/admin/invoices/${invoice.id}`} className="font-mono font-medium hover:underline">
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
