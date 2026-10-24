import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import type { components } from "@harbor/core";
import { useActionItems } from "./useActionItems";

type ActionItem = components["schemas"]["ActionItem"];

// One dot color for each kind of item, so the list reads at a glance. Full class names, so
// Tailwind keeps them.
const DOT: Record<string, string> = {
  message: "bg-blue-500",
  info_requested: "bg-amber-500",
  payment_due: "bg-amber-500",
  payment_failed: "bg-red-500",
  offer: "bg-emerald-500",
  proposal: "bg-sky-500",
  profile: "bg-amber-500",
  renewal: "bg-violet-500",
  review: "bg-sky-500",
  assign_number: "bg-slate-500",
};

// NotificationBell is the bell with a red count and the list of what to act on. Each bar has its
// own: the resident bar lists the person's own items, the admin bar the municipality's (convention
// #20). Each item links to where the person acts. The items are derived on the server, so they
// clear when the person acts.
export function NotificationBell({ area, enabled, dark = false }: { area: "personal" | "admin"; enabled: boolean; dark?: boolean }) {
  const { items, count } = useActionItems(area, enabled);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!enabled) return null;
  const label = count === 0 ? "Notifications, nothing to do" : `Notifications, ${count} to do`;

  return (
    <div ref={ref} className={area === "admin" ? "static sm:relative" : "relative"}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        // `dark` is the ocean blue admin bar: the same light text and hover as its other buttons.
        className={`relative rounded-md p-2 ${dark ? "text-sky-100 hover:bg-white/10" : "text-slate-600 hover:bg-slate-100"}`}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-xs font-bold text-white" aria-hidden="true">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
      {open && (
        <div
          role="region"
          aria-label={area === "admin" ? "Harbor action items" : "Your action items"}
          className={`absolute ${area === "admin" ? "right-4 top-full sm:right-0 sm:top-auto" : "right-0"} z-40 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-slate-200 bg-white text-slate-800 shadow-xl`}
        >
          <div className="border-b px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            {area === "admin" ? "Needs the harbormaster" : "Needs your attention"}
          </div>
          {items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-500">Nothing needs your attention.</p>
          ) : (
            <ul className="max-h-[70vh] overflow-y-auto py-1">
              {items.map((it, i) => (
                <li key={`${it.kind}-${it.href}-${i}`}>
                  <ItemLink it={it} />
                </li>
              ))}
            </ul>
          )}
          {count > items.length && (
            <div className="border-t px-4 py-2 text-xs text-slate-500">
              Showing {items.length} of {count}.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ItemLink({ it }: { it: ActionItem }) {
  return (
    <Link to={it.href} className="flex gap-3 px-4 py-2.5 hover:bg-slate-50">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[it.kind] ?? "bg-slate-400"}`} aria-hidden="true" />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-800">{it.title}</span>
        {it.detail && <span className="block text-xs text-slate-500 break-words">{it.detail}</span>}
      </span>
    </Link>
  );
}
