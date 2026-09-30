import type { components } from "@harbor/core";

type Invoice = components["schemas"]["Invoice"];

// InvoiceStatusBadge colors the invoice-level status (distinct from the per-line
// ChargeStatusBadge): open=amber, paid=green, void=slate strikethrough, refunded=violet.
export function InvoiceStatusBadge({ status }: { status: Invoice["status"] }) {
  const styles: Record<string, string> = {
    open: "bg-amber-100 text-amber-800",
    paid: "bg-green-100 text-green-800",
    void: "bg-slate-100 text-slate-500 line-through",
    refunded: "bg-violet-100 text-violet-800",
  };
  const labels: Record<string, string> = { open: "Open", paid: "Paid", void: "Void", refunded: "Refunded" };
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${styles[status] ?? styles.open}`}>
      {labels[status] ?? status}
    </span>
  );
}
