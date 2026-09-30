import { useEffect, useState } from "react";
import { api } from "../auth/csrf";

// The result of an online payment, as the server reports it.
// - checking: we ask the server and have no answer yet.
// - processing: a bank payment. The server has it; the bank clears it in some days.
// - succeeded: the payment is complete.
// - failed: the payment did not complete.
// - submitted: the server did not settle it in the poll window. The invoice updates later.
// - unknown: the server does not know this payment (or it belongs to another account).
export type CheckoutOutcome = "idle" | "checking" | "processing" | "succeeded" | "failed" | "submitted" | "unknown";

export type CheckoutStatusState = { outcome: CheckoutOutcome; amountCents: number | null; invoiceId: string | null };

const IDLE: CheckoutStatusState = { outcome: "idle", amountCents: null, invoiceId: null };

// useCheckoutStatus polls GET /checkout/status for a session until the result is known.
// A null session does nothing. Used by the invoice page (an in-app payment) and by the
// return page (a payment that left the app, for example for bank sign-in or 3D Secure).
export function useCheckoutStatus(
  session: string | null,
  { intervalMs = 1500, maxPolls = 20 }: { intervalMs?: number; maxPolls?: number } = {},
): CheckoutStatusState {
  const [state, setState] = useState<CheckoutStatusState>(session ? { ...IDLE, outcome: "checking" } : IDLE);

  useEffect(() => {
    if (!session) {
      setState(IDLE);
      return;
    }
    setState({ ...IDLE, outcome: "checking" });
    let stop = false;
    let polls = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (stop) return;
      const { data, response } = await api.GET("/checkout/status", { params: { query: { session } } });
      if (stop) return;
      polls += 1;
      if (response.status === 404) {
        setState({ ...IDLE, outcome: "unknown" });
        return;
      }
      let outcome: CheckoutOutcome | null = null;
      if (response.ok && data) {
        if (data.status === "succeeded" || data.status === "refunded") outcome = "succeeded";
        else if (data.status === "failed") outcome = "failed";
        // A bank payment stays in this state for days, so stop polling.
        else if (data.status === "processing") outcome = "processing";
      }
      const amountCents = data?.amountCents ?? null;
      const invoiceId = data?.invoiceId ?? null;
      if (outcome) {
        setState({ outcome, amountCents, invoiceId });
        return;
      }
      if (polls >= maxPolls) {
        setState({ outcome: "submitted", amountCents, invoiceId });
        return;
      }
      setState((prev) => ({ ...prev, amountCents: amountCents ?? prev.amountCents, invoiceId: invoiceId ?? prev.invoiceId }));
      timer = setTimeout(() => void tick(), intervalMs);
    };
    void tick();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [session, intervalMs, maxPolls]);

  return state;
}
