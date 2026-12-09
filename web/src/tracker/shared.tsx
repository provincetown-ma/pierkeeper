import type { components } from "@harbor/core";
import { TIDELINE_COLORS } from "../tideline/tokens";

// Shared parts of the tracker (#301, #353): the lists of values, their words, and the badges.

export type TrackerItem = components["schemas"]["TrackerItem"];
export type TrackerSummary = components["schemas"]["TrackerItemSummary"];
export type TrackerKind = components["schemas"]["TrackerKind"];
export type TrackerStatus = components["schemas"]["TrackerStatus"];
export type TrackerBoardColumn = components["schemas"]["TrackerBoardColumn"];
export type TrackerPriority = components["schemas"]["TrackerPriority"];
export type TrackerArea = components["schemas"]["TrackerArea"];
export type TrackerSourceFilter = components["schemas"]["TrackerSourceFilter"];
export type TrackerGitHubState = components["schemas"]["TrackerGitHubState"];
export type TrackerGitHubPullRequest = components["schemas"]["TrackerGitHubPullRequest"];
export type TrackerGitHubStatus = components["schemas"]["TrackerGitHubStatus"];
export type TrackerLinkedGitHubIssue = components["schemas"]["TrackerLinkedGitHubIssue"];
export type TrackerSourceItem = components["schemas"]["TrackerSourceItem"];

export const KINDS: { value: TrackerKind; label: string }[] = [
  { value: "bug", label: "Bug" },
  { value: "feature", label: "Feature" },
];

/** The seven columns of the board. */
export const BOARD_COLUMNS: { value: TrackerBoardColumn; label: string }[] = [
  { value: "backlog", label: "Backlog" },
  { value: "refinement", label: "Refinement" },
  { value: "ready", label: "Ready to build" },
  { value: "in_progress", label: "In progress" },
  { value: "staging_review", label: "Staging review" },
  { value: "ready_to_promote", label: "Ready to promote" },
  { value: "done", label: "Done" },
];

/** The columns of the board, then the two ways to close an item without the work. */
export const STATUSES: { value: TrackerStatus; label: string }[] = [
  ...BOARD_COLUMNS,
  { value: "will_not_do", label: "Will not do" },
  { value: "duplicate", label: "Duplicate" },
];

export const SOURCES: { value: TrackerSourceFilter; label: string }[] = [
  { value: "all", label: "All items" },
  { value: "github", label: "GitHub issues" },
  { value: "other", label: "Ideas and feedback" },
];

/** The value of the Source filter that shows only the open pull requests. The web reads the
 * pull requests from their own endpoint, so this value never goes to the items endpoint. */
export const PULLS_SOURCE = "pulls";

/** The Source filter of the page: the item sources, then the pull requests. */
export const SOURCE_OPTIONS: { value: string; label: string }[] = [
  SOURCES[0], SOURCES[1], { value: PULLS_SOURCE, label: "Pull requests" }, SOURCES[2],
];

/** The words for the target branch of a pull request. */
export function branchHeading(baseRef: string): string {
  if (baseRef === "staging") return "Waiting for staging";
  if (baseRef === "master") return "Waiting for master";
  return `Into ${baseRef}`;
}

/** Waiting for staging first, then master, then other branches by name. */
export function sortPullRequests(prs: TrackerGitHubPullRequest[]): TrackerGitHubPullRequest[] {
  const rank = (b: string) => (b === "staging" ? 0 : b === "master" ? 1 : 2);
  return [...prs].sort((a, b) => rank(a.baseRef) - rank(b.baseRef) || a.baseRef.localeCompare(b.baseRef) || a.number - b.number);
}

export const PRIORITIES: { value: TrackerPriority; label: string }[] = [
  { value: "P1", label: "P1 needed to launch" },
  { value: "P2", label: "P2 soon after launch" },
  { value: "P3", label: "P3 nice to have" },
];

/** The area labels of the repository. */
export const AREAS: TrackerArea[] = ["security", "data", "billing", "permits", "maps", "messaging", "vessels", "inventory", "accounts", "mobile", "platform"];

export const statusLabel = (s: TrackerStatus) => STATUSES.find((x) => x.value === s)?.label ?? s;
export const kindLabel = (k: TrackerKind) => KINDS.find((x) => x.value === k)?.label ?? k;
export const isBoardColumn = (s: TrackerStatus): s is TrackerBoardColumn => BOARD_COLUMNS.some((c) => c.value === s);

// Badge colors follow the design system: a 100-tint ground with 800 text, and always a word.
export const STATUS_CLASS: Record<TrackerStatus, string> = {
  backlog: "bg-slate-100 text-slate-800",
  refinement: "bg-violet-100 text-violet-800",
  ready: "bg-sky-100 text-sky-800",
  in_progress: "bg-amber-100 text-amber-800",
  staging_review: "bg-blue-100 text-blue-800",
  ready_to_promote: "bg-teal-100 text-teal-800",
  done: "bg-emerald-100 text-emerald-800",
  will_not_do: "bg-slate-100 text-slate-600",
  duplicate: "bg-slate-100 text-slate-600",
};

const badge = "inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap";

export function StatusBadge({ status }: { status: TrackerStatus }) {
  return <span className={`${badge} ${STATUS_CLASS[status]}`}>{statusLabel(status)}</span>;
}

export function KindBadge({ kind }: { kind: TrackerKind }) {
  return <span className={`${badge} ${kind === "bug" ? "bg-red-100 text-red-700" : "bg-green-100 text-green-800"}`}>{kindLabel(kind)}</span>;
}

export function PriorityBadge({ priority }: { priority?: TrackerPriority }) {
  if (!priority) return null;
  return <span className={`${badge} ${priority === "P1" ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-800"}`}>{priority}</span>;
}

export function GitHubStateBadge({ state }: { state?: TrackerGitHubState }) {
  if (!state) return null;
  const open = state === "open";
  return <span className={`${badge} ${open ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-600"}`}>{open ? "Open on GitHub" : "Closed on GitHub"}</span>;
}

export function PullRequestBadge({ pr }: { pr: TrackerGitHubPullRequest }) {
  const branch = pr.headRef === "staging" && pr.baseRef === "master" ? "staging → master" : `→ ${pr.baseRef}`;
  const stateLabel = pr.state === "merged" ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";
  const cls = pr.state === "merged"
    ? "border-violet-200 bg-violet-50 text-violet-800"
    : pr.state === "open"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : "border-slate-200 bg-slate-100 text-slate-600";
  return (
    // On wide views the label stays on one line; in a narrow card it wraps cleanly between parts,
    // and long branch names shorten with an ellipsis.
    <a href={pr.url} target="_blank" rel="noreferrer" title={`PR #${pr.number} ${branch} · ${stateLabel}`}
      className={`inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-1 rounded-xl border px-2 py-0.5 text-xs font-medium hover:underline ${cls}`}>
      <span className="whitespace-nowrap">PR #{pr.number}</span>
      <span className="min-w-0 truncate">{branch}</span>
      <span className="whitespace-nowrap">· {stateLabel}</span>
    </a>
  );
}

export function AreaBadges({ areas, verified, partlyBuilt }: { areas: TrackerArea[]; verified?: boolean; partlyBuilt?: boolean }) {
  return (
    <>
      {areas.map((a) => <span key={a} className={`${badge} border border-slate-200 bg-white text-slate-700`}>{a}</span>)}
      {verified && <span className={`${badge} bg-emerald-100 text-emerald-800`}>verified</span>}
      {partlyBuilt && <span className={`${badge} bg-amber-100 text-amber-800`}>partly built</span>}
    </>
  );
}

export const selectClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 outline-hidden focus:ring-2 focus:ring-slate-400";

/** Empty-circle Tideline alert glyph: Chart magenta when past an age limit, muted slate otherwise. */
export function AlertRing({ active, label }: { active: boolean; label?: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle
        cx="6"
        cy="6"
        r="4.2"
        fill="none"
        stroke={active ? TIDELINE_COLORS.magenta : TIDELINE_COLORS.muted}
        strokeWidth={active ? 2 : 1.5}
      />
    </svg>
  );
}
