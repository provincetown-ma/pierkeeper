import type { ReactNode } from "react";
import { Link } from "react-router";
import { money } from "../lib/format";
import { waitlistRank } from "../lib/queueLane";
import { PersonAvatar } from "./PersonAvatar";

export type WaitlistStanding = {
  key: string;
  permitTypeName: string;
  status: string;
  position: number;
  size?: number | null;
  href: string;
};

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
  waitlists,
  badges,
  actions,
  avatar,
}: {
  name: string;
  email: string;
  brand: string;
  activePermits: number;
  inProgress: number;
  balanceCents: number;
  waitlists?: WaitlistStanding[];
  badges?: ReactNode;
  actions?: ReactNode;
  /** The person's picture (a PersonAvatar, or the personal PersonPhotoPicker); default initials. */
  avatar?: ReactNode;
}) {
  return (
    <section className="rounded-xl border bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          {avatar ?? <PersonAvatar name={name} photoUrl={null} brand={brand} size="md" />}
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
      {waitlists && waitlists.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2" aria-label="Waitlist positions">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">Waitlists</span>
          {waitlists.map((w) => {
            const rank = waitlistRank(w.position, w.size);
            const offered = w.status === "offered";
            return (
              <Link
                key={w.key}
                to={w.href}
                className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium tabular-nums hover:opacity-90 ${
                  offered ? "bg-emerald-100 text-emerald-800" : "bg-violet-100 text-violet-800"
                }`}
              >
                <span className="truncate">{w.permitTypeName}</span>
                {rank && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0 font-semibold">{rank}</span>
                  </>
                )}
                {offered && <span className="shrink-0">· Offered</span>}
              </Link>
            );
          })}
        </div>
      )}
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
