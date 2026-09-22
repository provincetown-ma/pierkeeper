import { useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { loadStripe } from "@stripe/stripe-js/pure";
import { CheckoutElementsProvider, PaymentElement, useCheckoutElements } from "@stripe/react-stripe-js/checkout";
import type { components } from "@harbor/core";
import { useBrand } from "../auth/ui";
import { Button } from "./Button";

type CheckoutStart = components["schemas"]["CheckoutStart"];

export function InvoicePayment({ session, invoiceId }: { session: CheckoutStart; invoiceId: string }) {
  const brand = useBrand();
  const stripe = useMemo(() => loadStripe(session.publishableKey, { stripeAccount: session.accountId }), [session.publishableKey, session.accountId]);
  const options = useMemo(() => ({ clientSecret: session.clientSecret, elementsOptions: { appearance: { variables: { colorPrimary: brand } } } }), [session.clientSecret, brand]);
  return (
    <section aria-label="Pay invoice" className="space-y-3 border-t pt-4">
      <CheckoutElementsProvider stripe={stripe} options={options}>
        <PaymentForm sessionId={session.sessionId} invoiceId={invoiceId} />
      </CheckoutElementsProvider>
    </section>
  );
}

function PaymentForm({ sessionId, invoiceId }: { sessionId: string; invoiceId: string }) {
  const state = useCheckoutElements();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (state.type !== "success" || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await state.checkout.confirm({ redirect: "if_required" });
      if (result.type === "error") setError(result.error.message);
      else navigate(`/checkout/return?session=${encodeURIComponent(sessionId)}`);
    } catch {
      setError("We couldn't confirm the payment. Check your invoice before trying again.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      {state.type === "loading" && <p role="status">Loading secure payment form…</p>}
      {state.type === "error" && <p role="alert">Couldn't load the payment form. Please reopen your invoice and try again.</p>}
      {state.type === "success" && <>
        <ul className="text-sm space-y-1">
          {state.checkout.lineItems.map((line) => <li key={line.id} className="flex justify-between gap-3"><span>{line.name}</span><span>{line.total.amount}</span></li>)}
        </ul>
        <PaymentElement options={{ layout: "accordion" }} />
        <Button type="submit" disabled={busy || !state.checkout.canConfirm} className="w-full">
          {busy ? "Confirming payment…" : `Pay ${state.checkout.total.total.amount}`}
        </Button>
      </>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <Button type="button" variant="secondary" disabled={busy} onClick={() => navigate(`/checkout/return?cancel=1&invoice=${encodeURIComponent(invoiceId)}`)}>Cancel payment</Button>
    </form>
  );
}
