import { useState } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { InvoiceRow } from "../invoice/InvoiceRow";
import { money } from "../lib/format";
import { invoiceInDates, invoiceInTab, yearRange, type InvoiceTab } from "../lib/personFilters";
import { CustomerAccountSection, MyAccountSection } from "../sales/AccountSections";
import { Tabs } from "../ui/Tabs";
import { DetailsCard } from "./DetailsLayout";
import { StateGlyph, type TidelineState } from "./StateGlyph";
import { TIDELINE_COLORS } from "./tokens";

type Invoice = components["schemas"]["Invoice"];
type MyAccount = components["schemas"]["MyAccount"];

export interface BillingBoxProps {
  /** Viewer mode: Admin (/console/users/:id) or Customer (/account). */
  mode: "personal" | "admin";
  /** Required in admin mode to load and manage the customer's buying-on-account settings. */
  userId?: string;
  /** Invoices loaded for this person. */
  invoices: Invoice[];
  /** Status of the invoice load. "error" suppresses $0.00 balance and shows inline retry. */
  invoicesStatus?: "ready" | "loading" | "error";
  /** Error message when invoicesStatus is "error". */
  invoicesError?: string | null;
  /** Retry handler when invoicesStatus is "error". */
  onRetryInvoices?: () => void;
  /** Called after an invoice action or Bill now changes invoices. */
  onInvoicesChanged?: () => Promise<void> | void;
  /** Optional pre-loaded personal account summary; omitted fetches /me/account. */
  myAccount?: MyAccount | null;
  /** Set true when rendered inside another <form> so FormShell renders a <div>. */
  embedded?: boolean;
  /** Optional explicit heading id for DetailsCard. */
  headingId?: string;
  className?: string;
}

const PRIMARY_BTN_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg bg-tideline-magenta px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-9 motion-reduce:transition-none";

const LINK_ACTION_CLASS =
  "inline-flex min-h-11 items-center text-xs font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-3 transition-colors hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta rounded-xs sm:min-h-0 motion-reduce:transition-none";

const RETRY_BTN_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3 py-1.5 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-9 motion-reduce:transition-none";

const INVOICE_STATE_MAP: Record<Invoice["status"], { state: TidelineState; label: string; needsAction: boolean }> = {
  open: { state: "lapses_soon", label: "Open", needsAction: true },
  paid: { state: "held", label: "Paid", needsAction: false },
  void: { state: "open", label: "Void", needsAction: false },
  refunded: { state: "in_grace", label: "Refunded", needsAction: false },
};

const INVOICE_EMPTY: Record<InvoiceTab, string> = {
  due: "Nothing is due.",
  paid: "No paid invoices.",
  all: "No invoices.",
};

/**
 * Shared Tideline Billing box combining balance summary, invoice filters/rows,
 * and buying-on-account controls for Admin and Customer Person Details views.
 */
export function BillingBox({
  mode,
  userId,
  invoices,
  invoicesStatus = "ready",
  invoicesError,
  onRetryInvoices,
  onInvoicesChanged,
  myAccount,
  embedded = false,
  headingId,
  className,
}: BillingBoxProps) {
  const asAdmin = mode === "admin";
  const [invoiceTab, setInvoiceTab] = useState<InvoiceTab | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [invoiceYear, setInvoiceYear] = useState("");

  const openInvoices = invoices.filter((i) => i.status === "open" && i.balanceCents > 0);
  const balanceCents = openInvoices.reduce((sum, i) => sum + i.balanceCents, 0);

  const datedInvoices = invoices.filter((i) => invoiceInDates(i.issuedAt, from, to));
  const dueCount = datedInvoices.filter((i) => invoiceInTab(i, "due")).length;
  const iTab: InvoiceTab = invoiceTab ?? (invoices.some((i) => invoiceInTab(i, "due")) ? "due" : "all");
  const shownInvoices = datedInvoices.filter((i) => invoiceInTab(i, iTab));

  const handleInvoicesChanged = () => onInvoicesChanged?.();

  const headerAction =
    invoicesStatus === "ready" && !asAdmin && balanceCents > 0 ? (
      <Link
        to={openInvoices.length === 1 ? `/invoices/${openInvoices[0].id}` : "/account/payments"}
        className={PRIMARY_BTN_CLASS}
      >
        Pay {money(balanceCents)}
      </Link>
    ) : asAdmin ? (
      <Link to="/console/accounting" className={LINK_ACTION_CLASS}>
        Open in Accounting →
      </Link>
    ) : undefined;

  return (
    <DetailsCard
      headingId={headingId}
      title="Billing"
      action={headerAction}
      className={className}
    >
      <div className="space-y-4">
        {invoicesStatus === "loading" ? (
          <p role="status" className="text-sm text-tideline-slate">
            Loading invoices…
          </p>
        ) : invoicesStatus === "error" ? (
          <div role="alert" className="space-y-2.5">
            <p className="text-sm text-tideline-abyss">
              {invoicesError || "Invoices could not be loaded."}
            </p>
            {onRetryInvoices && (
              <button type="button" onClick={onRetryInvoices} className={RETRY_BTN_CLASS}>
                Retry
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-tideline-line pb-3">
              <div className="space-y-1">
                <span className="block text-sm font-medium text-tideline-slate">Current balance</span>
                {balanceCents > 0 ? (
                  <StateGlyph
                    state="asked_for"
                    label={`${openInvoices.length} ${openInvoices.length === 1 ? "invoice" : "invoices"} due`}
                    size="sm"
                  />
                ) : (
                  <StateGlyph state="held" label="All settled" size="sm" />
                )}
              </div>
              <span
                className={`tideline-tabular text-xl font-bold ${
                  balanceCents > 0 ? "text-tideline-magenta" : "text-tideline-abyss"
                }`}
              >
                {money(balanceCents)}
              </span>
            </div>

            {invoices.length === 0 ? (
              <p className="text-sm text-tideline-slate">No invoices.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-end justify-between gap-3 [&_[role=tab]]:min-h-11 sm:[&_[role=tab]]:min-h-9">
                  <Tabs
                    label="Invoices"
                    brand={TIDELINE_COLORS.magenta}
                    value={iTab}
                    onChange={setInvoiceTab}
                    tabs={[
                      { key: "due", label: "Due", count: dueCount },
                      {
                        key: "paid",
                        label: "Paid",
                        count: datedInvoices.filter((i) => invoiceInTab(i, "paid")).length,
                      },
                      { key: "all", label: "All", count: datedInvoices.length },
                    ]}
                  />
                  {/* Issued between two dates, both inclusive; either may be left empty. */}
                  <div className="flex flex-wrap items-end gap-2 text-xs text-tideline-slate">
                    <label className="text-xs text-tideline-slate">
                      <span className="block">Invoice year</span>
                      <input
                        inputMode="numeric"
                        maxLength={4}
                        placeholder="YYYY"
                        value={invoiceYear}
                        onChange={(e) => {
                          const y = e.target.value.replace(/\D/g, "").slice(0, 4);
                          setInvoiceYear(y);
                          const r = yearRange(y);
                          if (r) {
                            setFrom(r.from);
                            setTo(r.to);
                          } else if (!y) {
                            setFrom("");
                            setTo("");
                          }
                        }}
                        className="tideline-tabular min-h-11 w-20 rounded-sm border border-tideline-line bg-tideline-paper px-2 py-1 text-sm text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-9"
                      />
                    </label>
                    <label>
                      <span className="block">Issued from</span>
                      <input
                        type="date"
                        value={from}
                        onChange={(e) => {
                          setFrom(e.target.value);
                          setInvoiceYear("");
                        }}
                        className="tideline-tabular min-h-11 rounded-sm border border-tideline-line bg-tideline-paper px-2 py-1 text-sm text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-9"
                      />
                    </label>
                    <label>
                      <span className="block">to</span>
                      <input
                        type="date"
                        value={to}
                        onChange={(e) => {
                          setTo(e.target.value);
                          setInvoiceYear("");
                        }}
                        className="tideline-tabular min-h-11 rounded-sm border border-tideline-line bg-tideline-paper px-2 py-1 text-sm text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-9"
                      />
                    </label>
                    {(from || to) && (
                      <button
                        type="button"
                        className="inline-flex min-h-11 items-center rounded-xs px-1 underline hover:text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-9"
                        onClick={() => {
                          setFrom("");
                          setTo("");
                          setInvoiceYear("");
                        }}
                      >
                        Clear dates
                      </button>
                    )}
                  </div>
                </div>

                {shownInvoices.length === 0 ? (
                  <p className="text-sm text-tideline-slate">
                    {from || to ? "No invoices in these dates." : INVOICE_EMPTY[iTab]}
                  </p>
                ) : asAdmin ? (
                  <ul className="space-y-2 [&_button]:min-h-11 sm:[&_button]:min-h-9 [&_input]:min-h-11 sm:[&_input]:min-h-9 [&_select]:min-h-11 sm:[&_select]:min-h-9">
                    {shownInvoices.map((inv) => (
                      <InvoiceRow
                        key={inv.id}
                        invoice={inv}
                        onChange={handleInvoicesChanged}
                        tideline
                      />
                    ))}
                  </ul>
                ) : (
                  <ul className="divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper">
                    {shownInvoices.map((inv) => {
                      const invState = INVOICE_STATE_MAP[inv.status] ?? INVOICE_STATE_MAP.open;
                      const paidCents = inv.totalCents - inv.balanceCents;
                      return (
                        <li key={inv.id}>
                          <Link
                            to={`/invoices/${inv.id}`}
                            className="flex min-h-11 flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none"
                          >
                            <span className="min-w-0">
                              <span className="block tideline-mono text-sm font-medium text-tideline-abyss">
                                Invoice {inv.reference}
                              </span>
                              <span className="block tideline-tabular text-xs text-tideline-muted">
                                Issued {new Date(inv.issuedAt).toLocaleDateString()}
                              </span>
                              {inv.balanceCents > 0 && paidCents > 0 && (
                                <span className="block tideline-tabular text-xs text-tideline-slate">
                                  {money(paidCents)} paid of {money(inv.totalCents)}
                                </span>
                              )}
                            </span>
                            <span className="flex shrink-0 flex-wrap items-center gap-3 text-sm">
                              {inv.balanceCents > 0 && (
                                <span className="tideline-tabular font-semibold text-tideline-magenta">
                                  {money(inv.balanceCents)} due
                                </span>
                              )}
                              <span className="tideline-tabular text-tideline-abyss">
                                {money(inv.totalCents)}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 ${
                                  invState.needsAction
                                    ? "border-tideline-magenta/30 bg-tideline-magenta/10"
                                    : "border-tideline-line bg-tideline-fog"
                                }`}
                              >
                                <StateGlyph
                                  state={invState.state}
                                  label={invState.label}
                                  size="sm"
                                />
                              </span>
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </div>
        )}

        {asAdmin && userId && (
          <CustomerAccountSection
            userId={userId}
            onBilled={handleInvoicesChanged}
            variant="tideline"
            embedded={embedded}
          />
        )}
        {!asAdmin && <MyAccountSection account={myAccount} variant="tideline" />}
      </div>
    </DetailsCard>
  );
}
