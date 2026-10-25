import { useState } from "react";
import type { components } from "@harbor/core";
import { fmtDateTime } from "./format";

type EmailRecord = components["schemas"]["EmailRecord"];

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
        className="-mx-1 flex w-full items-center gap-1.5 rounded-sm px-1 py-0.5 text-left hover:bg-slate-100"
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
