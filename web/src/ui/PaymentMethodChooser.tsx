import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { serverMessage } from "../lib/apiCall";
import { money } from "../lib/format";
import { Button } from "./Button";

type PaymentOption = components["schemas"]["PaymentOption"];
export type PaymentMethod = PaymentOption["method"];

const METHOD_LABEL: Record<PaymentMethod, string> = {
  card: "Pay by card",
  us_bank_account: "Pay by bank",
};

// The server says "immediately" or "in up to 4 business days". Show it as a clearing time.
function settlesText(settles: PaymentOption["settles"]): string {
  return settles === "immediately" ? "immediate" : `clears ${settles}`;
}

// PaymentMethodChooser shows each way to pay online, with the fee and the total the SERVER
// calculated for this amount. The page never calculates a fee itself. amountCents undefined
// means the whole balance. The payer must choose before the Stripe form opens.
export function PaymentMethodChooser({
  invoiceId,
  amountCents,
  initialMethod,
  busy,
  onChoose,
  onClose,
}: {
  invoiceId: string;
  amountCents?: number;
  initialMethod?: PaymentMethod;
  busy: boolean;
  onChoose: (method: PaymentMethod) => void;
  onClose: () => void;
}) {
  const [options, setOptions] = useState<PaymentOption[] | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<PaymentMethod | undefined>(initialMethod);

  useEffect(() => {
    let active = true;
    setOptions(null);
    setError("");
    const query = amountCents ? { amountCents } : {};
    void api
      .GET("/invoices/{id}/payment-options", { params: { path: { id: invoiceId }, query } })
      .then(({ data, error: body, response }) => {
        if (!active) return;
        if (!response.ok || !data) {
          setError(serverMessage(body) ?? "We couldn't get the payment options. Please try again.");
          return;
        }
        setOptions(data);
        const available = data.filter((o) => o.available);
        setSelected((current) => {
          if (current && available.some((o) => o.method === current)) return current;
          // One choice only: select it. The payer still sees its fee before paying.
          return available.length === 1 ? available[0].method : undefined;
        });
      })
      .catch(() => {
        if (active) setError("We couldn't get the payment options. Please try again.");
      });
    return () => { active = false; };
  }, [invoiceId, amountCents]);

  return (
    <section aria-label="Choose how to pay" className="space-y-3 rounded-lg border border-slate-200 p-4">
      {error ? (
        <p role="alert" className="text-sm text-red-700">{error}</p>
      ) : !options ? (
        <p role="status" className="text-sm text-slate-500">Loading payment options…</p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (selected) onChoose(selected);
          }}
        >
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-semibold text-slate-800">How do you want to pay?</legend>
            {options.map((o) => (
              <label
                key={o.method}
                className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${o.available ? "cursor-pointer border-slate-300" : "border-slate-200 bg-slate-50 text-slate-400"}`}
              >
                <input
                  type="radio"
                  name="payment-method"
                  className="mt-1"
                  value={o.method}
                  checked={selected === o.method}
                  disabled={!o.available || busy}
                  onChange={() => setSelected(o.method)}
                />
                <span className="flex-1">
                  <span className="block font-medium">
                    {METHOD_LABEL[o.method]} — {money(o.feeCents)} fee · {settlesText(o.settles)}
                  </span>
                  {o.available ? (
                    <span className="block text-slate-600">Total {money(o.totalCents)}</span>
                  ) : (
                    <span className="block">{o.unavailableReason ?? "This payment method is not available."}</span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
          {!options.some((o) => o.available) && (
            <p className="text-sm text-slate-600">You cannot pay online now. Pay the harbormaster's office by check or cash.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !selected}>
              {busy ? "Starting…" : "Continue to payment"}
            </Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
              Close
            </Button>
          </div>
        </form>
      )}
      {error && (
        <Button type="button" variant="secondary" onClick={onClose}>
          Close
        </Button>
      )}
    </section>
  );
}
