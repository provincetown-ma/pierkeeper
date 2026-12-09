import { useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverMessage } from "../lib/apiCall";
import { formatDay, formatMoment, money } from "../lib/format";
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

// BillAccountsPanel bills unbilled account purchases, one invoice per customer. It asks the
// server first with a dry run so staff can uncheck items to leave unbilled, and bills only
// on confirm because the invoices are emailed and cannot be taken back.
export function BillAccountsPanel({ onBilled, onClose }: { onBilled: () => void; onClose: () => void }) {
  const flash = useFlash();
  const [through, setThrough] = useState(today());
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<BillAccountsResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const previewItems = preview?.items ?? [];
  const hasSelectableItems = previewItems.length > 0;
  const selectedItems = previewItems.filter((it) => selectedIds.has(it.chargeId));
  const selectedCustomers = hasSelectableItems
    ? new Set(selectedItems.map((it) => it.customerUserId)).size
    : (preview?.customers ?? 0);
  const selectedInvoices = hasSelectableItems ? selectedCustomers : (preview?.invoices ?? 0);
  const selectedTotalCents = hasSelectableItems
    ? selectedItems.reduce((sum, it) => sum + it.amountCents, 0)
    : (preview?.totalCents ?? 0);

  function toggleItem(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function check() {
    setBusy(true);
    const { data, error, response } = await api.POST("/admin/sales/bill-accounts", {
      ...billParams(true),
      body: { throughDate: through || undefined, note: note.trim() || undefined },
    });
    setBusy(false);
    if (!response.ok || !data) {
      flash.error(serverMessage(error) ?? "Couldn't check the account purchases.");
      return;
    }
    setPreview(data);
    setSelectedIds(new Set((data.items ?? []).map((it) => it.chargeId)));
  }

  async function bill() {
    setBusy(true);
    const { data, error, response } = await api.POST("/admin/sales/bill-accounts", {
      ...billParams(false),
      body: {
        throughDate: through || undefined,
        note: note.trim() || undefined,
        chargeIds: hasSelectableItems ? Array.from(selectedIds) : undefined,
      },
    });
    setBusy(false);
    if (!response.ok || !data) {
      flash.error(serverMessage(error) ?? "Couldn't bill the accounts.");
      return;
    }
    if (data.invoices === 0) {
      flash.info("Those purchases were already billed or voided.");
    } else {
      const skipped = data.notEmailed ?? 0;
      flash.success(
        `Created ${data.invoices} ${data.invoices === 1 ? "invoice" : "invoices"} for ${money(data.totalCents)}. ` +
          (skipped > 0
            ? `${skipped} ${skipped === 1 ? "invoice was" : "invoices were"} not emailed because the customer has no email address.`
            : "The emails are on their way."),
      );
    }
    setPreview(null);
    setSelectedIds(new Set());
    onBilled();
    onClose();
  }

  const nInv = (n: number) => `${n} ${n === 1 ? "invoice" : "invoices"}`;
  const nCust = (n: number) => `${n} ${n === 1 ? "customer" : "customers"}`;

  return (
    <div role="group" aria-label="Bill account purchases" className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
      <div className="font-medium text-slate-800">Bill account purchases</div>
      <p className="text-slate-600">Each customer gets one invoice for the selected purchases, emailed with a button to pay it online.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className="mb-1 block text-slate-600">Purchases up to and including (your time zone)</span>
          <input
            type="date"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2"
            value={through}
            onChange={(e) => {
              setThrough(e.target.value);
              setPreview(null);
              setSelectedIds(new Set());
            }}
            aria-label="Through date"
          />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-slate-600">Note (optional, shown above each invoice)</span>
        <textarea className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {preview && (
        <div className="space-y-2">
          {hasSelectableItems && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  {selectedItems.length} of {previewItems.length} selected
                </span>
                <button
                  type="button"
                  className="underline"
                  onClick={() =>
                    setSelectedIds(
                      selectedItems.length === previewItems.length
                        ? new Set()
                        : new Set(previewItems.map((it) => it.chargeId)),
                    )
                  }
                >
                  {selectedItems.length === previewItems.length ? "Clear all" : "Select all"}
                </button>
              </div>
              <ul aria-label="Purchases to bill" className="max-h-72 divide-y overflow-y-auto rounded-lg border bg-white">
                {previewItems.map((item) => (
                  <li key={item.chargeId}>
                    <label className="flex cursor-pointer items-start justify-between gap-3 px-3 py-2 hover:bg-slate-50">
                      <span className="flex min-w-0 items-start gap-2.5">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 shrink-0"
                          checked={selectedIds.has(item.chargeId)}
                          onChange={() => toggleItem(item.chargeId)}
                          aria-label={`${item.customerName}: ${item.description}`}
                        />
                        <span className="min-w-0">
                          <span className="block break-words font-medium text-slate-800">{item.customerName}</span>
                          <span className="block break-words text-slate-700">{item.description}</span>
                          <span className="block text-xs text-slate-500">{formatMoment(item.createdAt)}</span>
                        </span>
                      </span>
                      <span className="shrink-0 font-medium tabular-nums text-slate-900">{money(item.amountCents)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p role="status" className="rounded-lg border bg-white p-3 text-slate-800">
            {preview.invoices === 0
              ? `Nothing to bill up to ${formatDay(preview.throughDate || through)}.`
              : hasSelectableItems && selectedItems.length === 0
                ? "Choose at least one purchase to bill."
                : `This creates ${nInv(selectedInvoices)} for ${nCust(selectedCustomers)}, ${money(selectedTotalCents)} total.`}
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {preview && preview.invoices > 0 ? (
          <>
            <Button type="button" disabled={busy || (hasSelectableItems && selectedItems.length === 0)} onClick={() => void bill()}>
              {busy ? "Billing…" : `Create and email ${nInv(selectedInvoices)}`}
            </Button>
            <button
              type="button"
              className="text-slate-500 underline"
              onClick={() => {
                setPreview(null);
                setSelectedIds(new Set());
              }}
            >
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
