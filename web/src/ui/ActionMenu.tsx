import type { ReactNode } from "react";

// One choice in an ActionMenu. "danger" marks the choice that ends something (cancel a
// permit); "neutral" marks the one that keeps it.
export type ActionMenuOption = {
  label: string;
  description: string;
  tone: "danger" | "neutral";
  onSelect: () => void;
};

// ActionMenu is the ONE drop-down for a consequential action on money or a permit: refund a
// payment, refund a permit, revoke a permit. From the harbormaster's side these are the same
// act (does the permit continue, does the money go back?), so they look and behave the same.
//
// It opens IN the page flow, under the control that opened it, and pushes the content below
// it down. It is never a floating popover, so a neighboring card can never sit on top of it.
// It states the question, what is covered, and what happens to the money, then offers the
// choices, each saying in advance what it does. The dismiss link closes it and changes nothing.
export function ActionMenu({
  label,
  question,
  lines = [],
  note,
  options,
  dismissLabel,
  onDismiss,
  busy = false,
}: {
  label: string;
  question: string;
  lines?: string[];
  note?: ReactNode;
  options: ActionMenuOption[];
  dismissLabel: string;
  onDismiss: () => void;
  busy?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="w-full basis-full rounded-lg border border-red-200 bg-red-50 p-3 space-y-3 text-sm">
      <div className="font-medium text-slate-800">{question}</div>
      {lines.length > 0 && (
        <ul className="list-none space-y-0.5 text-slate-600">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {note && <div className="text-slate-600">{note}</div>}
      <div className={`grid gap-2 ${options.length > 1 ? "sm:grid-cols-2" : ""}`}>
        {options.map((o) => (
          <button
            key={o.label}
            type="button"
            disabled={busy}
            onClick={o.onSelect}
            className={`rounded-md border bg-white p-2 text-left disabled:opacity-50 ${
              o.tone === "danger" ? "border-red-300 hover:bg-red-100" : "border-slate-300 hover:bg-slate-100"
            }`}
          >
            <span className={`block font-medium ${o.tone === "danger" ? "text-red-800" : "text-slate-800"}`}>{o.label}</span>
            <span className="block text-xs text-slate-600">{o.description}</span>
          </button>
        ))}
      </div>
      <button type="button" onClick={onDismiss} className="text-sm text-slate-500 underline">
        {dismissLabel}
      </button>
    </div>
  );
}
