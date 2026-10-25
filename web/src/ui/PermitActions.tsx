import { useState } from "react";
import { api } from "../auth/csrf";
import { apiCall } from "../lib/apiCall";
import { money } from "../lib/format";
import { useFlash } from "../flash/FlashProvider";
import { ActionMenu } from "./ActionMenu";

// Payment states in which nothing paid is standing, so nothing can be refunded.
const NOTHING_PAID = new Set(["unbilled", "refunded", "void"]);

// What happens to the money, for whichever method paid. Shared by both menus.
const MONEY_NOTE =
  "A card payment goes back to the card that paid (the bank can take 5 to 10 business days). A cash or check payment is recorded as refunded; the office returns the money. The payer gets an email.";

// PermitActions is a permit's two money-and-status actions, side by side, wherever the permit
// appears (a record card, the record page). Refund and Revoke are one act seen from two sides
// (does the permit continue, does the money go back?), so both open the same ActionMenu and
// run the same checked sequence on the server: every payment is checked before anything
// changes, a revoke happens before any refund, and each payment is refunded in full.
export function PermitActions({
  permitId,
  paymentState,
  paidCents,
  revokeLabel = "Revoke",
  onDone,
}: {
  permitId: string;
  paymentState?: string;
  paidCents?: number;
  revokeLabel?: string;
  onDone: () => void;
}) {
  const flash = useFlash();
  const [open, setOpen] = useState<"refund" | "revoke" | null>(null);
  const [busy, setBusy] = useState(false);
  // Unknown (a backfilled permit): offer the refund; the server refunds nothing when nothing
  // was paid. A part-paid permit (open with something paid) can be refunded.
  const canRefund = paymentState === undefined ? true : !NOTHING_PAID.has(paymentState) && (paymentState !== "open" || (paidCents ?? 0) > 0);
  const paid = paidCents && paidCents > 0 ? money(paidCents) : "every payment";

  async function run(kind: "refund" | "revoke", cancel: boolean, refund: boolean) {
    setBusy(true);
    await apiCall(
      () =>
        kind === "refund"
          ? api.POST("/admin/permits/{id}/refund", { params: { path: { id: permitId } }, body: { cancelPermit: cancel } })
          : api.POST("/admin/permits/{id}/revoke", { params: { path: { id: permitId } }, body: { refund } }),
      {
        flash,
        onSuccess: (res) => {
          setOpen(null);
          flash.success(successMessage(kind, cancel, refund, res?.refundedCount ?? 0, res?.refundedCents ?? 0));
          onDone();
        },
      },
    );
    setBusy(false);
  }

  const btn = "rounded-sm border bg-white px-2 py-1 text-sm";
  return (
    <>
      {canRefund && (
        <button
          type="button"
          aria-expanded={open === "refund"}
          onClick={() => setOpen((o) => (o === "refund" ? null : "refund"))}
          className={`${btn} border-slate-300 text-slate-700 hover:bg-slate-50`}
        >
          Refund
        </button>
      )}
      <button
        type="button"
        aria-expanded={open === "revoke"}
        onClick={() => setOpen((o) => (o === "revoke" ? null : "revoke"))}
        className={`${btn} border-red-200 text-red-700 hover:bg-red-50`}
      >
        {revokeLabel}
      </button>
      {open === "refund" && (
        <ActionMenu
          label="Refund options"
          question={`Refund ${paid} paid on this permit?`}
          note={MONEY_NOTE}
          busy={busy}
          options={[
            {
              label: "Refund only",
              description: "The permit stays active and goes back to unpaid. A new payment is charged the fee for the method used.",
              tone: "neutral",
              onSelect: () => void run("refund", false, true),
            },
            {
              label: "Refund and cancel the permit",
              description: "The permit is revoked and its spot is freed. Nothing is owed afterwards.",
              tone: "danger",
              onSelect: () => void run("refund", true, true),
            },
          ]}
          dismissLabel="Keep the payment"
          onDismiss={() => setOpen(null)}
        />
      )}
      {open === "revoke" && (
        <ActionMenu
          label="Revoke options"
          question="Revoke this permit?"
          note={
            canRefund
              ? `It ends the permit and frees its spot. ${MONEY_NOTE}`
              : "It ends the permit and frees its spot. Nothing paid on it is standing, so there is nothing to refund."
          }
          busy={busy}
          options={[
            ...(canRefund
              ? [
                  {
                    label: "Revoke and refund",
                    description: "Every payment on it is refunded in full. Nothing is owed afterwards.",
                    tone: "danger" as const,
                    onSelect: () => void run("revoke", true, true),
                  },
                ]
              : []),
            {
              label: "Revoke without refund",
              description: "Payments stand. Anything still owed is cancelled.",
              tone: canRefund ? ("neutral" as const) : ("danger" as const),
              onSelect: () => void run("revoke", true, false),
            },
          ]}
          dismissLabel="Keep the permit"
          onDismiss={() => setOpen(null)}
        />
      )}
    </>
  );
}

// successMessage says what actually happened, in the harbormaster's words.
export function successMessage(kind: "refund" | "revoke", cancel: boolean, refund: boolean, count: number, cents: number): string {
  const refunded = count > 0 ? `${money(cents)} refunded` : "";
  if (kind === "refund") {
    return cancel
      ? refunded
        ? `Permit revoked and ${refunded}.`
        : "Permit revoked. Nothing had been paid, so nothing was refunded."
      : `${refunded ? refunded[0].toUpperCase() + refunded.slice(1) : "Refunded"}. The permit stays active and is back to unpaid.`;
  }
  if (!refund) return "Permit revoked. Its payments stand.";
  return refunded ? `Permit revoked and ${refunded}.` : "Permit revoked. Nothing had been paid, so nothing was refunded.";
}
