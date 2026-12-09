import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { paths } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { formatMoment } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { RowLink } from "../ui/RowLink";
import { Button } from "../ui/Button";
import { EmailSetting } from "./EmailSetting";
import { TransferButtons } from "./Transfer";
import { GitHubSyncStatus, PullRequestCard } from "./GitHubPanel";
import {
  ageDaysForColumns, buildTrackerProgressHref, resolveAlertDays,
  type ChartsQuery, type TrackerChartsResponse,
} from "./chartUtils";
import {
  AREAS, AlertRing, AreaBadges, BOARD_COLUMNS, GitHubStateBadge, KINDS, KindBadge, PRIORITIES, PULLS_SOURCE, PriorityBadge,
  PullRequestBadge, SOURCE_OPTIONS, STATUSES, StatusBadge, selectClass, sortPullRequests, statusLabel,
  tidelineCardClass, tidelinePrimaryButtonClass, tidelineSecondaryButtonClass, tidelineSurfaceClass,
  type TrackerBoardColumn, type TrackerGitHubPullRequest, type TrackerGitHubStatus, type TrackerSummary,
} from "./shared";

// The tracker (#301, #353, #314): the board for all PierKeeper work, with GitHub issues, pull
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
  const [chartsReload, setChartsReload] = useState(0);
  const [charts, setCharts] = useState<TrackerChartsResponse | null>(null);
  const [chartsError, setChartsError] = useState<string | null>(null);
  const query = params.toString();
  const pullsOnly = value("source") === PULLS_SOURCE;
  const { stagingAlertDays, promoteAlertDays } = resolveAlertDays(params);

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

  // Summary strip queries P1 launch and live column ages independent of status and priority filters.
  const stripChartsKey = [value("kind"), value("area"), pullsOnly ? PULLS_SOURCE : value("source"), value("q")].join("|");

  useEffect(() => {
    let live = true;
    if (pullsOnly) {
      setCharts(null);
      setChartsError(null);
      return;
    }
    const q: ChartsQuery = { scope: "P1", range: "30d" };
    const kind = value("kind");
    const area = value("area");
    const source = value("source");
    const text = value("q");
    if (kind) q.kind = kind as ChartsQuery["kind"];
    if (area) q.area = area as ChartsQuery["area"];
    if (source && source !== "all") q.source = source as ChartsQuery["source"];
    if (text) q.q = text;

    setChartsError(null);
    void api.GET("/admin/tracker/charts", { params: { query: q } }).then(({ data, error, response }) => {
      if (!live) return;
      if (response.ok && data) {
        setCharts(data);
      } else {
        setCharts(null);
        setChartsError(serverMessage(error) ?? "Could not load launch summary.");
      }
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripChartsKey, reload, chartsReload]);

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
        setChartsReload((n) => n + 1);
      },
    });
    setMovingNumber(null);
  }

  return (
    <PageShell title="Tracker" subtitle="Every GitHub issue, pull request, idea and feedback item. Only super users see the tracker." maxWidth="max-w-none"
      actions={<GitHubSyncStatus status={ghStatus} onSynced={() => setReload((n) => n + 1)} />}>
      <div className={tidelineSurfaceClass}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <form role="search" className="min-w-52 flex-1 basis-64" onSubmit={(e) => { e.preventDefault(); setFilter("q", search.trim()); }}>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-tideline-slate">Search</span>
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
            <div className="flex rounded-lg border border-tideline-line bg-tideline-paper p-0.5 text-sm" role="group" aria-label="View">
              <button type="button" onClick={() => setFilter("view", "")}
                className={`rounded-md px-2.5 py-1.5 font-medium ${view === "list" ? "bg-tideline-abyss text-white" : "text-tideline-slate hover:bg-tideline-fog"}`}>
                List
              </button>
              <button type="button" onClick={() => setFilter("view", "board")}
                className={`rounded-md px-2.5 py-1.5 font-medium ${view === "board" ? "bg-tideline-abyss text-white" : "text-tideline-slate hover:bg-tideline-fog"}`}>
                Board
              </button>
            </div>
            <Button type="button" className={tidelinePrimaryButtonClass} onClick={() => navigate("/console/tracker/new")}>New item</Button>
            <Button type="button" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => navigate("/console/tracker/api-keys")}>API keys</Button>
            {!pullsOnly && <TransferButtons query={filterQuery() as ListQuery} onImported={() => setReload((n) => n + 1)} />}
          </div>
        </div>

        <EmailSetting />

        <LaunchSummaryStrip
          charts={charts}
          chartsError={chartsError}
          pullsOnly={pullsOnly}
          status={status}
          stagingAlertDays={stagingAlertDays}
          promoteAlertDays={promoteAlertDays}
          progressHref={buildTrackerProgressHref(params)}
          p1Href={buildTrackerProgressHref(params, { scope: "P1", dropPriority: true })}
          onSelectColumn={(col) => setFilter("status", col)}
          onRetry={() => setChartsReload((n) => n + 1)}
        />

        {view === "list" ? (
          <ul aria-label="Tracker items" className={`divide-y divide-tideline-line ${tidelineCardClass}`}>
            {rows?.map((it) => (it.source === "github" ? (
              <li key={it.id} className="px-4 py-3 hover:bg-tideline-deep/70">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span className="tideline-mono tideline-tabular text-sm text-tideline-muted">#{it.number}</span>
                      <Link to={`/console/tracker/${it.number}`} className="font-medium text-tideline-abyss hover:text-tideline-magenta hover:underline">{it.title}</Link>
                      {it.githubUrl && (
                        <a href={it.githubUrl} target="_blank" rel="noreferrer" className="tideline-mono tideline-tabular text-xs text-tideline-slate underline decoration-tideline-line underline-offset-2 hover:text-tideline-magenta">
                          GitHub #{it.githubIssueNumber}
                        </a>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-tideline-muted">
                      <KindBadge kind={it.kind} />
                      <GitHubStateBadge state={it.githubState} />
                      <StatusBadge status={it.status} />
                      <PriorityBadge priority={it.priority} />
                      <AreaBadges areas={it.areas} verified={it.verified} partlyBuilt={it.partlyBuilt} />
                      {it.assignees.length > 0 && <span>Assigned to {it.assignees.join(", ")}</span>}
                      {it.pullRequests.map((pr) => <PullRequestBadge key={pr.number} pr={pr} />)}
                      <span className="tideline-tabular ml-1">Filed by {it.reporterName} · changed {formatMoment(it.updatedAt)}</span>
                    </div>
                  </div>
                  <label className="shrink-0">
                    <span className="sr-only">Column for #{it.number}</span>
                    <select aria-label={`Column for #${it.number}`} value={it.status} disabled={movingNumber === it.number}
                      onChange={(e) => void moveColumn(it, e.target.value as TrackerBoardColumn)}
                      className="rounded-lg border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss">
                      {BOARD_COLUMNS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                  </label>
                </div>
              </li>
            ) : (
              <RowLink key={it.id} to={`/console/tracker/${it.number}`}>
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="tideline-mono tideline-tabular text-sm text-tideline-muted">#{it.number}</span>
                  <span className="font-medium text-tideline-abyss">{it.title}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-tideline-muted">
                  <KindBadge kind={it.kind} />
                  <StatusBadge status={it.status} />
                  <PriorityBadge priority={it.priority} />
                  <AreaBadges areas={it.areas} verified={it.verified} partlyBuilt={it.partlyBuilt} />
                  <span className="tideline-tabular ml-1">Filed by {it.reporterName} · changed {formatMoment(it.updatedAt)}</span>
                </div>
              </RowLink>
            )))}
            {rows !== null && pulls.map((pr) => <li key={`pr-${pr.number}`}><PullRequestCard pr={pr} row /></li>)}
            {rows === null && <li className="px-4 py-3 text-sm text-tideline-muted">Loading…</li>}
            {rows?.length === 0 && pulls.length === 0 && <li className="px-4 py-3 text-sm text-tideline-muted">No items match.</li>}
          </ul>
        ) : (
          // Each column keeps a minimum width of 15rem on every screen. When the seven columns do not
          // fit, the board scrolls sideways, so the columns never stack and never get too narrow.
          // `relative` keeps absolute sr-only labels inside the scroll container so the page stays 390 px wide.
          <div aria-label="Tracker board"
            className="relative grid min-w-0 snap-x snap-proximity auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-3 overflow-x-auto overscroll-x-contain pb-2">
            {(() => {
              const itemAges = ageDaysForColumns(charts);
              return BOARD_COLUMNS.map((col) => {
                const colItems = rows?.filter((r) => r.status === col.value) ?? [];
                const colPulls = col.value === "in_progress" && rows !== null ? pulls : [];
                const dropping = dropColumn === col.value;
                const colLimit = col.value === "staging_review"
                  ? stagingAlertDays
                  : col.value === "ready_to_promote"
                    ? promoteAlertDays
                    : null;
                const colAging = charts?.columnAging.columns.find((c) => c.column === col.value);
                const colOver = colLimit !== null && (
                  (colAging !== undefined && colAging.count > 0 && colAging.oldestDays > colLimit) ||
                  colItems.some((it) => {
                    const age = itemAges.get(it.number);
                    return age !== undefined && age > colLimit;
                  })
                );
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
                    className={`flex min-w-0 snap-start flex-col rounded-xl border p-2.5 ${
                      dropping
                        ? "border-tideline-slate bg-tideline-shoal/45"
                        : colOver
                          ? "border-[#C8197C] bg-[#FDF2F8]/50"
                          : "border-tideline-line bg-tideline-deep"
                    }`}>
                    <header className="mb-2 flex items-center justify-between px-1">
                      <h2 className={`text-xs font-semibold tracking-wide uppercase ${colOver ? "text-[#C8197C]" : "text-tideline-slate"}`}>{col.label}</h2>
                      <span className="tideline-tabular rounded-full border border-tideline-line bg-tideline-paper px-2 py-0.5 text-xs font-medium tabular-nums text-tideline-slate">{colItems.length + colPulls.length}</span>
                    </header>
                    <div className="min-h-16 space-y-2">
                      {colItems.map((it) => {
                        const ageDays = itemAges.get(it.number);
                        const stale = colLimit !== null && ageDays !== undefined && ageDays > colLimit;
                        return (
                          <article key={it.id} aria-label={`Item #${it.number}`} draggable title="Drag to another column"
                            onDragStart={(e) => {
                              if (e.dataTransfer) {
                                e.dataTransfer.setData("text/plain", String(it.number));
                                e.dataTransfer.effectAllowed = "move";
                              }
                              setDragNumber(it.number);
                            }}
                            onDragEnd={() => { setDragNumber(null); setDropColumn(null); }}
                            className={`min-w-0 cursor-grab rounded-lg border bg-tideline-paper p-2.5 text-xs active:cursor-grabbing ${stale ? "border-[#C8197C]" : "border-tideline-line"} ${dragNumber === it.number ? "opacity-50" : ""}`}>
                            <div className="mb-1 flex items-center justify-between gap-1 text-tideline-muted">
                              <span className="tideline-mono tideline-tabular tabular-nums">#{it.number}</span>
                              <div className="flex items-center gap-2">
                                {it.githubUrl && (
                                  <a href={it.githubUrl} target="_blank" rel="noreferrer" className="tideline-mono tideline-tabular text-tideline-slate underline decoration-tideline-line underline-offset-2 hover:text-tideline-magenta">
                                    GH #{it.githubIssueNumber}
                                  </a>
                                )}
                                {ageDays !== undefined && (
                                  <span
                                    className={`tideline-tabular tabular-nums font-medium ${stale ? "text-[#C8197C]" : "text-tideline-muted"}`}
                                    title={`${ageDays} days in column`}
                                  >
                                    {ageDays}d
                                  </span>
                                )}
                              </div>
                            </div>
                            <Link to={`/console/tracker/${it.number}`} className="block break-words font-medium text-tideline-abyss hover:text-tideline-magenta hover:underline">
                              {it.title}
                            </Link>
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              <KindBadge kind={it.kind} />
                              <GitHubStateBadge state={it.githubState} />
                              <PriorityBadge priority={it.priority} />
                              <AreaBadges areas={it.areas} verified={it.verified} partlyBuilt={it.partlyBuilt} />
                            </div>
                            {it.assignees.length > 0 && (
                              <p className="mt-1.5 text-tideline-muted">Assigned to {it.assignees.join(", ")}</p>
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
                                className="w-full rounded border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss">
                                {BOARD_COLUMNS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                              </select>
                            </label>
                          </article>
                        );
                      })}
                      {colPulls.map((pr) => <PullRequestCard key={`pr-${pr.number}`} pr={pr} />)}
                      {rows !== null && colItems.length === 0 && colPulls.length === 0 && <p className="px-1 py-2 text-xs text-tideline-muted">No items.</p>}
                    </div>
                  </section>
                );
              });
            })()}
          </div>
        )}
      </div>
    </PageShell>
  );
}

function LaunchSummaryStrip({
  charts,
  chartsError,
  pullsOnly,
  status,
  stagingAlertDays,
  promoteAlertDays,
  progressHref,
  p1Href,
  onSelectColumn,
  onRetry,
}: {
  charts: TrackerChartsResponse | null;
  chartsError: string | null;
  pullsOnly: boolean;
  status: string;
  stagingAlertDays: number;
  promoteAlertDays: number;
  progressHref: string;
  p1Href: string;
  onSelectColumn: (col: TrackerBoardColumn) => void;
  onRetry: () => void;
}) {
  const summary = pullsOnly
    ? { scope: 0, done: 0, onStaging: 0, remainingToBuild: 0 }
    : charts?.burnup.summary;
  const p1Scope = summary?.scope ?? 0;
  const p1Done = summary?.done ?? 0;
  const p1Staging = summary?.onStaging ?? 0;
  const p1Left = summary?.remainingToBuild ?? Math.max(0, p1Scope - p1Done - p1Staging);
  const pctDone = p1Scope > 0 ? Math.round((p1Done / p1Scope) * 100) : 0;
  const pctStaging = p1Scope > 0 ? Math.round((p1Staging / p1Scope) * 100) : 0;

  const agingCols = pullsOnly ? [] : (charts?.columnAging.columns ?? []);
  const stg = agingCols.find((c) => c.column === "staging_review");
  const pro = agingCols.find((c) => c.column === "ready_to_promote");
  const stgCount = stg?.count ?? 0;
  const stgOldest = stg?.oldestDays ?? 0;
  const stgStale = stgCount > 0 && stgOldest > stagingAlertDays;
  const proCount = pro?.count ?? 0;
  const proOldest = pro?.oldestDays ?? 0;
  const proStale = proCount > 0 && proOldest > promoteAlertDays;

  return (
    <section
      aria-label="Launch and review summary"
      className="mb-4 rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] px-4 py-3"
    >
      {chartsError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-tideline-magenta">
          <span>{chartsError}</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onRetry}
              className="rounded-md border border-tideline-magenta bg-tideline-paper px-2.5 py-1 font-medium text-tideline-magenta hover:bg-tideline-fog"
            >
              Retry
            </button>
            <Link
              to={progressHref}
              className="font-medium text-[#0D1B1E] underline decoration-[#D9E0E0] underline-offset-4 hover:text-[#C8197C] hover:decoration-[#C8197C]"
            >
              Open progress →
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-stretch justify-between gap-3 text-xs md:flex-row md:flex-wrap md:items-center">
          <Link
            to={p1Href}
            className="-mx-1.5 flex flex-wrap items-center gap-3 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-[#EDF0EF]"
          >
            <span className="font-semibold text-[#0D1B1E]">P1 launch</span>
            <span
              className="inline-flex h-2.5 w-32 overflow-hidden rounded-full border border-[#D9E0E0] bg-[#EDF0EF]"
              aria-hidden="true"
            >
              <span style={{ width: `${pctDone}%` }} className="bg-[#0D1B1E]" />
              <span
                style={{ width: `${pctStaging}%` }}
                className={`bg-[#D2E4EB] ${pctStaging > 0 ? "border-l border-[#3F5157]" : ""}`}
              />
            </span>
            <span className="tideline-tabular tabular-nums text-[#3F5157]">
              {summary ? (
                <>
                  <strong className="font-semibold text-[#0D1B1E]">{p1Done}</strong> / {p1Scope} done · {p1Staging} on staging · {p1Left} left
                </>
              ) : (
                "Loading…"
              )}
            </span>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={status === "staging_review"}
              onClick={() => onSelectColumn("staging_review")}
              className={`tideline-tabular inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium tabular-nums transition-colors ${
                stgStale
                  ? "border-[#C8197C] bg-white text-[#C8197C] hover:bg-[#FDF2F8]"
                  : "border-[#D9E0E0] bg-white text-[#3F5157] hover:bg-tideline-fog"
              }`}
            >
              <AlertRing active={stgStale} />
              <span>Staging review · {stgCount}{stgCount > 0 ? ` (oldest ${stgOldest}d)` : ""}</span>
            </button>

            <button
              type="button"
              aria-pressed={status === "ready_to_promote"}
              onClick={() => onSelectColumn("ready_to_promote")}
              className={`tideline-tabular inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium tabular-nums transition-colors ${
                proStale
                  ? "border-[#C8197C] bg-white text-[#C8197C] hover:bg-[#FDF2F8]"
                  : "border-[#D9E0E0] bg-white text-[#3F5157] hover:bg-tideline-fog"
              }`}
            >
              <AlertRing active={proStale} />
              <span>Ready to promote · {proCount}{proCount > 0 ? ` (oldest ${proOldest}d)` : ""}</span>
            </button>

            <Link
              to={progressHref}
              className="ml-1 font-medium text-[#0D1B1E] underline decoration-[#D9E0E0] underline-offset-4 hover:text-[#C8197C] hover:decoration-[#C8197C]"
            >
              Open progress →
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}

function Filter({ label, value, onChange, options, any }: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; any?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-tideline-slate">{label}</span>
      <select className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {any && <option value="">{any}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
