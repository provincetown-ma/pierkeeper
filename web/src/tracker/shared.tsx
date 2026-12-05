import type { components } from "@harbor/core";

// Shared parts of the tracker (#301): the lists of values, their words, and the badges.

export type TrackerItem = components["schemas"]["TrackerItem"];
export type TrackerSummary = components["schemas"]["TrackerItemSummary"];
export type TrackerKind = components["schemas"]["TrackerKind"];
export type TrackerStatus = components["schemas"]["TrackerStatus"];
export type TrackerPriority = components["schemas"]["TrackerPriority"];
export type TrackerArea = components["schemas"]["TrackerArea"];

export const KINDS: { value: TrackerKind; label: string }[] = [
  { value: "bug", label: "Bug" },
  { value: "feature", label: "Feature" },
];

/** The columns of the board, then the two ways to close an item without the work. */
export const STATUSES: { value: TrackerStatus; label: string }[] = [
  { value: "backlog", label: "Backlog" },
  { value: "refinement", label: "Refinement" },
  { value: "ready", label: "Ready" },
  { value: "in_progress", label: "In progress" },
  { value: "in_review", label: "In review" },
  { value: "done", label: "Done" },
  { value: "will_not_do", label: "Will not do" },
  { value: "duplicate", label: "Duplicate" },
];

export const PRIORITIES: { value: TrackerPriority; label: string }[] = [
  { value: "P1", label: "P1 needed to launch" },
  { value: "P2", label: "P2 soon after launch" },
  { value: "P3", label: "P3 nice to have" },
];

/** The area labels of the repository. */
export const AREAS: TrackerArea[] = ["security", "data", "billing", "permits", "maps", "messaging", "vessels", "inventory", "accounts", "mobile", "platform"];

export const statusLabel = (s: TrackerStatus) => STATUSES.find((x) => x.value === s)?.label ?? s;
export const kindLabel = (k: TrackerKind) => KINDS.find((x) => x.value === k)?.label ?? k;

// Badge colors follow the design system: a 100-tint ground with 800 text, and always a word.
const STATUS_CLASS: Record<TrackerStatus, string> = {
  backlog: "bg-slate-100 text-slate-800",
  refinement: "bg-violet-100 text-violet-800",
  ready: "bg-sky-100 text-sky-800",
  in_progress: "bg-amber-100 text-amber-800",
  in_review: "bg-blue-100 text-blue-800",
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
