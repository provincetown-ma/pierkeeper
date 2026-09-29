import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money, dollarsToCents } from "../lib/format";
import { Button } from "../ui/Button";
import { GLCodeSelect } from "../ui/GLCodeSelect";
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

function InvoiceRow({ invoice, onChange }: { invoice: Invoice; onChange: () => Promise<void> }) {
  const flash = useFlash();
  const [method, setMethod] = useState<"cash" | "check" | "other">("check");
  const [reference, setReference] = useState("");

  const holder = invoice.holderName || invoice.holderEmail || "—";

  async function record() {
    await apiCall(
      () =>
        api.POST("/admin/invoices/{id}/record-payment", {
          params: { path: { id: invoice.id } },
          body: { method, reference: reference || undefined },
        }),
      {
        flash,
        success: "Payment recorded.",
        errors: { 409: "This invoice may already be settled or have an active online checkout." },
        onSuccess: onChange,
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
  async function refund(payment: InvoicePayment) {
    if (!window.confirm(refundConfirmText(payment))) return;
    await apiCall(() => api.POST("/admin/payments/{id}/refund", { params: { path: { id: payment.id } } }), {
      flash,
      success: "Refund request accepted. Stripe status will update here.",
      errors: {
        409: "That payment isn't refundable or needs reconciliation in Stripe.",
        503: "Online payments aren't configured.",
      },
      onSuccess: onChange,
    });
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
              <button key={payment.id} type="button" className="text-sm text-red-700 underline" onClick={() => void refund(payment)}>
                Refund {money(payment.amountCents)} payment
              </button>
            );
          })}
        <button type="button" className="text-sm text-slate-500 underline" onClick={() => void resend()}>
          Resend email
        </button>
      </div>
    </li>
  );
}

// refundConfirmText is the confirmation a harbormaster reads before refunding. It says what
// actually happens for THIS payment's method. A card refund moves money by itself; an offline
// refund only records that the office returned it, so the text must not promise otherwise.
export function refundConfirmText(payment: {
  amountCents: number;
  method: string;
  charges: { invoiceReference: string; description: string; amountCents: number }[];
}): string {
  const amount = money(payment.amountCents);
  const coverage = payment.charges
    .map((c) => `• ${c.invoiceReference}: ${c.description} (${money(c.amountCents)})`)
    .join("\n");
  const noun = payment.method === "card" ? "card payment" : payment.method === "other" ? "payment" : `${payment.method} payment`;
  const what =
    payment.method === "card"
      ? `Stripe returns ${amount} to the card that paid. The payer's bank can take 5 to 10 business days to show it.`
      : `This records the refund only. No money moves by itself: the office must return ${amount} to the payer.`;
  return [
    `Refund the ${amount} ${noun}?`,
    `These charges become refunded:\n${coverage}`,
    what,
    "The payer gets an email when the refund is complete.",
    "The permit stays active. To cancel it, revoke it on the Permits tab.",
  ].join("\n\n");
}
