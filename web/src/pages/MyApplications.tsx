import { useCallback, useEffect, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";

type Application = {
  id: string;
  kind: string;
  status: string;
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

function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

const KIND_LABEL: Record<string, string> = {
  point: "New location",
  claim_existing: "Existing mooring",
  claim_box: "Pre-approved zone",
};

function coords(geojson?: string): string {
  if (!geojson) return "";
  try {
    const g = JSON.parse(geojson) as { coordinates: [number, number] };
    return g.coordinates ? `${g.coordinates[1].toFixed(5)}, ${g.coordinates[0].toFixed(5)}` : "";
  } catch {
    return "";
  }
}

export default function MyApplications() {
  usePageTitle("My permits & applications");
  const brand = useBrand();
  const [apps, setApps] = useState<Application[]>([]);
  const [permits, setPermits] = useState<Permit[]>([]);
  const [charges, setCharges] = useState<Charge[]>([]);
  const [balanceCents, setBalanceCents] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState("");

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

  async function respond(id: string, verb: "accept" | "decline") {
    setMsg("");
    const { response } = await api.POST(`/applications/{id}/${verb}` as never, { params: { path: { id } }, body: {} } as never);
    if (response.status === 204) {
      setMsg(verb === "accept" ? "Accepted — the mooring is assigned to you." : "Declined — the harbor master will follow up.");
      await load();
    } else if (response.status === 422) {
      setMsg("That proposed spot is no longer available — the harbor master will propose another.");
    } else {
      setMsg("Could not submit your response.");
    }
  }

  async function respondOffer(a: Application, action: "accept" | "stay" | "leave") {
    setMsg("");
    const { response } =
      action === "accept"
        ? await api.POST("/applications/{id}/accept-offer", { params: { path: { id: a.id } } })
        : await api.POST("/applications/{id}/decline-offer", {
            params: { path: { id: a.id } },
            body: { stay: action === "stay" },
          });
    if (response.status === 204) {
      if (action === "accept") {
        setMsg(a.kind ? "Accepted — the harbormaster will finalize your mooring." : "Accepted — your permit has been granted.");
      } else if (action === "stay") {
        setMsg("You kept your spot on the waitlist.");
      } else {
        setMsg("You've been removed from the waitlist.");
      }
      await load();
    } else {
      setMsg("Could not submit your response.");
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-2xl mx-auto">
        <Link to="/" className="text-sm text-slate-400 hover:text-slate-600">← Back to map</Link>
        <h1 className="text-2xl font-bold mt-2 mb-6" style={{ color: brand }}>My permits &amp; applications</h1>
        {msg && <div className="rounded-lg bg-slate-100 text-slate-700 px-3 py-2 text-sm mb-4">{msg}</div>}

        {!loaded ? (
          <p className="text-slate-400">Loading…</p>
        ) : (
          <>
            <section className="mb-8">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">My permits (granted)</h2>
              {permits.length === 0 ? (
                <p className="text-slate-500">No permits yet.</p>
              ) : (
                <ul className="divide-y rounded-xl border bg-white">
                  {permits.map((p) => (
                    <li key={p.id} className="px-4 py-3">
                      <div className="flex justify-between items-center">
                        <span className="font-medium text-slate-800">{p.permitTypeName}</span>
                        <PermitStatusBadge status={p.status} />
                      </div>
                      <div className="mt-1 text-sm text-slate-500 space-x-3">
                        {p.permitNumber && <span>Permit #{p.permitNumber}</span>}
                        <span>{p.periodStart || p.periodEnd ? `${p.periodStart ?? "—"} – ${p.periodEnd ?? "—"}` : "—"}</span>
                        {p.spotLabel && <span>{p.spotLabel}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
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
                    {charges.map((c) => (
                      <li key={c.id} className="px-4 py-3">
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
                          </div>
                        </div>
                        {c.status === "owed" && (
                          <div className="mt-1 text-xs text-slate-500">
                            Pay your harbormaster directly (check or cash); they'll mark it paid.
                          </div>
                        )}
                        {c.status === "paid" && (c.method || c.paidAt) && (
                          <div className="mt-1 text-xs text-slate-500">
                            Paid{c.method ? ` by ${c.method}` : ""}
                            {c.paidAt ? ` on ${new Date(c.paidAt).toLocaleDateString()}` : ""}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            <section>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Pending applications</h2>
              {apps.length === 0 ? (
                <p className="text-slate-500">No applications yet. <Link to="/" className="underline" style={{ color: brand }}>Get a mooring →</Link></p>
              ) : (
                <ul className="divide-y rounded-xl border bg-white">
                  {apps.map((a) => (
                    <li key={a.id} className="px-4 py-3">
                      <div className="flex justify-between items-center">
                        <span className="font-medium text-slate-800">{a.permitTypeName ?? "Mooring"}</span>
                        <StatusBadge status={a.status} />
                      </div>
                      <div className="mt-0.5 text-sm text-slate-500">{KIND_LABEL[a.kind] ?? a.kind}</div>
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
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const color: Record<string, string> = {
    submitted: "bg-slate-200 text-slate-700",
    under_review: "bg-amber-100 text-amber-800",
    proposed: "bg-sky-100 text-sky-800",
    waitlisted: "bg-violet-100 text-violet-800",
    offered: "bg-emerald-100 text-emerald-800",
    approved: "bg-blue-100 text-blue-800",
    assigned: "bg-green-100 text-green-800",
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
