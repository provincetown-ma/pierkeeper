import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money, dollarsToCents, paymentMethodLabel } from "../lib/format";
import { Button } from "../ui/Button";
import { GLCodeSelect } from "../ui/GLCodeSelect";
import { ActionMenu } from "../ui/ActionMenu";
import { InvoiceStatusBadge } from "./InvoiceShow";

type Invoice = components["schemas"]["Invoice"];
type InvoicePayment = components["schemas"]["InvoicePayment"];
type GLCode = components["schemas"]["GLCode"];
type PickerUser = components["schemas"]["PickerUser"];

type DraftLine = { description: string; amountDollars: string; glCodeId: string | null };

// InvoicesView is the HM's invoice ledger on the console Payments tab: list + status
// filter, per-invoice actions (record offline payment / void / resend email), and the
// manual "New invoice" form (holder + memo + GL-coded lines). Extracted from
// AdminConsole.tsx to keep the console composable (convention #15).
export function InvoicesView({ brand }: { brand: string }) {
  const flash = useFlash();
  const [filter, setFilter] = useState<"" | "open" | "paid" | "void" | "refunded">("");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [codes, setCodes] = useState<GLCode[]>([]);
  const [users, setUsers] = useState<PickerUser[]>([]);
  const [showNew, setShowNew] = useState(false);

  // New-invoice draft.
  const [holderId, setHolderId] = useState("");
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([{ description: "", amountDollars: "", glCodeId: null }]);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/invoices", {
      params: { query: filter ? { status: filter } : {} },
    });
    setInvoices(data ?? []);
  }, [filter]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void api.GET("/admin/gl-codes").then(({ data }) => setCodes(data ?? []));
    void api.GET("/admin/harbor/users").then(({ data }) => setUsers(data ?? []));
  }, []);

  const createGLCode = useCallback(
    async (code: string): Promise<GLCode | null> => {
      const { data, response } = await api.POST("/admin/gl-codes", { body: { code } });
      if (!response.ok || !data) {
        flash.error("Couldn't create that GL code.");
        return null;
      }
      setCodes((prev) => (prev.some((c) => c.id === data.id) ? prev : [...prev, data].sort((a, b) => a.code.localeCompare(b.code))));
      return data;
    },
    [flash],
  );

  async function createInvoice(e: FormEvent) {
    e.preventDefault();
    if (!holderId) {
      flash.error("Pick the boater to invoice.");
      return;
    }
    const bodyLines: { description: string; amountCents: number; glCodeId: string }[] = [];
    for (const l of lines) {
      const cents = dollarsToCents(l.amountDollars || "0");
      if (!l.description.trim() || Number.isNaN(cents) || cents <= 0 || !l.glCodeId) {
        flash.error("Every line needs a description, an amount above $0, and a GL code.");
        return;
      }
      bodyLines.push({ description: l.description.trim(), amountCents: cents, glCodeId: l.glCodeId });
    }
    await apiCall(
      () => api.POST("/admin/invoices", { body: { holderUserId: holderId, memo: memo.trim() || undefined, lines: bodyLines } }),
      {
        flash,
        success: "Invoice created.",
        errors: { 400: "Check the invoice lines and try again." },
        onSuccess: () => {
          setShowNew(false);
          setHolderId("");
          setMemo("");
          setLines([{ description: "", amountDollars: "", glCodeId: null }]);
          void load();
        },
      },
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-slate-800">Invoices</h2>
        <div className="flex items-center gap-2">
          <select
            className="rounded border border-slate-300 px-2 py-1 text-sm"
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
            aria-label="Filter invoices by status"
          >
            <option value="">All</option>
            <option value="open">Open</option>
            <option value="paid">Paid</option>
            <option value="void">Void</option>
            <option value="refunded">Refunded</option>
          </select>
          <Button type="button" onClick={() => setShowNew((v) => !v)}>
            {showNew ? "Close" : "New invoice"}
          </Button>
        </div>
      </div>

      {showNew && (
        <form onSubmit={createInvoice} className="rounded-lg border bg-slate-50 p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              <span className="block text-slate-600 mb-1">Boater</span>
              <select
                className="w-full rounded border border-slate-300 px-2 py-1.5"
                value={holderId}
                onChange={(e) => setHolderId(e.target.value)}
                aria-label="Boater to invoice"
              >
                <option value="">— pick a boater —</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName ? `${u.displayName} (${u.email})` : u.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="block text-slate-600 mb-1">Memo (optional)</span>
              <input
                className="w-full rounded border border-slate-300 px-2 py-1.5"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="Dock repair"
              />
            </label>
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_7rem_14rem_auto] gap-2 items-start">
              <input
                className="rounded border border-slate-300 px-2 py-1.5 text-sm"
                placeholder="Line description"
                aria-label={`Line ${i + 1} description`}
                value={l.description}
                onChange={(e) => setLines((prev) => prev.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))}
              />
              <input
                className="rounded border border-slate-300 px-2 py-1.5 text-sm"
                placeholder="$"
                inputMode="decimal"
                aria-label={`Line ${i + 1} amount`}
                value={l.amountDollars}
                onChange={(e) => setLines((prev) => prev.map((x, j) => (j === i ? { ...x, amountDollars: e.target.value } : x)))}
              />
              <GLCodeSelect
                id={`inv-line-${i}-gl`}
                codes={codes}
                value={l.glCodeId}
                onChange={(id) => setLines((prev) => prev.map((x, j) => (j === i ? { ...x, glCodeId: id } : x)))}
                onCreate={createGLCode}
              />
              <button
                type="button"
                className="text-slate-400 hover:text-red-600 text-sm py-1.5"
                aria-label={`Remove line ${i + 1}`}
                onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((_, j) => j !== i) : prev))}
              >
                ✕
              </button>
            </div>
          ))}
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="text-sm underline"
              style={{ color: brand }}
              onClick={() => setLines((prev) => [...prev, { description: "", amountDollars: "", glCodeId: null }])}
            >
              Add line
            </button>
            <Button type="submit">Create invoice</Button>
          </div>
        </form>
      )}

      <ul className="space-y-2">
        {invoices.map((inv) => (
          <InvoiceRow key={inv.id} invoice={inv} onChange={load} />
        ))}
        {invoices.length === 0 && <li className="text-slate-400 text-sm">No invoices.</li>}
      </ul>
    </section>
  );
}

// InvoiceRow is one invoice with every harbormaster action on it: record an offline payment,
// void, resend the email, and refund a payment. The console's Payments tab and the record
// page (RecordPayments) both render it, so an invoice behaves the same everywhere.
export function InvoiceRow({ invoice, onChange }: { invoice: Invoice; onChange: () => Promise<void> | void }) {
  const flash = useFlash();
  // The payment whose refund menu is open, or null.
  const [refunding, setRefunding] = useState<string | null>(null);
  const [method, setMethod] = useState<"cash" | "check" | "other">("check");
  const [reference, setReference] = useState("");
  // Blank = the whole balance. A smaller amount records a part-payment.
  const [partDollars, setPartDollars] = useState("");

  const holder = invoice.holderName || invoice.holderEmail || "—";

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
  async function resend() {
    await apiCall(() => api.POST("/admin/invoices/{id}/resend", { params: { path: { id: invoice.id } } }), {
      flash,
      success: "Invoice email re-sent.",
    });
  }

  return (
    <li className="rounded-lg border bg-white p-3 text-sm space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono font-medium">{invoice.reference}</span>
          <InvoiceStatusBadge status={invoice.status} />
          <span className="text-slate-500 truncate">{holder}</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {invoice.balanceCents > 0 && <span className="text-amber-700 font-medium">{money(invoice.balanceCents)} due</span>}
          <span className="tabular-nums font-medium">{money(invoice.totalCents)}</span>
          <span className="text-slate-400">{new Date(invoice.issuedAt).toLocaleDateString()}</span>
        </div>
      </div>
      {invoice.memo && <div className="text-slate-500">{invoice.memo}</div>}
      <div className="flex items-center gap-2 flex-wrap">
        {invoice.status === "open" && (
          <>
            <select
              className="rounded border border-slate-300 px-2 py-1"
              value={method}
              onChange={(e) => setMethod(e.target.value as typeof method)}
              aria-label={`Payment method for ${invoice.reference}`}
            >
              <option value="check">Check</option>
              <option value="cash">Cash</option>
              <option value="other">Other</option>
            </select>
            <input
              className="rounded border border-slate-300 px-2 py-1 w-32"
              placeholder={`${money(invoice.balanceCents)} (all)`}
              inputMode="decimal"
              value={partDollars}
              onChange={(e) => setPartDollars(e.target.value)}
              aria-label={`Amount paid for ${invoice.reference} (blank for the whole balance)`}
            />
            <input
              className="rounded border border-slate-300 px-2 py-1 w-28"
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
        <button type="button" className="text-sm text-slate-500 underline" onClick={() => void resend()}>
          Resend email
        </button>
      </div>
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
    </li>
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
