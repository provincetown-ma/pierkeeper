import { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { clearPurchaseToken } from "../auth/purchaseToken";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { serverMessage } from "../lib/apiCall";
import { dollarsToCents, money } from "../lib/format";
import { useCheckoutStatus } from "../lib/useCheckoutStatus";
import { actionItemsChanged } from "../nav/useActionItems";
import { Button } from "../ui/Button";
import { CheckoutResult } from "../ui/CheckoutResult";
import { InvoicePayment } from "../ui/InvoicePayment";
import { PaymentMethodChooser, type PaymentMethod } from "../ui/PaymentMethodChooser";

type Invoice = components["schemas"]["Invoice"];
type CheckoutStart = components["schemas"]["CheckoutStart"];

// InvoicePayPanel is the ONE way to pay an invoice, wherever the person is: the invoice page, a
// permit's card on My permits, and the Cost section of the permit page. It offers the whole
// balance or a part of it (both visible, so paying in parts is obvious), then card or bank with
// each fee shown, then the Stripe form, then the result — all in place, with no page change.
// `invoice` is the caller's copy when it has one (the invoice page); otherwise the panel reads
// the invoice itself. `onChanged` runs after a payment settles, so the caller can reload.
// `returnTo` is where the payer comes back to if Stripe must leave the page (bank sign-in, 3D
// Secure).
// `purchase` marks an online purchase (products bought from the home page): the result then
// says to show it to the staff, with the invoice reference.
export function InvoicePayPanel({
  invoiceId,
  invoice: given,
  returnTo,
  onChanged,
  purchase,
}: {
  invoiceId: string;
  invoice?: Invoice;
  returnTo: string;
  onChanged?: () => void | Promise<void>;
  purchase?: { reference: string };
}) {
  const brand = useBrand();
  const flash = useFlash();
  const [own, setOwn] = useState<Invoice | null>(null);
  const invoice = given ?? own;
  const active = useRef(invoiceId);
  active.current = invoiceId;

  const [partDollars, setPartDollars] = useState("");
  // The amount being priced (undefined = the whole balance) while the payer picks card or bank.
  const [choosing, setChoosing] = useState<{ amountCents?: number } | null>(null);
  const [method, setMethod] = useState<PaymentMethod | undefined>(undefined);
  const [checkout, setCheckout] = useState<CheckoutStart | null>(null);
  const [paying, setPaying] = useState(false);
  // A payment made in place: the result stays until the payer dismisses it.
  const [resultSession, setResultSession] = useState<string | null>(null);
  const result = useCheckoutStatus(resultSession);

  const loadOwn = useCallback(async () => {
    const { data, response } = await api.GET("/invoices/{id}", { params: { path: { id: invoiceId } } });
    if (active.current === invoiceId && response.ok && data) setOwn(data);
  }, [invoiceId]);

  useEffect(() => {
    if (!given) void loadOwn();
  }, [given, loadOwn]);

  // Once the result is known, read the invoice again and tell the caller and the bell.
  const outcome = result.outcome;
  useEffect(() => {
    if (outcome === "idle" || outcome === "checking") return;
    if (!given) void loadOwn();
    void onChanged?.();
    actionItemsChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcome]);

  async function payOnline(chosen: PaymentMethod, amountCents?: number) {
    if (paying) return;
    setPaying(true);
    try {
      const { data, error, response } = await api.POST("/invoices/{id}/checkout", {
        params: { path: { id: invoiceId } },
        body: amountCents ? { method: chosen, amountCents } : { method: chosen },
      });
      if (active.current !== invoiceId) return;
      if (response.status === 400) {
        flash.error(serverMessage(error) ?? "Check the amount and try again.");
        return;
      }
      if (response.status === 409) {
        flash.error(serverMessage(error) ?? "This invoice can't start a payment right now. Refresh it to check its payment status.");
        return;
      }
      if (!response.ok || !data?.clientSecret || !data.publishableKey) throw new Error("unavailable");
      setMethod(chosen);
      setCheckout(data);
    } catch {
      flash.error("Couldn't start the payment. Please try again.");
    } finally {
      setPaying(false);
    }
  }

  async function cancelPayment() {
    const { error, response } = await api.POST("/checkout/cancel", { body: { invoiceId } });
    if (active.current !== invoiceId) return;
    if (!response.ok) {
      flash.error(serverMessage(error) ?? "We couldn't confirm that cancellation. Refresh the invoice before you try again.");
      return;
    }
    setCheckout(null);
    setChoosing(null);
    flash.info("Payment canceled. Nothing was charged.");
  }

  function paymentDone(sessionId: string) {
    setCheckout(null);
    setChoosing(null);
    setPartDollars("");
    setResultSession(sessionId);
  }

  const resultNotice = resultSession && result.outcome !== "idle" && (
    <div role="status" aria-label="Payment result" className="flex items-start justify-between gap-3 rounded-lg border bg-slate-50 p-4 text-sm">
      <div className="space-y-1">
        <CheckoutResult outcome={result.outcome} amountCents={result.amountCents} />
        {purchase && (result.outcome === "succeeded" || result.outcome === "processing") && (
          <>
            <p className="font-medium text-slate-800">Show this to the harbormaster's staff.</p>
            <p className="text-slate-600">Reference {purchase.reference}</p>
          </>
        )}
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        className="shrink-0 rounded-sm px-2 text-lg leading-none text-slate-500 hover:text-slate-800"
        onClick={() => {
          setResultSession(null);
          if (purchase) clearPurchaseToken();
        }}
      >
        ×
      </button>
    </div>
  );

  if (!invoice) return resultNotice || <p className="text-sm text-slate-400">Loading…</p>;

  const clearing = (invoice.payments ?? []).filter((p) => p.status === "processing");
  const due = invoice.status !== "void" && invoice.balanceCents > 0;

  return (
    <div className="space-y-3">
      {resultNotice}
      {/* A bank payment takes days to clear. Say so, so the holder knows it is on its way. */}
      {clearing.map((p) => (
        <p key={p.id} role="status" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
          Bank payment clearing — started {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : "recently"}. Usually up to 4
          business days.
        </p>
      ))}

      {due && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-3">
          <p className="font-semibold">Balance due: {money(invoice.balanceCents)}</p>

          {checkout ? (
            <div className="space-y-2 rounded-lg bg-white p-3 text-slate-800">
              {/* The server restarts the attempt when the payer picks a different method. */}
              <button type="button" className="text-sm underline" style={{ color: brand }} onClick={() => setCheckout(null)}>
                Change payment method
              </button>
              <InvoicePayment key={checkout.sessionId} session={checkout} returnTo={returnTo} onDone={paymentDone} onCancel={cancelPayment} />
            </div>
          ) : (
            invoice.payable && (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  {/* Two choices side by side: the whole balance, or a part of it. */}
                  <div className="rounded-lg border border-amber-200 bg-white p-3 text-slate-800">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pay it all</p>
                    <Button type="button" className="mt-2 w-full" onClick={() => setChoosing({})} disabled={paying}>
                      {`Pay ${money(invoice.balanceCents)} online`}
                    </Button>
                  </div>
                  <form
                    className="rounded-lg border border-amber-200 bg-white p-3 text-slate-800"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const cents = dollarsToCents(partDollars || "0");
                      if (!cents || Number.isNaN(cents)) return;
                      setChoosing({ amountCents: cents });
                    }}
                  >
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Or pay part of it</p>
                    <div className="mt-2 flex gap-2">
                      <input
                        className="w-full min-w-0 rounded-sm border border-slate-300 px-2 py-1.5"
                        inputMode="decimal"
                        placeholder="$ amount"
                        value={partDollars}
                        onChange={(e) => setPartDollars(e.target.value)}
                        aria-label="Amount to pay now"
                      />
                      <Button type="submit" variant="secondary" className="shrink-0" disabled={paying || !partDollars.trim()}>
                        Pay this amount online
                      </Button>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">At least $1.00. The rest stays due.</p>
                  </form>
                </div>
                {choosing && (
                  <div className="rounded-lg bg-white p-3 text-slate-800">
                    <PaymentMethodChooser
                      invoiceId={invoiceId}
                      amountCents={choosing.amountCents}
                      initialMethod={method}
                      busy={paying}
                      onChoose={(m) => void payOnline(m, choosing.amountCents)}
                      onClose={() => setChoosing(null)}
                    />
                  </div>
                )}
              </div>
            )
          )}

          <p>
            {invoice.payable
              ? "Prefer to pay in person? Bring a check or cash to the harbormaster's office."
              : "Pay by check or cash directly to the harbormaster's office."}
          </p>
        </div>
      )}
    </div>
  );
}
