import { useMemo, useRef, useState, type FormEvent } from "react";
import { loadStripe } from "@stripe/stripe-js/pure";
import { CheckoutElementsProvider, PaymentElement, useCheckoutElements } from "@stripe/react-stripe-js/checkout";
import type { components } from "@harbor/core";
import { useBrand } from "../auth/ui";
import { Button } from "./Button";
import { clearCheckoutReturn, saveCheckoutReturn } from "../lib/checkoutReturn";

type CheckoutStart = components["schemas"]["CheckoutStart"];

// InvoicePayment is the Stripe payment form on the invoice page. It does not leave the page:
// onDone gets the session id after a confirmed payment, and onCancel closes the form.
// returnTo is saved before confirm, because Stripe can take the payer away (bank sign-in,
// 3D Secure) and send them to /checkout/return, which sends them back there.
export function InvoicePayment({ session, returnTo, onDone, onCancel }: {
  session: CheckoutStart;
  returnTo: string;
  onDone: (sessionId: string) => void;
  onCancel: () => Promise<void>;
}) {
  const brand = useBrand();
  const stripe = useMemo(() => loadStripe(session.publishableKey, { stripeAccount: session.accountId }), [session.publishableKey, session.accountId]);
  const options = useMemo(() => ({ clientSecret: session.clientSecret, elementsOptions: { appearance: { variables: { colorPrimary: brand } } } }), [session.clientSecret, brand]);
  return (
    <section aria-label="Pay invoice" className="space-y-3 border-t pt-4">
      <CheckoutElementsProvider stripe={stripe} options={options}>
        <PaymentForm sessionId={session.sessionId} returnTo={returnTo} onDone={onDone} onCancel={onCancel} />
      </CheckoutElementsProvider>
    </section>
  );
}

function PaymentForm({ sessionId, returnTo, onDone, onCancel }: {
  sessionId: string;
  returnTo: string;
  onDone: (sessionId: string) => void;
  onCancel: () => Promise<void>;
}) {
  const state = useCheckoutElements();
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
      saveCheckoutReturn(returnTo);
      const result = await state.checkout.confirm({ redirect: "if_required" });
      if (result.type === "error") setError(result.error.message);
      else {
        // The payment finished in the page, so the saved return path is not needed.
        clearCheckoutReturn();
        onDone(sessionId);
      }
    } catch {
      setError("We couldn't confirm the payment. Check your invoice before trying again.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  async function cancel() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await onCancel();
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
      <Button type="button" variant="secondary" disabled={busy} onClick={() => void cancel()}>Cancel payment</Button>
    </form>
  );
}
