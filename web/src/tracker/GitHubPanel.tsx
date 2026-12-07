import { useState } from "react";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { formatMoment } from "../lib/format";
import { Button } from "../ui/Button";
import type { TrackerGitHubPullRequest, TrackerGitHubStatus } from "./shared";

// GitHub mirror status bar and open pull requests grouped by branch (#353).
export function GitHubPanel({
  status,
  pullRequests,
  onSynced,
}: {
  status: TrackerGitHubStatus | null;
  pullRequests: TrackerGitHubPullRequest[];
  onSynced: () => void;
}) {
  const flash = useFlash();
  const [syncing, setSyncing] = useState(false);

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

  const groups = groupPullRequests(pullRequests);

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white px-4 py-3 text-sm">
        <div className="text-slate-600">
          <span className="font-medium text-slate-800">GitHub mirror</span>
          {status?.repo ? ` · ${status.repo}` : ""}
          {status?.lastSyncedAt ? (
            <span> · Last synced {formatMoment(status.lastSyncedAt)} ({status.issuesSynced} issues, {status.prsSynced} pull requests)</span>
          ) : status ? (
            <span> · {status.configured ? "Not synced yet." : "GitHub sync is not configured."}</span>
          ) : null}
        </div>
        {status?.configured && (
          <Button type="button" size="sm" variant="secondary" disabled={syncing} onClick={() => void syncNow()}>
            {syncing ? "Syncing…" : "Sync GitHub"}
          </Button>
        )}
      </div>

      {groups.length > 0 && (
        <section aria-label="Open pull requests" className="rounded-xl border bg-white px-4 py-3">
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
      )}
    </div>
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
