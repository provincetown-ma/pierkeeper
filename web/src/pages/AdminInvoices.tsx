import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { dollarsToCents } from "../lib/format";
import { Button } from "../ui/Button";
import { GLCodeSelect } from "../ui/GLCodeSelect";
import { InvoiceRow } from "../invoice/InvoiceRow";
import { SendOpenInvoicesPanel } from "../invoice/SendInvoice";
import { BillAccountsPanel } from "../sales/BillAccountsPanel";

type Invoice = components["schemas"]["Invoice"];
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
  const [showSendOpen, setShowSendOpen] = useState(false);
  const [showBill, setShowBill] = useState(false);
  // Email the new invoice now (default), or create it and send it later.
  const [sendNow, setSendNow] = useState(true);
  const [note, setNote] = useState("");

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
      flash.error("Pick the customer to invoice.");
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
      () => api.POST("/admin/invoices", {
          body: { holderUserId: holderId, memo: memo.trim() || undefined, lines: bodyLines, sendEmail: sendNow, note: sendNow && note.trim() ? note.trim() : undefined },
        }),
      {
        flash,
        success: sendNow ? "Invoice created and emailed." : "Invoice created. Email it when you are ready.",
        // A 400 carries the server's reason, e.g. which line has an inactive GL code.
        onSuccess: () => {
          setShowNew(false);
          setHolderId("");
          setMemo("");
          setNote("");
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
            className="rounded-sm border border-slate-300 px-2 py-1 text-sm"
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
          <Button type="button" variant="secondary" aria-expanded={showBill} onClick={() => setShowBill((v) => !v)}>
            Bill account purchases
          </Button>
          <Button type="button" variant="secondary" aria-expanded={showSendOpen} onClick={() => setShowSendOpen((v) => !v)}>
            Email open invoices
          </Button>
          <Button type="button" onClick={() => setShowNew((v) => !v)}>
            {showNew ? "Close" : "New invoice"}
          </Button>
        </div>
      </div>

      {showBill && <BillAccountsPanel onBilled={() => void load()} onClose={() => setShowBill(false)} />}

      {showSendOpen && (
        <SendOpenInvoicesPanel
          openCount={invoices.filter((i) => i.status === "open" && i.balanceCents > 0).length}
          onSent={() => void load()}
          onClose={() => setShowSendOpen(false)}
        />
      )}

      {showNew && (
        <form onSubmit={createInvoice} className="rounded-lg border bg-slate-50 p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              <span className="block text-slate-600 mb-1">Customer</span>
              <select
                className="w-full rounded-sm border border-slate-300 px-2 py-1.5"
                value={holderId}
                onChange={(e) => setHolderId(e.target.value)}
                aria-label="Customer to invoice"
              >
                <option value="">— pick a customer —</option>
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
                className="w-full rounded-sm border border-slate-300 px-2 py-1.5"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="Dock repair"
              />
            </label>
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_7rem_14rem_auto] gap-2 items-start">
              <input
                className="rounded-sm border border-slate-300 px-2 py-1.5 text-sm"
                placeholder="Line description"
                aria-label={`Line ${i + 1} description`}
                value={l.description}
                onChange={(e) => setLines((prev) => prev.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))}
              />
              <input
                className="rounded-sm border border-slate-300 px-2 py-1.5 text-sm"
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
          {sendNow && (
            <label className="block text-sm">
              <span className="block text-slate-600 mb-1">Note in the email (optional)</span>
              <textarea
                className="w-full rounded-sm border border-slate-300 px-2 py-1.5"
                rows={2}
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="text-sm underline"
              style={{ color: brand }}
              onClick={() => setLines((prev) => [...prev, { description: "", amountDollars: "", glCodeId: null }])}
            >
              Add line
            </button>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={sendNow} onChange={(e) => setSendNow(e.target.checked)} />
              <span>Email it to them now</span>
            </label>
            <Button type="submit">{sendNow ? "Create and email" : "Create invoice"}</Button>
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
