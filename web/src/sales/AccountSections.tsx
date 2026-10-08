import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { centsToDollars, dollarsToCents, formatMoment, money } from "../lib/format";
import { Card } from "../ui/Card";
import { SaveButton } from "../ui/SaveButton";
import { PersonSection } from "../people/PersonHeader";
import { purchasesLine } from "./accountText";

type CustomerAccount = components["schemas"]["CustomerAccount"];
type MyAccount = components["schemas"]["MyAccount"];

// CustomerAccountSection is the admin's view of one customer's account: may they buy on account,
// the limit, what they owe on it, and the purchases not billed yet (each can be voided).
export function CustomerAccountSection({ userId }: { userId: string }) {
  const flash = useFlash();
  const [acct, setAcct] = useState<CustomerAccount | null>(null);
  const [saved, setSaved] = useState<{ allowed: boolean; limit: string }>({ allowed: false, limit: "" });
  const [allowed, setAllowed] = useState(false);
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState(false);
  const [limitErr, setLimitErr] = useState<string | null>(null);

  const apply = (a: CustomerAccount) => {
    setAcct(a);
    const s = { allowed: a.allowed, limit: a.limitCents == null ? "" : centsToDollars(a.limitCents) };
    setSaved(s);
    setAllowed(s.allowed);
    setLimit(s.limit);
  };
  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/users/{id}/account", { params: { path: { id: userId } } });
    if (data) apply(data);
  }, [userId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!acct) return null;
  const dirty = allowed !== saved.allowed || limit.trim() !== saved.limit;

  async function save(e: FormEvent) {
    e.preventDefault();
    setLimitErr(null);
    let limitCents: number | null = null;
    if (limit.trim()) {
      limitCents = dollarsToCents(limit);
      if (Number.isNaN(limitCents) || limitCents < 0) {
        setLimitErr("Enter a limit of $0.00 or more, or leave it empty for no limit.");
        return;
      }
    }
    setBusy(true);
    const { data, error, response } = await api.PUT("/admin/users/{id}/account", { params: { path: { id: userId } }, body: { allowed, limitCents } });
    setBusy(false);
    if (!response.ok || !data) {
      const msg = serverMessage(error) ?? "Couldn't save the account.";
      if (serverField(error) === "limitCents") setLimitErr(msg);
      else flash.error(msg);
      return;
    }
    flash.success("Account saved.");
    apply(data);
  }

  async function voidLine(id: string, description: string) {
    if (!window.confirm(`Void "${description}"? It is taken off the account.`)) return;
    const { error, response } = await api.POST("/admin/charges/{id}/void", { params: { path: { id } } });
    if (!response.ok) {
      flash.error(serverMessage(error) ?? "Couldn't void the purchase.");
      return;
    }
    flash.success("Purchase voided.");
    void load();
  }

  return (
    <PersonSection title="Account">
      <Card className="space-y-4 p-4">
        <form onSubmit={(e) => void save(e)} className="space-y-3" aria-label="Account settings">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="h-4 w-4" checked={allowed} onChange={(e) => setAllowed(e.target.checked)} />
            May buy on account
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">Limit (USD, empty = no limit)</span>
            <input
              className={`w-32 rounded-lg border px-3 py-2 ${limitErr ? "border-red-500" : "border-slate-300"}`}
              inputMode="decimal"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              aria-label="Account limit"
              placeholder="No limit"
            />
            {limitErr && <span className="mt-1 block text-xs text-red-600">{limitErr}</span>}
          </label>
          <SaveButton dirty={dirty} busy={busy} size="sm" />
        </form>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <dt className="text-xs text-slate-500">Unpaid on account</dt>
            <dd className="font-semibold tabular-nums text-slate-900">{money(acct.unpaidCents)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Not billed yet</dt>
            <dd className="font-semibold tabular-nums text-slate-900">
              {money(acct.unbilledCents)} · {acct.unbilledCount}
            </dd>
          </div>
        </dl>
        {acct.lines.length > 0 && (
          <ul className="divide-y rounded-lg border text-sm" aria-label="Unbilled purchases">
            {acct.lines.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0">
                  <span className="block text-slate-800">{l.description}</span>
                  <span className="block text-xs text-slate-500">{formatMoment(l.createdAt)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="tabular-nums">{money(l.amountCents)}</span>
                  <button type="button" className="text-xs underline text-red-600" onClick={() => void voidLine(l.id, l.description)} aria-label={`Void ${l.description}`}>
                    Void
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PersonSection>
  );
}

// MyAccountSection is the resident's own account: what they bought on account and have not
// been billed for yet. It is not part of "Balance due"; it becomes an invoice when billed.
// `account` is the caller's copy when it has one (the Payments page); otherwise it reads it.
export function MyAccountSection({ account }: { account?: MyAccount | null } = {}) {
  const [own, setOwn] = useState<MyAccount | null>(null);
  useEffect(() => {
    if (account === undefined) void api.GET("/me/account").then(({ data }) => setOwn(data ?? null));
  }, [account]);
  const acct = account === undefined ? own : account;
  if (!acct || acct.unbilledCount === 0) return null;
  return (
    <PersonSection title="On account">
      <Card className="p-4 text-sm">
        <p className="font-medium text-slate-800">{purchasesLine(acct.unbilledCents, acct.unbilledCount)}</p>
        <p className="mt-1 text-xs text-slate-500">The harbormaster bills these later on one invoice.</p>
        <ul className="mt-3 divide-y rounded-lg border" aria-label="Account purchases">
          {acct.lines.map((l, i) => (
            <li key={i} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0">
                <span className="block text-slate-800">{l.description}</span>
                <span className="block text-xs text-slate-500">{formatMoment(l.createdAt)}</span>
              </span>
              <span className="shrink-0 tabular-nums">{money(l.amountCents)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </PersonSection>
  );
}
