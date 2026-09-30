import type { ReactNode } from "react";
import { money } from "../lib/format";

// PersonHeader is the top of a person's page: who they are, and the three figures that say
// where they stand (active permits, applications in progress, balance due). `badges` and
// `actions` carry the admin-only detail (role, account status, deactivate); the personal view
// passes its own link instead.
export function PersonHeader({
  name,
  email,
  brand,
  activePermits,
  inProgress,
  balanceCents,
  badges,
  actions,
}: {
  name: string;
  email: string;
  brand: string;
  activePermits: number;
  inProgress: number;
  balanceCents: number;
  badges?: ReactNode;
  actions?: ReactNode;
}) {
  const initials =
    name
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?";
  return (
    <section className="rounded-xl border bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-base font-semibold text-white"
            style={{ background: brand }}
            aria-hidden="true"
          >
            {initials}
          </span>
          <div className="min-w-0">
            <div className="truncate text-lg font-semibold text-slate-900">{name}</div>
            <div className="truncate text-sm text-slate-500">{email}</div>
            {badges && <div className="mt-1.5 flex flex-wrap gap-1.5">{badges}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <dl className="mt-5 grid grid-cols-3 divide-x rounded-lg border bg-slate-50 text-center">
        <Stat label="Active permits" value={String(activePermits)} />
        <Stat label="In progress" value={String(inProgress)} />
        <Stat label="Balance due" value={money(balanceCents)} warn={balanceCents > 0} />
      </dl>
    </section>
  );
}

function Stat({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="px-3 py-3">
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className={`mt-0.5 text-lg font-semibold tabular-nums ${warn ? "text-amber-700" : "text-slate-900"}`}>{value}</dd>
    </div>
  );
}

// PersonSection is one titled section of a person's page, with an optional link or button on
// the right of its heading.
export function PersonSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "green" | "amber" | "red" }) {
  const cls = {
    slate: "bg-slate-100 text-slate-700",
    green: "bg-green-100 text-green-800",
    amber: "bg-amber-100 text-amber-800",
    red: "bg-red-100 text-red-700",
  }[tone];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}
