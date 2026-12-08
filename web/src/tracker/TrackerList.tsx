import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { paths } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { formatMoment } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { RowLink } from "../ui/RowLink";
import { Button } from "../ui/Button";
import { EmailSetting } from "./EmailSetting";
import { TransferButtons } from "./Transfer";
import { GitHubSyncStatus, PullRequestCard } from "./GitHubPanel";
import {
  AREAS, AreaBadges, BOARD_COLUMNS, GitHubStateBadge, KINDS, KindBadge, PRIORITIES, PULLS_SOURCE, PriorityBadge,
  PullRequestBadge, SOURCE_OPTIONS, STATUSES, StatusBadge, selectClass, sortPullRequests, statusLabel,
  type TrackerBoardColumn, type TrackerGitHubPullRequest, type TrackerGitHubStatus, type TrackerSummary,
} from "./shared";

// The tracker (#301, #353): the board for all PierKeeper work, with GitHub issues, pull
// requests, ideas and feedback. Super users only.
// The filters live in the address (?status=open&source=github&view=board…), so a view can be shared.
// An open pull request is always in progress: it shows in the In progress column and cannot move.
// Drag a card to another column to move it; the column select does the same from the keyboard.

type ListQuery = NonNullable<paths["/admin/tracker/items"]["get"]["parameters"]["query"]>;
const FILTERS = ["kind", "status", "priority", "area", "source", "q"] as const satisfies readonly (keyof ListQuery)[];
type FilterKey = (typeof FILTERS)[number];

export default function TrackerList() {
  usePageTitle("Tracker");
  const navigate = useNavigate();
  const flash = useFlash();
  const [params, setParams] = useSearchParams();
  // Open items by default. "all" shows every status.
  const status = params.get("status") ?? "open";
  const view = params.get("view") === "board" ? "board" : "list";
  const value = (k: FilterKey) => (k === "status" ? status : params.get(k) ?? "");
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [rows, setRows] = useState<TrackerSummary[] | null>(null);
  const [ghStatus, setGhStatus] = useState<TrackerGitHubStatus | null>(null);
  const [openPRs, setOpenPRs] = useState<TrackerGitHubPullRequest[]>([]);
  const [movingNumber, setMovingNumber] = useState<number | null>(null);
  const [dragNumber, setDragNumber] = useState<number | null>(null);
  const [dropColumn, setDropColumn] = useState<TrackerBoardColumn | null>(null);
  const [reload, setReload] = useState(0); // an import or sync adds items: read again
  const query = params.toString();
  const pullsOnly = value("source") === PULLS_SOURCE;

  // The address is not checked here: the server refuses an unknown value with a 400.
  const filterQuery = () => {
    const q: Record<string, string> = {};
    for (const k of FILTERS) {
      const v = value(k);
      if (!v) continue;
      if (k === "status" && v === "all") continue;
      if (k === "source" && (v === "all" || v === PULLS_SOURCE)) continue;
      q[k] = v;
    }
    return q;
  };

  useEffect(() => {
    let live = true;
    // The pull requests come from their own endpoint: no item matches this source.
    if (pullsOnly) {
      setRows([]);
      return;
    }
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

  useEffect(() => {
    let live = true;
    void Promise.all([
      api.GET("/admin/tracker/github/status"),
      api.GET("/admin/tracker/github/pull-requests", { params: { query: { state: "open" } } }),
    ]).then(([st, prs]) => {
      if (!live) return;
      if (st.data) setGhStatus(st.data);
      if (prs.data) setOpenPRs(prs.data);
    });
    return () => {
      live = false;
    };
  }, [reload]);

  const setFilter = (k: FilterKey | "view", v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  // A pull request has no kind, priority or area, and it is always open and in progress.
  const showPulls = (value("source") === "" || value("source") === "all" || pullsOnly)
    && ["open", "all", "in_progress"].includes(status)
    && !value("kind") && !value("priority") && !value("area");
  const search_ = value("q").toLowerCase();
  const pulls = showPulls
    ? sortPullRequests(openPRs).filter((pr) => !search_ || pr.title.toLowerCase().includes(search_) || `#${pr.number}`.includes(search_))
    : [];

  function dropOn(col: TrackerBoardColumn) {
    const it = rows?.find((r) => r.number === dragNumber);
    setDragNumber(null);
    setDropColumn(null);
    if (it) void moveColumn(it, col);
  }

  async function moveColumn(item: TrackerSummary, nextStatus: TrackerBoardColumn) {
    if (item.status === nextStatus) return;
    setMovingNumber(item.number);
    await apiCall(() => api.PUT("/admin/tracker/items/{number}/column", {
      params: { path: { number: item.number } },
      body: { status: nextStatus },
    }), {
      flash,
      success: `Moved #${item.number} to ${statusLabel(nextStatus)}.`,
      onSuccess: (updated) => {
        if (!updated) return;
        setRows((cur) => cur?.map((r) => (r.number === updated.number ? { ...r, status: updated.status, updatedAt: updated.updatedAt, closedAt: updated.closedAt } : r)) ?? null);
      },
    });
    setMovingNumber(null);
  }

  return (
    <PageShell title="Tracker" subtitle="Every GitHub issue, pull request, idea and feedback item. Only super users see the tracker." maxWidth="max-w-none"
      actions={<GitHubSyncStatus status={ghStatus} onSynced={() => setReload((n) => n + 1)} />}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <form role="search" className="min-w-52 flex-1 basis-64" onSubmit={(e) => { e.preventDefault(); setFilter("q", search.trim()); }}>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Search</span>
            <input type="search" value={search} maxLength={200} placeholder="Title, text or number"
              onChange={(e) => { setSearch(e.target.value); if (!e.target.value) setFilter("q", ""); }} className={selectClass} />
          </label>
        </form>
        <Filter label="Source" value={value("source") || "all"} onChange={(v) => setFilter("source", v === "all" ? "" : v)} options={SOURCE_OPTIONS} />
        <Filter label="Kind" value={value("kind")} onChange={(v) => setFilter("kind", v)} options={KINDS} any="Any kind" />
        <Filter label="Status" value={status} onChange={(v) => setFilter("status", v === "open" ? "" : v)}
          options={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }, { value: "all", label: "All" }, ...STATUSES]} />
        <Filter label="Priority" value={value("priority")} onChange={(v) => setFilter("priority", v)} options={PRIORITIES.map((p) => ({ value: p.value, label: p.value }))} any="Any priority" />
        <Filter label="Area" value={value("area")} onChange={(v) => setFilter("area", v)} options={AREAS.map((a) => ({ value: a, label: a }))} any="Any area" />
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm" role="group" aria-label="View">
            <button type="button" onClick={() => setFilter("view", "")}
              className={`rounded-md px-2.5 py-1.5 font-medium ${view === "list" ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"}`}>
              List
            </button>
            <button type="button" onClick={() => setFilter("view", "board")}
              className={`rounded-md px-2.5 py-1.5 font-medium ${view === "board" ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"}`}>
              Board
            </button>
          </div>
          <Button type="button" onClick={() => navigate("/console/tracker/new")}>New item</Button>
          <Button type="button" variant="secondary" onClick={() => navigate("/console/tracker/api-keys")}>API keys</Button>
          {!pullsOnly && <TransferButtons query={filterQuery() as ListQuery} onImported={() => setReload((n) => n + 1)} />}
        </div>
      </div>

      <EmailSetting />

      {view === "list" ? (
        <ul aria-label="Tracker items" className="divide-y rounded-xl border bg-white">
          {rows?.map((it) => (it.source === "github" ? (
            <li key={it.id} className="px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="text-sm text-slate-400">#{it.number}</span>
                    <Link to={`/console/tracker/${it.number}`} className="font-medium text-slate-800 hover:underline">{it.title}</Link>
                    {it.githubUrl && (
                      <a href={it.githubUrl} target="_blank" rel="noreferrer" className="text-xs text-slate-600 underline">
                        GitHub #{it.githubIssueNumber}
                      </a>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <KindBadge kind={it.kind} />
                    <GitHubStateBadge state={it.githubState} />
                    <StatusBadge status={it.status} />
                    <PriorityBadge priority={it.priority} />
                    <AreaBadges areas={it.areas} verified={it.verified} partlyBuilt={it.partlyBuilt} />
                    {it.assignees.length > 0 && <span>Assigned to {it.assignees.join(", ")}</span>}
                    {it.pullRequests.map((pr) => <PullRequestBadge key={pr.number} pr={pr} />)}
                    <span className="ml-1">Filed by {it.reporterName} · changed {formatMoment(it.updatedAt)}</span>
                  </div>
                </div>
                <label className="shrink-0">
                  <span className="sr-only">Column for #{it.number}</span>
                  <select aria-label={`Column for #${it.number}`} value={it.status} disabled={movingNumber === it.number}
                    onChange={(e) => void moveColumn(it, e.target.value as TrackerBoardColumn)}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700">
                    {BOARD_COLUMNS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </label>
              </div>
            </li>
          ) : (
            <RowLink key={it.id} to={`/console/tracker/${it.number}`}>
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
          )))}
          {rows !== null && pulls.map((pr) => <li key={`pr-${pr.number}`}><PullRequestCard pr={pr} row /></li>)}
          {rows === null && <li className="px-4 py-3 text-sm text-slate-500">Loading…</li>}
          {rows?.length === 0 && pulls.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No items match.</li>}
        </ul>
      ) : (
        // Below xl, each column keeps a minimum width of 15rem and the board scrolls sideways, so a
        // phone shows one column at a time and never stacks the columns. From xl, seven columns fit.
        // `relative` keeps absolute sr-only labels inside the scroll container so the page stays 390 px wide.
        <div aria-label="Tracker board"
          className="relative grid min-w-0 snap-x snap-proximity auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-3 overflow-x-auto overscroll-x-contain pb-2 xl:snap-none xl:auto-cols-auto xl:grid-flow-row xl:grid-cols-7 xl:overflow-visible xl:pb-0">
          {BOARD_COLUMNS.map((col) => {
            const colItems = rows?.filter((r) => r.status === col.value) ?? [];
            const colPulls = col.value === "in_progress" && rows !== null ? pulls : [];
            const dropping = dropColumn === col.value;
            return (
              <section key={col.value} aria-label={col.label}
                onDragOver={(e) => {
                  if (dragNumber === null) return;
                  e.preventDefault();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                  setDropColumn(col.value);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropColumn(null);
                }}
                onDrop={(e) => { e.preventDefault(); dropOn(col.value); }}
                className={`flex min-w-0 snap-start flex-col rounded-xl border p-2.5 ${dropping ? "border-slate-400 bg-slate-200" : "bg-slate-100"}`}>
                <header className="mb-2 flex items-center justify-between px-1">
                  <h2 className="text-xs font-semibold tracking-wide text-slate-700 uppercase">{col.label}</h2>
                  <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-600">{colItems.length + colPulls.length}</span>
                </header>
                <div className="min-h-16 space-y-2">
                  {colItems.map((it) => (
                    <article key={it.id} aria-label={`Item #${it.number}`} draggable title="Drag to another column"
                      onDragStart={(e) => {
                        if (e.dataTransfer) {
                          e.dataTransfer.setData("text/plain", String(it.number));
                          e.dataTransfer.effectAllowed = "move";
                        }
                        setDragNumber(it.number);
                      }}
                      onDragEnd={() => { setDragNumber(null); setDropColumn(null); }}
                      className={`min-w-0 cursor-grab rounded-lg border bg-white p-2.5 text-xs active:cursor-grabbing ${dragNumber === it.number ? "opacity-50" : ""}`}>
                      <div className="mb-1 flex items-center justify-between gap-1 text-slate-400">
                        <span>#{it.number}</span>
                        {it.githubUrl && (
                          <a href={it.githubUrl} target="_blank" rel="noreferrer" className="text-slate-600 underline">
                            GH #{it.githubIssueNumber}
                          </a>
                        )}
                      </div>
                      <Link to={`/console/tracker/${it.number}`} className="block break-words font-medium text-slate-800 hover:underline">
                        {it.title}
                      </Link>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        <KindBadge kind={it.kind} />
                        <GitHubStateBadge state={it.githubState} />
                        <PriorityBadge priority={it.priority} />
                        <AreaBadges areas={it.areas} verified={it.verified} partlyBuilt={it.partlyBuilt} />
                      </div>
                      {it.assignees.length > 0 && (
                        <p className="mt-1.5 text-slate-500">Assigned to {it.assignees.join(", ")}</p>
                      )}
                      {it.pullRequests.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {it.pullRequests.map((pr) => <PullRequestBadge key={pr.number} pr={pr} />)}
                        </div>
                      )}
                      <label className="mt-2 block">
                        <span className="sr-only">Column for #{it.number}</span>
                        <select aria-label={`Column for #${it.number}`} value={it.status} disabled={movingNumber === it.number}
                          onChange={(e) => void moveColumn(it, e.target.value as TrackerBoardColumn)}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700">
                          {BOARD_COLUMNS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                        </select>
                      </label>
                    </article>
                  ))}
                  {colPulls.map((pr) => <PullRequestCard key={`pr-${pr.number}`} pr={pr} />)}
                  {rows !== null && colItems.length === 0 && colPulls.length === 0 && <p className="px-1 py-2 text-xs text-slate-500">No items.</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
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
