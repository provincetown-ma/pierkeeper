import { useEffect, useRef, useState } from "react";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { formatMoment } from "../lib/format";
import { Button } from "../ui/Button";
import type { TrackerGitHubPullRequest, TrackerGitHubStatus } from "./shared";

// A small GitHub sync indicator for the page header (#353). A glyph and a short
// word show the state at a glance. A click opens the details and the sync button.
// Tideline: shape first; magenta only when a person must act (never synced, or stale).
export type SyncState = "off" | "never" | "stale" | "synced";

/** Without the webhook, a mirror older than this needs a sync by hand. */
const STALE_MS = 24 * 60 * 60 * 1000;

export function syncState(status: TrackerGitHubStatus, now: number): SyncState {
  if (!status.configured) return "off";
  if (!status.lastSyncedAt) return "never";
  if (!status.webhookConfigured && now - Date.parse(status.lastSyncedAt) > STALE_MS) return "stale";
  return "synced";
}

/** "just now", "3m ago", "2h ago", "4d ago". */
export function ago(ts: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(ts)) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function SyncGlyph({ state }: { state: SyncState }) {
  // synced: a filled dot. never or stale: a magenta ring (needs you). off: a dashed ring.
  const common = { width: 12, height: 12, viewBox: "0 0 12 12", "aria-hidden": true } as const;
  if (state === "synced") return <svg {...common}><circle cx="6" cy="6" r="4.5" fill="#0D1B1E" /></svg>;
  if (state === "off") return <svg {...common}><circle cx="6" cy="6" r="4.5" fill="none" stroke="#5F7075" strokeWidth="1.5" strokeDasharray="2 2" /></svg>;
  return <svg {...common}><circle cx="6" cy="6" r="4.5" fill="none" stroke="#C8197C" strokeWidth="2" /></svg>;
}

export function GitHubSyncStatus({ status, onSynced }: { status: TrackerGitHubStatus | null; onSynced: () => void }) {
  const flash = useFlash();
  const [syncing, setSyncing] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  if (!status) return null;

  async function syncNow() {
    setSyncing(true);
    await apiCall(() => api.POST("/admin/tracker/github/sync"), {
      flash,
      onSuccess: (res) => {
        if (!res) return;
        flash.success(`GitHub synced: ${res.issuesAdded} added, ${res.issuesUpdated} updated, ${res.prsSynced} pull requests.`);
        onSynced();
      },
    });
    setSyncing(false);
  }

  const now = Date.now();
  const state = syncState(status, now);
  const word = syncing ? "Syncing…"
    : state === "off" ? "GitHub off"
    : state === "never" ? "Not synced"
    : `Synced ${ago(status.lastSyncedAt!, now)}`;
  const needsYou = state === "never" || state === "stale";

  return (
    <div ref={ref} className="relative">
      <button type="button" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}
        aria-label={`GitHub sync: ${word}`}
        className={`inline-flex items-center gap-2 rounded-full border bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 ${needsYou ? "border-[#C8197C] text-[#C8197C]" : "border-[#D9E0E0] text-[#3F5157]"}`}>
        <SyncGlyph state={syncing ? "synced" : state} />
        <span className="tabular-nums">{word}</span>
      </button>
      {open && (
        <div role="dialog" aria-label="GitHub sync"
          className="absolute right-0 z-20 mt-2 w-72 rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] p-4 text-sm text-[#3F5157] shadow-lg">
          <p className="font-medium text-[#0D1B1E]">GitHub mirror</p>
          {status.repo && <p className="font-mono text-xs">{status.repo}</p>}
          <dl className="mt-3 space-y-1">
            <div className="flex justify-between gap-2"><dt>Last synced</dt><dd className="tabular-nums">{status.lastSyncedAt ? formatMoment(status.lastSyncedAt) : "Never"}</dd></div>
            <div className="flex justify-between gap-2"><dt>Issues</dt><dd className="tabular-nums">{status.issuesSynced}</dd></div>
            <div className="flex justify-between gap-2"><dt>Pull requests</dt><dd className="tabular-nums">{status.prsSynced}</dd></div>
            <div className="flex justify-between gap-2"><dt>Live updates</dt><dd>{status.webhookConfigured ? "On" : "Off"}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-[#5F7075]">
            {state === "off" ? "GitHub sync is not configured."
              : status.webhookConfigured ? "GitHub sends each change at once. Sync by hand only to load everything again."
              : "Live updates are off. Sync by hand to get the latest changes."}
          </p>
          {status.configured && (
            <div className="mt-3">
              <Button type="button" size="sm" variant={needsYou ? "primary" : "secondary"} disabled={syncing} onClick={() => void syncNow()}>
                {syncing ? "Syncing…" : "Sync GitHub"}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Open pull requests grouped by target branch (#353).
export function OpenPullRequests({ pullRequests }: { pullRequests: TrackerGitHubPullRequest[] }) {
  const groups = groupPullRequests(pullRequests);
  if (groups.length === 0) return null;
  return (
    <section aria-label="Open pull requests" className="mb-4 rounded-xl border bg-white px-4 py-3">
      <h2 className="mb-2 text-sm font-semibold text-slate-800">Open pull requests</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {groups.map((g) => (
          <div key={g.baseRef}>
            <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">{branchHeading(g.baseRef)}</h3>
            <ul className="space-y-1.5 text-sm">
              {g.items.map((pr) => (
                <li key={pr.number} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <a href={pr.url} target="_blank" rel="noreferrer" className="font-medium text-slate-800 hover:underline">
                      #{pr.number} {pr.title}
                    </a>
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${pr.draft ? "bg-slate-200 text-slate-700" : "bg-emerald-100 text-emerald-800"}`}>
                      {pr.draft ? "Draft" : "Open"}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                    <span>{pr.headRef} → {pr.baseRef}</span>
                    {pr.authorLogin && <span>by {pr.authorLogin}</span>}
                    {pr.linkedIssueNumbers.length > 0 && (
                      <span>issues {pr.linkedIssueNumbers.map((n) => `#${n}`).join(", ")}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function branchHeading(baseRef: string): string {
  if (baseRef === "staging") return "Waiting for staging";
  if (baseRef === "master") return "Waiting for master";
  return `Into ${baseRef}`;
}

function groupPullRequests(prs: TrackerGitHubPullRequest[]): { baseRef: string; items: TrackerGitHubPullRequest[] }[] {
  const byBase = new Map<string, TrackerGitHubPullRequest[]>();
  for (const pr of prs) {
    const list = byBase.get(pr.baseRef) ?? [];
    list.push(pr);
    byBase.set(pr.baseRef, list);
  }
  const rank = (b: string) => (b === "staging" ? 0 : b === "master" ? 1 : 2);
  return [...byBase.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([baseRef, items]) => ({ baseRef, items }));
}
