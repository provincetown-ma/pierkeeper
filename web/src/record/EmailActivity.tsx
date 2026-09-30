import { useState } from "react";
import type { components } from "@harbor/core";
import { Card } from "../ui/Card";
import { fmtDateTime } from "./format";

type EmailRecord = components["schemas"]["EmailRecord"];

// EmailActivity is the admin's delivery audit for one record: every email sent to the
// applicant, with its Sent → Delivered → Opened → Clicked timeline. Admin data only.
export function EmailActivity({ records, recipient }: { records: EmailRecord[]; recipient: string }) {
  return (
    <Card className="mt-5 p-4 space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-slate-500">Email activity</h2>
        <p className="text-xs text-slate-400">
          Delivery, opens, and link clicks for emails sent to {recipient}. Open tracking can be blocked by some mail apps,
          so “not opened” isn’t proof it wasn’t read.
        </p>
      </div>
      {records.length === 0 ? (
        <p className="text-sm text-slate-400">No emails sent yet.</p>
      ) : (
        <ul className="space-y-2">
          {records.map((rec) => (
            <li key={rec.id} className="rounded-lg border bg-slate-50 p-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-medium text-slate-700">{emailKindLabel(rec.kind)}</span>
                  </div>
                  <div className="text-xs text-slate-500 break-words">{rec.subject}</div>
                </div>
                <div className="shrink-0 border-t border-slate-200 pt-3 sm:w-40 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
                  <EmailStatusTimeline rec={rec} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// emailKindLabel maps an email_messages.kind to a friendly HM-facing label.
export function emailKindLabel(kind: string): string {
  const map: Record<string, string> = {
    application_received: "Application received",
    waitlisted: "Waitlist confirmation",
    hm_message: "Message to applicant",
    info_requested: "Request for information",
    status_approved: "Approved",
    status_rejected: "Not approved",
    status_granted: "Permit granted",
    status_proposed: "Location proposed",
    status_offered: "Waitlist offer",
    status_waitlisted: "Waitlisted",
  };
  return map[kind] ?? kind.replace(/_/g, " ");
}

// Per-stage colors for the email timeline (full classnames so Tailwind keeps them). A reached
// stage gets its color; pending stages + their leading line stay muted.
const TL_COLORS: Record<string, { dot: string; line: string; text: string }> = {
  sent: { dot: "bg-slate-400", line: "bg-slate-300", text: "text-slate-600" },
  delivered: { dot: "bg-sky-500", line: "bg-sky-400", text: "text-sky-700" },
  opened: { dot: "bg-blue-500", line: "bg-blue-400", text: "text-blue-700" },
  clicked: { dot: "bg-emerald-500", line: "bg-emerald-400", text: "text-emerald-700" },
  bounced: { dot: "bg-red-500", line: "bg-red-400", text: "text-red-700" },
};
const TL_PENDING = { dot: "bg-slate-200 ring-1 ring-slate-300", line: "bg-slate-200", text: "text-slate-400" };

// EmailStatusTimeline renders one sent email's lifecycle as a vertical dots-and-line timeline:
// Sent → Delivered → Opened → Clicked (or Sent → Bounced). Stages that have happened are colored +
// dated; pending stages are muted, so the harbormaster reads delivery at a glance. HM-only (this is
// delivery telemetry). Compact enough to sit beside a message on desktop and stack below on mobile.
export function EmailStatusTimeline({ rec }: { rec: EmailRecord }) {
  // Collapsed by default: a one-line summary of the furthest stage reached + an expand caret.
  // Clicking reveals the full Sent → Delivered → Opened → Clicked (or Sent → Bounced) timeline.
  const [open, setOpen] = useState(false);
  const clickedUrl = rec.events?.find((e) => e.type === "clicked" && e.clickedUrl)?.clickedUrl;
  type Stage = { key: string; label: string; at?: string | null; sub?: string | null; done: boolean };
  const stages: Stage[] = rec.bouncedAt
    ? [
        { key: "sent", label: "Sent", at: rec.createdAt, done: true },
        { key: "bounced", label: "Bounced", at: rec.bouncedAt, done: true },
      ]
    : [
        { key: "sent", label: "Sent", at: rec.createdAt, done: true },
        { key: "delivered", label: "Delivered", at: rec.deliveredAt, done: !!rec.deliveredAt },
        { key: "opened", label: rec.openCount > 1 ? `Opened ×${rec.openCount}` : "Opened", at: rec.lastOpenedAt, done: rec.openCount > 0 },
        { key: "clicked", label: rec.clickCount > 1 ? `Clicked ×${rec.clickCount}` : "Clicked", at: rec.lastClickedAt, sub: clickedUrl, done: rec.clickCount > 0 },
      ];
  // The summary shows the furthest stage that has happened.
  const furthest = [...stages].reverse().find((s) => s.done) ?? stages[0];
  const fStyle = TL_COLORS[furthest.key] ?? TL_COLORS.sent;

  return (
    <div className="text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="-mx-1 flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-slate-100"
      >
        <svg
          viewBox="0 0 16 16"
          className={`h-3 w-3 shrink-0 text-slate-400 transition-transform ${open ? "rotate-90" : ""}`}
          fill="currentColor"
          aria-hidden
        >
          <path d="M6 4l4 4-4 4V4z" />
        </svg>
        <span className={`font-medium ${fStyle.text}`}>{furthest.label}</span>
        {furthest.at && <span className="text-slate-400">{fmtDateTime(furthest.at)}</span>}
      </button>
      {open && (
        <ol className="mt-2">
          {stages.map((s, i) => {
            const style = s.done ? TL_COLORS[s.key] ?? TL_COLORS.sent : TL_PENDING;
            const last = i === stages.length - 1;
            const next = stages[i + 1];
            const lineCls = !last ? (next.done ? (TL_COLORS[next.key] ?? TL_COLORS.sent).line : TL_PENDING.line) : "";
            return (
              <li key={s.key} className="flex gap-2">
                <div className="flex flex-col items-center self-stretch">
                  <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${style.dot}`} />
                  {!last && <span className={`my-0.5 w-px flex-1 ${lineCls}`} />}
                </div>
                <div className={last ? "" : "pb-2"}>
                  <div className={`font-medium leading-tight ${style.text}`}>{s.label}</div>
                  {s.done && s.at && <div className="text-[11px] text-slate-400">{fmtDateTime(s.at)}</div>}
                  {s.done && s.sub && <div className="text-[11px] text-slate-400 break-all">{s.sub}</div>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
