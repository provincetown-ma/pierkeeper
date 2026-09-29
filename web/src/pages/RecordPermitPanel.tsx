import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { apiCall } from "../lib/apiCall";
import { money } from "../lib/format";
import { useFlash } from "../flash/FlashProvider";
import { Card } from "../ui/Card";
import { PaymentBadge } from "../ui/RecordCard";
import { PermitStatusBadge } from "./MyApplications";
import { InvoiceRow } from "./AdminInvoices";
import { PermitActions } from "../ui/PermitActions";

type PermitView = components["schemas"]["PermitView"];
type Invoice = components["schemas"]["Invoice"];

// RecordPermitPanel is the permit-and-payments part of the harbormaster's record page. The
// record is one permit at every stage, so this panel is where its permit number, its
// status, its money and every action on them live: assign the number, revoke the permit,
// and, per invoice, record a payment, void, resend, or refund (refund only, or refund and
// cancel). Data comes from the same PermitView the boater's page reads, plus each invoice.
export function RecordPermitPanel({
  view,
  brand,
  onChanged,
}: {
  view: PermitView;
  brand: string;
  onChanged: () => Promise<void> | void;
}) {
  const flash = useFlash();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [numberDraft, setNumberDraft] = useState("");

  // One invoice per lifecycle event; read each one the record's charges point at.
  const invoiceIds = [...new Set((view.charges ?? []).map((c) => c.invoiceId).filter((x): x is string => !!x))];
  const idsKey = invoiceIds.join(",");
  const chargesKey = (view.charges ?? []).map((c) => `${c.id}:${c.status}`).join(",");
  useEffect(() => {
    let live = true;
    void Promise.all(idsKey ? idsKey.split(",").map((id) => api.GET("/invoices/{id}", { params: { path: { id } } })) : []).then(
      (res) => {
        if (live) setInvoices(res.map((r) => r.data).filter((d): d is Invoice => !!d));
      },
    );
    return () => {
      live = false;
    };
  }, [idsKey, chargesKey]);

  const granted = view.phase === "granted";
  const permitId = view.permitId ?? undefined;
  const active = granted && view.status === "active";
  const pendingNumber = active && !view.permitNumber;
  // What has been paid toward the permit fee (card processing fees excluded), for the refund.
  const paidCents = (view.charges ?? []).filter((c) => c.status === "paid" && c.kind !== "convenience_fee").reduce((n, c) => n + c.amountCents, 0);

  async function assignNumber() {
    if (!permitId || !numberDraft.trim()) return;
    await apiCall(
      () => api.POST("/admin/permits/{id}/assign-number", { params: { path: { id: permitId } }, body: { permitNumber: numberDraft.trim() } }),
      {
        flash,
        success: "Permit number assigned.",
        onSuccess: () => {
          setNumberDraft("");
          void onChanged();
        },
      },
    );
  }

  return (
    <Card className="p-4 mb-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-slate-500">Permit &amp; payments</h2>
        <div className="flex items-center gap-2">
          <PaymentBadge state={view.paymentState} balanceCents={view.balanceCents} />
        </div>
      </div>

      {granted ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {/* The actions wrap onto this row; an open ActionMenu takes a full line below them. */}
          <span className="text-slate-700">
            {view.permitNumber ? (
              <>
                Permit <span className="font-semibold" style={{ color: brand }}>#{view.permitNumber}</span>
              </>
            ) : (
              <span className="font-medium text-amber-800">Permit number pending</span>
            )}
          </span>
          <PermitStatusBadge status={view.status} />
          {view.conditional && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Conditional</span>
          )}
          {(view.periodStart || view.periodEnd) && (
            <span className="text-slate-500">
              {view.periodStart ?? "—"} → {view.periodEnd ?? "No expiry"}
            </span>
          )}
          {pendingNumber && (
            <span className="flex items-center gap-2">
              <input
                value={numberDraft}
                onChange={(e) => setNumberDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void assignNumber(); }}
                placeholder="Permit number"
                aria-label="Assign permit number"
                className="rounded border px-2 py-1 text-sm"
                style={{ borderColor: brand }}
              />
              <button
                disabled={!numberDraft.trim()}
                onClick={() => void assignNumber()}
                className="rounded border px-2 py-1 text-sm text-white disabled:opacity-40"
                style={{ background: brand, borderColor: brand }}
              >
                Assign #
              </button>
            </span>
          )}
          {active && permitId && (
            <PermitActions
              permitId={permitId}
              paymentState={view.paymentState}
              paidCents={paidCents}
              revokeLabel="Revoke permit"
              onDone={() => void onChanged()}
            />
          )}
        </div>
      ) : (
        <p className="text-sm text-slate-500">
          Not a permit yet. Approving it issues the permit and raises its fee
          {view.estimatedFeeCents != null ? ` (${money(view.estimatedFeeCents)})` : ""}.
        </p>
      )}

      {invoices.length > 0 ? (
        <ul className="space-y-2" aria-label="Invoices">
          {invoices.map((inv) => (
            <InvoiceRow key={inv.id} invoice={inv} onChange={onChanged} />
          ))}
        </ul>
      ) : (
        (view.charges ?? []).length === 0 && <p className="text-sm text-slate-400">No charges yet.</p>
      )}
    </Card>
  );
}
