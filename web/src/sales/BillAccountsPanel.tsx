import { useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverMessage } from "../lib/apiCall";
import { formatDay, money } from "../lib/format";
import { Button } from "../ui/Button";

type BillAccountsResult = components["schemas"]["BillAccountsResult"];

// today gives the viewer's calendar day as YYYY-MM-DD.
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// billParams sends the viewer's time zone, so the through date is a day where the viewer is.
function billParams(dryRun: boolean) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return { params: { query: { dryRun, tz } } };
}

// BillAccountsPanel bills every customer's account purchases, one invoice per customer. It asks
// the server first with a dry run ("This creates N invoices …"), and bills only on confirm,
// because the invoices are emailed and cannot be taken back.
export function BillAccountsPanel({ onBilled, onClose }: { onBilled: () => void; onClose: () => void }) {
  const flash = useFlash();
  const [through, setThrough] = useState(today());
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<BillAccountsResult | null>(null);
  const [busy, setBusy] = useState(false);

  const body = () => ({ throughDate: through || undefined, note: note.trim() || undefined });

  async function check() {
    setBusy(true);
    const { data, error, response } = await api.POST("/admin/sales/bill-accounts", { ...billParams(true), body: body() });
    setBusy(false);
    if (!response.ok || !data) {
      flash.error(serverMessage(error) ?? "Couldn't check the account purchases.");
      return;
    }
    setPreview(data);
  }

  async function bill() {
    setBusy(true);
    const { data, error, response } = await api.POST("/admin/sales/bill-accounts", { ...billParams(false), body: body() });
    setBusy(false);
    if (!response.ok || !data) {
      flash.error(serverMessage(error) ?? "Couldn't bill the accounts.");
      return;
    }
    const skipped = data.notEmailed ?? 0;
    flash.success(
      `Created ${data.invoices} ${data.invoices === 1 ? "invoice" : "invoices"} for ${money(data.totalCents)}. ` +
        (skipped > 0
          ? `${skipped} ${skipped === 1 ? "invoice was" : "invoices were"} not emailed because the customer has no email address.`
          : "The emails are on their way."),
    );
    setPreview(null);
    onBilled();
    onClose();
  }

  const nInv = (n: number) => `${n} ${n === 1 ? "invoice" : "invoices"}`;
  const nCust = (n: number) => `${n} ${n === 1 ? "customer" : "customers"}`;

  return (
    <div role="group" aria-label="Bill account purchases" className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
      <div className="font-medium text-slate-800">Bill account purchases</div>
      <p className="text-slate-600">Each customer gets one invoice for every account purchase not billed yet, emailed with a button to pay it online.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className="mb-1 block text-slate-600">Purchases up to and including (your time zone)</span>
          <input
            type="date"
            className="rounded-lg border border-slate-300 px-3 py-2"
            value={through}
            onChange={(e) => {
              setThrough(e.target.value);
              setPreview(null);
            }}
            aria-label="Through date"
          />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-slate-600">Note (optional, shown above each invoice)</span>
        <textarea className="w-full rounded-lg border border-slate-300 px-3 py-2" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {preview && (
        <p role="status" className="rounded-lg border bg-white p-3 text-slate-800">
          {preview.invoices === 0
            ? `Nothing to bill up to ${formatDay(preview.throughDate || through)}.`
            : `This creates ${nInv(preview.invoices)} for ${nCust(preview.customers)}, ${money(preview.totalCents)} total.`}
        </p>
      )}
      <div className="flex items-center gap-3">
        {preview && preview.invoices > 0 ? (
          <>
            <Button type="button" disabled={busy} onClick={() => void bill()}>
              {busy ? "Billing…" : `Create and email ${nInv(preview.invoices)}`}
            </Button>
            <button type="button" className="text-slate-500 underline" onClick={() => setPreview(null)}>
              Back
            </button>
          </>
        ) : (
          <Button type="button" disabled={busy} onClick={() => void check()}>
            {busy ? "Checking…" : "Check what will be billed"}
          </Button>
        )}
        <button type="button" className="text-slate-500 underline" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
