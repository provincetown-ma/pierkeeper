import type { ReactNode } from "react";

// DetailGrid lays out the facts of a record as a grid: two columns from the small breakpoint
// up, one on a phone. Each fact is a DetailItem: a small label ABOVE its value, so the eye
// reads down a column instead of jumping across the width of the card for every line.
export function DetailGrid({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-white p-5">
      {title && <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>}
      <dl className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">{children}</dl>
    </section>
  );
}

// DetailItem is one fact. `sub` is a second, quieter line (an email under a name, a boat's
// type and length under its name). `wide` spans both columns.
export function DetailItem({
  label,
  children,
  sub,
  wide = false,
  title,
}: {
  label: string;
  children: ReactNode;
  sub?: ReactNode;
  wide?: boolean;
  title?: string;
}) {
  return (
    <div className={`min-w-0 ${wide ? "sm:col-span-2" : ""}`}>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-1 wrap-break-word text-sm font-medium text-slate-900" title={title}>
        {children}
      </dd>
      {sub && <dd className="wrap-break-word text-sm text-slate-500">{sub}</dd>}
    </div>
  );
}
