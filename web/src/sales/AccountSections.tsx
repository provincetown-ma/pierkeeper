import { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { centsToDollars, dollarsToCents, formatMoment, money } from "../lib/format";
import { useAutosave } from "../lib/useAutosave";
import { Card } from "../ui/Card";
import { FormShell } from "../ui/FormShell";
import { SaveStatus } from "../ui/SaveStatus";
import { PersonSection } from "../people/PersonHeader";
import { StateGlyph } from "../tideline/StateGlyph";
import { purchasesLine } from "./accountText";

type CustomerAccount = components["schemas"]["CustomerAccount"];
type MyAccount = components["schemas"]["MyAccount"];
type AccountDraft = { allowed: boolean; limit: string };

const LIMIT_ERROR = "Enter a limit of $0.00 or more, or leave it empty for no limit.";

const PRIMARY_BTN_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg bg-tideline-magenta px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-9 motion-reduce:transition-none";

const RETRY_BTN_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3 py-1.5 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-9 motion-reduce:transition-none";

function parseLimitCents(raw: string): number | null | "invalid" {
  const t = raw.trim();
  if (!t) return null;
  const cents = dollarsToCents(t);
  if (Number.isNaN(cents) || cents < 0) return "invalid";
  return cents;
}

// CustomerAccountSection is the admin's view of one customer's account: may they buy on account,
// the limit, what they owe on it, and the purchases not billed yet (each can be voided or billed now).
export function CustomerAccountSection({
  userId,
  onBilled,
  variant = "legacy",
  embedded = false,
}: {
  userId: string;
  onBilled?: () => void;
  variant?: "legacy" | "tideline";
  embedded?: boolean;
}) {
  const flash = useFlash();
  const [acct, setAcct] = useState<CustomerAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [allowed, setAllowed] = useState(false);
  const [allowedErr, setAllowedErr] = useState<string | null>(null);
  const [limit, setLimit] = useState("");
  const [limitErr, setLimitErr] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [billing, setBilling] = useState(false);
  const [billNote, setBillNote] = useState("");
  const [billBusy, setBillBusy] = useState(false);
  const savedRef = useRef<AccountDraft>({ allowed: false, limit: "" });
  const draftRef = useRef<AccountDraft>({ allowed: false, limit: "" });
  const knownLineIdsRef = useRef<Set<string>>(new Set());

  const apply = useCallback((a: CustomerAccount, force = false) => {
    setAcct(a);
    if (a.lines.length === 0) {
      setBilling(false);
      setBillNote("");
    }
    setSelectedIds((prev) => {
      if (force) {
        knownLineIdsRef.current = new Set(a.lines.map((l) => l.id));
        return new Set(a.lines.map((l) => l.id));
      }
      const next = new Set<string>();
      for (const l of a.lines) {
        if (prev.has(l.id) || !knownLineIdsRef.current.has(l.id)) next.add(l.id);
      }
      knownLineIdsRef.current = new Set(a.lines.map((l) => l.id));
      return next;
    });
    const nextSaved: AccountDraft = { allowed: a.allowed, limit: a.limitCents == null ? "" : centsToDollars(a.limitCents) };
    const isClean = draftRef.current.allowed === savedRef.current.allowed && draftRef.current.limit.trim() === savedRef.current.limit;
    savedRef.current = nextSaved;
    if (force || isClean) {
      draftRef.current = nextSaved;
      setAllowed(nextSaved.allowed);
      setLimit(nextSaved.limit);
    }
  }, []);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    setLoadError(null);
    try {
      const { data, error, response } = await api.GET("/admin/users/{id}/account", { params: { path: { id: userId } } });
      if (!response.ok || !data) {
        setLoadError(serverMessage(error) ?? "Could not load buying-on-account details.");
        return;
      }
      setLoadError(null);
      apply(data, force);
    } catch {
      setLoadError("Could not load buying-on-account details.");
    } finally {
      setLoading(false);
    }
  }, [apply, userId]);

  const validateAccount = useCallback((): boolean => {
    if (parseLimitCents(draftRef.current.limit) === "invalid") {
      setLimitErr(LIMIT_ERROR);
      return false;
    }
    return true;
  }, []);

  const saveAccount = useCallback(async () => {
    const d = draftRef.current;
    const s = savedRef.current;
    if (d.allowed === s.allowed && d.limit.trim() === s.limit.trim()) return { ok: true };
    const parsed = parseLimitCents(d.limit);
    if (parsed === "invalid") {
      setLimitErr(LIMIT_ERROR);
      return { ok: false, error: LIMIT_ERROR };
    }
    const { data, error, response } = await api.PUT("/admin/users/{id}/account", {
      params: { path: { id: userId } },
      body: { allowed: d.allowed, limitCents: parsed },
    });
    if (!response.ok || !data) {
      const msg = serverMessage(error) ?? "Couldn't save the account.";
      const field = serverField(error);
      if (field === "limitCents") {
        setAllowedErr(null);
        setLimitErr(msg);
        return { ok: false, error: "Could not save changes." };
      }
      if (field === "allowed") {
        setLimitErr(null);
        setAllowedErr(msg);
        return { ok: false, error: msg };
      }
      setAllowedErr(null);
      return { ok: false, error: msg };
    }
    setAllowedErr(null);
    setLimitErr(null);
    const nextSaved: AccountDraft = { allowed: data.allowed, limit: data.limitCents == null ? "" : centsToDollars(data.limitCents) };
    const noNewEdits = draftRef.current.allowed === d.allowed && draftRef.current.limit === d.limit;
    savedRef.current = nextSaved;
    setAcct(data);
    if (noNewEdits) {
      draftRef.current = nextSaved;
      setAllowed(nextSaved.allowed);
      setLimit(nextSaved.limit);
    }
    return { ok: true };
  }, [userId]);

  const autosave = useAutosave({
    save: saveAccount,
    validate: validateAccount,
  });
  const { reset: resetAutosave } = autosave;

  const prevUserId = useRef(userId);
  useEffect(() => {
    const changed = prevUserId.current !== userId;
    if (changed) {
      prevUserId.current = userId;
      resetAutosave();
      setAcct(null);
      setLoading(true);
      setLoadError(null);
      setAllowedErr(null);
      setLimitErr(null);
      setBilling(false);
      setBillNote("");
      knownLineIdsRef.current = new Set();
      savedRef.current = { allowed: false, limit: "" };
      draftRef.current = { allowed: false, limit: "" };
    }
    void load(true);
  }, [load, resetAutosave, userId]);

  function wrap(content: React.ReactNode) {
    if (variant === "tideline") {
      return (
        <div className="space-y-3 border-t border-tideline-line pt-4">
          <h3 className="text-sm font-semibold text-tideline-abyss">Buying on account</h3>
          {content}
        </div>
      );
    }
    return (
      <PersonSection title="Account">
        <Card className="space-y-4 p-4">{content}</Card>
      </PersonSection>
    );
  }

  if (loading && !acct) {
    return wrap(
      <p role="status" className="text-sm text-tideline-slate">
        Loading buying-on-account details…
      </p>,
    );
  }

  if (loadError && !acct) {
    return wrap(
      <div role="alert" className="space-y-2.5">
        <p className="text-sm text-tideline-abyss">{loadError}</p>
        <button type="button" onClick={() => void load(true)} className={RETRY_BTN_CLASS}>
          Retry
        </button>
      </div>,
    );
  }

  if (!acct) return null;

  const selectedLines = acct.lines.filter((l) => selectedIds.has(l.id));
  const selectedCents = selectedLines.reduce((sum, l) => sum + l.amountCents, 0);

  function toggleLine(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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

  async function billCustomerNow() {
    if (selectedLines.length === 0) return;
    setBillBusy(true);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const { data, error, response } = await api.POST("/admin/sales/bill-accounts", {
      params: { query: { dryRun: false, tz } },
      body: {
        customerUserId: userId,
        chargeIds: selectedLines.map((l) => l.id),
        note: billNote.trim() || undefined,
      },
    });
    setBillBusy(false);
    if (!response.ok || !data) {
      flash.error(serverMessage(error) ?? "Couldn't bill the purchases.");
      return;
    }
    if (data.invoices === 0) {
      flash.info("Those purchases were already billed or voided.");
    } else if ((data.notEmailed ?? 0) > 0) {
      flash.success(`Created 1 invoice for ${money(data.totalCents)}. It was not emailed because the customer has no email address.`);
    } else {
      flash.success(`Created 1 invoice for ${money(data.totalCents)}. The email is on its way.`);
    }
    setBilling(false);
    setBillNote("");
    await load(true);
    onBilled?.();
  }

  return wrap(
    <div className="space-y-4">
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span>{loadError}</span>
          <button type="button" onClick={() => void load(true)} className={RETRY_BTN_CLASS}>
            Retry
          </button>
        </div>
      )}
      <FormShell
        embedded={embedded}
        onSubmit={(e) => {
          e?.preventDefault();
          void autosave.flush();
        }}
        className="space-y-3"
        aria-label="Account settings"
      >
        <div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-tideline-abyss sm:min-h-9">
            <input
              type="checkbox"
              className="h-4 w-4 accent-tideline-magenta"
              checked={allowed}
              onChange={(e) => {
                const next = e.target.checked;
                setAllowedErr(null);
                draftRef.current = { ...draftRef.current, allowed: next };
                setAllowed(next);
                void autosave.saveNow();
              }}
            />
            May buy on account
          </label>
          {allowedErr && <span className="mt-1 block text-xs text-red-600">{allowedErr}</span>}
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-tideline-slate">Limit (USD, empty = no limit)</span>
          <input
            className={`tideline-tabular min-h-11 w-36 rounded-lg border bg-tideline-paper px-3 py-2 text-sm text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-10 ${limitErr ? "border-red-500" : "border-tideline-line"}`}
            inputMode="decimal"
            value={limit}
            onChange={(e) => {
              const val = e.target.value;
              draftRef.current = { ...draftRef.current, limit: val };
              setLimit(val);
              if (parseLimitCents(val) === "invalid") {
                setLimitErr(LIMIT_ERROR);
                return;
              }
              setLimitErr(null);
              autosave.schedule();
            }}
            onBlur={() => void autosave.flush()}
            aria-label="Account limit"
            placeholder="No limit"
          />
          {limitErr && <span className="mt-1 block text-xs text-red-600">{limitErr}</span>}
        </label>
        <div className="[&_button]:min-h-11 sm:[&_button]:min-h-9">
          <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
        </div>
      </FormShell>
      <dl className="grid grid-cols-1 gap-3 border-t border-tideline-line pt-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-tideline-muted">Unpaid on account</dt>
          <dd
            className={`tideline-tabular font-semibold ${
              acct.unpaidCents > 0 ? "text-tideline-magenta" : "text-tideline-abyss"
            }`}
          >
            {money(acct.unpaidCents)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-tideline-muted">Not billed yet</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span className="tideline-tabular font-semibold text-tideline-abyss">
              {money(acct.unbilledCents)} · {acct.unbilledCount}
            </span>
            <StateGlyph
              state={acct.unbilledCount > 0 ? "open" : "held"}
              label={acct.unbilledCount > 0 ? "Not billed" : "All billed"}
              size="sm"
            />
          </dd>
        </div>
      </dl>
      {acct.lines.length > 0 && (
        <div className="space-y-3">
          <ul className="divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper text-sm" aria-label="Unbilled purchases">
            {acct.lines.map((l) => (
              <li key={l.id} className="flex items-start justify-between gap-2 px-3 py-2">
                <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-start gap-2.5 py-1 sm:min-h-0">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0 accent-tideline-magenta"
                    checked={selectedIds.has(l.id)}
                    onChange={() => toggleLine(l.id)}
                    aria-label={`Select ${l.description}`}
                  />
                  <span className="min-w-0">
                    <span className="block break-words text-tideline-abyss">{l.description}</span>
                    <span className="block tideline-tabular text-xs text-tideline-muted">{formatMoment(l.createdAt)}</span>
                  </span>
                </label>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="tideline-tabular font-medium text-tideline-abyss">{money(l.amountCents)}</span>
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center rounded-xs px-2 text-xs font-medium text-red-700 underline hover:text-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-8"
                    onClick={() => void voidLine(l.id, l.description)}
                    aria-label={`Void ${l.description}`}
                  >
                    Void
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {!billing ? (
            <div className="space-y-2">
              <p className="text-xs text-tideline-muted">Leave items here for batch billing, or bill this customer now.</p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={selectedLines.length === 0}
                  onClick={() => setBilling(true)}
                  className={PRIMARY_BTN_CLASS}
                >
                  {selectedLines.length === 0 ? "Select items to bill" : `Bill now · ${money(selectedCents)}`}
                </button>
                {acct.lines.length > 1 && (
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center rounded-xs px-1.5 text-xs font-medium text-tideline-slate underline hover:text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-8"
                    onClick={() =>
                      setSelectedIds(
                        selectedLines.length === acct.lines.length
                          ? new Set()
                          : new Set(acct.lines.map((l) => l.id)),
                      )
                    }
                  >
                    {selectedLines.length === acct.lines.length ? "Clear all" : "Select all"}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div role="group" aria-label="Bill customer now" className="space-y-3 rounded-xl border border-tideline-line bg-tideline-fog p-3.5 text-sm">
              <p className="text-tideline-abyss">
                Create and email 1 invoice for <span className="tideline-tabular font-semibold">{money(selectedCents)}</span> ({selectedLines.length} {selectedLines.length === 1 ? "purchase" : "purchases"}).
                {selectedLines.length < acct.lines.length ? " Unchecked purchases stay on the account for batch billing." : ""}
              </p>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-tideline-slate">Note (optional, shown above the invoice)</span>
                <textarea
                  className="w-full rounded-lg border border-tideline-line bg-tideline-paper px-3 py-2 text-sm text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta"
                  rows={2}
                  maxLength={2000}
                  value={billNote}
                  onChange={(e) => setBillNote(e.target.value)}
                />
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={billBusy || selectedLines.length === 0}
                  onClick={() => void billCustomerNow()}
                  className={PRIMARY_BTN_CLASS}
                >
                  {billBusy ? "Billing…" : "Create and email invoice"}
                </button>
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center rounded-xs px-1.5 text-xs font-medium text-tideline-slate underline hover:text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-8"
                  disabled={billBusy}
                  onClick={() => setBilling(false)}
                >
                  Keep for batch billing
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>,
  );
}

// MyAccountSection is the resident's own account: what they bought on account and have not
// been billed for yet. It is not part of "Balance due"; it becomes an invoice when billed.
// `account` is the caller's copy when it has one (the Payments page); otherwise it reads it.
export function MyAccountSection({
  account,
  variant = "legacy",
}: {
  account?: MyAccount | null;
  variant?: "legacy" | "tideline";
} = {}) {
  const [own, setOwn] = useState<MyAccount | null>(null);
  const [loading, setLoading] = useState(account === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const { data, error, response } = await api.GET("/me/account");
      if (!response.ok || !data) {
        setLoadError(serverMessage(error) ?? "Could not load account purchases.");
        return;
      }
      setLoadError(null);
      setOwn(data);
    } catch {
      setLoadError("Could not load account purchases.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (account === undefined) {
      void load();
    } else {
      setLoading(false);
      setLoadError(null);
    }
  }, [account, load]);

  function wrap(content: React.ReactNode) {
    if (variant === "tideline") {
      return (
        <div className="space-y-3 border-t border-tideline-line pt-4">
          <h3 className="text-sm font-semibold text-tideline-abyss">On account</h3>
          {content}
        </div>
      );
    }
    return (
      <PersonSection title="On account">
        <Card className="p-4 text-sm">{content}</Card>
      </PersonSection>
    );
  }

  if (account === undefined && loading) {
    return wrap(
      <p role="status" className="text-sm text-tideline-slate">
        Loading account…
      </p>,
    );
  }

  if (account === undefined && loadError) {
    return wrap(
      <div role="alert" className="space-y-2.5">
        <p className="text-sm text-tideline-abyss">{loadError}</p>
        <button type="button" onClick={() => void load()} className={RETRY_BTN_CLASS}>
          Retry
        </button>
      </div>,
    );
  }

  const acct = account === undefined ? own : account;
  if (!acct) return null;
  if (variant === "legacy" && acct.unbilledCount === 0) return null;
  if (variant === "tideline" && !acct.accountAllowed && acct.unbilledCount === 0) return null;

  return wrap(
    <div className="space-y-3 text-sm">
      {variant === "tideline" && acct.accountAllowed && (
        <p className="tideline-tabular text-xs text-tideline-slate">
          Buys on account · {acct.limitCents == null ? "no limit" : `limit ${money(acct.limitCents)}`}
        </p>
      )}
      {acct.unbilledCount > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="tideline-tabular font-medium text-tideline-abyss">
              {purchasesLine(acct.unbilledCents, acct.unbilledCount)}
            </p>
            <StateGlyph state="open" label="Not billed" size="sm" />
          </div>
          <p className="text-xs text-tideline-muted">The harbormaster bills these later on one invoice.</p>
          <ul
            className="divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper"
            aria-label="Account purchases"
          >
            {acct.lines.map((l, i) => (
              <li key={i} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0">
                  <span className="block text-tideline-abyss">{l.description}</span>
                  <span className="block tideline-tabular text-xs text-tideline-muted">{formatMoment(l.createdAt)}</span>
                </span>
                <span className="tideline-tabular shrink-0 font-medium text-tideline-abyss">{money(l.amountCents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>,
  );
}
