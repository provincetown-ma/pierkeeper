import { useCallback, useEffect, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money } from "../lib/format";
import { parsePoint } from "../lib/geojson";
import { PageShell } from "../ui/PageShell";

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

type Message = {
  id?: string;
  authorRole: string; // "hm" | "applicant" | "system"
  authorName: string;
  body: string;
  createdAt: string;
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
  status: string;
  method?: string;
  reference?: string;
  paidAt?: string | null;
  permitId?: string | null;
  applicationId?: string | null;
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

const fmtDateTime = (s?: string | null): string =>
  s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";

export default function MyApplications() {
  usePageTitle("My permits & applications");
  const brand = useBrand();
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

  // "Pending applications" = applications still in flight. Terminal outcomes are excluded:
  // a granted application has become a permit (shown under "My permits"), and rejected/withdrawn
  // ones are no longer pending. Without this, granted applications double-appeared here.
  const TERMINAL = new Set(["granted", "rejected", "withdrawn"]);
  const pending = apps.filter((a) => !TERMINAL.has(a.status));

  // chargeTarget points a charge at the record it's for (its permit, else its application), so a
  // boater can click an owed line to see what it's for. The permit show page resolves either id.
  const chargeTarget = (c: Charge): string | null =>
    c.permitId ? `/permits/${c.permitId}` : c.applicationId ? `/permits/${c.applicationId}` : null;

  return (
    <PageShell title="My permits & applications" backLink={{ to: "/", label: "Back to map" }}>
        {!loaded ? (
          <p className="text-slate-400">Loading…</p>
        ) : (
          <>
            <section className="mb-8">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">My permits</h2>
              {/* A conditionally-granted permit needs the holder to finish their profile;
                  completing it clears `conditional` server-side, so a refetch removes this. */}
              {permits.some((p) => p.conditional) && (
                <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
                  <p className="font-semibold text-amber-900">Complete your profile to finalize your permit</p>
                  <p className="mt-0.5 text-sm text-amber-800">
                    Your harbormaster granted your permit on the condition that you finish your details.{" "}
                    <Link to="/account/profile" className="underline font-medium" style={{ color: brand }}>
                      Complete your profile →
                    </Link>
                  </p>
                </div>
              )}
              {permits.length === 0 ? (
                <p className="text-slate-500">No permits yet.</p>
              ) : (
                permitGroups(permits).map(({ status, label, items }) => (
                  <div key={status} className="mb-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1">{label}</h3>
                    <ul className="divide-y rounded-xl border bg-white">
                      {items.map((p) => (
                        <PermitRow key={p.id} permit={p} />
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </section>

            <section className="mb-8">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Balance</h2>
              <div className="rounded-xl border bg-white">
                <div className="flex items-baseline justify-between px-4 py-3 border-b">
                  <span className="text-sm font-medium text-slate-600">
                    {balanceCents > 0 ? "Balance due" : "Balance"}
                  </span>
                  <span
                    className="text-xl font-bold"
                    style={{ color: balanceCents > 0 ? "#b45309" : "#15803d" }}
                  >
                    {balanceCents > 0 ? money(balanceCents) : "You're all paid up — $0.00"}
                  </span>
                </div>
                {charges.length === 0 ? (
                  <p className="px-4 py-3 text-slate-500">No charges.</p>
                ) : (
                  <ul className="divide-y">
                    {charges.map((c) => {
                      const target = chargeTarget(c);
                      const body = (
                        <>
                          <div className="flex items-center justify-between gap-3">
                            <span
                              className={`font-medium ${c.status === "void" ? "text-slate-400 line-through" : "text-slate-800"}`}
                            >
                              {c.description}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`text-slate-700 ${c.status === "void" ? "line-through text-slate-400" : ""}`}
                              >
                                {money(c.amountCents)}
                              </span>
                              <ChargeStatusBadge status={c.status} />
                              {target && <span className="text-slate-400" aria-hidden>→</span>}
                            </div>
                          </div>
                          {c.status === "owed" && (
                            <div className="mt-1 text-xs text-slate-500">
                              {target ? "View this permit, or pay" : "Pay"} your harbormaster directly (check or
                              cash); they'll mark it paid.
                            </div>
                          )}
                          {c.status === "paid" && (c.method || c.paidAt) && (
                            <div className="mt-1 text-xs text-slate-500">
                              Paid{c.method ? ` by ${c.method}` : ""}
                              {c.paidAt ? ` on ${new Date(c.paidAt).toLocaleDateString()}` : ""}
                            </div>
                          )}
                        </>
                      );
                      return (
                        <li key={c.id}>
                          {target ? (
                            <Link to={target} className="block px-4 py-3 hover:bg-slate-50">
                              {body}
                            </Link>
                          ) : (
                            <div className="px-4 py-3">{body}</div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </section>

            <section>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Pending applications</h2>
              {pending.length === 0 ? (
                <p className="text-slate-500">No pending applications. <Link to="/apply" className="underline" style={{ color: brand }}>Apply for a permit →</Link></p>
              ) : (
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
                      <Thread
                        applicationId={a.id}
                        emphasize={a.status === "awaiting_applicant"}
                        onPosted={() => void load()}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
    </PageShell>
  );
}

// Per-application correspondence with the harbormaster: the message thread + a
// reply box. The block shows when there are messages OR the application is
// awaiting the applicant's reply (so the boater always has a way to respond to a
// request-for-info); otherwise it stays out of the way.
function Thread({
  applicationId,
  emphasize,
  onPosted,
}: {
  applicationId: string;
  emphasize: boolean;
  onPosted: () => void;
}) {
  const brand = useBrand();
  const flash = useFlash();
  const [messages, setMessages] = useState<Message[]>([]);
  const [open, setOpen] = useState(emphasize);
  const [draft, setDraft] = useState("");

  const loadThread = useCallback(async () => {
    const { data } = await api.GET("/applications/{id}/messages", { params: { path: { id: applicationId } } });
    setMessages((data as Message[]) ?? []);
  }, [applicationId]);

  useEffect(() => {
    void loadThread();
  }, [loadThread]);

  async function send() {
    const body = draft.trim();
    if (!body) {
      flash.error("Write a message first.");
      return;
    }
    await apiCall(
      () => api.POST("/applications/{id}/messages", { params: { path: { id: applicationId } }, body: { body } }),
      {
        flash,
        success: "Message sent to the harbormaster.",
        onSuccess: () => {
          setDraft("");
          void loadThread();
          onPosted();
        },
      },
    );
  }

  const hasMessages = messages.length > 0;
  // Keep the section out of the way for quiet applications, but always offer a
  // way to start a message via a subtle affordance.
  if (!hasMessages && !emphasize && !open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mt-2 text-xs text-slate-400 hover:text-slate-600 hover:underline"
      >
        Message the harbormaster
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-lg border bg-slate-50 p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Correspondence</h3>
      {hasMessages ? (
        <ul className="mt-2 space-y-2">
          {messages.map((m) => (
            <li key={m.id ?? m.createdAt} className="rounded-md border bg-white p-2.5">
              <div className="mb-1 flex items-center gap-2 text-xs">
                <span className={`rounded-full px-2 py-0.5 font-medium ${roleBadge(m.authorRole)}`}>
                  {roleLabel(m.authorRole)}
                </span>
                <span className="text-slate-500">{m.authorName}</span>
                <span className="text-slate-300">·</span>
                <span className="text-slate-400">{fmtDateTime(m.createdAt)}</span>
              </div>
              <div className="whitespace-pre-wrap text-sm text-slate-700">{m.body}</div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-slate-400">No messages yet — start the conversation below.</p>
      )}
      <textarea
        className={`mt-2 w-full rounded-lg border p-2 text-sm ${emphasize ? "border-amber-400 ring-1 ring-amber-200" : "border-slate-300"}`}
        rows={3}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Reply to the harbormaster…"
        autoFocus={emphasize}
      />
      <div className="mt-2">
        <button onClick={() => void send()} className="rounded px-3 py-1.5 text-white text-sm" style={{ background: brand }}>
          Send
        </button>
      </div>
    </div>
  );
}

function roleLabel(role: string): string {
  if (role === "hm") return "Harbormaster";
  if (role === "system") return "System";
  return "You";
}

function roleBadge(role: string): string {
  if (role === "hm") return "bg-blue-100 text-blue-800";
  if (role === "system") return "bg-slate-200 text-slate-600";
  return "bg-emerald-100 text-emerald-800";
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

// PermitRow is one clickable permit line (→ its show page), shared across the status sections.
function PermitRow({ permit: p }: { permit: Permit }) {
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
    </li>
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
