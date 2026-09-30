import { useCallback, useEffect, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useLocation } from "react-router-dom";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money, paymentMethodLabel } from "../lib/format";
import { parsePoint } from "../lib/geojson";
import { PageShell } from "../ui/PageShell";
import { ApplicationThread } from "../account/ApplicationThread";

type Application = {
  id: string;
  kind: string;
  status: string;
  reference?: string;
  note?: string;
  proposedPoint?: string;
  permitTypeName?: string;
  waitlistPosition?: number | null;
  waitlistSize?: number | null;
  fieldValues?: Record<string, unknown>;
};

type Permit = {
  id: string;
  permitTypeId: string;
  permitTypeName: string;
  permitNumber?: string;
  status: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  fieldValues?: Record<string, unknown>;
  spotLabel?: string | null;
  mooringId?: string | null;
  conditional?: boolean;
};

type Charge = {
  id: string;
  kind: string;
  description: string;
  amountCents: number;
  glCode: string;
  invoiceId?: string | null;
  status: string;
  method?: string;
  reference?: string;
  paidAt?: string | null;
  permitId?: string | null;
  applicationId?: string | null;
  cardBrand?: string | null;
  cardLast4?: string | null;
  createdAt: string;
};

const KIND_LABEL: Record<string, string> = {
  point: "New mooring",
  claim_existing: "Existing mooring",
};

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
  const otherCharges = charges.filter(
    (c) =>
      !(c.permitId && shownPermitIds.has(c.permitId)) &&
      !(c.applicationId && shownAppIds.has(c.applicationId)),
  );

  return (
    <PageShell title="My permits & applications" backLink={{ to: "/", label: "Back to map" }}>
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
                <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4">
                  <p className="font-semibold text-amber-900">Balance due: {money(balanceCents)}</p>
                  <p className="mt-0.5 text-sm text-amber-800">
                    {owedInvoices.length > 0
                      ? "Pay by card from the invoice, or pay the harbormaster directly. Each fee shows under the permit or application it's for, below."
                      : "Pay your harbormaster directly (check or cash); they'll mark it paid. Each fee shows under the permit or application it's for, below."}
                  </p>
                  {owedInvoices.length === 1 && (
                    <Link
                      to={`/invoices/${owedInvoices[0]}`}
                      state={{ from: location.pathname + location.search }}
                      className="mt-3 inline-block rounded-lg px-4 py-2 text-white text-sm font-medium"
                      style={{ background: brand }}
                    >
                      Pay {money(balanceCents)}
                    </Link>
                  )}
                  {owedInvoices.length > 1 && (
                    <p className="mt-2 text-sm text-amber-900">
                      You have {owedInvoices.length} unpaid invoices. Open each fee below to pay it.
                    </p>
                  )}
                </div>
              );
            })()}

            {/* A conditionally-granted permit needs the holder to finish their profile;
                completing it clears `conditional` server-side, so a refetch removes this. */}
            {permits.some((p) => p.conditional) && (
              <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4">
                <p className="font-semibold text-amber-900">Complete your profile to finalize your permit</p>
                <p className="mt-0.5 text-sm text-amber-800">
                  Your harbormaster granted your permit on the condition that you finish your details.{" "}
                  <Link to="/account/profile" className="underline font-medium" style={{ color: brand }}>
                    Complete your profile →
                  </Link>
                </p>
              </div>
            )}

            {/* Lifecycle, top to bottom: applications in progress → granted permits by state. */}
            {pending.length > 0 && (
              <section className="mb-8">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">In progress</h2>
                <ul className="divide-y rounded-xl border bg-white">
                  {pending.map((a) => (
                    <li key={a.id} className="px-4 py-3">
                      {a.status === "awaiting_applicant" && (
                        <div className="mb-2 rounded-lg bg-amber-50 border border-amber-300 p-3 text-sm text-amber-900">
                          The harbormaster requested more information — reply below.
                        </div>
                      )}
                      <div className="flex justify-between items-center">
                        <Link to={`/permits/${a.id}`} className="font-medium text-slate-800 hover:underline">
                          {a.permitTypeName ?? "Mooring"}
                        </Link>
                        <StatusBadge status={a.status} />
                      </div>
                      <div className="mt-0.5 text-sm text-slate-500">
                        {KIND_LABEL[a.kind] ?? a.kind}
                        {a.reference ? ` · ${a.reference}` : ""}
                      </div>
                      <Link to={`/permits/${a.id}`} className="mt-1 inline-block text-sm underline" style={{ color: brand }}>
                        View details →
                      </Link>
                      {a.status === "waitlisted" && (
                        <div className="mt-2 flex items-center gap-2 text-sm">
                          <span className="rounded-full bg-violet-100 text-violet-800 px-2 py-0.5 text-xs font-semibold">Waitlisted</span>
                          <span className="text-slate-600">
                            #{a.waitlistPosition ?? "—"} of {a.waitlistSize ?? "—"}
                            {a.permitTypeName ? ` for ${a.permitTypeName}` : ""}
                          </span>
                        </div>
                      )}
                      {a.status === "offered" && (
                        <div className="mt-2 rounded-lg bg-emerald-50 border border-emerald-300 p-3 text-sm">
                          <div className="font-medium text-emerald-900">A spot is available for you{a.permitTypeName ? ` (${a.permitTypeName})` : ""}.</div>
                          <div className="mt-0.5 text-emerald-800">Accept it now, or decline and choose whether to keep your place on the waitlist.</div>
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button onClick={() => void respondOffer(a, "accept")} className="rounded px-3 py-1.5 text-white text-sm" style={{ background: brand }}>Accept</button>
                            <button onClick={() => void respondOffer(a, "stay")} className="rounded border px-3 py-1.5 text-sm text-slate-600">Decline (stay on the list)</button>
                            <button onClick={() => void respondOffer(a, "leave")} className="rounded border border-red-200 px-3 py-1.5 text-sm text-red-600">Decline (remove me)</button>
                          </div>
                        </div>
                      )}
                      {a.status === "proposed" && (
                        <div className="mt-2 rounded-lg bg-sky-50 border border-sky-200 p-3 text-sm">
                          <div className="text-slate-700">The harbor master proposed a location{coords(a.proposedPoint) ? ` at ${coords(a.proposedPoint)}` : ""}.</div>
                          <div className="mt-2 flex gap-2">
                            <button onClick={() => void respond(a.id, "accept")} className="rounded px-3 py-1.5 text-white text-sm" style={{ background: brand }}>Accept</button>
                            <button onClick={() => void respond(a.id, "decline")} className="rounded border px-3 py-1.5 text-sm text-slate-600">Decline</button>
                          </div>
                        </div>
                      )}
                      <ChargeLines charges={chargesForApp(a.id)} />
                      <ApplicationThread
                        applicationId={a.id}
                        emphasize={a.status === "awaiting_applicant"}
                        onPosted={() => void load()}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {permitGroups(permits).map(({ status, label, items }) => (
              <section key={status} className="mb-8">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">{label} permits</h2>
                <ul className="divide-y rounded-xl border bg-white">
                  {items.map((p) => (
                    <PermitRow key={p.id} permit={p} charges={chargesForPermit(p.id)} />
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

// PermitRow is one permit line (→ its show page) plus any fees owed/paid on it, shared across the
// status sections. The fees sit outside the row Link so they read as their own block.
function PermitRow({ permit: p, charges }: { permit: Permit; charges: Charge[] }) {
  return (
    <li>
      <Link to={`/permits/${p.permitNumber || p.id}`} className="block px-4 py-3 hover:bg-slate-50">
        <div className="flex justify-between items-center gap-2">
          <span className="font-medium text-slate-800">{p.permitTypeName}</span>
          <div className="flex items-center gap-2 shrink-0">
            {p.conditional && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                Conditional
              </span>
            )}
            <PermitStatusBadge status={p.status} />
            <span className="text-slate-400" aria-hidden>→</span>
          </div>
        </div>
        <div className="mt-1 text-sm text-slate-500 space-x-3">
          {p.permitNumber ? <span>Permit #{p.permitNumber}</span> : <span className="text-slate-400">Permit # pending</span>}
          <span>{p.periodStart || p.periodEnd ? `${p.periodStart ?? "—"} – ${p.periodEnd ?? "—"}` : "—"}</span>
          {p.spotLabel && <span>{p.spotLabel}</span>}
        </div>
      </Link>
      {charges.length > 0 && (
        <div className="px-4 pb-3">
          <ChargeLines charges={charges} />
        </div>
      )}
    </li>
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
                  : "Pay your harbormaster directly (check or cash); they'll mark it paid."}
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
  const color: Record<string, string> = {
    submitted: "bg-slate-200 text-slate-700",
    under_review: "bg-amber-100 text-amber-800",
    proposed: "bg-sky-100 text-sky-800",
    waitlisted: "bg-violet-100 text-violet-800",
    offered: "bg-emerald-100 text-emerald-800",
    awaiting_applicant: "bg-amber-100 text-amber-800",
    approved: "bg-blue-100 text-blue-800",
    assigned: "bg-green-100 text-green-800",
    granted: "bg-green-100 text-green-800",
    rejected: "bg-red-100 text-red-700",
    withdrawn: "bg-slate-100 text-slate-500",
  };
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${color[status] ?? "bg-slate-100"}`}>{status.replace("_", " ")}</span>;
}

export function PermitStatusBadge({ status }: { status: string }) {
  const color: Record<string, string> = {
    active: "bg-green-100 text-green-800",
    expired: "bg-slate-200 text-slate-600",
    revoked: "bg-red-100 text-red-700",
  };
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${color[status] ?? "bg-slate-100"}`}>{status}</span>;
}

export function ChargeStatusBadge({ status }: { status: string }) {
  const color: Record<string, string> = {
    owed: "bg-amber-100 text-amber-800",
    paid: "bg-green-100 text-green-800",
    void: "bg-slate-100 text-slate-500 line-through",
  };
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${color[status] ?? "bg-slate-100"}`}>{status}</span>;
}
