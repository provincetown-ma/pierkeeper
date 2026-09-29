import type { components } from "@harbor/core";

type ActivityEntry = components["schemas"]["ActivityEntry"];

// One dot color for each kind of entry. Full class names, so Tailwind keeps them.
const ACTIVITY_DOT: Record<ActivityEntry["kind"], string> = {
  status: "bg-sky-500",
  audit: "bg-amber-500",
  payment: "bg-emerald-500",
  refund: "bg-rose-500",
  email: "bg-slate-400",
};

// ActivityList is everything that happened to a permit record, newest first: status
// changes, audit actions, payments, refunds and emails. The server composes the sentences;
// this only renders them. The boater's permit page and the harbormaster's record page both
// use it. The server decides what each viewer may see (telemetry and notes are admin-only).
export function ActivityList({
  activity,
  viewerIsHolder,
  holderName,
  className = "rounded-xl border bg-white p-5 mt-6",
}: {
  activity: ActivityEntry[];
  viewerIsHolder: boolean;
  holderName?: string | null;
  className?: string;
}) {
  return (
    <section className={className}>
      <h2 id="activity-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-3">
        Activity
      </h2>
      {activity.length === 0 ? (
        <p className="text-sm text-slate-400">No activity yet.</p>
      ) : (
        <ol aria-labelledby="activity-heading" className="space-y-3">
          {activity.map((a, i) => (
            <li key={i} className="flex gap-3">
              {/* The fallback covers a kind a newer server sends that this client does not know. */}
              <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${ACTIVITY_DOT[a.kind] ?? "bg-slate-300"}`} aria-hidden />
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-800">{a.summary}</div>
                {a.detail && <div className="text-xs text-slate-500 break-words">{a.detail}</div>}
                <div className="text-xs text-slate-400">
                  {actorLabel(a, viewerIsHolder, holderName)} · {new Date(a.at).toLocaleString()}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// actorLabel names the actor of an entry from the reader's side. The holder sees "You" for
// their own actions. Other readers see the actor's name, or the holder's name when the
// entry carries none. The system is "System". The harbormaster is named when known.
function actorLabel(a: ActivityEntry, viewerIsHolder: boolean, holderName?: string | null): string {
  if (a.actorKind === "applicant") {
    if (viewerIsHolder) return "You";
    return a.actorName || holderName || "Applicant";
  }
  if (a.actorKind === "harbormaster") return a.actorName ? `Harbormaster · ${a.actorName}` : "Harbormaster";
  return "System";
}
