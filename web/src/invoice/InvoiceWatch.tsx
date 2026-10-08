import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { money } from "../lib/format";

// InvoiceWatch follows the invoice while the customer pays on their phone at the counter: it
// reads the invoice every few seconds and says when the money arrives. It stops once the invoice
// is settled, or after about ten minutes. Issue a permit and Sell both use it.
export function InvoiceWatch({ invoiceId, canResend }: { invoiceId: string; canResend: boolean }) {
  const flash = useFlash();
  const [inv, setInv] = useState<components["schemas"]["Invoice"] | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    let tries = 0;
    let stop = false;
    const tick = async () => {
      const { data } = await api.GET("/invoices/{id}", { params: { path: { id: invoiceId } } });
      if (stop) return;
      if (data) setInv(data);
      const clearing = (data?.payments ?? []).some((p) => p.status === "processing");
      if (data && (data.status !== "open" || data.balanceCents === 0 || clearing)) return;
      if (++tries >= 200) {
        setGaveUp(true);
        return;
      }
      timer = window.setTimeout(() => void tick(), 3000);
    };
    let timer = window.setTimeout(() => void tick(), 0);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [invoiceId]);

  const clearing = (inv?.payments ?? []).some((p) => p.status === "processing");
  const paid = !!inv && (inv.status === "paid" || inv.balanceCents === 0);
  async function resend() {
    const { response } = await api.POST("/admin/invoices/{id}/resend", { params: { path: { id: invoiceId } } });
    if (response.ok) flash.success("Invoice email sent again.");
    else flash.error("Couldn't resend the email.");
  }
  return (
    <div role="status" aria-label="Invoice payment" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-white p-3 text-sm">
      <span className={paid ? "font-medium text-emerald-700" : "text-slate-700"}>
        {paid
          ? `Paid ✓ ${money(inv!.totalCents)}.`
          : clearing
            ? "Bank payment started. It clears in up to 4 business days."
            : gaveUp
              ? "No payment yet. They can pay later from the email."
              : `Waiting for payment of ${inv ? money(inv.balanceCents) : "the invoice"}…`}
      </span>
      {!paid && canResend && (
        <button type="button" className="text-sm underline text-slate-600" onClick={() => void resend()}>
          Resend the invoice email
        </button>
      )}
    </div>
  );
}
