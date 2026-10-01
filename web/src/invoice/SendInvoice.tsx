import { useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverMessage } from "../lib/apiCall";
import { formatMoment } from "../lib/format";
import { Button } from "../ui/Button";

type Invoice = components["schemas"]["Invoice"];
type InvoiceEmail = components["schemas"]["InvoiceEmail"];

// emailState says in words what the provider reported for one email.
export function emailState(e: InvoiceEmail): string {
  if (e.bouncedAt) return "Bounced: the address did not accept it";
  if (!e.tracked) return e.kind === "welcome" ? "Sent with the welcome email (not tracked)" : "Sent (not tracked: it carries a set-password link)";
  if (e.openedAt) return e.openCount > 1 ? `Opened ${e.openCount} times` : "Opened";
  if (e.deliveredAt) return "Delivered";
  return "Sent";
}

// lastEmailedLine is the one line an invoice list shows about email.
export function lastEmailedLine(invoice: Invoice): string {
  return invoice.lastEmailedAt ? `Emailed ${formatMoment(invoice.lastEmailedAt)}` : "Not emailed yet";
}

// SendInvoicePanel opens in the page flow under "Email invoice": who it goes to, an optional
// note from the harbormaster shown above the invoice, and Send. Under it, every email that
// delivered this invoice (on the detail read), so the harbormaster can see it arrived.
export function SendInvoicePanel({ invoice, onSent, onClose }: { invoice: Invoice; onSent: () => void; onClose: () => void }) {
  const flash = useFlash();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const to = invoice.holderEmail ?? "the holder";

  async function send() {
    setBusy(true);
    const { error, response } = await api.POST("/admin/invoices/{id}/resend", {
      params: { path: { id: invoice.id } },
      body: note.trim() ? { note: note.trim() } : {},
    });
    setBusy(false);
    if (!response.ok) {
      flash.error(serverMessage(error) ?? "Couldn't send the invoice. Please try again.");
      return;
    }
    flash.success(`Invoice ${invoice.reference} emailed to ${to}.`);
    setNote("");
    onSent();
  }

  return (
    <div role="group" aria-label={`Email invoice ${invoice.reference}`} className="w-full basis-full space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
      <div className="font-medium text-slate-800">
        Email invoice {invoice.reference} to {to}
      </div>
      <label className="block">
        <span className="mb-1 block text-slate-600">Note (optional, shown above the invoice)</span>
        <textarea
          className="w-full rounded-lg border border-slate-300 px-3 py-2"
          rows={2}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="For example: Due before you launch in May."
        />
      </label>
      <div className="flex items-center gap-3">
        <Button type="button" disabled={busy} onClick={() => void send()}>
          {busy ? "Sending…" : "Send"}
        </Button>
        <button type="button" className="text-slate-500 underline" onClick={onClose}>
          Close
        </button>
      </div>
      {invoice.emails && invoice.emails.length > 0 && (
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Sent before</div>
          <ul className="space-y-0.5 text-slate-600" aria-label={`Emails for ${invoice.reference}`}>
            {[...invoice.emails].reverse().map((e) => (
              <li key={e.id}>
                {formatMoment(e.sentAt)} to {e.to} · {emailState(e)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// SendOpenInvoicesPanel emails every open invoice that has money due, with one optional note.
// By default it skips an invoice emailed in the last 7 days, so a second press does not email
// a person twice.
export function SendOpenInvoicesPanel({ openCount, onSent, onClose }: { openCount: number; onSent: () => void; onClose: () => void }) {
  const flash = useFlash();
  const [note, setNote] = useState("");
  const [skipRecent, setSkipRecent] = useState(true);
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    const { data, error, response } = await api.POST("/admin/invoices/send-open", {
      body: { note: note.trim() || undefined, skipSentWithinDays: skipRecent ? 7 : 0 },
    });
    setBusy(false);
    if (!response.ok || !data) {
      flash.error(serverMessage(error) ?? "Couldn't send the invoices. Please try again.");
      return;
    }
    const sent = `Emailed ${data.sent} ${data.sent === 1 ? "invoice" : "invoices"}.`;
    const skipped = data.skipped > 0 ? ` Skipped ${data.skipped} emailed in the last 7 days.` : "";
    flash.success(sent + skipped);
    setNote("");
    onSent();
    onClose();
  }

  return (
    <div role="group" aria-label="Email open invoices" className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
      <div className="font-medium text-slate-800">
        Email every open invoice with money due ({openCount} open)
      </div>
      <p className="text-slate-600">Each holder gets their own invoice, with a button to pay it online.</p>
      <label className="block">
        <span className="mb-1 block text-slate-600">Note (optional, shown above each invoice)</span>
        <textarea
          className="w-full rounded-lg border border-slate-300 px-3 py-2"
          rows={2}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="For example: A reminder that season fees are due by May 1."
        />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={skipRecent} onChange={(e) => setSkipRecent(e.target.checked)} />
        <span>Skip invoices emailed in the last 7 days</span>
      </label>
      <div className="flex items-center gap-3">
        <Button type="button" disabled={busy || openCount === 0} onClick={() => void send()}>
          {busy ? "Sending…" : "Send"}
        </Button>
        <button type="button" className="text-slate-500 underline" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
