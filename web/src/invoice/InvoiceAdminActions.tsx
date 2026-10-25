import { useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money, dollarsToCents, paymentMethodLabel } from "../lib/format";
import { Button } from "../ui/Button";
import { ActionMenu } from "../ui/ActionMenu";
import { SendInvoicePanel, lastEmailedLine } from "./SendInvoice";

type Invoice = components["schemas"]["Invoice"];
type InvoicePayment = components["schemas"]["InvoicePayment"];

// InvoiceAdminActions is every harbormaster action on one invoice: record an offline payment
// (whole or part), void, list the payments, refund a payment, and email the invoice. The
// invoice page (admin view) and the invoice row (the Payments list and the permit record)
// both render it, so an invoice is managed the same way everywhere.
export function InvoiceAdminActions({ invoice, onChange }: { invoice: Invoice; onChange: () => Promise<void> | void }) {
  const flash = useFlash();
  // The payment whose refund menu is open, or null.
  const [refunding, setRefunding] = useState<string | null>(null);
  const [method, setMethod] = useState<"cash" | "check" | "other">("check");
  const [reference, setReference] = useState("");
  // Blank = the whole balance. A smaller amount records a part-payment.
  const [partDollars, setPartDollars] = useState("");
  const [sending, setSending] = useState(false);

  async function record() {
    await apiCall(
      () =>
        api.POST("/admin/invoices/{id}/record-payment", {
          params: { path: { id: invoice.id } },
          body: { method, reference: reference || undefined, amountCents: partDollars.trim() ? dollarsToCents(partDollars) : undefined },
        }),
      {
        flash,
        success: partDollars.trim() ? "Part-payment recorded." : "Payment recorded.",
        errors: { 409: "This invoice may already be settled or have an active online checkout." },
        onSuccess: () => {
          setPartDollars("");
          void onChange();
        },
      },
    );
  }
  async function voidInvoice() {
    if (!window.confirm(`Void invoice ${invoice.reference}? Its owed lines are cancelled.`)) return;
    await apiCall(() => api.POST("/admin/invoices/{id}/void", { params: { path: { id: invoice.id } } }), {
      flash,
      success: "Invoice voided.",
      errors: { 409: "This invoice may have a payment or an active online checkout, so it can't be voided." },
      onSuccess: onChange,
    });
  }
  async function refund(payment: InvoicePayment, cancelPermit: boolean) {
    setRefunding(null);
    await apiCall(
      () => api.POST("/admin/payments/{id}/refund", { params: { path: { id: payment.id } }, body: { cancelPermit } }),
      {
      flash,
      success: cancelPermit
        ? "Refund issued and the permit cancelled."
        : "Refund issued. The permit stays active and its fee is owed again.",
      // A 409 carries the server's reason (for example, a bank payment still clearing), so
      // no fixed text overrides it here. apiCall falls back to its generic line.
      errors: { 503: "Online payments aren't configured." },
      onSuccess: () => void onChange(),
      },
    );
  }

  return (
    <>
      <div className="flex items-center gap-2 flex-wrap">
        {invoice.status === "open" && (
          <>
            <select
              className="rounded-sm border border-slate-300 px-2 py-1"
              value={method}
              onChange={(e) => setMethod(e.target.value as typeof method)}
              aria-label={`Payment method for ${invoice.reference}`}
            >
              <option value="check">Check</option>
              <option value="cash">Cash</option>
              <option value="other">Other</option>
            </select>
            <input
              className="rounded-sm border border-slate-300 px-2 py-1 w-32"
              placeholder={`${money(invoice.balanceCents)} (all)`}
              inputMode="decimal"
              value={partDollars}
              onChange={(e) => setPartDollars(e.target.value)}
              aria-label={`Amount paid for ${invoice.reference} (blank for the whole balance)`}
            />
            <input
              className="rounded-sm border border-slate-300 px-2 py-1 w-28"
              placeholder="Reference"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              aria-label={`Payment reference for ${invoice.reference}`}
            />
            <Button type="button" onClick={() => void record()}>
              Record payment
            </Button>
            <button type="button" className="text-sm text-red-700 underline" onClick={() => void voidInvoice()}>
              Void
            </button>
          </>
        )}
        {invoice.payments.length > 0 && (
          <ul className="basis-full space-y-0.5 text-slate-600" aria-label={`Payments on ${invoice.reference}`}>
            {invoice.payments.map((payment) => (
              <li key={payment.id}>
                {money(payment.amountCents)} by {paymentMethodLabel(payment.method, payment.cardBrand, payment.cardLast4)}
                {payment.method !== "card" && payment.method !== "us_bank_account" && payment.reference ? ` · ${payment.reference}` : ""}
                {paymentStateSuffix(payment)}
              </li>
            ))}
          </ul>
        )}
        {invoice.payments
          .filter((payment) => payment.status === "succeeded" && payment.charges[0]?.invoiceId === invoice.id)
          .map((payment) => {
            if (payment.refundStatus === "pending")
              return <span key={payment.id} className="text-sm text-amber-700">Refund pending in Stripe</span>;
            if (payment.refundStatus === "requires_action")
              return <span key={payment.id} className="text-sm text-amber-700">Refund needs action in Stripe</span>;
            if (payment.refundStatus === "partial")
              return (
                <span key={payment.id} className="text-sm text-amber-700">
                  {money(payment.refundedAmountCents)} partially refunded in Stripe; finish there
                </span>
              );
            if (payment.refundStatus === "succeeded")
              return <span key={payment.id} className="text-sm text-emerald-700">Refund confirmed</span>;
            return (
              <button
                key={payment.id}
                type="button"
                aria-expanded={refunding === payment.id}
                className="text-sm text-red-700 underline"
                onClick={() => setRefunding((cur) => (cur === payment.id ? null : payment.id))}
              >
                Refund {money(payment.amountCents)} payment
              </button>
            );
          })}
        {invoice.status !== "void" && (
          <span className="flex items-center gap-2">
            <button
              type="button"
              aria-expanded={sending}
              className="text-sm text-slate-600 underline"
              onClick={() => setSending((v) => !v)}
            >
              Email invoice
            </button>
            <span className="text-xs text-slate-400">{lastEmailedLine(invoice)}</span>
          </span>
        )}
      </div>
      {sending && (
        <SendInvoicePanel
          invoice={invoice}
          onSent={() => void onChange()}
          onClose={() => setSending(false)}
        />
      )}
      {invoice.payments
        .filter((payment) => payment.id === refunding)
        .map((payment) => (
          <RefundMenu
            key={payment.id}
            payment={payment}
            onRefund={(cancel) => void refund(payment, cancel)}
            onClose={() => setRefunding(null)}
          />
        ))}
    </>
  );
}

// RefundMenu drops down under a payment and asks the one question a refund needs: does the
// permit continue? It is the shared ActionMenu, so it matches the permit's Refund and Revoke.
function RefundMenu({
  payment,
  onRefund,
  onClose,
}: {
  payment: InvoicePayment;
  onRefund: (cancelPermit: boolean) => void;
  onClose: () => void;
}) {
  const t = refundMenuText(payment);
  return (
    <ActionMenu
      label="Refund options"
      question={t.question}
      lines={t.lines}
      note={t.money}
      options={[
        { label: "Refund only", description: t.only, tone: "neutral", onSelect: () => onRefund(false) },
        { label: "Refund and cancel the permit", description: t.cancel, tone: "danger", onSelect: () => onRefund(true) },
      ]}
      dismissLabel="Keep the payment"
      onDismiss={onClose}
    />
  );
}

// refundMenuText is the wording of the refund menu, for THIS payment's method. It is pure,
// so the promises it makes are checkable. A card refund moves money by itself; an offline
// refund only records that the office returned it, so the text must not promise otherwise.
export function refundMenuText(payment: {
  amountCents: number;
  method: string;
  cardBrand?: string | null;
  cardLast4?: string | null;
  charges: { invoiceReference: string; description: string; amountCents: number }[];
}): { question: string; lines: string[]; money: string; cancel: string; only: string } {
  const amount = money(payment.amountCents);
  const online = payment.method === "card" || payment.method === "us_bank_account";
  const noun =
    online
      ? payment.cardBrand
        ? `${paymentMethodLabel(payment.method, payment.cardBrand, payment.cardLast4)} payment`
        : payment.method === "us_bank_account" ? "bank payment" : "card payment"
      : payment.method === "other"
        ? "payment"
        : `${payment.method} payment`;
  return {
    question: `Refund the ${amount} ${noun}?`,
    lines: payment.charges.map((c) => `${c.invoiceReference}: ${c.description} (${money(c.amountCents)})`),
    money:
      online
        ? `Stripe returns ${amount} to ${payment.cardBrand ? paymentMethodLabel(payment.method, payment.cardBrand, payment.cardLast4) : payment.method === "us_bank_account" ? "the bank account that paid" : "the card that paid"}. The payer's bank can take 5 to 10 business days to show it. The payer gets an email when the refund is complete.`
        : `This records the refund only. No money moves by itself: the office must return ${amount} to the payer. The payer gets an email.`,
    cancel: "The permit is revoked and its spot is freed. Nothing is owed afterwards.",
    only: "The permit stays active and goes back to unpaid. A new payment is charged the fee for the method used.",
  };
}

// paymentStateSuffix says what became of a payment in the harbormaster's payments list: a
// bank payment still clearing, a bank payment the bank returned (with the date), or a refund.
export function paymentStateSuffix(payment: { status: string; achFailedAt?: string | null }): string {
  switch (payment.status) {
    case "processing":
      return " · clearing";
    case "failed":
      return payment.achFailedAt ? ` · failed ${new Date(payment.achFailedAt).toLocaleDateString()}` : " · failed";
    case "refunded":
      return " · refunded";
    default:
      return "";
  }
}
