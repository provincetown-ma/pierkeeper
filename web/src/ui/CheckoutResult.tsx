import type { CheckoutOutcome } from "../lib/useCheckoutStatus";
import { money } from "../lib/format";

// CheckoutResult says what happened to an online payment. The invoice page and the
// return page show the same words. The amount is what was charged, fee included.
export function CheckoutResult({ outcome, amountCents }: { outcome: CheckoutOutcome; amountCents: number | null }) {
  const amount = amountCents != null ? ` ${money(amountCents)}.` : "";
  switch (outcome) {
    case "checking":
      return (
        <>
          <p className="font-semibold text-slate-800">Processing your payment…</p>
          <p className="text-slate-600">This usually takes a few seconds.</p>
        </>
      );
    case "processing":
      return (
        <>
          <p className="font-semibold text-green-700">Bank payment received.{amount}</p>
          <p className="text-slate-600">It clears in up to 4 business days.</p>
        </>
      );
    case "succeeded":
      return <p className="font-semibold text-green-700">Payment received.{amount}</p>;
    case "submitted":
      return <p className="font-semibold text-slate-800">Payment submitted. Your invoice updates when it clears.</p>;
    case "failed":
      return (
        <>
          <p className="font-semibold text-amber-800">That payment didn't complete.</p>
          <p className="text-slate-600">Nothing was charged. You can try again from your invoice.</p>
        </>
      );
    case "unknown":
      return <p className="text-slate-600">We couldn't find that payment. It may belong to another account.</p>;
    default:
      return null;
  }
}
