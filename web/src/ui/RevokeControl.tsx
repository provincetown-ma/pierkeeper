import { useState } from "react";
import { api } from "../auth/csrf";
import { apiCall } from "../lib/apiCall";
import { money } from "../lib/format";
import { useFlash } from "../flash/FlashProvider";

// Payment states in which some money was paid and so could be refunded. unbilled, open,
// refunded and void mean nothing paid is still standing. An unknown state (a backfilled
// permit) offers the refund; the server refunds nothing when nothing was paid.
const NOTHING_PAID = new Set(["unbilled", "open", "refunded", "void"]);

// RevokeControl is the one Revoke for a permit, wherever it appears (a record card, the
// record page). It drops down a menu that asks whether the money goes back too:
// - Revoke and refund: the server checks every payment can be refunded, revokes, then
//   refunds each one in full. The fee stays refunded, because the permit is no longer active.
// - Revoke without refund: payments stand; anything still owed is cancelled.
export function RevokeControl({
  permitId,
  paymentState,
  label = "Revoke",
  onDone,
}: {
  permitId: string;
  paymentState?: string;
  label?: string;
  onDone: () => void;
}) {
  const flash = useFlash();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const canRefund = !paymentState || !NOTHING_PAID.has(paymentState);

  async function revoke(refund: boolean) {
    setBusy(true);
    await apiCall(
      () => api.POST("/admin/permits/{id}/revoke", { params: { path: { id: permitId } }, body: { refund } }),
      {
        flash,
        onSuccess: (res) => {
          setOpen(false);
          flash.success(
            refund && res && res.refundedCount > 0
              ? `Permit revoked and ${money(res.refundedCents)} refunded.`
              : refund
                ? "Permit revoked. Nothing had been paid, so nothing was refunded."
                : "Permit revoked. Its payments stand.",
          );
          onDone();
        },
      },
    );
    setBusy(false);
  }

  return (
    <span className="relative inline-block">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="rounded border border-red-200 bg-white px-2 py-1 text-sm text-red-700 hover:bg-red-50"
      >
        {label}
      </button>
      {open && (
        <div
          role="group"
          aria-label="Revoke options"
          className="absolute right-0 z-20 mt-1 w-80 max-w-[90vw] space-y-2 rounded-lg border border-red-200 bg-white p-3 text-sm shadow-lg"
        >
          <p className="font-medium text-slate-800">Revoke this permit?</p>
          <p className="text-slate-600">It ends the permit and frees its spot.</p>
          {canRefund ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void revoke(true)}
              className="block w-full rounded-md border border-red-300 p-2 text-left hover:bg-red-50 disabled:opacity-50"
            >
              <span className="block font-medium text-red-800">Revoke and refund</span>
              <span className="block text-xs text-slate-600">
                Every payment on it is refunded in full. A card payment goes back to the card; for cash
                or check, the office returns the money. Nothing is owed afterwards.
              </span>
            </button>
          ) : (
            <p className="text-xs text-slate-500">Nothing paid on this permit is standing, so there is nothing to refund.</p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void revoke(false)}
            className="block w-full rounded-md border border-slate-300 p-2 text-left hover:bg-slate-50 disabled:opacity-50"
          >
            <span className="block font-medium text-slate-800">Revoke without refund</span>
            <span className="block text-xs text-slate-600">Payments stand. Anything still owed is cancelled.</span>
          </button>
          <button type="button" onClick={() => setOpen(false)} className="text-sm text-slate-500 underline">
            Keep the permit
          </button>
        </div>
      )}
    </span>
  );
}
