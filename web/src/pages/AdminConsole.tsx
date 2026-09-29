import { useCallback, useEffect, useMemo, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { StatusBadge, ChargeStatusBadge } from "./MyApplications";
import { PermitsRegistry } from "./AdminPermits";
import { InvoicesView } from "./AdminInvoices";
import type { components } from "@harbor/core";
import { queueLane, type QueueLane } from "../lib/queueLane";

// The admin console unifies the permit lifecycle into one tabbed view: Queue (applications
// awaiting a decision) · Permits (the issued-permit registry) · Waitlists · Payments. It replaced
// the separate /admin/applications + /admin/permits pages.
const CONSOLE_TABS = ["queue", "permits", "waitlists", "payments"] as const;
type ConsoleTab = (typeof CONSOLE_TABS)[number];

type QueueApp = components["schemas"]["QueueApplication"];

// The three console columns, by who acts next (see lib/queueLane).
const LANES: { key: QueueLane; title: string; empty: string }[] = [
  { key: "action", title: "Needs your action", empty: "Nothing needs you right now." },
  { key: "waiting", title: "Waiting on others", empty: "Nothing is waiting on the applicant." },
  { key: "done", title: "Done", empty: "Nothing finished yet." },
];

// What the record's charges amount to, as one badge. Four of the five states have a zero
// balance, so the badge reads paymentState and never the balance alone.
const PAYMENT_BADGE: Record<string, { label: (cents: number) => string; cls: string }> = {
  unbilled: { label: () => "Not billed", cls: "bg-slate-100 text-slate-600" },
  open: { label: (c) => `${money(c)} due`, cls: "bg-amber-100 text-amber-800" },
  paid: { label: () => "Paid", cls: "bg-green-100 text-green-800" },
  refunded: { label: () => "Refunded", cls: "bg-slate-200 text-slate-700" },
  void: { label: () => "Cancelled", cls: "bg-slate-100 text-slate-500" },
};

type PermitField = { id?: string; label: string; type: string };
type PermitType = {
  id: string;
  name: string;
  fields: PermitField[];
  waitlistMode?: "none" | "always" | "when_full";
};

type WaitlistEntry = {
  id: string;
  status: string;
  position: number;
  email: string;
  displayName?: string | null;
  waitlistedAt?: string;
};

type Charge = {
  id: string;
  kind: "permit_fee" | "waitlist_fee";
  description: string;
  amountCents: number;
  glCode: string;
  status: "owed" | "paid" | "void";
  method?: string;
  reference?: string;
  paidAt?: string;
  createdAt?: string;
};

const kindLabel = (k: string) => (k === "waitlist_fee" ? "Waitlist fee" : "Permit fee");

// Simple admin transitions map to distinct typed endpoints. This typed dispatch
// replaces the old runtime-interpolated `/admin/applications/{id}/${verb}` path
// (which the typed client couldn't check, hence the former `as never`).
//
// "Approve" is the single terminal action — it GRANTS the permit directly (POST /grant with
// the HM-assigned permit number), not a separate `/approve` hop. There is no Start-review gate.
const ACTION_ROUTES = {
  approve: (id: string, permitNumber: string) =>
    api.POST("/admin/applications/{id}/grant", { params: { path: { id } }, body: { permitNumber } }),
  waitlist: (id: string) => api.POST("/admin/applications/{id}/waitlist", { params: { path: { id } } }),
  reject: (id: string) => api.POST("/admin/applications/{id}/reject", { params: { path: { id } } }),
} as const;

type ActionVerb = keyof typeof ACTION_ROUTES;

// allowed admin actions per current status. Approve grants as-is (requested point for
// moorings; issues the permit for non-mooring types) — open the detail/workspace to
// move the pin / propose changes / complete the applicant's profile first.
const ACTIONS: Record<string, { label: string; verb: ActionVerb }[]> = {
  submitted: [
    { label: "Approve", verb: "approve" },
    { label: "Waitlist", verb: "waitlist" },
    { label: "Reject", verb: "reject" },
  ],
  under_review: [
    { label: "Approve", verb: "approve" },
    { label: "Waitlist", verb: "waitlist" },
    { label: "Reject", verb: "reject" },
  ],
  approved: [
    { label: "Approve", verb: "approve" },
    { label: "Reject", verb: "reject" },
  ],
};

// A mooring application has a non-empty kind (point/claim_existing);
// non-mooring applications have an empty/absent kind.
const isMooring = (a: QueueApp) => !!a.kind;

function fmtValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

export default function AdminConsole() {
  usePageTitle("Permits & applications");
  const brand = useBrand();
  const flash = useFlash();
  const [params, setParams] = useSearchParams();
  const tab = (CONSOLE_TABS as readonly string[]).includes(params.get("tab") ?? "")
    ? (params.get("tab") as ConsoleTab)
    : "queue";
  const selectTab = (t: ConsoleTab) => setParams(t === "queue" ? {} : { tab: t }, { replace: false });

  const [apps, setApps] = useState<QueueApp[]>([]);
  const [fieldLabels, setFieldLabels] = useState<Map<string, PermitField>>(new Map());
  const [openTypes, setOpenTypes] = useState<PermitType[]>([]);
  const [waitlists, setWaitlists] = useState<Map<string, WaitlistEntry[]>>(new Map());
  const [pendingCount, setPendingCount] = useState(0); // active permits awaiting a number → Permits badge

  const load = useCallback(async () => {
    const [{ data: appsData }, { data: ptData }, { data: pendingData }] = await Promise.all([
      api.GET("/admin/applications"),
      api.GET("/admin/permit-types"),
      api.GET("/admin/permits/pending-count"),
    ]);
    setApps((appsData as QueueApp[]) ?? []);
    setPendingCount((pendingData as { count: number })?.count ?? 0);
    const types = (ptData as PermitType[]) ?? [];
    // Flatten every permit type's fields into a global fieldId -> field map
    // (field ids are globally unique UUIDs).
    const m = new Map<string, PermitField>();
    for (const pt of types) {
      for (const f of pt.fields ?? []) {
        if (f.id) m.set(f.id, f);
      }
    }
    setFieldLabels(m);

    // Fetch the ordered waitlist for each type that has a waitlist.
    const open = types.filter((pt) => pt.waitlistMode && pt.waitlistMode !== "none");
    setOpenTypes(open);
    const wl = new Map<string, WaitlistEntry[]>();
    await Promise.all(
      open.map(async (pt) => {
        const { data } = await api.GET("/admin/waitlist", { params: { query: { permitTypeId: pt.id } } });
        wl.set(pt.id, (data as WaitlistEntry[]) ?? []);
      }),
    );
    setWaitlists(wl);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(id: string, verb: ActionVerb, permitNumber = "") {
    // Approve grants directly with the HM-assigned permit number.
    //
    // Deliberately NO 409 entry for approve: apiCall prefers an explicit map over the
    // server's message, and four different refusals land on 409 — illegal transition, spot
    // taken, incomplete profile, permit number already used. Guessing one of them here is
    // what told a harbormaster to fix a profile that was already complete, when the real
    // cause was a duplicate permit number. The server names it; show what it says.
    const errorMap: Record<number, string> = {
      422:
        verb === "approve"
          ? "That spot is no longer placeable (too close to another mooring, or outside a field). Open the application to move the pin or propose a new spot."
          : "That action isn't allowed from the current status.",
    };
    if (verb !== "approve") {
      errorMap[409] = "That action isn't allowed from the current status.";
    }
    await apiCall(() => (verb === "approve" ? ACTION_ROUTES.approve(id, permitNumber) : ACTION_ROUTES[verb](id)), {
      flash,
      success: verb === "approve" ? "Permit granted." : "Application updated.",
      errors: errorMap,
      onSuccess: () => void load(),
    });
  }

  async function offerNext(permitTypeId: string) {
    await apiCall(
      () => api.POST("/admin/permit-types/{id}/offer-next", { params: { path: { id: permitTypeId } } }),
      { flash, success: "Offered to the next person on the waitlist.", onSuccess: () => void load() },
    );
  }

  // The Queue badge counts only what needs the harbormaster, not every application ever made.
  const lanes = useMemo(() => {
    const m: Record<QueueLane, { app: QueueApp; next: string }[]> = { action: [], waiting: [], done: [] };
    for (const a of apps) {
      const { lane, next } = queueLane(a);
      m[lane].push({ app: a, next });
    }
    return m;
  }, [apps]);

  const tabs: { key: ConsoleTab; label: string; badge?: number }[] = [
    { key: "queue", label: "Queue", badge: lanes.action.length || undefined },
    { key: "permits", label: "Permits", badge: pendingCount || undefined },
    { key: "waitlists", label: "Waitlists" },
    { key: "payments", label: "Payments" },
  ];

  return (
    <PageShell
      title="Permits & applications"
      backLink={{ to: "/", label: "Back to map" }}
      maxWidth={tab === "queue" ? "max-w-7xl" : "max-w-4xl"}
    >
      {/* Tab bar: scrolls horizontally on narrow screens so all four fit on mobile. */}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => selectTab(t.key)}
              aria-current={active ? "page" : undefined}
              className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
                active ? "" : "border-transparent text-slate-500 hover:text-slate-700"
              }`}
              style={active ? { color: brand, borderColor: brand } : undefined}
            >
              {t.label}
              {t.badge ? (
                <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{t.badge}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="mt-5">
        {tab === "queue" && (
          <div className="grid gap-6 lg:grid-cols-3">
            {LANES.map((lane) => (
              <section key={lane.key} aria-labelledby={`lane-${lane.key}`}>
                <h2 id={`lane-${lane.key}`} className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
                  {lane.title}
                  <span className="ml-1.5 font-normal text-slate-400">{lanes[lane.key].length}</span>
                </h2>
                <ul className="space-y-3" aria-labelledby={`lane-${lane.key}`}>
                  {lanes[lane.key].map(({ app, next }) => (
                    <QueueRow
                      key={app.id}
                      app={app}
                      next={next}
                      needsAction={lane.key === "action"}
                      fieldLabels={fieldLabels}
                      brand={brand}
                      onAct={act}
                    />
                  ))}
                  {lanes[lane.key].length === 0 && <li className="text-sm text-slate-400">{lane.empty}</li>}
                </ul>
              </section>
            ))}
          </div>
        )}
        {tab === "permits" && <PermitsRegistry />}
        {tab === "waitlists" && (
          <WaitlistView types={openTypes} waitlists={waitlists} brand={brand} onOfferNext={offerNext} />
        )}
        {tab === "payments" && (
          <div className="space-y-8">
            <InvoicesView brand={brand} />
            <ChargesView brand={brand} />
          </div>
        )}
      </div>
    </PageShell>
  );
}

function WaitlistView({
  types,
  waitlists,
  brand,
  onOfferNext,
}: {
  types: PermitType[];
  waitlists: Map<string, WaitlistEntry[]>;
  brand: string;
  onOfferNext: (permitTypeId: string) => Promise<void>;
}) {
  if (types.length === 0) {
    return <p className="text-sm text-slate-400">No permit types have a waitlist enabled.</p>;
  }
  return (
    <section>
      <div className="space-y-4">
        {types.map((pt) => {
          const entries = waitlists.get(pt.id) ?? [];
          return (
            <div key={pt.id} className="rounded-xl border bg-white p-4">
              <div className="flex items-center justify-between mb-2">
                <div className="font-medium text-slate-800">{pt.name}</div>
                <button
                  onClick={() => void onOfferNext(pt.id)}
                  disabled={entries.length === 0}
                  className="rounded px-3 py-1.5 text-sm text-white disabled:opacity-40"
                  style={{ background: brand }}
                >
                  Offer to next
                </button>
              </div>
              {entries.length === 0 ? (
                <p className="text-sm text-slate-400">No one waiting.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {entries.map((e) => (
                    <li key={e.id} className="flex items-center justify-between py-1.5">
                      <span className="text-slate-700">
                        <span className="text-slate-400 mr-2">#{e.position}</span>
                        {e.displayName || e.email}
                      </span>
                      <StatusBadge status={e.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// QueueRow is one application card. The whole card links to the application (a stretched
// link covers it); the action buttons and the permit-number input sit above that link, so
// they act without navigating. The card shows the lifecycle at a glance: the application
// status, the permit number once granted, the payment state, and the next step.
function QueueRow({
  app,
  next,
  needsAction,
  fieldLabels,
  brand,
  onAct,
}: {
  app: QueueApp;
  next: string;
  needsAction: boolean;
  fieldLabels: Map<string, PermitField>;
  brand: string;
  onAct: (id: string, verb: ActionVerb, permitNumber?: string) => Promise<void>;
}) {
  const mooring = isMooring(app);
  // Approve collects a permit number inline (every permit needs one — it's also the mooring's
  // map name). Clicking Approve reveals the input; other actions fire immediately.
  const [granting, setGranting] = useState(false);
  const [permitNo, setPermitNo] = useState("");
  const fields = useMemo(() => {
    const fv = app.fieldValues ?? {};
    return Object.entries(fv).map(([fid, val]) => ({
      label: fieldLabels.get(fid)?.label ?? fid,
      value: fmtValue(val),
    }));
  }, [app.fieldValues, fieldLabels]);
  const who = app.applicantName || app.applicantEmail;
  const pay = PAYMENT_BADGE[app.paymentState ?? "unbilled"] ?? PAYMENT_BADGE.unbilled;
  const actions = ACTIONS[app.status] ?? [];

  return (
    <li className="relative rounded-xl border bg-white p-4 hover:border-slate-300 hover:shadow-sm">
      <Link
        to={`/admin/applications/${app.id}`}
        aria-label={`Open ${app.permitTypeName ?? "application"} ${app.reference ?? ""} for ${who}`.replace(/\s+/g, " ")}
        className="absolute inset-0 rounded-xl"
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium text-slate-800">{who}</div>
          <div className="text-xs text-slate-400">
            {app.permitTypeName ?? (mooring ? "Mooring" : "Permit")}
            {app.reference ? ` · ${app.reference}` : ""}
            {app.permitNumber ? ` · Permit #${app.permitNumber}` : ""}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={app.status} />
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${pay.cls}`}>{pay.label(app.balanceCents ?? 0)}</span>
        </div>
      </div>

      <div
        className={`mt-2 text-sm font-medium ${needsAction ? "" : "text-slate-600"}`}
        style={needsAction ? { color: brand } : undefined}
      >
        {needsAction ? "Next: " : ""}
        {next}
      </div>

      {app.vessel?.name && (
        <div className="mt-1 text-sm text-slate-600">
          🛥 {app.vessel.name} · {app.vessel.type}{app.vessel.loaFt ? ` · ${app.vessel.loaFt} ft` : ""}
        </div>
      )}
      {fields.length > 0 && (
        <dl className="mt-1 text-sm text-slate-600 space-y-0.5">
          {fields.map((f, i) => (
            <div key={i}>
              <span className="text-slate-400">{f.label}:</span> {f.value}
            </div>
          ))}
        </dl>
      )}
      {app.note && <div className="text-sm text-slate-500 mt-1">“{app.note}”</div>}

      {actions.length > 0 && (
        <div className="relative z-10 mt-3 flex flex-wrap items-center gap-2">
          {granting ? (
            <>
              <input
                autoFocus
                value={permitNo}
                onChange={(e) => setPermitNo(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && permitNo.trim()) void onAct(app.id, "approve", permitNo.trim()); }}
                placeholder={mooring ? "Permit number (e.g. M-2026-014)" : "Permit number"}
                className="rounded border px-2 py-1 text-sm"
                style={{ borderColor: brand }}
              />
              <button
                disabled={!permitNo.trim()}
                onClick={() => void onAct(app.id, "approve", permitNo.trim())}
                className="rounded border px-2 py-1 text-sm text-white disabled:opacity-40"
                style={{ background: brand, borderColor: brand }}
              >
                Grant
              </button>
              <button onClick={() => { setGranting(false); setPermitNo(""); }} className="text-sm text-slate-400 hover:text-slate-600">
                Cancel
              </button>
            </>
          ) : (
            actions.map((a2) => (
              <button
                key={a2.verb}
                onClick={() => (a2.verb === "approve" ? setGranting(true) : void onAct(app.id, a2.verb))}
                className="rounded border bg-white px-2 py-1 text-sm hover:bg-slate-50"
                style={{ color: brand, borderColor: brand }}
              >
                {a2.label}
              </button>
            ))
          )}
        </div>
      )}
    </li>
  );
}

function ChargesView({ brand }: { brand: string }) {
  const [filter, setFilter] = useState<"" | "owed" | "paid" | "void">("");
  const [charges, setCharges] = useState<Charge[]>([]);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/charges", {
      params: { query: filter ? { status: filter } : {} },
    });
    setCharges((data as Charge[]) ?? []);
  }, [filter]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section>
      <div className="mb-3 flex items-center justify-end">
        <select
          className="rounded border border-slate-300 px-2 py-1 text-sm"
          value={filter}
          onChange={(e) => setFilter(e.target.value as "" | "owed" | "paid" | "void")}
          aria-label="Filter charges by status"
        >
          <option value="">All</option>
          <option value="owed">Owed</option>
          <option value="paid">Paid</option>
          <option value="void">Void</option>
        </select>
      </div>
      <ul className="space-y-2">
        {charges.map((c) => (
          <ChargeRow key={c.id} charge={c} brand={brand} onChange={load} />
        ))}
        {charges.length === 0 && <li className="text-slate-400 text-sm">No charges.</li>}
      </ul>
    </section>
  );
}

function ChargeRow({ charge, brand, onChange }: { charge: Charge; brand: string; onChange: () => Promise<void> }) {
  const [method, setMethod] = useState<"cash" | "check" | "other">("cash");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function record() {
    setBusy(true);
    setMsg("");
    const { response } = await api.POST("/admin/charges/{id}/record-payment", {
      params: { path: { id: charge.id } },
      body: { method, reference: reference || undefined },
    });
    setBusy(false);
    if (response.status === 204) await onChange();
    else setMsg("Could not record payment.");
  }

  async function voidCharge() {
    setBusy(true);
    setMsg("");
    const { response } = await api.POST("/admin/charges/{id}/void", { params: { path: { id: charge.id } } });
    setBusy(false);
    if (response.status === 204) await onChange();
    else setMsg("Could not void charge.");
  }

  return (
    <li className="rounded-xl border bg-white px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="font-medium text-slate-800">
            {charge.description} <span className="text-slate-500">· {money(charge.amountCents)}</span>
          </div>
          <div className="text-xs text-slate-400">
            {kindLabel(charge.kind)} · GL {charge.glCode}
          </div>
          {charge.status === "paid" && (
            <div className="text-xs text-slate-500 mt-0.5">
              Paid by {charge.method}{charge.reference ? ` · ${charge.reference}` : ""}
              {charge.paidAt ? ` · ${new Date(charge.paidAt).toLocaleDateString()}` : ""}
            </div>
          )}
        </div>
        <ChargeStatusBadge status={charge.status} />
      </div>

      {charge.status === "owed" && (
        <div className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3">
          <label className="block">
            <span className="block text-xs text-slate-500 mb-1">Method</span>
            <select
              className="rounded border border-slate-300 px-2 py-1 text-sm"
              value={method}
              onChange={(e) => setMethod(e.target.value as "cash" | "check" | "other")}
            >
              <option value="cash">Cash</option>
              <option value="check">Check</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-xs text-slate-500 mb-1">Reference (optional)</span>
            <input
              className="rounded border border-slate-300 px-2 py-1 text-sm"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="check #, receipt…"
            />
          </label>
          <button
            onClick={() => void record()}
            disabled={busy}
            className="rounded px-3 py-1.5 text-sm text-white disabled:opacity-50"
            style={{ background: brand }}
          >
            Record
          </button>
          <button
            onClick={() => void voidCharge()}
            disabled={busy}
            className="rounded border px-3 py-1.5 text-sm text-red-600 border-red-300 hover:bg-red-50 disabled:opacity-50"
          >
            Void
          </button>
          {msg && <span className="text-sm text-red-600">{msg}</span>}
        </div>
      )}
    </li>
  );
}
