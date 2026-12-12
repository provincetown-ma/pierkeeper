import { useState } from "react";
import type { components } from "@harbor/core";
import { SubjectPills, type SubjectKind, type SubjectPill, type SubjectScope } from "../activity/SubjectPills";
import { EmailStatusTimeline } from "./EmailStatusTimeline";
import { ThreadComposer } from "./ThreadComposer";
import { fmtDateTime } from "./format";

type ActivityEntry = components["schemas"]["ActivityEntry"];
export type RecordHistoryEntry = ActivityEntry & { subjects?: readonly SubjectPill[] };

// The admin's filters. "Emails" includes a message entry that an email delivered, because that
// email is its evidence of delivery.
type Filter = "all" | "messages" | "status" | "payments" | "emails";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "messages", label: "Messages" },
  { key: "status", label: "Status" },
  { key: "payments", label: "Payments" },
  { key: "emails", label: "Emails" },
];

function matches(a: ActivityEntry, f: Filter): boolean {
  switch (f) {
    case "all":
      return true;
    case "messages":
      return a.kind === "message";
    case "status":
      return a.kind === "status" || a.kind === "audit";
    case "payments":
      return a.kind === "payment" || a.kind === "refund";
    case "emails":
      return a.kind === "email" || (a.kind === "message" && !!a.email);
  }
}

// One dot color for each kind of event. Full class names, so Tailwind keeps them.
const DOT: Record<string, string> = {
  status: "bg-sky-500",
  audit: "bg-amber-500",
  payment: "bg-emerald-500",
  refund: "bg-rose-500",
  email: "bg-slate-400",
};

// RecordHistory is everything that happened to a permit record as ONE conversation, oldest
// first, with the reply box at the bottom: the messages between the harbormaster and the
// applicant in full, and the status changes, payments, refunds and emails between them. The
// server composes the list (a message and the email that delivered it are one entry); this
// only renders it. The admin view adds each email's delivery timeline and the filters; the
// server sends the delivery records to an admin only.
export function RecordHistory({
  activity,
  mode,
  applicationId,
  viewerIsHolder,
  holderName,
  awaitingApplicant,
  scope,
  omitIds,
  subjects = [],
  onPosted,
}: {
  activity: RecordHistoryEntry[];
  mode: "personal" | "admin";
  applicationId?: string | null;
  viewerIsHolder: boolean;
  holderName?: string | null;
  awaitingApplicant: boolean;
  scope?: SubjectScope;
  omitIds?: Partial<Record<SubjectKind, readonly string[]>>;
  subjects?: readonly SubjectPill[];
  onPosted: () => void;
}) {
  const admin = mode === "admin";
  const [filter, setFilter] = useState<Filter>("all");
  const shown = activity.filter((a) => matches(a, filter));
  // The holder replies here; so does the admin. Anyone else reads only.
  const canWrite = !!applicationId && (admin || viewerIsHolder);

  return (
    <section className="mt-6 rounded-xl border bg-white p-5" aria-labelledby="history-heading">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="history-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          History
        </h2>
        {admin && (
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter the history">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta ${
                  filter === f.key ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <SubjectPills subjects={subjects} mode={mode} scope={scope} omitIds={omitIds} className="mb-4" />

      {shown.length === 0 ? (
        <p className="text-sm text-slate-400">{activity.length === 0 ? "No activity yet." : "Nothing of this kind yet."}</p>
      ) : (
        <ol aria-label="History" className="space-y-4">
          {shown.map((a, i) =>
            a.kind === "message" ? (
              <MessageItem key={i} a={a} admin={admin} mode={mode} viewerIsHolder={viewerIsHolder} holderName={holderName} scope={scope} omitIds={omitIds} />
            ) : (
              <EventItem key={i} a={a} mode={mode} viewerIsHolder={viewerIsHolder} holderName={holderName} scope={scope} omitIds={omitIds} />
            ),
          )}
        </ol>
      )}

      {canWrite && applicationId && (
        <div className="mt-5 border-t pt-4">
          {!admin && awaitingApplicant && (
            <p className="mb-1 text-sm font-medium text-amber-800">The harbormaster asked for more information. Reply below.</p>
          )}
          <ThreadComposer
            mode={mode}
            applicationId={applicationId}
            emphasize={!admin && awaitingApplicant}
            onPosted={onPosted}
          />
        </div>
      )}
    </section>
  );
}

// MessageItem is a message in full, as a speech card: the harbormaster's on the left in blue,
// the applicant's in green. The admin reads the delivery of the email that carried it.
function MessageItem({
  a,
  admin,
  mode,
  viewerIsHolder,
  holderName,
  scope,
  omitIds,
}: {
  a: RecordHistoryEntry;
  admin: boolean;
  mode: "personal" | "admin";
  viewerIsHolder: boolean;
  holderName?: string | null;
  scope?: SubjectScope;
  omitIds?: Partial<Record<SubjectKind, readonly string[]>>;
}) {
  const fromHM = a.actorKind === "harbormaster";
  return (
    <li className="flex gap-3">
      <span
        className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
          fromHM ? "bg-blue-100 text-blue-800" : "bg-emerald-100 text-emerald-800"
        }`}
        aria-hidden
      >
        {fromHM ? "HM" : "A"}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs text-slate-500">
          <span className="font-medium text-slate-700">{actorLabel(a, viewerIsHolder, holderName)}</span> ·{" "}
          <time dateTime={a.at} className="tideline-tabular">{fmtDateTime(a.at)}</time>
        </div>
        <div
          className={`mt-1 whitespace-pre-wrap rounded-lg border px-3 py-2 text-sm text-slate-800 ${
            fromHM ? "border-blue-100 bg-blue-50" : "border-emerald-100 bg-emerald-50"
          }`}
        >
          {a.body}
        </div>
        {a.subjects && a.subjects.length > 0 && (
          <SubjectPills subjects={a.subjects} mode={mode} scope={scope} omitIds={omitIds} className="mt-1.5" />
        )}
        {admin && a.email && (
          <div className="mt-1 max-w-xs">
            <EmailStatusTimeline rec={a.email} />
          </div>
        )}
      </div>
    </li>
  );
}

// EventItem is one line: a status change, a payment, a refund, or an email.
function EventItem({
  a,
  mode,
  viewerIsHolder,
  holderName,
  scope,
  omitIds,
}: {
  a: RecordHistoryEntry;
  mode: "personal" | "admin";
  viewerIsHolder: boolean;
  holderName?: string | null;
  scope?: SubjectScope;
  omitIds?: Partial<Record<SubjectKind, readonly string[]>>;
}) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden>
        {/* The fallback covers a kind a newer server sends that this client does not know. */}
        <span className={`h-2.5 w-2.5 rounded-full ${DOT[a.kind] ?? "bg-slate-300"}`} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-slate-800">{a.summary}</div>
        {a.email ? (
          <div className="mt-0.5 max-w-xs">
            <div className="text-xs text-slate-500 wrap-break-word">Sent to {a.email.recipientEmail}</div>
            <EmailStatusTimeline rec={a.email} />
          </div>
        ) : (
          a.detail && <div className="text-xs text-slate-500 wrap-break-word">{a.detail}</div>
        )}
        {a.subjects && a.subjects.length > 0 && (
          <SubjectPills subjects={a.subjects} mode={mode} scope={scope} omitIds={omitIds} className="mt-1.5" />
        )}
        <div className="text-xs text-slate-400">
          {actorLabel(a, viewerIsHolder, holderName)} ·{" "}
          <time dateTime={a.at} className="tideline-tabular">{fmtDateTime(a.at)}</time>
        </div>
      </div>
    </li>
  );
}

// actorLabel names the actor of an entry from the reader's side. The holder sees "You" for
// their own entries. Other readers see the actor's name, or the holder's name when the entry
// carries none. The system is "System". The harbormaster is named when known.
function actorLabel(a: ActivityEntry, viewerIsHolder: boolean, holderName?: string | null): string {
  if (a.actorKind === "applicant") {
    if (viewerIsHolder) return "You";
    return a.actorName || holderName || "Applicant";
  }
  if (a.actorKind === "harbormaster") return a.actorName ? `Harbormaster · ${a.actorName}` : "Harbormaster";
  return "System";
}
