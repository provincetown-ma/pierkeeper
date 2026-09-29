import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { money } from "../lib/format";
import { PageShell } from "../ui/PageShell";

type View = "processing" | "bank_clearing" | "succeeded" | "failed" | "canceling" | "canceled" | "cancel_failed" | "unknown";

const POLL_MS = 1500;
const MAX_POLLS = 20; // ~30s, then stop and let the page say "still processing"

// Where Stripe sends the payer back. Success carries ?session= (Stripe substitutes the
// id); cancel carries ?cancel=1&invoice= (a session id can't be baked into a cancel URL —
// it doesn't exist until the session is created). Cancelling tells the server to tear the
// pending payment down, since Stripe emits no webhook when a payer backs out.
export default function CheckoutReturn() {
  usePageTitle("Payment");
  const brand = useBrand();
  const [params] = useSearchParams();
  const session = params.get("session") ?? "";
  const canceled = params.get("cancel") === "1";
  const invoiceParam = params.get("invoice") ?? "";

  const [view, setView] = useState<View>(canceled ? (invoiceParam ? "canceling" : "cancel_failed") : "processing");
  const [amountCents, setAmountCents] = useState<number | null>(null);
  const [invoiceId, setInvoiceId] = useState(invoiceParam);
  const polls = useRef(0);

  // Cancel path: tear down the abandoned session once.
  useEffect(() => {
    if (!canceled || !invoiceParam) return;
    let active = true;
    void api.POST("/checkout/cancel", { body: { invoiceId: invoiceParam } }).then(({ response }) => {
      if (active) setView(response.ok ? "canceled" : "cancel_failed");
    });
    return () => {
      active = false;
    };
  }, [canceled, invoiceParam]);

  const poll = useCallback(async () => {
    const { data, response } = await api.GET("/checkout/status", { params: { query: { session } } });
    if (response.status === 404) {
      setView("unknown");
      return true;
    }
    if (!response.ok || !data) return false;
    setAmountCents(data.amountCents);
    if (data.invoiceId) setInvoiceId(data.invoiceId);
    if (data.status === "succeeded" || data.status === "refunded") {
      setView("succeeded");
      return true;
    }
    if (data.status === "failed") {
      setView("failed");
      return true;
    }
    // A bank payment: authorized, counted as paid, still clearing at the bank. It stays in
    // this state for days, so stop polling.
    if (data.status === "processing") {
      setView("bank_clearing");
      return true;
    }
    return false;
  }, [session]);

  useEffect(() => {
    if (canceled || !session) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      const done = await poll();
      polls.current += 1;
      if (!done && !stop && polls.current < MAX_POLLS) setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [canceled, session, poll]);

  const invoiceLink = invoiceId ? `/invoices/${invoiceId}` : "/applications";

  return (
    <PageShell title="Payment" backLink={{ to: "/applications", label: "Back to my permits & applications" }} maxWidth="max-w-xl">
      <div className="rounded-xl border bg-white p-6 space-y-3 text-sm">
        {view === "processing" && (
          <>
            <p className="font-semibold text-slate-800">Processing your payment…</p>
            <p className="text-slate-600">
              This usually takes a few seconds. You can leave this page — your invoice updates
              on its own once the payment clears.
            </p>
          </>
        )}
        {view === "succeeded" && (
          <>
            <p className="font-semibold text-green-700">
              Payment received{amountCents != null ? ` — ${money(amountCents)}` : ""}. Thank you.
            </p>
            <p className="text-slate-600">A receipt is on your invoice.</p>
          </>
        )}
        {view === "bank_clearing" && (
          <>
            <p className="font-semibold text-green-700">
              Bank payment received{amountCents != null ? ` — ${money(amountCents)}` : ""}. It counts as paid now and clears in
              up to 4 business days.
            </p>
            <p className="text-slate-600">You do not need to pay again.</p>
          </>
        )}
        {view === "failed" && (
          <>
            <p className="font-semibold text-amber-800">That payment didn't complete.</p>
            <p className="text-slate-600">Nothing was charged. You can try again from your invoice.</p>
          </>
        )}
        {view === "canceled" && (
          <>
            <p className="font-semibold text-slate-800">Payment canceled.</p>
            <p className="text-slate-600">Nothing was charged and your invoice is still open.</p>
          </>
        )}
        {view === "canceling" && <p className="text-slate-600">Confirming cancellation…</p>}
        {view === "cancel_failed" && (
          <>
            <p className="font-semibold text-amber-800">We couldn't confirm that cancellation.</p>
            <p className="text-slate-600">Check your invoice before trying again; the payment may still be processing.</p>
          </>
        )}
        {view === "unknown" && (
          <p className="text-slate-600">We couldn't find that payment — it may belong to another account.</p>
        )}
        <Link className="underline inline-block" style={{ color: brand }} to={invoiceLink}>
          {invoiceId ? "View invoice" : "My permits & applications"}
        </Link>
      </div>
    </PageShell>
  );
}
