import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useSearchParams } from "react-router";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { formatDay, money, paymentMethodLabel } from "../lib/format";
import { useAutosave } from "../lib/useAutosave";
import { PageShell } from "../ui/PageShell";
import { SaveStatus } from "../ui/SaveStatus";
import { StatusBadge, ChargeStatusBadge } from "./MyApplications";
import { RecordsRegistry } from "./AdminPermits";
import { InvoicesView } from "./AdminInvoices";
import type { components } from "@harbor/core";
import type { QueueLane } from "../lib/queueLane";
import { buildRecords, type HMRecord } from "../lib/records";
import { RecordCard } from "../ui/RecordCard";
import { PermitActions } from "../ui/PermitActions";

// The admin console unifies the permit lifecycle into one tabbed view: Queue (applications
// awaiting a decision) · Permits (the issued-permit registry) · Waitlists · Payments. It replaced
// the separate /admin/applications + /admin/permits pages.
const CONSOLE_TABS = ["queue", "permits", "waitlists", "payments"] as const;
type ConsoleTab = (typeof CONSOLE_TABS)[number];

type QueueApp = components["schemas"]["QueueApplication"];

type Permit = components["schemas"]["Permit"];

// The queue's two columns, by who acts next (see lib/queueLane). A finished record leaves
// the queue; the Permits tab lists every record of any status.
const LANES: { key: QueueLane; title: string; empty: string }[] = [
  { key: "action", title: "Needs your action", empty: "Nothing needs you right now." },
  { key: "payment", title: "Payment required", empty: "No issued permit is waiting for payment." },
  { key: "waiting", title: "Waiting on others", empty: "Nothing is waiting on anyone else." },
];

type PermitField = { id?: string; label: string; type: string };
type PermitType = {
  id: string;
  name: string;
  fields: PermitField[];
  waitlistMode?: "none" | "always" | "when_full";
};

type WaitlistEntry = components["schemas"]["WaitlistEntry"];
type WaitlistRedactedField = WaitlistEntry["redactedFields"][number];

type Charge = components["schemas"]["Charge"];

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
  const [permits, setPermits] = useState<Permit[] | null>(null);
  const [fieldLabels, setFieldLabels] = useState<Map<string, PermitField>>(new Map());
  const [openTypes, setOpenTypes] = useState<PermitType[]>([]);
  const [waitlists, setWaitlists] = useState<Map<string, WaitlistEntry[]>>(new Map());
  const [publicWaitlistEnabled, setPublicWaitlistEnabled] = useState(false);
  const [pendingCount, setPendingCount] = useState(0); // active permits awaiting a number → Permits badge

  const load = useCallback(async () => {
    const [{ data: appsData }, { data: ptData }, { data: pendingData }, { data: permitData }, { data: wlSettingsData }] = await Promise.all([
      api.GET("/admin/applications"),
      api.GET("/admin/permit-types"),
      api.GET("/admin/permits/pending-count"),
      api.GET("/admin/permits"),
      api.GET("/admin/waitlist/settings"),
    ]);
    setApps((appsData as QueueApp[]) ?? []);
    setPermits((permitData as Permit[]) ?? []);
    setPendingCount((pendingData as { count: number })?.count ?? 0);
    setPublicWaitlistEnabled(Boolean(wlSettingsData?.enabled));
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

    // Fetch the ordered waitlist across all types so closed types (waitlistMode === "none")
    // that still hold queued entries stay visible for offer and publication controls.
    const wl = new Map<string, WaitlistEntry[]>();
    await Promise.all(
      types.map(async (pt) => {
        const { data } = await api.GET("/admin/waitlist", { params: { query: { permitTypeId: pt.id } } });
        wl.set(pt.id, (data as WaitlistEntry[]) ?? []);
      }),
    );
    const open = types.filter(
      (pt) => (pt.waitlistMode && pt.waitlistMode !== "none") || (wl.get(pt.id)?.length ?? 0) > 0,
    );
    setOpenTypes(open);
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

  const updateWaitlistEntry = useCallback(
    (permitTypeId: string, applicationId: string, next: { suppressed: boolean; redactedFields: WaitlistRedactedField[] }) => {
      setWaitlists((prev) => {
        const current = prev.get(permitTypeId);
        if (!current) return prev;
        const updated = new Map(prev);
        updated.set(
          permitTypeId,
          current.map((e) =>
            e.id === applicationId ? { ...e, suppressed: next.suppressed, redactedFields: next.redactedFields } : e,
          ),
        );
        return updated;
      });
    },
    [],
  );

  async function offerNext(permitTypeId: string) {
    await apiCall(
      () => api.POST("/admin/permit-types/{id}/offer-next", { params: { path: { id: permitTypeId } } }),
      { flash, success: "Offered to the next person on the waitlist.", onSuccess: () => void load() },
    );
  }

  // One record per application or permit, shared by the queue and the Permits tab.
  const records = useMemo(() => buildRecords(apps, permits ?? []), [apps, permits]);
  // The Queue badge counts only what needs the harbormaster, not every record ever made.
  const lanes = useMemo(() => {
    const m: Record<QueueLane, HMRecord[]> = { action: [], payment: [], waiting: [], done: [] };
    for (const r of records) m[r.lane].push(r);
    return m;
  }, [records]);

  async function assignNumber(permitId: string, permitNumber: string) {
    await apiCall(
      () => api.POST("/admin/permits/{id}/assign-number", { params: { path: { id: permitId } }, body: { permitNumber } }),
      { flash, success: "Permit number assigned.", onSuccess: () => void load() },
    );
  }

  const actionsFor = (r: HMRecord) => (
    <RecordActions record={r} brand={brand} onAct={act} onAssign={assignNumber} onChanged={() => void load()} />
  );

  const tabs: { key: ConsoleTab; label: string; badge?: number }[] = [
    { key: "queue", label: "Queue", badge: lanes.action.length || undefined },
    { key: "permits", label: "Permits", badge: pendingCount || undefined },
    { key: "waitlists", label: "Waitlists" },
    { key: "payments", label: "Payments" },
  ];

  return (
    <PageShell
      title="Permits & applications"
      // One width for every tab: the queue needs room for its three columns, and a
      // width that changed per tab moved the title and the tab bar on every switch.
      maxWidth="max-w-7xl"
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
                  {lanes[lane.key].map((r) => (
                    <RecordCard key={r.key} record={r} brand={brand} needsAction={lane.key === "action"} actions={actionsFor(r)}>
                      {r.app && <ApplicationDetails app={r.app} fieldLabels={fieldLabels} />}
                    </RecordCard>
                  ))}
                  {lanes[lane.key].length === 0 && <li className="text-sm text-slate-400">{lane.empty}</li>}
                </ul>
              </section>
            ))}
          </div>
        )}
        {tab === "permits" &&
          (permits === null ? (
            <p className="text-sm text-slate-400">Loading…</p>
          ) : (
            <RecordsRegistry records={records} brand={brand} actionsFor={actionsFor} />
          ))}
        {tab === "waitlists" && (
          <WaitlistView
            types={openTypes}
            waitlists={waitlists}
            brand={brand}
            publicEnabled={publicWaitlistEnabled}
            onPublicEnabledChange={setPublicWaitlistEnabled}
            onEntryChange={updateWaitlistEntry}
            onOfferNext={offerNext}
          />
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

const REDACT_CONTROLS: { field: WaitlistRedactedField; label: string; aliases?: WaitlistRedactedField[] }[] = [
  { field: "applicantName", label: "Name", aliases: ["firstName", "lastName"] },
  { field: "vesselName", label: "Vessel" },
  { field: "vesselLengthFt", label: "Length" },
  { field: "waitingSince", label: "Waiting date", aliases: ["waitlistedAt"] },
];

function WaitlistView({
  types,
  waitlists,
  brand,
  publicEnabled,
  onPublicEnabledChange,
  onEntryChange,
  onOfferNext,
}: {
  types: PermitType[];
  waitlists: Map<string, WaitlistEntry[]>;
  brand: string;
  publicEnabled: boolean;
  onPublicEnabledChange: (enabled: boolean) => void;
  onEntryChange: (
    permitTypeId: string,
    applicationId: string,
    next: { suppressed: boolean; redactedFields: WaitlistRedactedField[] },
  ) => void;
  onOfferNext: (permitTypeId: string) => Promise<void>;
}) {
  return (
    <section className="space-y-4">
      <PublicWaitlistSettingsCard
        brand={brand}
        enabled={publicEnabled}
        onChange={onPublicEnabledChange}
      />
      {types.length === 0 ? (
        <p className="text-sm text-slate-400">No permit types have a waitlist enabled.</p>
      ) : (
        <div className="space-y-4">
          {types.map((pt) => {
            const entries = waitlists.get(pt.id) ?? [];
            return (
              <div key={pt.id} className="rounded-xl border bg-white p-4">
                <div className="mb-2 flex items-center justify-between">
                  <div className="font-medium text-slate-800">{pt.name}</div>
                  <button
                    type="button"
                    onClick={() => void onOfferNext(pt.id)}
                    disabled={entries.length === 0}
                    className="rounded-sm px-3 py-1.5 text-sm text-white disabled:opacity-40"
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
                      <WaitlistEntryRow
                        key={e.id}
                        entry={e}
                        brand={brand}
                        onEntryChange={(applicationId, next) => onEntryChange(pt.id, applicationId, next)}
                      />
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function PublicWaitlistSettingsCard({
  brand,
  enabled,
  onChange,
}: {
  brand: string;
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const [draft, setDraft] = useState(enabled);
  const draftRef = useRef(enabled);
  useEffect(() => {
    setDraft(enabled);
    draftRef.current = enabled;
  }, [enabled]);

  const autosave = useAutosave({
    save: async () => {
      const { data, error, response } = await api.PUT("/admin/waitlist/settings", {
        body: { enabled: draftRef.current },
      });
      if (!response.ok || error) {
        return { ok: false, error: serverMessage(error) || "Could not save waitlist setting." };
      }
      onChange(Boolean(data?.enabled ?? draftRef.current));
      return { ok: true };
    },
  });

  return (
    <div className="rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-medium text-slate-800">Public waitlist page</h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Show queue position, applicant name, vessel name, vessel length, and waiting date at /waitlists.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800">
            <input
              type="checkbox"
              checked={draft}
              onChange={(e) => {
                const next = e.target.checked;
                setDraft(next);
                draftRef.current = next;
                void autosave.saveNow();
              }}
              className="h-4 w-4 rounded border-slate-300"
              style={{ accentColor: brand }}
            />
            Publish waitlists at /waitlists
          </label>
          <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
          {draft && (
            <Link to="/waitlists" className="text-sm underline" style={{ color: brand }}>
              Open /waitlists
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function WaitlistEntryRow({
  entry,
  brand,
  onEntryChange,
}: {
  entry: WaitlistEntry;
  brand: string;
  onEntryChange: (applicationId: string, next: { suppressed: boolean; redactedFields: WaitlistRedactedField[] }) => void;
}) {
  const label = entry.displayName || entry.email;
  const [suppressed, setSuppressed] = useState(Boolean(entry.suppressed));
  const [redacted, setRedacted] = useState<WaitlistRedactedField[]>(entry.redactedFields ?? []);
  const suppressedRef = useRef(suppressed);
  const redactedRef = useRef(redacted);

  useEffect(() => {
    const nextSup = Boolean(entry.suppressed);
    const nextRed = entry.redactedFields ?? [];
    setSuppressed(nextSup);
    setRedacted(nextRed);
    suppressedRef.current = nextSup;
    redactedRef.current = nextRed;
  }, [entry.suppressed, entry.redactedFields]);

  const autosave = useAutosave({
    save: async () => {
      const sent = {
        suppressed: suppressedRef.current,
        redactedFields: [...redactedRef.current],
      };
      const { error, response } = await api.PUT("/admin/applications/{id}/public-waitlist", {
        params: { path: { id: entry.id } },
        body: sent,
      });
      if (!response.ok || error) {
        return { ok: false, error: serverMessage(error) || "Could not update waitlist entry." };
      }
      onEntryChange(entry.id, sent);
      return { ok: true };
    },
  });

  function toggleSuppressed(next: boolean) {
    setSuppressed(next);
    suppressedRef.current = next;
    void autosave.saveNow();
  }

  function isFieldRedacted(field: WaitlistRedactedField, aliases?: WaitlistRedactedField[]): boolean {
    if (redacted.includes(field)) return true;
    return aliases ? aliases.every((a) => redacted.includes(a)) : false;
  }

  function toggleField(field: WaitlistRedactedField, aliases?: WaitlistRedactedField[]) {
    const currentlyRedacted = isFieldRedacted(field, aliases);
    const removeSet = new Set<WaitlistRedactedField>([field, ...(aliases ?? [])]);
    const next = currentlyRedacted
      ? redactedRef.current.filter((f) => !removeSet.has(f))
      : Array.from(new Set([...redactedRef.current, field]));
    setRedacted(next);
    redactedRef.current = next;
    void autosave.saveNow();
  }

  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-slate-700">
          <span className="mr-2 text-slate-400">#{entry.position}</span>
          <span className="font-medium">{label}</span>
          {entry.displayName && entry.email && (
            <span className="ml-1.5 text-xs text-slate-500">({entry.email})</span>
          )}
          {entry.vesselName && <span className="text-slate-500"> · {entry.vesselName}</span>}
          {entry.vesselLengthFt ? <span className="text-slate-500"> · {entry.vesselLengthFt} ft</span> : null}
          {entry.waitlistedAt ? (
            <span className="text-slate-500"> · Waiting since {formatDay(entry.waitlistedAt.slice(0, 10))}</span>
          ) : null}
        </div>
        <StatusBadge status={entry.status} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
        <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
          <input
            type="checkbox"
            checked={suppressed}
            aria-label={`Suppress row for ${label}`}
            onChange={(ev) => toggleSuppressed(ev.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300"
            style={{ accentColor: brand }}
          />
          Suppress row
        </label>
        <span className="text-slate-400">Redact:</span>
        {REDACT_CONTROLS.map((ctrl) => (
          <label key={ctrl.field} className="inline-flex items-center gap-1">
            <input
              type="checkbox"
              checked={isFieldRedacted(ctrl.field, ctrl.aliases)}
              aria-label={`Redact ${ctrl.label.toLowerCase()} for ${label}`}
              onChange={() => toggleField(ctrl.field, ctrl.aliases)}
              className="h-3.5 w-3.5 rounded border-slate-300"
              style={{ accentColor: brand }}
            />
            {ctrl.label}
          </label>
        ))}
        <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
      </div>
    </li>
  );
}

// ApplicationDetails is what the applicant submitted, shown on the record card: the vessel,
// the custom answers with their labels, and the applicant's note.
function ApplicationDetails({ app, fieldLabels }: { app: QueueApp; fieldLabels: Map<string, PermitField> }) {
  const fields = Object.entries(app.fieldValues ?? {}).map(([fid, val]) => ({
    label: fieldLabels.get(fid)?.label ?? fid,
    value: fmtValue(val),
  }));
  return (
    <>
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
    </>
  );
}

// RecordActions is every quick action a record card offers, whichever tab shows it: decide
// an application (Approve collects the permit number inline), assign a pending permit
// number, or revoke an active permit. Everything else lives on the record's page.
function RecordActions({
  record,
  brand,
  onAct,
  onAssign,
  onChanged,
}: {
  record: HMRecord;
  brand: string;
  onAct: (id: string, verb: ActionVerb, permitNumber?: string) => Promise<void>;
  onAssign: (permitId: string, permitNumber: string) => Promise<void>;
  onChanged: () => void;
}) {
  const [granting, setGranting] = useState(false);
  const [draft, setDraft] = useState("");
  const r = record;
  const mooring = !!r.app?.kind;
  const decisions = r.statusKind === "application" && r.applicationId ? ACTIONS[r.status] ?? [] : [];
  const pendingNumber = r.statusKind === "permit" && r.status === "active" && !r.permitNumber && !!r.permitId;
  const revocable = r.statusKind === "permit" && r.status === "active" && !!r.permitId;
  if (decisions.length === 0 && !pendingNumber && !revocable) return null;

  const btn = "rounded-sm border bg-white px-2 py-1 text-sm hover:bg-slate-50";
  const numberInput = (onGo: () => void, label: string) => (
    <>
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && draft.trim()) onGo(); }}
        placeholder={mooring ? "Permit number (e.g. M-2026-014)" : "Permit number"}
        aria-label={label}
        className="rounded-sm border px-2 py-1 text-sm"
        style={{ borderColor: brand }}
      />
    </>
  );

  if (granting && r.applicationId) {
    const go = () => void onAct(r.applicationId as string, "approve", draft.trim());
    return (
      <>
        {numberInput(go, "Permit number")}
        <button disabled={!draft.trim()} onClick={go} className="rounded-sm border px-2 py-1 text-sm text-white disabled:opacity-40" style={{ background: brand, borderColor: brand }}>
          Grant
        </button>
        <button onClick={() => { setGranting(false); setDraft(""); }} className="text-sm text-slate-400 hover:text-slate-600">
          Cancel
        </button>
      </>
    );
  }
  return (
    <>
      {decisions.map((a2) => (
        <button
          key={a2.verb}
          onClick={() => (a2.verb === "approve" ? setGranting(true) : void onAct(r.applicationId as string, a2.verb))}
          className={btn}
          style={{ color: brand, borderColor: brand }}
        >
          {a2.label}
        </button>
      ))}
      {pendingNumber && (
        <>
          {numberInput(() => void onAssign(r.permitId as string, draft.trim()), `Assign permit number for ${r.who}`)}
          <button
            disabled={!draft.trim()}
            onClick={() => void onAssign(r.permitId as string, draft.trim())}
            className="rounded-sm border px-2 py-1 text-sm text-white disabled:opacity-40"
            style={{ background: brand, borderColor: brand }}
          >
            Assign #
          </button>
        </>
      )}
      {revocable && (
        <PermitActions permitId={r.permitId as string} paymentState={r.paymentState} paidCents={r.paidCents} onDone={onChanged} />
      )}
    </>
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
          className="rounded-sm border border-slate-300 px-2 py-1 text-sm"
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
            {/* Whose charge this is, linked to that person's page. */}
            {charge.holderUserId && (
              <>
                <Link to={`/console/users/${charge.holderUserId}`} className="font-medium text-slate-600 hover:underline">
                  {charge.holderName || charge.holderEmail}
                </Link>
                {" · "}
              </>
            )}
            {kindLabel(charge.kind)} · GL {charge.glCode}
          </div>
          {charge.status === "paid" && (
            <div className="text-xs text-slate-500 mt-0.5">
              Paid by {paymentMethodLabel(charge.method, charge.cardBrand, charge.cardLast4)}{charge.reference ? ` · ${charge.reference}` : ""}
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
              className="rounded-sm border border-slate-300 px-2 py-1 text-sm"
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
              className="rounded-sm border border-slate-300 px-2 py-1 text-sm"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="check #, receipt…"
            />
          </label>
          <button
            onClick={() => void record()}
            disabled={busy}
            className="rounded-sm px-3 py-1.5 text-sm text-white disabled:opacity-50"
            style={{ background: brand }}
          >
            Record
          </button>
          <button
            onClick={() => void voidCharge()}
            disabled={busy}
            className="rounded-sm border px-3 py-1.5 text-sm text-red-600 border-red-300 hover:bg-red-50 disabled:opacity-50"
          >
            Void
          </button>
          {msg && <span className="text-sm text-red-600">{msg}</span>}
        </div>
      )}
    </li>
  );
}
