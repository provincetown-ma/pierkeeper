import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { paths } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { formatMoment } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { RowLink } from "../ui/RowLink";
import { Button } from "../ui/Button";
import { EmailSetting } from "./EmailSetting";
import { TransferButtons } from "./Transfer";
import { AREAS, AreaBadges, KINDS, KindBadge, PRIORITIES, PriorityBadge, STATUSES, StatusBadge, selectClass, type TrackerSummary } from "./shared";

// The tracker (#301): the bugs and feature requests about PierKeeper. Super users only.
// The filters live in the address (?status=open&kind=bug…), so a filtered list can be shared.

type ListQuery = NonNullable<paths["/admin/tracker/items"]["get"]["parameters"]["query"]>;
const FILTERS = ["kind", "status", "priority", "area", "q"] as const satisfies readonly (keyof ListQuery)[];
type FilterKey = (typeof FILTERS)[number];

export default function TrackerList() {
  usePageTitle("Tracker");
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // Open items by default. "all" shows every status.
  const status = params.get("status") ?? "open";
  const value = (k: FilterKey) => (k === "status" ? status : params.get(k) ?? "");
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [rows, setRows] = useState<TrackerSummary[] | null>(null);
  const [reload, setReload] = useState(0); // an import adds items: read the list again
  const query = params.toString();

  // The address is not checked here: the server refuses an unknown value with a 400.
  const filterQuery = () => {
    const q: Record<string, string> = {};
    for (const k of FILTERS) {
      const v = value(k);
      if (v && !(k === "status" && v === "all")) q[k] = v;
    }
    return q;
  };

  useEffect(() => {
    let live = true;
    const q = filterQuery();
    setRows(null);
    void api.GET("/admin/tracker/items", { params: { query: q as ListQuery } }).then(({ data }) => {
      if (live) setRows(data ?? []);
    });
    return () => {
      live = false;
    };
    // The address is the only input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, reload]);

  const setFilter = (k: FilterKey, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <PageShell title="Tracker" subtitle="Bugs and feature requests about PierKeeper. Only super users see the tracker." maxWidth="max-w-5xl">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <form role="search" className="min-w-48 flex-1" onSubmit={(e) => { e.preventDefault(); setFilter("q", search.trim()); }}>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Search</span>
            <input type="search" value={search} maxLength={200} placeholder="Title, text or number"
              onChange={(e) => { setSearch(e.target.value); if (!e.target.value) setFilter("q", ""); }} className={selectClass} />
          </label>
        </form>
        <Filter label="Kind" value={value("kind")} onChange={(v) => setFilter("kind", v)} options={KINDS} any="Any kind" />
        <Filter label="Status" value={status} onChange={(v) => setFilter("status", v === "open" ? "" : v)}
          options={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }, { value: "all", label: "All" }, ...STATUSES]} />
        <Filter label="Priority" value={value("priority")} onChange={(v) => setFilter("priority", v)} options={PRIORITIES.map((p) => ({ value: p.value, label: p.value }))} any="Any priority" />
        <Filter label="Area" value={value("area")} onChange={(v) => setFilter("area", v)} options={AREAS.map((a) => ({ value: a, label: a }))} any="Any area" />
        <Button type="button" onClick={() => navigate("/admin/tracker/new")}>New item</Button>
        <Button type="button" variant="secondary" onClick={() => navigate("/admin/tracker/api-keys")}>API keys</Button>
        <TransferButtons query={filterQuery() as ListQuery} onImported={() => setReload((n) => n + 1)} />
      </div>

      <EmailSetting />
      <ul aria-label="Tracker items" className="divide-y rounded-xl border bg-white">
        {rows?.map((it) => (
          <RowLink key={it.id} to={`/admin/tracker/${it.number}`}>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-sm text-slate-400">#{it.number}</span>
              <span className="font-medium text-slate-800">{it.title}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              <KindBadge kind={it.kind} />
              <StatusBadge status={it.status} />
              <PriorityBadge priority={it.priority} />
              <AreaBadges areas={it.areas} verified={it.verified} partlyBuilt={it.partlyBuilt} />
              <span className="ml-1">Filed by {it.reporterName} · changed {formatMoment(it.updatedAt)}</span>
            </div>
          </RowLink>
        ))}
        {rows === null && <li className="px-4 py-3 text-sm text-slate-500">Loading…</li>}
        {rows?.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No items match.</li>}
      </ul>
    </PageShell>
  );
}

function Filter({ label, value, onChange, options, any }: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; any?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <select className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {any && <option value="">{any}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
