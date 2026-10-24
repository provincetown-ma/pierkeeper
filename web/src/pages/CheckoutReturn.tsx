import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { CheckoutResult } from "../ui/CheckoutResult";
import { useCheckoutStatus } from "../lib/useCheckoutStatus";
import { clearCheckoutReturn, readCheckoutReturn } from "../lib/checkoutReturn";
import { clearPurchaseToken, getPurchaseToken } from "../auth/purchaseToken";

type CancelView = "canceling" | "canceled" | "cancel_failed";

// Where Stripe sends the payer back when a payment leaves the app (bank sign-in, 3D Secure).
// Success carries ?session= (Stripe substitutes the id); cancel carries ?cancel=1&invoice=.
// A payment made inside the invoice page never comes here: the invoice shows the result.
// Done sends the payer back to the page they paid from (saved before the payment).
export default function CheckoutReturn() {
  usePageTitle("Payment");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const session = params.get("session") ?? "";
  const canceled = params.get("cancel") === "1";
  const invoiceParam = params.get("invoice") ?? "";
  const [returnTo] = useState(readCheckoutReturn);

  const status = useCheckoutStatus(canceled || !session ? null : session);
  const [cancelView, setCancelView] = useState<CancelView>(invoiceParam ? "canceling" : "cancel_failed");

  // Cancel path: tear down the abandoned session once.
  useEffect(() => {
    if (!canceled || !invoiceParam) return;
    let active = true;
    void api.POST("/checkout/cancel", { body: { invoiceId: invoiceParam } }).then(({ response }) => {
      if (active) setCancelView(response.ok ? "canceled" : "cancel_failed");
    });
    return () => {
      active = false;
    };
  }, [canceled, invoiceParam]);

  const invoiceId = status.invoiceId ?? (invoiceParam || null);
  const done = () => {
    clearCheckoutReturn();
    // A guest who bought online holds a purchase token and no account: Done goes home.
    if (getPurchaseToken()) {
      clearPurchaseToken();
      navigate(returnTo ?? "/");
      return;
    }
    navigate(returnTo ?? (invoiceId ? `/invoices/${invoiceId}` : "/applications"));
  };

  return (
    <PageShell title="Payment" backLink={{ to: "/applications", label: "Back to my permits & applications" }} maxWidth="max-w-xl">
      <div role="status" className="rounded-xl border bg-white p-6 space-y-3 text-sm">
        {canceled ? (
          <>
            {cancelView === "canceling" && <p className="text-slate-600">Confirming cancellation…</p>}
            {cancelView === "canceled" && (
              <>
                <p className="font-semibold text-slate-800">Payment canceled.</p>
                <p className="text-slate-600">Nothing was charged and your invoice is still open.</p>
              </>
            )}
            {cancelView === "cancel_failed" && (
              <>
                <p className="font-semibold text-amber-800">We couldn't confirm that cancellation.</p>
                <p className="text-slate-600">Check your invoice before trying again; the payment may still be processing.</p>
              </>
            )}
          </>
        ) : !session ? (
          <CheckoutResult outcome="unknown" amountCents={null} />
        ) : (
          <CheckoutResult outcome={status.outcome} amountCents={status.amountCents} />
        )}
        <Button type="button" onClick={done}>Done</Button>
      </div>
    </PageShell>
  );
}
