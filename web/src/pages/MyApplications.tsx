import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useLocation } from "react-router";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money, paymentMethodLabel } from "../lib/format";
import { parsePoint } from "../lib/geojson";
import { PageShell } from "../ui/PageShell";
import { StateGlyph, TIDELINE_STATES, stateForDomainStatus } from "../tideline/StateGlyph";
import { RecordThread } from "../record/RecordThread";
import { RecordCard } from "../ui/RecordCard";
import { InvoicePayPanel } from "../invoice/InvoicePayPanel";
import { myApplicationRecord, myPermitRecord, type MyRecord } from "../lib/myRecords";
import type { components } from "@harbor/core";

type Application = components["schemas"]["Application"];
type Permit = components["schemas"]["Permit"];
type Charge = components["schemas"]["Charge"];

function coords(geojson?: string): string {
  const p = parsePoint(geojson);
  return p ? `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : "";
}

export default function MyApplications() {
  usePageTitle("My permits & applications");
  const brand = useBrand();
  const location = useLocation();
  const flash = useFlash();
  const [apps, setApps] = useState<Application[]>([]);
  const [permits, setPermits] = useState<Permit[]>([]);
  const [charges, setCharges] = useState<Charge[]>([]);
  const [balanceCents, setBalanceCents] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const [appsRes, permitsRes, chargesRes] = await Promise.all([
      api.GET("/applications/mine"),
      api.GET("/permits/mine"),
      api.GET("/charges/mine"),
    ]);
    setApps((appsRes.data as Application[]) ?? []);
    setPermits((permitsRes.data as Permit[]) ?? []);
    setCharges(chargesRes.data?.charges ?? []);
    setBalanceCents(chargesRes.data?.balanceCents ?? 0);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Counter-proposal response: a verb maps to a distinct typed endpoint. A typed
  // dispatch replaces the old runtime-interpolated `as never` path.
  const PROPOSAL_ROUTES = {
    accept: (id: string) => api.POST("/applications/{id}/accept", { params: { path: { id } } }),
    decline: (id: string) => api.POST("/applications/{id}/decline", { params: { path: { id } } }),
  } as const;

  async function respond(id: string, verb: "accept" | "decline") {
    await apiCall(() => PROPOSAL_ROUTES[verb](id), {
      flash,
      success: verb === "accept" ? "Accepted — the mooring is assigned to you." : "Declined — the harbor master will follow up.",
      errors: { 422: "That proposed spot is no longer available — the harbor master will propose another." },
      onSuccess: () => void load(),
    });
  }

  async function respondOffer(a: Application, action: "accept" | "stay" | "leave") {
    const fn =
      action === "accept"
        ? () => api.POST("/applications/{id}/accept-offer", { params: { path: { id: a.id } } })
        : () =>
            api.POST("/applications/{id}/decline-offer", {
              params: { path: { id: a.id } },
              body: { stay: action === "stay" },
            });
    const success =
      action === "accept"
        ? a.kind
          ? "Accepted — the harbormaster will finalize your mooring."
          : "Accepted — your permit has been granted."
        : action === "stay"
          ? "You kept your spot on the waitlist."
          : "You've been removed from the waitlist.";
    await apiCall(fn, { flash, success, onSuccess: () => void load() });
  }

  // One lifecycle, one view: in-progress applications, then granted permits grouped by state.
  // In-flight = applications not yet at a terminal outcome (a granted one has become a permit;
  // rejected/withdrawn are done). Fees are shown inline under the permit/application they belong to.
  const TERMINAL = new Set(["granted", "rejected", "withdrawn"]);
  const pending = apps.filter((a) => !TERMINAL.has(a.status));

  const chargesForPermit = (id: string) => charges.filter((c) => c.permitId === id);
  const chargesForApp = (id: string) => charges.filter((c) => c.applicationId === id && !c.permitId);
  // Charges not attached to any item shown above (e.g. a fee from a withdrawn application) — kept
  // visible so the ledger is complete.
  const shownPermitIds = new Set(permits.map((p) => p.id));
  const shownAppIds = new Set(pending.map((a) => a.id));
  // An account purchase not billed yet is not due: My account lists it until it is invoiced.
  const otherCharges = charges.filter(
    (c) =>
      !(c.onAccount && !c.invoiceId) &&
      !(c.permitId && shownPermitIds.has(c.permitId)) &&
      !(c.applicationId && shownAppIds.has(c.applicationId)),
  );

  return (
    <PageShell title="My permits & applications">
        {!loaded ? (
          <p className="text-slate-400">Loading…</p>
        ) : (
          <>
            {/* Balance due up top — fees are also shown inline under the item they're for. */}
            {balanceCents > 0 && (() => {
              // The banner must offer a way to pay. It previously told the boater to find
              // the harbormaster, while an unpaid invoice sat one click away.
              const owedInvoices = [...new Set(charges.filter((c) => c.status === "owed" && c.invoiceId).map((c) => c.invoiceId!))];
              return (
                <div className="mb-6 rounded-xl border border-tideline-magenta/30 bg-tideline-paper p-4">
                  <p className="tideline-tabular font-semibold text-tideline-magenta">Balance due: {money(balanceCents)}</p>
                  <p className="mt-0.5 text-sm text-tideline-slate">
                    {owedInvoices.length > 0
                      ? "Use the Pay button on each permit below to pay online, or pay the harbormaster directly."
                      : "Pay your harbormaster directly (check or cash)."}
                  </p>
                  <Link to="/account/payments" className="mt-1 inline-block text-sm font-medium text-tideline-magenta underline hover:text-tideline-magenta-hover">
                    See everything you owe →
                  </Link>
                </div>
              );
            })()}

            {/* A conditionally-granted permit needs the holder to finish their profile;
                completing it clears `conditional` server-side, so a refetch removes this. */}
            {permits.some((p) => p.conditional) && (
              <div className="mb-6 rounded-xl border border-tideline-magenta/30 bg-tideline-paper p-4">
                <p className="font-semibold text-tideline-magenta">Complete your profile to finalize your permit</p>
                <p className="mt-0.5 text-sm text-tideline-slate">
                  Your harbormaster granted your permit on the condition that you finish your details.{" "}
                  <Link to="/account/profile" className="font-medium text-tideline-magenta underline hover:text-tideline-magenta-hover">
                    Complete your profile →
                  </Link>
                </p>
              </div>
            )}

            {/* Lifecycle, top to bottom: applications in progress → granted permits by state. */}
            {pending.length > 0 && (
              <section className="mb-8">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-3">In progress</h2>
                <ul className="space-y-3">
                  {pending.map((a) => (
                    <MyCard
                      key={a.id}
                      mr={myApplicationRecord(a, chargesForApp(a.id))}
                      brand={brand}
                      onPaid={load}
                      actions={
                        <>
                          {a.status === "offered" && (
                            <>
                              <button onClick={() => void respondOffer(a, "accept")} className="rounded-lg bg-tideline-magenta px-3 py-1.5 text-sm font-medium text-white hover:bg-tideline-magenta-hover">Accept</button>
                              <button onClick={() => void respondOffer(a, "stay")} className="rounded-lg border border-tideline-line px-3 py-1.5 text-sm text-tideline-slate hover:bg-tideline-fog">Decline (stay on the list)</button>
                              <button onClick={() => void respondOffer(a, "leave")} className="rounded-lg border border-tideline-magenta/30 px-3 py-1.5 text-sm text-tideline-magenta hover:bg-tideline-magenta/5">Decline (remove me)</button>
                            </>
                          )}
                          {a.status === "proposed" && (
                            <>
                              <button onClick={() => void respond(a.id, "accept")} className="rounded-lg bg-tideline-magenta px-3 py-1.5 text-sm font-medium text-white hover:bg-tideline-magenta-hover">Accept</button>
                              <button onClick={() => void respond(a.id, "decline")} className="rounded-lg border border-tideline-line px-3 py-1.5 text-sm text-tideline-slate hover:bg-tideline-fog">Decline</button>
                            </>
                          )}
                        </>
                      }
                      thread={
                        <RecordThread
                          applicationId={a.id}
                          emphasize={a.status === "awaiting_applicant"}
                          onPosted={() => void load()}
                        />
                      }
                    >
                      {a.status === "proposed" && coords(a.proposedPoint) && (
                        <p className="mt-1 text-sm text-slate-500">Proposed location: {coords(a.proposedPoint)}</p>
                      )}
                    </MyCard>
                  ))}
                </ul>
              </section>
            )}

            {permitGroups(permits).map(({ status, label, items }) => (
              <section key={status} className="mb-8">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-3">{label} permits</h2>
                <ul className="space-y-3">
                  {items.map((p) => (
                    <MyCard key={p.id} mr={myPermitRecord(p, chargesForPermit(p.id))} brand={brand} onPaid={load} />
                  ))}
                </ul>
              </section>
            ))}

            {otherCharges.length > 0 && (
              <section className="mb-8">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Other charges</h2>
                <ChargeLines charges={otherCharges} linkify />
              </section>
            )}

            {pending.length === 0 && permits.length === 0 && (
              <p className="text-slate-500">
                You don't have any permits or applications yet.{" "}
                <Link to="/apply" className="underline" style={{ color: brand }}>Apply for a permit →</Link>
              </p>
            )}
          </>
        )}
    </PageShell>
  );
}

// PERMIT_STATUS_LABEL / ORDER drive the per-state section headers under "My permits".
const PERMIT_STATUS_LABEL: Record<string, string> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
};
const PERMIT_STATUS_ORDER = ["active", "expired", "revoked"];

// permitGroups buckets a holder's permits by status into ordered, non-empty sections (Active →
// Expired → Revoked → any other status last, by its own label) so each renders under its own
// header instead of all under one "granted" list.
function permitGroups(permits: Permit[]): { status: string; label: string; items: Permit[] }[] {
  const statuses = [...new Set(permits.map((p) => p.status))].sort((a, b) => {
    const ia = PERMIT_STATUS_ORDER.indexOf(a);
    const ib = PERMIT_STATUS_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return statuses.map((status) => ({
    status,
    label: PERMIT_STATUS_LABEL[status] ?? status.charAt(0).toUpperCase() + status.slice(1),
    items: permits.filter((p) => p.status === status),
  }));
}

// MyCard is one of the person's records on My permits: the shared RecordCard in personal mode,
// plus the way to pay. "Make payment" opens the shared payment panel INSIDE the card (whole or part,
// card or bank), so paying never leaves the page. The panel stays open after a payment settles,
// so the result stays on screen until the payer closes it.
function MyCard({
  mr,
  brand,
  onPaid,
  actions,
  thread,
  children,
}: {
  mr: MyRecord;
  brand: string;
  onPaid: () => void | Promise<void>;
  actions?: ReactNode;
  thread?: ReactNode;
  children?: ReactNode;
}) {
  const location = useLocation();
  // The invoice being paid; kept after it is settled so the result stays visible.
  const [paying, setPaying] = useState<string | null>(null);
  const canPay = !!mr.payInvoiceId && mr.record.balanceCents > 0;
  return (
    <RecordCard
      record={mr.record}
      brand={brand}
      mode="personal"
      needsAction={mr.needsAction}
      actions={
        <>
          {actions}
          {(canPay || paying) && (
            <button
              type="button"
              aria-expanded={!!paying}
              onClick={() => setPaying((cur) => (cur ? null : (mr.payInvoiceId ?? null)))}
              className={paying ? "rounded-lg border px-3 py-1.5 text-sm text-slate-600" : "rounded-lg px-3 py-1.5 text-sm font-medium text-white"}
              style={paying ? undefined : { background: brand }}
            >
              {/* "Make payment" opens the choices (all or part, card or bank); the amount due is on the badge. */}
              {paying ? "Close payment" : "Make payment"}
            </button>
          )}
        </>
      }
      footer={
        <>
          {paying && (
            <div className="mt-3">
              <InvoicePayPanel invoiceId={paying} returnTo={location.pathname + location.search} onChanged={onPaid} />
              <Link to={`/invoices/${paying}`} state={{ from: location.pathname + location.search }} className="mt-2 inline-block text-xs underline text-slate-500">
                Open the full invoice
              </Link>
            </div>
          )}
          {thread}
        </>
      }
    >
      {children}
    </RecordCard>
  );
}

// ChargeLines renders a compact list of a single item's fees (owed/paid/void), used inline under
// each permit/application card and for the catch-all "Other charges" group (linkify=true makes
// each line clickable through to the record it's for).
function ChargeLines({ charges, linkify = false }: { charges: Charge[]; linkify?: boolean }) {
  // The invoice page offers a way back here.
  const location = useLocation();
  if (charges.length === 0) return null;
  return (
    <ul className="mt-2 rounded-lg border bg-slate-50 divide-y">
      {charges.map((c) => {
        const payable = c.status === "owed" && c.invoiceId;
        const target = payable
          ? `/invoices/${c.invoiceId}`
          : linkify
            ? (c.invoiceId ? `/invoices/${c.invoiceId}` : c.permitId ? `/permits/${c.permitId}` : c.applicationId ? `/permits/${c.applicationId}` : null)
            : null;
        const body = (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className={`text-sm font-medium ${c.status === "void" ? "text-slate-400 line-through" : "text-slate-800"}`}>
                {c.description}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-sm text-slate-700 ${c.status === "void" ? "line-through text-slate-400" : ""}`}>
                  {money(c.amountCents)}
                </span>
                <ChargeStatusBadge status={c.status} />
              </div>
            </div>
            {c.status === "owed" && (
              <div className="mt-0.5 text-xs text-slate-500">
                {c.invoiceId
                  ? "Open the invoice to pay by card, or pay the harbormaster directly."
                  : "Pay your harbormaster directly (check or cash)."}
              </div>
            )}
            {c.status === "paid" && (c.method || c.paidAt) && (
              <div className="mt-0.5 text-xs text-slate-500">
                Paid{c.method ? ` by ${paymentMethodLabel(c.method, c.cardBrand, c.cardLast4)}` : ""}
                {c.paidAt ? ` on ${new Date(c.paidAt).toLocaleDateString()}` : ""}
              </div>
            )}
          </>
        );
        return (
          <li key={c.id}>
            {target ? (
              <Link
                to={target}
                state={target.startsWith("/invoices/") ? { from: location.pathname + location.search } : undefined}
                className="block px-3 py-2 hover:bg-slate-100"
              >
                {body}
              </Link>
            ) : (
              <div className="px-3 py-2">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const glyphState = stateForDomainStatus(status) ?? (status === "approved" ? "asked_for" : "open");
  const needsAction = TIDELINE_STATES[glyphState].needsAction;
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${needsAction ? "border-tideline-magenta/30 bg-tideline-magenta/10" : "border-tideline-line bg-tideline-fog"}`}>
      <StateGlyph state={glyphState} label={status.replace(/_/g, " ")} size="sm" />
    </span>
  );
}

export function PermitStatusBadge({ status }: { status: string }) {
  const glyphState = stateForDomainStatus(status) ?? (status === "expired" ? "in_grace" : "open");
  const needsAction = TIDELINE_STATES[glyphState].needsAction;
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${needsAction ? "border-tideline-magenta/30 bg-tideline-magenta/10" : "border-tideline-line bg-tideline-fog"}`}>
      <StateGlyph state={glyphState} label={status} size="sm" />
    </span>
  );
}

export function ChargeStatusBadge({ status }: { status: string }) {
  const cls =
    status === "owed"
      ? "border-tideline-magenta/30 bg-tideline-magenta/10 text-tideline-magenta"
      : status === "paid"
        ? "border-tideline-line bg-tideline-paper text-tideline-abyss"
        : "border-tideline-line bg-tideline-fog text-tideline-muted line-through";
  return <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${cls}`}>{status}</span>;
}
